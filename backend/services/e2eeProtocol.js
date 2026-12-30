/**
 * Signal-protocol-based End-to-End Encryption (E2EE) protocol module.
 * Built strictly on Cure53-audited @noble/* cryptographic primitives:
 *   - Identity / Ratchet DH: X25519 (@noble/curves/ed25519)
 *   - Identity Signatures (Signed PreKey, Sender Key): Ed25519 (@noble/curves/ed25519)
 *   - KDF / MAC / Hash: HKDF-SHA256, HMAC-SHA256, SHA-256 (@noble/hashes)
 *   - Authenticated Encryption: AES-256-GCM with AAD (@noble/ciphers/aes)
 *   - Backup Key Derivation: PBKDF2-SHA256 (@noble/hashes/pbkdf2)
 *
 * Used by the backend ONLY for public-key signature verification (never sees
 * plaintext or private keys) and by automated security tests to verify the
 * exact byte-for-byte wire protocol shared with `frontend/utils/e2ee/`.
 */
const crypto = require('crypto');
const { x25519, ed25519 } = require('@noble/curves/ed25519');
const { sha256 } = require('@noble/hashes/sha256');
const { hmac } = require('@noble/hashes/hmac');
const { hkdf } = require('@noble/hashes/hkdf');
const { pbkdf2 } = require('@noble/hashes/pbkdf2');
const { gcm } = require('@noble/ciphers/aes');

const PROTOCOL_VERSION = 1;
const MAX_SKIP = 256;
const INFO_X3DH = Buffer.from('Luvstor-X3DH-v1', 'utf8');
const INFO_RK = Buffer.from('Luvstor-DR-Root-v1', 'utf8');
const INFO_MEDIA = Buffer.from('Luvstor-Media-v1', 'utf8');
const INFO_SK = Buffer.from('Luvstor-SenderKey-v1', 'utf8');
const DEFAULT_PBKDF2_ITERATIONS = 100_000;

function randomBytes(n) {
  return new Uint8Array(crypto.randomBytes(n));
}

function toB64(bytes) {
  return Buffer.from(bytes).toString('base64');
}

function fromB64(b64) {
  if (typeof b64 !== 'string' || !b64.length) {
    throw new Error('Invalid base64 input');
  }
  return new Uint8Array(Buffer.from(b64, 'base64'));
}

function utf8ToBytes(str) {
  return new Uint8Array(Buffer.from(String(str ?? ''), 'utf8'));
}

function bytesToUtf8(bytes) {
  return Buffer.from(bytes).toString('utf8');
}

function concatBytes(...arrays) {
  const total = arrays.reduce((sum, a) => sum + a.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.length;
  }
  return out;
}

