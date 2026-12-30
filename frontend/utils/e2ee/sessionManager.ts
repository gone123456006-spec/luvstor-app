/**
 * High-level E2EE session orchestrator for Luvstor direct & group messaging.
 *  - Ensures device Identity + Signed PreKey + One-Time PreKeys are registered.
 *  - Manages per-(peerUserId, peerDeviceId) Double Ratchet sessions.
 *  - Encrypts direct messages for ALL active devices of the peer + caller's own devices.
 *  - Manages Group Sender Key creation, pairwise distribution, and decryption.
 *  - Computes verifiable 60-digit Safety Numbers.
 */
import { apiRequest } from '../api';
import { getOrCreateDeviceId } from '../device';
import { canonicalRoomId } from '../chatIsolation';
import {
  buildConversationAAD,
  computeSafetyNumber,
  PROTOCOL_VERSION,
  utf8ToBytes,
} from './cryptoPrimitives';
import {
  type DeviceIdentityBundle,
  generateExtraPreKeys,
  generateIdentityAndPreKeys,
  type PublicPreKeyBundle,
  toPublicRegistrationPayload,
  x3dhInitiate,
  x3dhRespond,
} from './x3dh';
import {
  initReceiverSession,
  initSenderSession,
  ratchetDecrypt,
  type RatchetEnvelope,
  ratchetEncrypt,
  type RatchetState,
} from './doubleRatchet';
import {
  createGroupSenderKey,
  exportSenderKeyDistribution,
  groupDecrypt,
  groupEncrypt,
  importSenderKeyDistribution,
  type SenderKeyDistribution,
  type SenderKeyEnvelope,
  type SenderKeyState,
} from './groupSenderKey';
import {
  clearUserE2EEStorage,
  loadDeviceIdentityRecord,
  loadEncryptedSession,
  saveDeviceIdentityRecord,
  saveEncryptedSession,
} from './keyStore';

export type EncryptedWireEnvelope = {
  recipientUserId: string;
  recipientDeviceId: string;
  protocolVersion: number;
  header: { dh: string; pn: number; n: number };
  ciphertext: string;
  nonce: string;
  x3dh?: {
    identityKeyPub: string;
    ephemeralKeyPub: string;
    signedPreKeyId: number;
    oneTimePreKeyId: number | null;
  };
};

let activeUserId: string | null = null;
let cachedIdentity: DeviceIdentityBundle | null = null;
let cachedDeviceId: string | null = null;
let readyPromise: Promise<boolean> | null = null;

async function getOrCreateIdentity(userId: string): Promise<DeviceIdentityBundle> {
  if (activeUserId === userId && cachedIdentity) return cachedIdentity;
  let id = await loadDeviceIdentityRecord<DeviceIdentityBundle>(userId);
  if (!id?.identityDh?.priv || !id?.identitySign?.priv || !id?.signedPreKey?.priv) {
    id = generateIdentityAndPreKeys(20);
    await saveDeviceIdentityRecord(userId, id);
  }
  activeUserId = userId;
  cachedIdentity = id;
  return id;
}

export async function getCurrentDeviceId(): Promise<string> {
  if (cachedDeviceId) return cachedDeviceId;
  const resolved = await getOrCreateDeviceId();
  cachedDeviceId = resolved;
  return resolved;
}

/**
 * Bootstraps E2EE keys for the authenticated user on this device.
 * Registers public bundle with `/api/e2ee/keys/register` and replenishes OPKs when low.
 */
