/**
 * Hardware-backed device key & encrypted session store.
 *  - Private identity keys & local storage wrapping key live in expo-secure-store.
 *  - Ratchet sessions & thread cache blobs stored in AsyncStorage are ALWAYS
 *    AES-256-GCM encrypted using the SecureStore wrapping key — never plaintext.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { runWhenIdle } from '../idle';
import {
  aesGcmDecrypt,
  aesGcmEncrypt,
  base64ToBytes,
  bytesToBase64,
  bytesToUtf8,
  randomBytes,
  utf8ToBytes,
} from './cryptoPrimitives';

const SECURE_OPTS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

const WRAP_KEY_NAME = 'luvstor_e2ee_wrap_key_v1';
let wrapKeyMem: Uint8Array | null = null;
let wrapKeyPromise: Promise<Uint8Array> | null = null;
const SESSION_MEM_MAX = 600;
const sessionMemCache = new Map<string, unknown>();

function setSessionMem(key: string, value: unknown): void {
  if (sessionMemCache.has(key)) sessionMemCache.delete(key);
  if (sessionMemCache.size >= SESSION_MEM_MAX) {
    const oldest = sessionMemCache.keys().next().value;
    if (oldest !== undefined) sessionMemCache.delete(oldest);
  }
  sessionMemCache.set(key, value);
}

function sanitizeKey(raw: string): string {
  return String(raw || '').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 96);
}

/** Returns a stable 32-byte AES-256 wrapping key stored in SecureStore. */
export async function getLocalWrappingKey(): Promise<Uint8Array> {
  if (wrapKeyMem && wrapKeyMem.length === 32) return wrapKeyMem;
  if (wrapKeyPromise) return wrapKeyPromise;
  wrapKeyPromise = (async () => {
    try {
      const existing = await SecureStore.getItemAsync(WRAP_KEY_NAME, SECURE_OPTS);
      if (existing) {
        const bytes = base64ToBytes(existing);
        if (bytes.length === 32) {
          wrapKeyMem = bytes;
          return bytes;
        }
      }
    } catch {
      /* fallback below */
    }
    const fresh = randomBytes(32);
    try {
      await SecureStore.setItemAsync(WRAP_KEY_NAME, bytesToBase64(fresh), SECURE_OPTS);
    } catch {
      /* web / simulator fallback */
    }
    wrapKeyMem = fresh;
    return fresh;
  })().finally(() => {
    wrapKeyPromise = null;
  });
  return wrapKeyPromise;
}

export async function sealJsonForStorage(value: unknown): Promise<string> {
  const key = await getLocalWrappingKey();
  const { nonce, ciphertext } = aesGcmEncrypt(key, utf8ToBytes(JSON.stringify(value)));
  return JSON.stringify({
    v: 1,
    n: bytesToBase64(nonce),
    c: bytesToBase64(ciphertext),
  });
}

export async function unsealJsonFromStorage<T>(raw: string | null): Promise<T | null> {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { v?: number; n?: string; c?: string };
    if (parsed?.v !== 1 || !parsed.n || !parsed.c) return null;
    const key = await getLocalWrappingKey();
    const plain = aesGcmDecrypt(key, base64ToBytes(parsed.n), base64ToBytes(parsed.c));
    return JSON.parse(bytesToUtf8(plain)) as T;
  } catch {
    return null;
  }
}

export async function loadDeviceIdentityRecord<T>(userId: string): Promise<T | null> {
  const id = sanitizeKey(userId);
  const k = `luvstor_e2ee_id_${id}`;
  // Read the full AES-GCM wrapped AsyncStorage copy first so replenished OPKs
  // (which exceed SecureStore's 1.8KB threshold) are never shadowed by a stale snapshot.
  const encCopy = await AsyncStorage.getItem(`e2ee_id_enc:${id}`).catch(() => null);
  const unsealed = await unsealJsonFromStorage<T>(encCopy);
  if (unsealed !== null) return unsealed;
  try {
    const raw = await SecureStore.getItemAsync(k, SECURE_OPTS);
    if (raw) return JSON.parse(raw) as T;
  } catch {
    /* ignore SecureStore read error */
  }
  return null;
}

export async function saveDeviceIdentityRecord(userId: string, record: unknown): Promise<void> {
  const id = sanitizeKey(userId);
  const k = `luvstor_e2ee_id_${id}`;
  const sealed = await sealJsonForStorage(record);
  await AsyncStorage.setItem(`e2ee_id_enc:${id}`, sealed);
  try {
    const raw = JSON.stringify(record);
    if (raw.length < 1800) {
      await SecureStore.setItemAsync(k, raw, SECURE_OPTS);
    } else {
      // Remove any smaller legacy snapshot so SecureStore never holds stale OPKs.
      await SecureStore.deleteItemAsync(k, SECURE_OPTS);
    }
  } catch {
    /* encrypted AsyncStorage copy holds full prekey set */
  }
}