function equalBytes(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

function buildAAD({ senderId, receiverId, roomId, senderDeviceId, recipientDeviceId }) {
  return utf8ToBytes(
    `v${PROTOCOL_VERSION}|${senderId || ''}|${receiverId || ''}|${roomId || ''}|${senderDeviceId || ''}|${recipientDeviceId || ''}`,
  );
}

// ── Signatures (Server verifies public Signed PreKey integrity) ──────────

function signBytes(privKey, messageBytes) {
  return ed25519.sign(messageBytes, privKey);
}

function verifySignature(pubKey, messageBytes, sigBytes) {
  try {
    if (!(pubKey instanceof Uint8Array) || pubKey.length !== 32) return false;
    if (!(sigBytes instanceof Uint8Array) || sigBytes.length !== 64) return false;
    return ed25519.verify(sigBytes, messageBytes, pubKey);
  } catch {
    return false;
  }
}

function verifySignedPreKeySignature(identitySignPubB64, signedPreKeyPubB64, signatureB64) {
  try {
    const idSignPub = fromB64(identitySignPubB64);
    const spkPub = fromB64(signedPreKeyPubB64);
    const sig = fromB64(signatureB64);
    if (idSignPub.length !== 32 || spkPub.length !== 32 || sig.length !== 64) {
      return false;
    }
    return verifySignature(idSignPub, spkPub, sig);
  } catch {
    return false;
  }
}

function isValidKeyBase64(b64, expectedBytes = 32) {
  try {
    const bytes = fromB64(b64);
    return bytes.length === expectedBytes;
  } catch {
    return false;
  }
}

// ── Key Generation (used in reference protocol & tests) ──────────────────

function generateX25519KeyPair() {
  const privateKey = x25519.utils.randomPrivateKey();
  const publicKey = x25519.getPublicKey(privateKey);
  return { privateKey, publicKey };
}

function generateEd25519KeyPair() {
  const privateKey = ed25519.utils.randomPrivateKey();
  const publicKey = ed25519.getPublicKey(privateKey);
  return { privateKey, publicKey };
}

function generateDeviceKeys({ oneTimePreKeyCount = 10, registrationId } = {}) {
  const identityDh = generateX25519KeyPair();
  const identitySign = generateEd25519KeyPair();
  const spk = generateX25519KeyPair();
  const spkId = 1;
  const spkSignature = signBytes(identitySign.privateKey, spk.publicKey);
  const oneTimePreKeys = [];
  for (let i = 1; i <= oneTimePreKeyCount; i += 1) {
    const kp = generateX25519KeyPair();
    oneTimePreKeys.push({ keyId: i, privateKey: kp.privateKey, publicKey: kp.publicKey });
  }
  const regId = registrationId || (crypto.randomInt(1, 0x3fff) + 1);
  return {
    registrationId: regId,
    identityDh,
    identitySign,
    signedPreKey: { keyId: spkId, privateKey: spk.privateKey, publicKey: spk.publicKey, signature: spkSignature },
    oneTimePreKeys,
  };
}

function exportPublicBundle(deviceKeys, deviceId) {
  return {
    deviceId,
    registrationId: deviceKeys.registrationId,
    identityKeyPub: toB64(deviceKeys.identityDh.publicKey),
    identitySignPub: toB64(deviceKeys.identitySign.publicKey),
    signedPreKey: {
      keyId: deviceKeys.signedPreKey.keyId,
      publicKey: toB64(deviceKeys.signedPreKey.publicKey),
      signature: toB64(deviceKeys.signedPreKey.signature),
    },
    oneTimePreKeys: deviceKeys.oneTimePreKeys.map((k) => ({
      keyId: k.keyId,
      publicKey: toB64(k.publicKey),
    })),
  };
}

// ── X3DH Key Agreement ───────────────────────────────────────────────────

function x3dhInitiator(aliceKeys, bobBundle) {
  if (
    !verifySignedPreKeySignature(
      bobBundle.identitySignPub,
      bobBundle.signedPreKey.publicKey,
      bobBundle.signedPreKey.signature,
    )
  ) {
    throw new Error('E2EE_INVALID_SPK_SIGNATURE');
  }
  const bobIK = fromB64(bobBundle.identityKeyPub);
  const bobSPK = fromB64(bobBundle.signedPreKey.publicKey);
  const bobOPK = bobBundle.oneTimePreKey
    ? fromB64(bobBundle.oneTimePreKey.publicKey)
    : bobBundle.oneTimePreKeys?.[0]
      ? fromB64(bobBundle.oneTimePreKeys[0].publicKey)
      : null;
  const opkId = bobBundle.oneTimePreKey
    ? bobBundle.oneTimePreKey.keyId
    : bobBundle.oneTimePreKeys?.[0]
      ? bobBundle.oneTimePreKeys[0].keyId
      : null;

  const ek = generateX25519KeyPair();
  const dh1 = x25519.getSharedSecret(aliceKeys.identityDh.privateKey, bobSPK);
  const dh2 = x25519.getSharedSecret(ek.privateKey, bobIK);
  const dh3 = x25519.getSharedSecret(ek.privateKey, bobSPK);
  const ikm = bobOPK
    ? concatBytes(dh1, dh2, dh3, x25519.getSharedSecret(ek.privateKey, bobOPK))
    : concatBytes(dh1, dh2, dh3);

  const sharedSecret = hkdf(sha256, ikm, new Uint8Array(32), INFO_X3DH, 32);
  return {
    sharedSecret,
    ephemeralKeyPair: ek,
    x3dhHeader: {
      identityKeyPub: toB64(aliceKeys.identityDh.publicKey),
      ephemeralKeyPub: toB64(ek.publicKey),
      signedPreKeyId: bobBundle.signedPreKey.keyId,
      oneTimePreKeyId: opkId,
    },
  };
}

function x3dhResponder(bobKeys, x3dhHeader) {
  const aliceIK = fromB64(x3dhHeader.identityKeyPub);
  const aliceEK = fromB64(x3dhHeader.ephemeralKeyPub);
  if (x3dhHeader.signedPreKeyId !== bobKeys.signedPreKey.keyId) {
    throw new Error('E2EE_UNKNOWN_SPK');
  }
  const dh1 = x25519.getSharedSecret(bobKeys.signedPreKey.privateKey, aliceIK);
  const dh2 = x25519.getSharedSecret(bobKeys.identityDh.privateKey, aliceEK);
  const dh3 = x25519.getSharedSecret(bobKeys.signedPreKey.privateKey, aliceEK);
  let ikm = concatBytes(dh1, dh2, dh3);
  if (x3dhHeader.oneTimePreKeyId != null) {
    const opk = bobKeys.oneTimePreKeys.find((k) => k.keyId === x3dhHeader.oneTimePreKeyId);
    if (!opk) throw new Error('E2EE_UNKNOWN_OPK');
    ikm = concatBytes(ikm, x25519.getSharedSecret(opk.privateKey, aliceEK));
  }
  return hkdf(sha256, ikm, new Uint8Array(32), INFO_X3DH, 32);
}

// ── Double Ratchet (Forward Secrecy + Post-Compromise Security) ──────────

function kdfRK(rootKey, dhOut) {
  const derived = hkdf(sha256, dhOut, rootKey, INFO_RK, 64);
  return { rootKey: derived.slice(0, 32), chainKey: derived.slice(32, 64) };
}

function kdfCK(chainKey) {
  const msgKey = hmac(sha256, chainKey, new Uint8Array([0x01]));
  const nextChainKey = hmac(sha256, chainKey, new Uint8Array([0x02]));
  return { nextChainKey, msgKey };
}

function initRatchetSender(sharedSecret, bobSpkPubB64) {
  const dhS = generateX25519KeyPair();
  const dhR = fromB64(bobSpkPubB64);
  const dhOut = x25519.getSharedSecret(dhS.privateKey, dhR);
  const { rootKey, chainKey } = kdfRK(sharedSecret, dhOut);
  return {
    dhS,
    dhR,
    rootKey,
    ckS: chainKey,
    ckR: null,
    nS: 0,
    nR: 0,
    pN: 0,
    skipped: {},
  };
}

function initRatchetReceiver(sharedSecret, bobSpkKeyPair) {
  return {
    dhS: bobSpkKeyPair,
    dhR: null,
    rootKey: sharedSecret,
    ckS: null,
    ckR: null,
    nS: 0,
    nR: 0,
    pN: 0,
    skipped: {},
  };
}

function skipMessageKeys(state, until) {
  if (!state.ckR) return;
  if (state.nR + MAX_SKIP < until) throw new Error('E2EE_TOO_MANY_SKIPPED');
  while (state.nR < until) {
    const { nextChainKey, msgKey } = kdfCK(state.ckR);
    state.ckR = nextChainKey;
    state.skipped[`${toB64(state.dhR)}:${state.nR}`] = toB64(msgKey);
    state.nR += 1;
  }
  const keys = Object.keys(state.skipped);
  if (keys.length > MAX_SKIP) {
    for (const k of keys.slice(0, keys.length - MAX_SKIP)) {
      delete state.skipped[k];
    }
  }
}

function ratchetEncrypt(state, plaintext, aad = new Uint8Array(0)) {
  const { nextChainKey, msgKey } = kdfCK(state.ckS);
  state.ckS = nextChainKey;
  const header = { dh: toB64(state.dhS.publicKey), pn: state.pN, n: state.nS };
  state.nS += 1;
  const nonce = randomBytes(12);
  const headerBytes = utf8ToBytes(`${header.dh}|${header.pn}|${header.n}`);
  const fullAad = concatBytes(aad, headerBytes);
  const ct = gcm(msgKey, nonce, fullAad).encrypt(utf8ToBytes(plaintext));
  return {
    header,
    nonce: toB64(nonce),
    ciphertext: toB64(ct),
  };
}

function ratchetDecrypt(state, envelope, aad = new Uint8Array(0)) {
  const { header, nonce, ciphertext } = envelope;
  const nonceBytes = fromB64(nonce);
  const ctBytes = fromB64(ciphertext);
  const headerBytes = utf8ToBytes(`${header.dh}|${header.pn}|${header.n}`);
  const fullAad = concatBytes(aad, headerBytes);

  const skipKey = `${header.dh}:${header.n}`;
  if (state.skipped[skipKey]) {
    const mk = fromB64(state.skipped[skipKey]);
    const pt = gcm(mk, nonceBytes, fullAad).decrypt(ctBytes);
    delete state.skipped[skipKey];
    return bytesToUtf8(pt);
  }

  const incomingDh = fromB64(header.dh);
  if (!state.dhR || !equalBytes(incomingDh, state.dhR)) {
    skipMessageKeys(state, header.pn);
    state.pN = state.nS;
    state.nS = 0;
    state.nR = 0;
    state.dhR = incomingDh;
    const step1 = kdfRK(state.rootKey, x25519.getSharedSecret(state.dhS.privateKey, state.dhR));
    state.rootKey = step1.rootKey;
    state.ckR = step1.chainKey;
    state.dhS = generateX25519KeyPair();
    const step2 = kdfRK(state.rootKey, x25519.getSharedSecret(state.dhS.privateKey, state.dhR));
    state.rootKey = step2.rootKey;
    state.ckS = step2.chainKey;
  }

  skipMessageKeys(state, header.n);
  const { nextChainKey, msgKey } = kdfCK(state.ckR);
  state.ckR = nextChainKey;
  state.nR += 1;
  const pt = gcm(msgKey, nonceBytes, fullAad).decrypt(ctBytes);
  return bytesToUtf8(pt);
}

// ── Group Sender Keys (Signal-style E2EE group messaging) ────────────────

function createSenderKey(senderKeyId) {
  const chainKey = randomBytes(32);
  const signKp = generateEd25519KeyPair();
  return {
    senderKeyId: senderKeyId || toB64(randomBytes(12)),
    chainKey,
    iteration: 0,
    signPriv: signKp.privateKey,
    signPub: signKp.publicKey,
    skipped: {},
  };
}

function senderKeyEncrypt(senderKey, plaintext, aad = new Uint8Array(0)) {
  const derived = hkdf(sha256, senderKey.chainKey, new Uint8Array(32), INFO_SK, 64);
  const msgKey = derived.slice(0, 32);
  const nextChain = derived.slice(32, 64);
  const iteration = senderKey.iteration;
  senderKey.chainKey = nextChain;
  senderKey.iteration += 1;

  const nonce = randomBytes(12);
  const fullAad = concatBytes(aad, utf8ToBytes(`${senderKey.senderKeyId}|${iteration}`));
  const ct = gcm(msgKey, nonce, fullAad).encrypt(utf8ToBytes(plaintext));
  const sig = signBytes(senderKey.signPriv, concatBytes(nonce, ct));
  return {
    senderKeyId: senderKey.senderKeyId,
    iteration,
    nonce: toB64(nonce),
    ciphertext: toB64(ct),
    signature: toB64(sig),
  };
}

function senderKeyDecrypt(receiverSenderKey, envelope, aad = new Uint8Array(0)) {
  if (envelope.senderKeyId !== receiverSenderKey.senderKeyId) {
    throw new Error('E2EE_SENDER_KEY_MISMATCH');
  }
  const nonce = fromB64(envelope.nonce);
  const ct = fromB64(envelope.ciphertext);
  const sig = fromB64(envelope.signature);
  if (!verifySignature(receiverSenderKey.signPub, concatBytes(nonce, ct), sig)) {
    throw new Error('E2EE_SENDER_KEY_BAD_SIGNATURE');
  }
  const fullAad = concatBytes(aad, utf8ToBytes(`${envelope.senderKeyId}|${envelope.iteration}`));
  const skipId = String(envelope.iteration);
  if (receiverSenderKey.skipped[skipId]) {
    const mk = fromB64(receiverSenderKey.skipped[skipId]);
    const pt = gcm(mk, nonce, fullAad).decrypt(ct);
    delete receiverSenderKey.skipped[skipId];
    return bytesToUtf8(pt);
  }
  if (envelope.iteration < receiverSenderKey.iteration) {
    throw new Error('E2EE_REPLAYED_GROUP_ITERATION');
  }
  if (envelope.iteration - receiverSenderKey.iteration > MAX_SKIP) {
    throw new Error('E2EE_TOO_MANY_SKIPPED');
  }
  while (receiverSenderKey.iteration < envelope.iteration) {
    const derived = hkdf(sha256, receiverSenderKey.chainKey, new Uint8Array(32), INFO_SK, 64);
    receiverSenderKey.skipped[String(receiverSenderKey.iteration)] = toB64(derived.slice(0, 32));
    receiverSenderKey.chainKey = derived.slice(32, 64);
    receiverSenderKey.iteration += 1;
  }
  const derived = hkdf(sha256, receiverSenderKey.chainKey, new Uint8Array(32), INFO_SK, 64);
  const msgKey = derived.slice(0, 32);
  receiverSenderKey.chainKey = derived.slice(32, 64);
  receiverSenderKey.iteration += 1;
  return bytesToUtf8(gcm(msgKey, nonce, fullAad).decrypt(ct));
}

// ── Attachment Encryption (AES-256-GCM + SHA-256 integrity) ──────────────

function encryptMediaBytes(plainBytes) {
  const bytes = plainBytes instanceof Uint8Array ? plainBytes : new Uint8Array(plainBytes);
  const mediaKey = randomBytes(32);
  const nonce = randomBytes(12);
  const encKey = hkdf(sha256, mediaKey, new Uint8Array(32), INFO_MEDIA, 32);
  const ciphertext = gcm(encKey, nonce).encrypt(bytes);
  const hash = sha256(ciphertext);
  return {
    ciphertext,
    mediaKey: toB64(mediaKey),
    nonce: toB64(nonce),
    sha256: toB64(hash),
  };
}

function decryptMediaBytes(ciphertext, { mediaKey, nonce, sha256: expectedHash }) {
  const ct = ciphertext instanceof Uint8Array ? ciphertext : new Uint8Array(ciphertext);
  if (expectedHash && !equalBytes(sha256(ct), fromB64(expectedHash))) {
    throw new Error('E2EE_MEDIA_INTEGRITY_FAILED');
  }
  const encKey = hkdf(sha256, fromB64(mediaKey), new Uint8Array(32), INFO_MEDIA, 32);
  return gcm(encKey, fromB64(nonce)).decrypt(ct);
}

// ── User-Controlled Encrypted Key Backup (PBKDF2-SHA256 + AES-256-GCM) ──

function encryptKeyBackup(passphrase, payloadObj, iterations = DEFAULT_PBKDF2_ITERATIONS) {
  if (!passphrase || String(passphrase).length < 6) {
    throw new Error('Passphrase must be at least 6 characters');
  }
  const salt = randomBytes(16);
  const nonce = randomBytes(12);
  const key = pbkdf2(sha256, utf8ToBytes(passphrase), salt, { c: iterations, dkLen: 32 });
  const ciphertext = gcm(key, nonce).encrypt(utf8ToBytes(JSON.stringify(payloadObj)));
  return {
    version: 1,
    kdf: { algorithm: 'PBKDF2-SHA256', iterations, salt: toB64(salt) },
    cipher: { algorithm: 'AES-256-GCM', nonce: toB64(nonce), ciphertext: toB64(ciphertext) },
  };
}

function decryptKeyBackup(passphrase, backup) {
  const salt = fromB64(backup.kdf.salt);
  const nonce = fromB64(backup.cipher.nonce);
  const ct = fromB64(backup.cipher.ciphertext);
  const key = pbkdf2(sha256, utf8ToBytes(passphrase), salt, {
    c: backup.kdf.iterations,
    dkLen: 32,
  });
  return JSON.parse(bytesToUtf8(gcm(key, nonce).decrypt(ct)));
}

// ── Safety Number Fingerprint (60-digit symmetric human verification) ────

function computeSafetyNumber(userIdA, identityPubAB64, userIdB, identityPubBB64) {
  const pair = [
    `${String(userIdA)}:${identityPubAB64}`,
    `${String(userIdB)}:${identityPubBB64}`,
  ].sort();
  let digest = sha256(utf8ToBytes(pair.join('|')));
  for (let i = 0; i < 64; i += 1) {
    digest = sha256(concatBytes(digest, utf8ToBytes(pair.join('|'))));
  }
  const digits = [];
  for (let i = 0; i < 12; i += 1) {
    const val = ((digest[i] << 8) | digest[(i + 12) % digest.length]) % 100000;
    digits.push(String(val).padStart(5, '0'));
  }
  return digits.join(' ');
}

module.exports = {
  PROTOCOL_VERSION,
  randomBytes,
  toB64,
  fromB64,
  buildAAD,
  isValidKeyBase64,
  verifySignedPreKeySignature,
  generateDeviceKeys,
  exportPublicBundle,
  x3dhInitiator,
  x3dhResponder,
  initRatchetSender,
  initRatchetReceiver,
  ratchetEncrypt,
  ratchetDecrypt,
  createSenderKey,
  senderKeyEncrypt,
  senderKeyDecrypt,
  encryptMediaBytes,
  decryptMediaBytes,
  encryptKeyBackup,
  decryptKeyBackup,
  computeSafetyNumber,
};
