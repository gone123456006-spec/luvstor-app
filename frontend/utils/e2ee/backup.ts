/**
 * User-controlled encrypted E2EE key & session backups.
 * Encrypted client-side with PBKDF2-SHA256 + AES-256-GCM before upload.
 */
import { apiRequest } from '../api';
import {
  aesGcmDecrypt,
  aesGcmEncrypt,
  base64ToBytes,
  bytesToBase64,
  bytesToUtf8,
  pbkdf2Sha256,
  randomBytes,
  utf8ToBytes,
} from './cryptoPrimitives';
import {
  loadAllEncryptedSessions,
  loadDeviceIdentityRecord,
  restoreAllEncryptedSessions,
  saveDeviceIdentityRecord,
} from './keyStore';

const BACKUP_ITERATIONS = 100_000;

export type EncryptedBackupBlob = {
  version: number;
  kdf: { algorithm: string; iterations: number; salt: string };
  cipher: { algorithm: string; nonce: string; ciphertext: string };
  updatedAt?: string;
};

export async function createEncryptedKeyBackup(
  userId: string,
  token: string,
  passphrase: string,
): Promise<{ ok: boolean; updatedAt?: string }> {
  const clean = String(passphrase || '');
  if (clean.length < 6) {
    throw new Error('Backup passphrase must be at least 6 characters.');
  }
  const identity = await loadDeviceIdentityRecord(userId);
  const sessions = await loadAllEncryptedSessions(userId);
  if (!identity) {
    throw new Error('Encryption keys are not initialized yet.');
  }

  const salt = randomBytes(16);
  const key = pbkdf2Sha256(clean, salt, BACKUP_ITERATIONS, 32);
  const { nonce, ciphertext } = aesGcmEncrypt(
    key,
    utf8ToBytes(JSON.stringify({ identity, sessions, exportedAt: Date.now() })),
  );

  const blob: EncryptedBackupBlob = {
    version: 1,
    kdf: {
      algorithm: 'PBKDF2-SHA256',
      iterations: BACKUP_ITERATIONS,
      salt: bytesToBase64(salt),
    },
    cipher: {
      algorithm: 'AES-256-GCM',
      nonce: bytesToBase64(nonce),
      ciphertext: bytesToBase64(ciphertext),
    },
  };

  return apiRequest('/api/e2ee/backup', token, {
    method: 'POST',
    body: JSON.stringify(blob),
  });
}

export async function restoreEncryptedKeyBackup(
  userId: string,
  token: string,
  passphrase: string,
): Promise<{ ok: boolean; restoredSessions: number }> {
  const clean = String(passphrase || '');
  if (clean.length < 6) {
    throw new Error('Enter your backup passphrase (at least 6 characters).');
  }
  const res = (await apiRequest('/api/e2ee/backup', token)) as {
    exists?: boolean;
    backup?: EncryptedBackupBlob | null;
  };
  if (!res?.exists || !res.backup) {
    throw new Error('No encrypted backup found for this account.');
  }

  const b = res.backup;
  const key = pbkdf2Sha256(clean, base64ToBytes(b.kdf.salt), b.kdf.iterations, 32);
  let parsed: { identity?: unknown; sessions?: Record<string, unknown> };
  try {
    const plain = aesGcmDecrypt(
      key,
      base64ToBytes(b.cipher.nonce),
      base64ToBytes(b.cipher.ciphertext),
    );
    parsed = JSON.parse(bytesToUtf8(plain));
  } catch {
    throw new Error('Wrong passphrase or corrupted backup.');
  }

  if (parsed.identity) {
    await saveDeviceIdentityRecord(userId, parsed.identity);
  }
  const sessions = parsed.sessions || {};
  await restoreAllEncryptedSessions(userId, sessions);
  return { ok: true, restoredSessions: Object.keys(sessions).length };
}