export async function loadEncryptedSession<T>(userId: string, sessionKey: string): Promise<T | null> {
  const k = `e2ee_sess:${sanitizeKey(userId)}:${sanitizeKey(sessionKey)}`;
  if (sessionMemCache.has(k)) {
    return sessionMemCache.get(k) as T;
  }
  const raw = await AsyncStorage.getItem(k).catch(() => null);
  const decoded = await unsealJsonFromStorage<T>(raw);
  if (decoded !== null) {
    setSessionMem(k, decoded);
  }
  return decoded;
}

export async function saveEncryptedSession(userId: string, sessionKey: string, session: unknown): Promise<void> {
  const k = `e2ee_sess:${sanitizeKey(userId)}:${sanitizeKey(sessionKey)}`;
  setSessionMem(k, session);
  const isPlaintextCache = sessionKey.startsWith('pt:') || sessionKey.startsWith('gpt:');
  if (isPlaintextCache) {
    // Defer pure-JS AES-GCM encryption of decrypted plaintext cache until JS thread is idle
    runWhenIdle(() => {
      void sealJsonForStorage(session)
        .then((sealed) => AsyncStorage.setItem(k, sealed))
        .catch(() => {});
    });
    return;
  }
  const sealed = await sealJsonForStorage(session);
  await AsyncStorage.setItem(k, sealed);
}

export async function loadAllEncryptedSessions(userId: string): Promise<Record<string, unknown>> {
  const prefix = `e2ee_sess:${sanitizeKey(userId)}:`;
  const keys = await AsyncStorage.getAllKeys().catch(() => [] as string[]);
  const matched = keys.filter((k) => k.startsWith(prefix));
  if (!matched.length) return {};
  const pairs = await AsyncStorage.multiGet(matched);
  const out: Record<string, unknown> = {};
  for (const [k, v] of pairs) {
    const decoded = await unsealJsonFromStorage<unknown>(v);
    if (decoded !== null) out[k.slice(prefix.length)] = decoded;
  }
  return out;
}

export async function restoreAllEncryptedSessions(
  userId: string,
  sessions: Record<string, unknown>,
): Promise<void> {
  for (const [sessionKey, value] of Object.entries(sessions || {})) {
    await saveEncryptedSession(userId, sessionKey, value);
  }
}

export async function deleteEncryptedSession(userId: string, sessionKey: string): Promise<void> {
  const k = `e2ee_sess:${sanitizeKey(userId)}:${sanitizeKey(sessionKey)}`;
  sessionMemCache.delete(k);
  await AsyncStorage.removeItem(k).catch(() => {});
}

export async function deletePeerRatchetSessions(
  userId: string,
  peerUserId: string,
  peerDeviceId?: string | null,
): Promise<void> {
  const uid = sanitizeKey(userId);
  const pid = sanitizeKey(peerUserId);
  const prefix = peerDeviceId
    ? `e2ee_sess:${uid}:${sanitizeKey(`dr:${peerUserId}:${peerDeviceId}`)}`
    : `e2ee_sess:${uid}:${sanitizeKey(`dr:${peerUserId}:`)}`;
  for (const k of Array.from(sessionMemCache.keys())) {
    if (k === prefix || (!peerDeviceId && k.startsWith(prefix))) {
      sessionMemCache.delete(k);
    }
  }
  const allKeys = await AsyncStorage.getAllKeys().catch(() => [] as string[]);
  const doomed = allKeys.filter(
    (k) =>
      k === prefix ||
      (!peerDeviceId && k.startsWith(prefix)) ||
      (k.startsWith(`e2ee_sess:${uid}:dr_${pid}_`) && !peerDeviceId),
  );
  if (doomed.length) {
    await AsyncStorage.multiRemove(doomed).catch(() => {});
  }
}

export async function clearUserE2EEStorage(userId: string): Promise<void> {
  const id = sanitizeKey(userId);
  const sessPrefix = `e2ee_sess:${id}:`;
  for (const k of Array.from(sessionMemCache.keys())) {
    if (k.startsWith(sessPrefix)) sessionMemCache.delete(k);
  }
  try {
    await SecureStore.deleteItemAsync(`luvstor_e2ee_id_${id}`, SECURE_OPTS);
  } catch {
    /* ignore */
  }
  const keys = await AsyncStorage.getAllKeys().catch(() => [] as string[]);
  const doomed = keys.filter(
    (k) => k === `e2ee_id_enc:${id}` || k.startsWith(sessPrefix),
  );
  if (doomed.length) await AsyncStorage.multiRemove(doomed).catch(() => {});
}