export async function ensureE2EEReady(userId: string, token: string): Promise<boolean> {
  if (!userId || !token) return false;
  if (readyPromise && activeUserId === userId) return readyPromise;
  readyPromise = (async () => {
    try {
      const identity = await getOrCreateIdentity(userId);
      const deviceId = await getCurrentDeviceId();
      await apiRequest('/api/e2ee/keys/register', token, {
        method: 'POST',
        body: JSON.stringify(toPublicRegistrationPayload(identity, deviceId)),
      });
      const status = (await apiRequest('/api/e2ee/keys/status', token)) as {
        devices?: { deviceId: string; oneTimePreKeyCount: number }[];
      };
      const mine = status?.devices?.find((d) => d.deviceId === deviceId);
      if (mine && mine.oneTimePreKeyCount < 8) {
        const extra = generateExtraPreKeys(identity.nextOpkId || 100, 20);
        identity.oneTimePreKeys = [...identity.oneTimePreKeys, ...extra];
        identity.nextOpkId = (identity.nextOpkId || 100) + extra.length;
        await saveDeviceIdentityRecord(userId, identity);
        await apiRequest('/api/e2ee/keys/prekeys', token, {
          method: 'POST',
          body: JSON.stringify({
            deviceId,
            oneTimePreKeys: extra.map((k) => ({ keyId: k.keyId, publicKey: k.pub })),
          }),
        });
      }
      return true;
    } catch {
      return false;
    } finally {
      readyPromise = null;
    }
  })();
  return readyPromise;
}

async function fetchPeerBundles(userId: string, token: string): Promise<PublicPreKeyBundle[]> {
  const res = (await apiRequest(`/api/e2ee/keys/bundle/${userId}`, token)) as {
    bundles?: PublicPreKeyBundle[];
  };
  return Array.isArray(res?.bundles) ? res.bundles : [];
}

function directSessionKey(peerUserId: string, peerDeviceId: string, direction: 'std' | 'self_out' | 'self_in' = 'std'): string {
  if (direction === 'self_out') return `dr_self_out:${peerDeviceId}`;
  if (direction === 'self_in') return `dr_self_in:${peerDeviceId}`;
  return `dr:${peerUserId}:${peerDeviceId}`;
}

async function encryptForDevice(params: {
  myUserId: string;
  myDeviceId: string;
  myIdentity: DeviceIdentityBundle;
  recipientUserId: string;
  recipientBundle: PublicPreKeyBundle;
  roomId: string;
  plaintext: string;
}): Promise<EncryptedWireEnvelope> {
  const {
    myUserId,
    myDeviceId,
    myIdentity,
    recipientUserId,
    recipientBundle,
    roomId,
    plaintext,
  } = params;
  // Use a separate outgoing ratchet slot for self-sync copies so encrypt/decrypt never collide
  const isSelfCopy = recipientUserId === myUserId;
  const sKey = directSessionKey(
    recipientUserId,
    recipientBundle.deviceId,
    isSelfCopy ? 'self_out' : 'std',
  );
  let state = await loadEncryptedSession<RatchetState>(myUserId, sKey);
  if (!state) {
    const { sharedSecret, x3dhHeader } = x3dhInitiate(myIdentity, recipientBundle);
    state = initSenderSession(sharedSecret, recipientBundle.signedPreKey.publicKey, x3dhHeader);
  }
  const aad = buildConversationAAD({
    senderId: myUserId,
    receiverId: recipientUserId,
    roomId,
    senderDeviceId: myDeviceId,
    recipientDeviceId: recipientBundle.deviceId,
  });
  const { nextState, envelope } = ratchetEncrypt(state, plaintext, aad);
  await saveEncryptedSession(myUserId, sKey, nextState);
  return {
    recipientUserId,
    recipientDeviceId: recipientBundle.deviceId,
    protocolVersion: PROTOCOL_VERSION,
    header: envelope.header,
    ciphertext: envelope.ciphertext,
    nonce: envelope.nonce,
    ...(envelope.x3dh ? { x3dh: envelope.x3dh } : {}),
  };
}

/**
 * Encrypts a 1:1 message payload (text + optional encrypted media descriptor)
 * for all active devices of the recipient AND a self-copy for sender's devices.
 * Returns `null` if recipient has not yet registered E2EE keys (allows graceful legacy send).
 */
