/**
 * Signal Double Ratchet state machine (DH ratchet + symmetric chain ratchet
 * + bounded skipped-message-key store + AAD binding).
 * Matches backend/services/e2eeProtocol.js byte-for-byte.
 */
import {
  aesGcmDecrypt,
  aesGcmEncrypt,
  base64ToBytes,
  bytesToBase64,
  bytesToUtf8,
  concatBytes,
  dhSharedSecret,
  equalBytes,
  generateX25519KeyPair,
  hkdfSha256,
  hmacSha256,
  utf8ToBytes,
} from './cryptoPrimitives';
import type { X3DHHeader } from './x3dh';

const INFO_RK = utf8ToBytes('Luvstor-DR-Root-v1');
const MAX_SKIP = 256;

export type RatchetHeader = { dh: string; pn: number; n: number };

export type RatchetState = {
  dhSPriv: string;
  dhSPub: string;
  dhRPub: string | null;
  rootKey: string;
  ckS: string | null;
  ckR: string | null;
  nS: number;
  nR: number;
  pN: number;
  skipped: Record<string, string>;
  /** Pending X3DH header attached to initial message until responder replies */
  pendingX3dh?: X3DHHeader | null;
  /** Remote peer key metadata to detect reinstall/key rotation automatically */
  peerIdentityKeyPub?: string | null;
  peerRegistrationId?: number | null;
  peerSignedPreKeyPub?: string | null;
  initX3dhEphemeralPub?: string | null;
};

export type RatchetPeerMeta = {
  peerIdentityKeyPub?: string | null;
  peerRegistrationId?: number | null;
  peerSignedPreKeyPub?: string | null;
  initX3dhEphemeralPub?: string | null;
};

export type RatchetEnvelope = {
  header: RatchetHeader;
  nonce: string;
  ciphertext: string;
  x3dh?: X3DHHeader | null;
};

function kdfRK(rootKey: Uint8Array, dhOut: Uint8Array) {
  const derived = hkdfSha256(dhOut, rootKey, INFO_RK, 64);
  return { rootKey: derived.slice(0, 32), chainKey: derived.slice(32, 64) };
}

function kdfCK(chainKey: Uint8Array) {
  const msgKey = hmacSha256(chainKey, new Uint8Array([0x01]));
  const nextChainKey = hmacSha256(chainKey, new Uint8Array([0x02]));
  return { nextChainKey, msgKey };
}

export function initSenderSession(
  sharedSecret: Uint8Array,
  peerSpkPubB64: string,
  x3dhHeader?: X3DHHeader | null,
  meta?: RatchetPeerMeta,
): RatchetState {
  const dhS = generateX25519KeyPair();
  const dhR = base64ToBytes(peerSpkPubB64);
  const { rootKey, chainKey } = kdfRK(sharedSecret, dhSharedSecret(dhS.privateKey, dhR));
  return {
    dhSPriv: bytesToBase64(dhS.privateKey),
    dhSPub: bytesToBase64(dhS.publicKey),
    dhRPub: peerSpkPubB64,
    rootKey: bytesToBase64(rootKey),
    ckS: bytesToBase64(chainKey),
    ckR: null,
    nS: 0,
    nR: 0,
    pN: 0,
    skipped: {},
    pendingX3dh: x3dhHeader || null,
    peerIdentityKeyPub: meta?.peerIdentityKeyPub ?? null,
    peerRegistrationId: meta?.peerRegistrationId ?? null,
    peerSignedPreKeyPub: meta?.peerSignedPreKeyPub ?? peerSpkPubB64,
    initX3dhEphemeralPub: meta?.initX3dhEphemeralPub ?? x3dhHeader?.ephemeralKeyPub ?? null,
  };
}

export function initReceiverSession(
  sharedSecret: Uint8Array,
  mySpkPrivB64: string,
  mySpkPubB64: string,
  meta?: RatchetPeerMeta,
): RatchetState {
  return {
    dhSPriv: mySpkPrivB64,
    dhSPub: mySpkPubB64,
    dhRPub: null,
    rootKey: bytesToBase64(sharedSecret),
    ckS: null,
    ckR: null,
    nS: 0,
    nR: 0,
    pN: 0,
    skipped: {},
    pendingX3dh: null,
    peerIdentityKeyPub: meta?.peerIdentityKeyPub ?? null,
    peerRegistrationId: meta?.peerRegistrationId ?? null,
    peerSignedPreKeyPub: meta?.peerSignedPreKeyPub ?? null,
    initX3dhEphemeralPub: meta?.initX3dhEphemeralPub ?? null,
  };
}

