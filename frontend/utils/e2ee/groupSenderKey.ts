/**
 * Signal-style Sender Keys for E2EE group messaging.
 * Matches backend/services/e2eeProtocol.js byte-for-byte.
 */
import {
  aesGcmDecrypt,
  aesGcmEncrypt,
  base64ToBytes,
  bytesToBase64,
  bytesToUtf8,
  concatBytes,
  edSign,
  edVerify,
  generateEd25519KeyPair,
  hkdfSha256,
  randomBytes,
  utf8ToBytes,
} from './cryptoPrimitives';

const INFO_SK = utf8ToBytes('Luvstor-SenderKey-v1');
const MAX_SKIP = 256;

export type SenderKeyState = {
  senderKeyId: string;
  chainKey: string;
  iteration: number;
  signPriv?: string;
  signPub: string;
  skipped: Record<string, string>;
};

export type SenderKeyDistribution = {
  senderKeyId: string;
  chainKey: string;
  iteration: number;
  signPub: string;
};

export type SenderKeyEnvelope = {
  senderKeyId: string;
  iteration: number;
  nonce: string;
  ciphertext: string;
  signature: string;
};

export function createGroupSenderKey(senderKeyId?: string): SenderKeyState {
  const signKp = generateEd25519KeyPair();
  return {
    senderKeyId: senderKeyId || bytesToBase64(randomBytes(12)),
    chainKey: bytesToBase64(randomBytes(32)),
    iteration: 0,
    signPriv: bytesToBase64(signKp.privateKey),
    signPub: bytesToBase64(signKp.publicKey),
    skipped: {},
  };
}

export function exportSenderKeyDistribution(state: SenderKeyState): SenderKeyDistribution {
  return {
    senderKeyId: state.senderKeyId,
    chainKey: state.chainKey,
    iteration: state.iteration,
    signPub: state.signPub,
  };
}

export function importSenderKeyDistribution(dist: SenderKeyDistribution): SenderKeyState {
  return {
    senderKeyId: dist.senderKeyId,
    chainKey: dist.chainKey,
    iteration: dist.iteration,
    signPub: dist.signPub,
    skipped: {},
  };
}

export function groupEncrypt(
  state: SenderKeyState,
  plaintext: string,
  aad: Uint8Array = new Uint8Array(0),
): { nextState: SenderKeyState; envelope: SenderKeyEnvelope } {
  if (!state.signPriv) throw new Error('E2EE_NO_SENDER_SIGN_KEY');
  const next: SenderKeyState = { ...state, skipped: { ...state.skipped } };
  const derived = hkdfSha256(base64ToBytes(next.chainKey), new Uint8Array(32), INFO_SK, 64);
  const msgKey = derived.slice(0, 32);
  const nextChain = derived.slice(32, 64);
  const iteration = next.iteration;
  next.chainKey = bytesToBase64(nextChain);
  next.iteration += 1;

  const fullAad = concatBytes(aad, utf8ToBytes(`${next.senderKeyId}|${iteration}`));
  const { nonce, ciphertext } = aesGcmEncrypt(msgKey, utf8ToBytes(plaintext), fullAad);
  const sig = edSign(base64ToBytes(state.signPriv), concatBytes(nonce, ciphertext));

  return {
    nextState: next,
    envelope: {
      senderKeyId: next.senderKeyId,
      iteration,
      nonce: bytesToBase64(nonce),
      ciphertext: bytesToBase64(ciphertext),
      signature: bytesToBase64(sig),
    },
  };
}

export function groupDecrypt(
  state: SenderKeyState,
  envelope: SenderKeyEnvelope,
  aad: Uint8Array = new Uint8Array(0),
): { nextState: SenderKeyState; plaintext: string } {
  if (envelope.senderKeyId !== state.senderKeyId) {
    throw new Error('E2EE_SENDER_KEY_MISMATCH');
  }
  const nonce = base64ToBytes(envelope.nonce);
  const ct = base64ToBytes(envelope.ciphertext);
  const sig = base64ToBytes(envelope.signature);
  if (!edVerify(base64ToBytes(state.signPub), concatBytes(nonce, ct), sig)) {
    throw new Error('E2EE_SENDER_KEY_BAD_SIGNATURE');
  }

  const next: SenderKeyState = { ...state, skipped: { ...state.skipped } };
  const fullAad = concatBytes(aad, utf8ToBytes(`${envelope.senderKeyId}|${envelope.iteration}`));
  const skipId = String(envelope.iteration);
  if (next.skipped[skipId]) {
    const mk = base64ToBytes(next.skipped[skipId]);
    const pt = aesGcmDecrypt(mk, nonce, ct, fullAad);
    delete next.skipped[skipId];
    return { nextState: next, plaintext: bytesToUtf8(pt) };
  }
  if (envelope.iteration < next.iteration) {
    throw new Error('E2EE_REPLAYED_GROUP_ITERATION');
  }
  if (envelope.iteration - next.iteration > MAX_SKIP) {
    throw new Error('E2EE_TOO_MANY_SKIPPED');
  }
  let chain = base64ToBytes(next.chainKey);
  while (next.iteration < envelope.iteration) {
    const derived = hkdfSha256(chain, new Uint8Array(32), INFO_SK, 64);
    next.skipped[String(next.iteration)] = bytesToBase64(derived.slice(0, 32));
    chain = derived.slice(32, 64);
    next.iteration += 1;
  }
  const derived = hkdfSha256(chain, new Uint8Array(32), INFO_SK, 64);
  const msgKey = derived.slice(0, 32);
  next.chainKey = bytesToBase64(derived.slice(32, 64));
  next.iteration += 1;
  const pt = aesGcmDecrypt(msgKey, nonce, ct, fullAad);
  return { nextState: next, plaintext: bytesToUtf8(pt) };
}