export async function encryptDirectMessage(
  myUserId: string,
  peerUserId: string,
  plaintextJson: string,
  token: string,
): Promise<{
  isEncrypted: true;
  encryptionVersion: number;
  senderDeviceId: string;
  encryptedPayloads: EncryptedWireEnvelope[];
} | null> {
  try {
    const myIdentity = await getOrCreateIdentity(myUserId);
    const myDeviceId = await getCurrentDeviceId();
    const roomId = canonicalRoomId(myUserId, peerUserId);

    const peerBundles = await fetchPeerBundles(peerUserId, token);
    if (!peerBundles.length) return null;

    const envelopes: EncryptedWireEnvelope[] = [];
    for (const bundle of peerBundles) {
      const env = await encryptForDevice({
        myUserId,
        myDeviceId,
        myIdentity,
        recipientUserId: peerUserId,
        recipientBundle: bundle,
        roomId,
        plaintext: plaintextJson,
      });
      envelopes.push(env);
    }

    // Self-copy encrypted to sender's own active device(s) so history survives refresh
    const selfBundles = await fetchPeerBundles(myUserId, token).catch(() => []);
    for (const selfB of selfBundles) {
      try {
        const selfEnv = await encryptForDevice({
          myUserId,
          myDeviceId,
          myIdentity,
          recipientUserId: myUserId,
          recipientBundle: selfB,
          roomId,
          plaintext: plaintextJson,
        });
        envelopes.push(selfEnv);
      } catch {
        /* non-fatal */
      }
    }

    return {
      isEncrypted: true,
      encryptionVersion: PROTOCOL_VERSION,
      senderDeviceId: myDeviceId,
      encryptedPayloads: envelopes,
    };
  } catch (err) {
    console.warn('[E2EE] encryptDirectMessage fallback:', (err as Error)?.message || err);
    return null;
  }
}

/**
 * Decrypts a received or self-copy direct message envelope using this device's
 * Double Ratchet session (initializing via X3DH responder on first message).
 */
export async function decryptDirectMessage(
  myUserId: string,
  msg: {
    _id?: string;
    senderId?: string;
    receiverId?: string;
    roomId?: string;
    senderDeviceId?: string | null;
    isEncrypted?: boolean;
    encryptedPayloads?: EncryptedWireEnvelope[];
  },
): Promise<string | null> {
  if (!msg?.isEncrypted || !Array.isArray(msg.encryptedPayloads) || !msg.encryptedPayloads.length) {
    return null;
  }
  const myDeviceId = await getCurrentDeviceId();
  const myIdentity = await getOrCreateIdentity(myUserId);
  const senderId = String(msg.senderId || '').trim();
  const receiverId = String(msg.receiverId || '').trim();
  const roomId = msg.roomId || (senderId && receiverId ? canonicalRoomId(senderId, receiverId) : '');
  const senderDeviceId = String(msg.senderDeviceId || '').trim();

  // Pick envelope targeting this exact device (or fallback to any envelope addressed to myUserId)
  const target =
    msg.encryptedPayloads.find(
      (p) => p.recipientUserId === myUserId && p.recipientDeviceId === myDeviceId,
    ) || msg.encryptedPayloads.find((p) => p.recipientUserId === myUserId);
  if (!target) return null;

  // Check cached decrypted plaintext for this message ID (history re-reads must never re-consume ratchet keys)
  if (msg._id) {
    const cachedPt = await loadEncryptedSession<{ plaintext: string }>(myUserId, `pt:${msg._id}`);
    if (cachedPt?.plaintext != null) return cachedPt.plaintext;
  }

  const isSelfCopy = senderId === myUserId;
  const sKey = directSessionKey(
    senderId,
    senderDeviceId || target.recipientDeviceId,
    isSelfCopy ? 'self_in' : 'std',
  );
  let state = await loadEncryptedSession<RatchetState>(myUserId, sKey);

  if (!state && target.x3dh) {
    const { sharedSecret, usedOpkId } = x3dhRespond(myIdentity, target.x3dh);
    if (usedOpkId != null) {
      myIdentity.oneTimePreKeys = myIdentity.oneTimePreKeys.filter((k) => k.keyId !== usedOpkId);
      await saveDeviceIdentityRecord(myUserId, myIdentity);
    }
    state = initReceiverSession(
      sharedSecret,
      myIdentity.signedPreKey.priv,
      myIdentity.signedPreKey.pub,
    );
  }
  if (!state) return null;

  const aad = buildConversationAAD({
    senderId,
    receiverId,
    roomId,
    senderDeviceId,
    recipientDeviceId: target.recipientDeviceId,
  });

  const env: RatchetEnvelope = {
    header: target.header,
    nonce: target.nonce,
    ciphertext: target.ciphertext,
    x3dh: target.x3dh,
  };
  const { nextState, plaintext } = ratchetDecrypt(state, env, aad);
  await saveEncryptedSession(myUserId, sKey, nextState);
  if (msg._id) {
    await saveEncryptedSession(myUserId, `pt:${msg._id}`, { plaintext });
  }
  return plaintext;
}