function skipKeys(state: RatchetState, until: number): void {
  if (!state.ckR || !state.dhRPub) return;
  if (state.nR + MAX_SKIP < until) throw new Error('E2EE_TOO_MANY_SKIPPED');
  let ckR = base64ToBytes(state.ckR);
  while (state.nR < until) {
    const { nextChainKey, msgKey } = kdfCK(ckR);
    ckR = nextChainKey;
    state.skipped[`${state.dhRPub}:${state.nR}`] = bytesToBase64(msgKey);
    state.nR += 1;
  }
  state.ckR = bytesToBase64(ckR);
  const keys = Object.keys(state.skipped);
  if (keys.length > MAX_SKIP) {
    for (const k of keys.slice(0, keys.length - MAX_SKIP)) {
      delete state.skipped[k];
    }
  }
}

export function ratchetEncrypt(
  state: RatchetState,
  plaintext: string,
  aad: Uint8Array = new Uint8Array(0),
): { nextState: RatchetState; envelope: RatchetEnvelope } {
  const next: RatchetState = { ...state, skipped: { ...state.skipped } };
  if (!next.ckS) throw new Error('E2EE_NO_SEND_CHAIN');
  const { nextChainKey, msgKey } = kdfCK(base64ToBytes(next.ckS));
  next.ckS = bytesToBase64(nextChainKey);

  const header: RatchetHeader = { dh: next.dhSPub, pn: next.pN, n: next.nS };
  next.nS += 1;

  const headerBytes = utf8ToBytes(`${header.dh}|${header.pn}|${header.n}`);
  const { nonce, ciphertext } = aesGcmEncrypt(
    msgKey,
    utf8ToBytes(plaintext),
    concatBytes(aad, headerBytes),
  );
  const x3dh = next.pendingX3dh || undefined;
  return {
    nextState: next,
    envelope: {
      header,
      nonce: bytesToBase64(nonce),
      ciphertext: bytesToBase64(ciphertext),
      ...(x3dh ? { x3dh } : {}),
    },
  };
}

export function ratchetDecrypt(
  state: RatchetState,
  envelope: RatchetEnvelope,
  aad: Uint8Array = new Uint8Array(0),
): { nextState: RatchetState; plaintext: string } {
  const next: RatchetState = { ...state, skipped: { ...state.skipped } };
  const { header, nonce, ciphertext } = envelope;
  const nonceBytes = base64ToBytes(nonce);
  const ctBytes = base64ToBytes(ciphertext);
  const headerBytes = utf8ToBytes(`${header.dh}|${header.pn}|${header.n}`);
  const fullAad = concatBytes(aad, headerBytes);

  const skipKey = `${header.dh}:${header.n}`;
  if (next.skipped[skipKey]) {
    const mk = base64ToBytes(next.skipped[skipKey]);
    const pt = aesGcmDecrypt(mk, nonceBytes, ctBytes, fullAad);
    delete next.skipped[skipKey];
    return { nextState: next, plaintext: bytesToUtf8(pt) };
  }

  const incomingDh = base64ToBytes(header.dh);
  const currentDhR = next.dhRPub ? base64ToBytes(next.dhRPub) : null;
  if (!currentDhR || !equalBytes(incomingDh, currentDhR)) {
    skipKeys(next, header.pn);
    next.pN = next.nS;
    next.nS = 0;
    next.nR = 0;
    next.dhRPub = header.dh;
    const step1 = kdfRK(
      base64ToBytes(next.rootKey),
      dhSharedSecret(base64ToBytes(next.dhSPriv), incomingDh),
    );
    const newDhS = generateX25519KeyPair();
    const step2 = kdfRK(step1.rootKey, dhSharedSecret(newDhS.privateKey, incomingDh));
    next.rootKey = bytesToBase64(step2.rootKey);
    next.ckR = bytesToBase64(step1.chainKey);
    next.ckS = bytesToBase64(step2.chainKey);
    next.dhSPriv = bytesToBase64(newDhS.privateKey);
    next.dhSPub = bytesToBase64(newDhS.publicKey);
    next.pendingX3dh = null;
  }

  skipKeys(next, header.n);
  if (!next.ckR) throw new Error('E2EE_NO_RECV_CHAIN');
  const { nextChainKey, msgKey } = kdfCK(base64ToBytes(next.ckR));
  next.ckR = bytesToBase64(nextChainKey);
  next.nR += 1;

  const pt = aesGcmDecrypt(msgKey, nonceBytes, ctBytes, fullAad);
  return { nextState: next, plaintext: bytesToUtf8(pt) };
}
