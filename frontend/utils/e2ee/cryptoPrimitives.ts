/**
 * Pure-JS audited cryptographic primitives powered by @noble/* + expo-crypto CSPRNG.
 * Zero custom crypto algorithms. Byte-for-byte compatible with backend/services/e2eeProtocol.js.
 */
import * as ExpoCrypto from 'expo-crypto';
import { x25519, ed25519 } from '@noble/curves/ed25519';
import { sha256 } from '@noble/hashes/sha256';
import { hmac } from '@noble/hashes/hmac';
import { hkdf } from '@noble/hashes/hkdf';
import { pbkdf2 } from '@noble/hashes/pbkdf2';
import { gcm } from '@noble/ciphers/aes';

export const PROTOCOL_VERSION = 1;

export function randomBytes(length: number): Uint8Array {
  return ExpoCrypto.getRandomBytes(length);
}

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function bytesToBase64(bytes: Uint8Array): string {
  let result = '';
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    result +=
      B64_CHARS[(n >> 18) & 63] +
      B64_CHARS[(n >> 12) & 63] +
      B64_CHARS[(n >> 6) & 63] +
      B64_CHARS[n & 63];
  }
  if (i < bytes.length) {
    const n = (bytes[i] << 16) | (i + 1 < bytes.length ? bytes[i + 1] << 8 : 0);
    result += B64_CHARS[(n >> 18) & 63] + B64_CHARS[(n >> 12) & 63];
    result += i + 1 < bytes.length ? B64_CHARS[(n >> 6) & 63] + '=' : '==';
  }
  return result;
}

const B64_LOOKUP = (() => {
  const table = new Uint8Array(256);
  table.fill(255);
  for (let i = 0; i < B64_CHARS.length; i += 1) {
    table[B64_CHARS.charCodeAt(i)] = i;
  }
  return table;
})();

export function base64ToBytes(b64: string): Uint8Array {
  const clean = String(b64 || '').replace(/[^A-Za-z0-9+/=]/g, '');
  if (!clean.length) throw new Error('Invalid base64 input');
  const pad = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  const outLen = Math.floor((clean.length * 3) / 4) - pad;
  const out = new Uint8Array(outLen);
  let p = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const a = B64_LOOKUP[clean.charCodeAt(i)];
    const b = B64_LOOKUP[clean.charCodeAt(i + 1)];
    const c = clean[i + 2] === '=' ? 0 : B64_LOOKUP[clean.charCodeAt(i + 2)];
    const d = clean[i + 3] === '=' ? 0 : B64_LOOKUP[clean.charCodeAt(i + 3)];
    const n = (a << 18) | (b << 12) | (c << 6) | d;
    if (p < outLen) out[p++] = (n >> 16) & 255;
    if (p < outLen) out[p++] = (n >> 8) & 255;
    if (p < outLen) out[p++] = n & 255;
  }
  return out;
}

export function utf8ToBytes(str: string): Uint8Array {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(str);
  }
  const encoded = unescape(encodeURIComponent(str));
  const out = new Uint8Array(encoded.length);
  for (let i = 0; i < encoded.length; i += 1) out[i] = encoded.charCodeAt(i);
  return out;
}

export function bytesToUtf8(bytes: Uint8Array): string {
  if (typeof TextDecoder !== 'undefined') {
    return new TextDecoder().decode(bytes);
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return decodeURIComponent(escape(binary));
}

export function concatBytes(...arrays: Uint8Array[]): Uint8Array {
  const total = arrays.reduce((sum, a) => sum + a.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.length;
  }
  return out;
}

export function equalBytes(a: Uint8Array | null, b: Uint8Array | null): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a[i] ^ b[i];
  return diff === 0;
}

export type KeyPair = { privateKey: Uint8Array; publicKey: Uint8Array };

export function generateX25519KeyPair(): KeyPair {
  const seed = randomBytes(32);
  // RFC 7748 clamping handled internally by @noble/curves x25519
  return { privateKey: seed, publicKey: x25519.getPublicKey(seed) };
}

export function generateEd25519KeyPair(): KeyPair {
  const seed = randomBytes(32);
  return { privateKey: seed, publicKey: ed25519.getPublicKey(seed) };
}

export function dhSharedSecret(privateKey: Uint8Array, publicKey: Uint8Array): Uint8Array {
  return x25519.getSharedSecret(privateKey, publicKey);
}

export function edSign(privateKey: Uint8Array, message: Uint8Array): Uint8Array {
  return ed25519.sign(message, privateKey);
}

export function edVerify(publicKey: Uint8Array, message: Uint8Array, signature: Uint8Array): boolean {
  try {
    if (publicKey.length !== 32 || signature.length !== 64) return false;
    return ed25519.verify(signature, message, publicKey);
  } catch {
    return false;
  }
}

export function sha256Bytes(data: Uint8Array): Uint8Array {
  return sha256(data);
}

export function hmacSha256(key: Uint8Array, data: Uint8Array): Uint8Array {
  return hmac(sha256, key, data);
}

export function hkdfSha256(
  ikm: Uint8Array,
  salt: Uint8Array,
  info: Uint8Array,
  length: number,
): Uint8Array {
  return hkdf(sha256, ikm, salt, info, length);
}

export function pbkdf2Sha256(
  password: string,
  salt: Uint8Array,
  iterations: number,
  dkLen = 32,
): Uint8Array {
  return pbkdf2(sha256, utf8ToBytes(password), salt, { c: iterations, dkLen });
}

export function aesGcmEncrypt(
  key: Uint8Array,
  plaintext: Uint8Array,
  aad?: Uint8Array,
): { nonce: Uint8Array; ciphertext: Uint8Array } {
  const nonce = randomBytes(12);
  const cipher = aad && aad.length ? gcm(key, nonce, aad) : gcm(key, nonce);
  return { nonce, ciphertext: cipher.encrypt(plaintext) };
}

export function aesGcmDecrypt(
  key: Uint8Array,
  nonce: Uint8Array,
  ciphertext: Uint8Array,
  aad?: Uint8Array,
): Uint8Array {
  const cipher = aad && aad.length ? gcm(key, nonce, aad) : gcm(key, nonce);
  return cipher.decrypt(ciphertext);
}

export function buildConversationAAD(params: {
  senderId: string;
  receiverId: string;
  roomId: string;
  senderDeviceId: string;
  recipientDeviceId: string;
}): Uint8Array {
  return utf8ToBytes(
    `v${PROTOCOL_VERSION}|${params.senderId}|${params.receiverId}|${params.roomId}|${params.senderDeviceId}|${params.recipientDeviceId}`,
  );
}

/** 60-digit symmetric safety number matching backend/services/e2eeProtocol.js */
export function computeSafetyNumber(
  userIdA: string,
  identityPubAB64: string,
  userIdB: string,
  identityPubBB64: string,
): string {
  const pair = [
    `${String(userIdA)}:${identityPubAB64}`,
    `${String(userIdB)}:${identityPubBB64}`,
  ].sort();
  const joined = utf8ToBytes(pair.join('|'));
  let digest = sha256(joined);
  for (let i = 0; i < 64; i += 1) {
    digest = sha256(concatBytes(digest, joined));
  }
  const digits: string[] = [];
  for (let i = 0; i < 12; i += 1) {
    const val = ((digest[i] << 8) | digest[(i + 12) % digest.length]) % 100000;
    digits.push(String(val).padStart(5, '0'));
  }
  return digits.join(' ');
}