/** Cache plaintext locally after sending so sender sees own message instantly after reload. */
export async function cacheSentPlaintext(
  myUserId: string,
  messageId: string,
  plaintext: string,
): Promise<void> {
  if (!myUserId || !messageId) return;
  await saveEncryptedSession(myUserId, `pt:${messageId}`, { plaintext }).catch(() => {});
}

// ── Group Sender Keys ────────────────────────────────────────────────────

export async function ensureAndEncryptGroupMessage(
  myUserId: string,
  groupId: string,
  memberUserIds: string[],
  plaintext: string,
  token: string,
  senderKeyVersion = 1,
): Promise<{
  isEncrypted: true;
  encryptionVersion: number;
  senderKeyEnvelope: SenderKeyEnvelope;
} | null> {
  try {
    const myIdentity = await getOrCreateIdentity(myUserId);
    const myDeviceId = await getCurrentDeviceId();
    const myKeySlot = `sk_out:${groupId}:v${senderKeyVersion}`;
    let sk = await loadEncryptedSession<SenderKeyState>(myUserId, myKeySlot);

    if (!sk) {
      sk = createGroupSenderKey();
      await saveEncryptedSession(myUserId, myKeySlot, sk);
      const dist = exportSenderKeyDistribution(sk);
      const distJson = JSON.stringify({ groupId, version: senderKeyVersion, ...dist });
      const roomId = `group:${groupId}`;
      const envelopes: (EncryptedWireEnvelope & { senderKeyId: string })[] = [];

      for (const memberId of memberUserIds) {
        if (!memberId) continue;
        const bundles = await fetchPeerBundles(memberId, token).catch(() => []);
        for (const b of bundles) {
          const env = await encryptForDevice({
            myUserId,
            myDeviceId,
            myIdentity,
            recipientUserId: memberId,
            recipientBundle: b,
            roomId,
            plaintext: distJson,
          });
          envelopes.push({ ...env, senderKeyId: sk.senderKeyId });
        }
      }
      if (envelopes.length) {
        await apiRequest(`/api/groups/${groupId}/sender-key`, token, {
          method: 'POST',
          body: JSON.stringify({ envelopes }),
        });
      }
    }

    const aad = utf8ToBytes(`grp|${groupId}|${myUserId}`);
    const { nextState, envelope } = groupEncrypt(sk, plaintext, aad);
    await saveEncryptedSession(myUserId, myKeySlot, nextState);
    return { isEncrypted: true, encryptionVersion: PROTOCOL_VERSION, senderKeyEnvelope: envelope };
  } catch (err) {
    console.warn('[E2EE] group encrypt fallback:', (err as Error)?.message || err);
    return null;
  }
}

export async function ingestSenderKeyEnvelope(
  myUserId: string,
  env: {
    groupId: string;
    senderUserId: string;
    senderDeviceId?: string;
    recipientUserId: string;
    recipientDeviceId: string;
    header: { dh: string; pn: number; n: number };
    ciphertext: string;
    nonce: string;
    x3dh?: {
      identityKeyPub: string;
      ephemeralKeyPub: string;
      signedPreKeyId: number;
      oneTimePreKeyId: number | null;
    };
  },
): Promise<boolean> {
  try {
    const pt = await decryptDirectMessage(myUserId, {
      senderId: env.senderUserId,
      receiverId: env.recipientUserId,
      roomId: `group:${env.groupId}`,
      senderDeviceId: env.senderDeviceId || null,
      isEncrypted: true,
      encryptedPayloads: [
        {
          recipientUserId: env.recipientUserId,
          recipientDeviceId: env.recipientDeviceId,
          protocolVersion: PROTOCOL_VERSION,
          header: env.header,
          ciphertext: env.ciphertext,
          nonce: env.nonce,
          x3dh: env.x3dh,
        },
      ],
    });
    if (!pt) return false;
    const dist = JSON.parse(pt) as SenderKeyDistribution & { groupId?: string };
    const slot = `sk_in:${env.groupId}:${env.senderUserId}:${dist.senderKeyId}`;
    await saveEncryptedSession(myUserId, slot, importSenderKeyDistribution(dist));
    return true;
  } catch {
    return false;
  }
}

