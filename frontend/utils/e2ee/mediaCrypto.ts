/**
 * Client-side AES-256-GCM + SHA-256 encrypted attachment helper.
 * Encrypts images, videos, voice notes, and documents BEFORE uploading.
 * The server only ever stores opaque encrypted ciphertext bytes.
 */
import * as FileSystem from 'expo-file-system/legacy';
import { getApiBase, UPLOAD_FETCH_TIMEOUT_MS, fetchWithTimeout } from '../api';
import {
  aesGcmDecrypt,
  aesGcmEncrypt,
  base64ToBytes,
  bytesToBase64,
  equalBytes,
  hkdfSha256,
  randomBytes,
  sha256Bytes,
  utf8ToBytes,
} from './cryptoPrimitives';

const INFO_MEDIA = utf8ToBytes('Luvstor-Media-v1');

export type EncryptedMediaDescriptor = {
  mediaKey: string;
  nonce: string;
  sha256: string;
  fileName?: string;
  mimeType?: string;
  size?: number;
};

export function encryptMediaBytes(plainBytes: Uint8Array): {
  ciphertext: Uint8Array;
  descriptor: EncryptedMediaDescriptor;
} {
  const mediaKey = randomBytes(32);
  const encKey = hkdfSha256(mediaKey, new Uint8Array(32), INFO_MEDIA, 32);
  const { nonce, ciphertext } = aesGcmEncrypt(encKey, plainBytes);
  const digest = sha256Bytes(ciphertext);
  return {
    ciphertext,
    descriptor: {
      mediaKey: bytesToBase64(mediaKey),
      nonce: bytesToBase64(nonce),
      sha256: bytesToBase64(digest),
      size: plainBytes.length,
    },
  };
}

export function decryptMediaBytes(
  ciphertext: Uint8Array,
  descriptor: EncryptedMediaDescriptor,
): Uint8Array {
  if (descriptor.sha256) {
    const actual = sha256Bytes(ciphertext);
    const expected = base64ToBytes(descriptor.sha256);
    if (!equalBytes(actual, expected)) {
      throw new Error('E2EE_MEDIA_INTEGRITY_FAILED');
    }
  }
  const encKey = hkdfSha256(base64ToBytes(descriptor.mediaKey), new Uint8Array(32), INFO_MEDIA, 32);
  return aesGcmDecrypt(encKey, base64ToBytes(descriptor.nonce), ciphertext);
}

/**
 * Reads a local file URI, encrypts its bytes with AES-256-GCM, and uploads
 * the opaque ciphertext to `/api/upload/encrypted-bin`.
 */
export async function uploadEncryptedAttachment(
  localUri: string,
  token: string,
  meta: { fileName?: string; mimeType?: string },
): Promise<{ url: string; descriptor: EncryptedMediaDescriptor }> {
  const rawB64 = await FileSystem.readAsStringAsync(localUri, {
    encoding: FileSystem.EncodingType.Base64,
  });
  const plainBytes = base64ToBytes(rawB64);
  const { ciphertext, descriptor } = encryptMediaBytes(plainBytes);

  const encTmp = `${FileSystem.cacheDirectory || ''}e2ee_up_${Date.now()}_${Math.random().toString(36).slice(2)}.bin`;
  await FileSystem.writeAsStringAsync(encTmp, bytesToBase64(ciphertext), {
    encoding: FileSystem.EncodingType.Base64,
  });

  try {
    const res = await FileSystem.uploadAsync(`${getApiBase()}/api/upload/encrypted-bin`, encTmp, {
      httpMethod: 'POST',
      uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/octet-stream',
        'X-Media-Scope': 'chat',
        'X-Original-Name': encodeURIComponent(meta.fileName || 'encrypted.bin'),
      },
    });
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`Encrypted upload failed (${res.status})`);
    }
    const json = JSON.parse(res.body || '{}') as { url?: string };
    if (!json.url) throw new Error('Encrypted upload returned no URL');
    return {
      url: json.url,
      descriptor: {
        ...descriptor,
        fileName: meta.fileName,
        mimeType: meta.mimeType,
        size: plainBytes.length,
      },
    };
  } finally {
    void FileSystem.deleteAsync(encTmp, { idempotent: true }).catch(() => {});
  }
}

/**
 * Downloads encrypted bytes from a signed `/api/media/:id` URL, verifies SHA-256,
 * decrypts with AES-256-GCM, and saves to a local cache URI for preview/playback.
 */
export async function downloadAndDecryptAttachment(
  url: string,
  descriptor: EncryptedMediaDescriptor,
  ext = 'bin',
): Promise<string> {
  const safeName = `e2ee_dec_${descriptor.sha256.replace(/[^A-Za-z0-9]/g, '').slice(0, 24)}.${ext}`;
  const targetUri = `${FileSystem.cacheDirectory || ''}${safeName}`;
  const info = await FileSystem.getInfoAsync(targetUri).catch(() => ({ exists: false }));
  if (info.exists) return targetUri;

  const res = await fetchWithTimeout(url, { method: 'GET' }, UPLOAD_FETCH_TIMEOUT_MS);
  if (!res.ok) throw new Error(`Failed to fetch encrypted media (${res.status})`);
  const arrBuf = await res.arrayBuffer();
  const cipherBytes = new Uint8Array(arrBuf);
  const plainBytes = decryptMediaBytes(cipherBytes, descriptor);
  await FileSystem.writeAsStringAsync(targetUri, bytesToBase64(plainBytes), {
    encoding: FileSystem.EncodingType.Base64,
  });
  return targetUri;
}