export async function decryptGroupMessage(
  myUserId: string,
  groupId: string,
  msg: { _id?: string; senderId?: string; isEncrypted?: boolean; senderKeyEnvelope?: SenderKeyEnvelope },
): Promise<string | null> {
  if (!msg?.isEncrypted || !msg.senderKeyEnvelope) return null;
  if (msg._id) {
    const cached = await loadEncryptedSession<{ plaintext: string }>(myUserId, `gpt:${msg._id}`);
    if (cached?.plaintext != null) return cached.plaintext;
  }
  const slot = `sk_in:${groupId}:${msg.senderId}:${msg.senderKeyEnvelope.senderKeyId}`;
  const state = await loadEncryptedSession<SenderKeyState>(myUserId, slot);
  if (!state) return null;
  const aad = utf8ToBytes(`grp|${groupId}|${msg.senderId}`);
  const { nextState, plaintext } = groupDecrypt(state, msg.senderKeyEnvelope, aad);
  await saveEncryptedSession(myUserId, slot, nextState);
  if (msg._id) {
    await saveEncryptedSession(myUserId, `gpt:${msg._id}`, { plaintext });
  }
  return plaintext;
}

export async function getSafetyNumberForPeer(
  myUserId: string,
  peerUserId: string,
  token: string,
): Promise<string | null> {
  try {
    const myIdentity = await getOrCreateIdentity(myUserId);
    const peerBundles = await fetchPeerBundles(peerUserId, token);
    if (!peerBundles.length) return null;
    return computeSafetyNumber(
      myUserId,
      myIdentity.identityDh.pub,
      peerUserId,
      peerBundles[0].identityKeyPub,
    );
  } catch {
    return null;
  }
}

/**
 * Decrypts a direct message envelope and parses JSON `{ text, mediaDescriptor }`.
 * Returns `null` if unavailable or decryption fails.
 */
export async function decryptPayloadText(
  myUserId: string,
  msg: {
    _id?: string;
    senderId?: string;
    receiverId?: string;
    roomId?: string;
    senderDeviceId?: string | null;
    isEncrypted?: boolean;
    encryptedPayloads?: EncryptedWireEnvelope[];
  },
): Promise<{ text: string; mediaDescriptor?: Record<string, any> | null } | null> {
  try {
    const pt = await decryptDirectMessage(myUserId, msg);
    if (pt == null) return null;
    try {
      const parsed = JSON.parse(pt);
      if (parsed && typeof parsed === 'object') {
        return {
          text: typeof parsed.text === 'string' ? parsed.text : '',
          mediaDescriptor: parsed.mediaDescriptor && typeof parsed.mediaDescriptor === 'object'
            ? parsed.mediaDescriptor
            : null,
        };
      }
    } catch {
      /* raw plaintext string */
    }
    return { text: pt, mediaDescriptor: null };
  } catch {
    return null;
  }
}

/**
 * Revokes a device's E2EE prekey bundle on the backend so it stops receiving new envelopes.
 */
export async function revokeDeviceKeys(
  token: string,
  opts: { deviceId?: string; allOthers?: boolean } = {},
): Promise<{ ok: boolean; revokedCount: number; revokedDeviceIds: string[] }> {
  return apiRequest('/api/e2ee/keys/revoke', token, {
    method: 'POST',
    body: JSON.stringify(opts),
  });
}

export async function clearE2EESessionsOnLogout(userId: string): Promise<void> {
  if (!userId) return;
  if (activeUserId === userId) {
    cachedIdentity = null;
    activeUserId = null;
  }
  await clearUserE2EEStorage(userId);
}
