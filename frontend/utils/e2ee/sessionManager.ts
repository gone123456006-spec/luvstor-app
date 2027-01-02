/**
 * High-level E2EE session orchestrator for Luvstor direct & group messaging.
 *  - Ensures device Identity + Signed PreKey + One-Time PreKeys are registered.
 *  - Manages per-(peerUserId, peerDeviceId) Double Ratchet sessions.
 *  - Encrypts direct messages for ALL active devices of the peer + caller's own devices.
 *  - Manages Group Sender Key creation, pairwise distribution, and decryption.
 *  - Computes verifiable 60-digit Safety Numbers.
 */
import { apiRequest } from '../api';
import { getAuthToken } from '../auth';
import { getOrCreateDeviceId, peekJwtDeviceId } from '../device';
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
  deletePeerRatchetSessions,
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

const identityCacheByUser = new Map<string, DeviceIdentityBundle>();
const identityPromiseByUser = new Map<string, Promise<DeviceIdentityBundle>>();
const readyPromiseByUser = new Map<string, Promise<boolean>>();
let cachedDeviceId: string | null = null;
const sessionLocks = new Map<string, Promise<unknown>>();

export function resetE2EEMemoryCache(): void {
  identityCacheByUser.clear();
  identityPromiseByUser.clear();
  readyPromiseByUser.clear();
  cachedDeviceId = null;
}

function withSessionLock<T>(lockKey: string, fn: () => Promise<T>): Promise<T> {
  const prev = sessionLocks.get(lockKey) ?? Promise.resolve();
  const run = prev.catch(() => undefined).then(fn);
  const tail = run.finally(() => {
    if (sessionLocks.get(lockKey) === tail) {
      sessionLocks.delete(lockKey);
    }
  });
  sessionLocks.set(lockKey, tail);
  return run;
}

async function getOrCreateIdentity(userId: string): Promise<DeviceIdentityBundle> {
  const existing = identityCacheByUser.get(userId);
  if (existing) return existing;
  const inflight = identityPromiseByUser.get(userId);
  if (inflight) return inflight;
  const promise = (async () => {
    let id = await loadDeviceIdentityRecord<DeviceIdentityBundle>(userId);
    if (!id?.identityDh?.priv || !id?.identitySign?.priv || !id?.signedPreKey?.priv) {
      id = generateIdentityAndPreKeys(20);
      await saveDeviceIdentityRecord(userId, id);
    }
    identityCacheByUser.set(userId, id);
    return id;
  })().finally(() => {
    identityPromiseByUser.delete(userId);
  });
  identityPromiseByUser.set(userId, promise);
  return promise;
}

type ValidX3dhHeader = NonNullable<EncryptedWireEnvelope['x3dh']>;

/**
 * Guards against legacy Mongoose empty subdocuments like
 * `{ identityKeyPub: "", ephemeralKeyPub: "", signedPreKeyId: null }`.
 */
function hasValidX3dh(x3dh: EncryptedWireEnvelope['x3dh'] | null | undefined): x3dh is ValidX3dhHeader {
  return (
    !!x3dh &&
    typeof x3dh.identityKeyPub === 'string' &&
    x3dh.identityKeyPub.length > 0 &&
    typeof x3dh.ephemeralKeyPub === 'string' &&
    x3dh.ephemeralKeyPub.length > 0 &&
    typeof x3dh.signedPreKeyId === 'number' &&
    Number.isFinite(x3dh.signedPreKeyId)
  );
}

export async function getCurrentDeviceId(token?: string | null): Promise<string> {
  const jwtDeviceId = peekJwtDeviceId(token);
  if (jwtDeviceId) {
    cachedDeviceId = jwtDeviceId;
    return jwtDeviceId;
  }
  if (cachedDeviceId) return cachedDeviceId;
  if (!token) {
    const storedToken = await getAuthToken().catch(() => null);
    const storedJwtDeviceId = peekJwtDeviceId(storedToken);
    if (storedJwtDeviceId) {
      cachedDeviceId = storedJwtDeviceId;
      return storedJwtDeviceId;
    }
  }
  const resolved = await getOrCreateDeviceId();
  cachedDeviceId = resolved;
  return resolved;
}

/**
 * Bootstraps E2EE keys for the authenticated user on this device.
 * Registers public bundle with `/api/e2ee/keys/register` and replenishes OPKs when low.
 */
export async function ensureE2EEReady(
  userId: string,
  token: string,
  opts?: { force?: boolean },
): Promise<boolean> {
  if (!userId || !token) return false;
  const inflight = readyPromiseByUser.get(userId);
  if (inflight && !opts?.force) return inflight;
  const promise = (async () => {
    try {
      const identity = await getOrCreateIdentity(userId);
      const deviceId = await getCurrentDeviceId(token);
      const regRes = (await apiRequest('/api/e2ee/keys/register', token, {
        method: 'POST',
        body: JSON.stringify(toPublicRegistrationPayload(identity, deviceId)),
      })) as { deviceId?: string } | null;
      const effectiveDeviceId =
        regRes?.deviceId && typeof regRes.deviceId === 'string'
          ? regRes.deviceId.trim()
          : deviceId;
      if (effectiveDeviceId) cachedDeviceId = effectiveDeviceId;

      const status = (await apiRequest('/api/e2ee/keys/status', token)) as {
        devices?: { deviceId: string; oneTimePreKeyCount: number }[];
      };
      const mine = status?.devices?.find((d) => d.deviceId === effectiveDeviceId);
      if (mine && mine.oneTimePreKeyCount < 8) {
        const extra = generateExtraPreKeys(identity.nextOpkId || (identity.registrationId || 1) * 1000 + 100, 20);
        identity.oneTimePreKeys = [...identity.oneTimePreKeys, ...extra];
        identity.nextOpkId =
          (identity.nextOpkId || (identity.registrationId || 1) * 1000 + 100) + extra.length;
        await saveDeviceIdentityRecord(userId, identity);
        await apiRequest('/api/e2ee/keys/prekeys', token, {
          method: 'POST',
          body: JSON.stringify({
            deviceId: effectiveDeviceId,
            oneTimePreKeys: extra.map((k) => ({ keyId: k.keyId, publicKey: k.pub })),
          }),
        });
      }
      return true;
    } catch {
      return false;
    } finally {
      readyPromiseByUser.delete(userId);
    }
  })();
  readyPromiseByUser.set(userId, promise);
  return promise;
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
  return withSessionLock(`${myUserId}:${sKey}`, async () => {
    let state = await loadEncryptedSession<RatchetState>(myUserId, sKey);
    const isStale =
      !!state &&
      ((state.peerIdentityKeyPub && state.peerIdentityKeyPub !== recipientBundle.identityKeyPub) ||
        (state.peerRegistrationId && state.peerRegistrationId !== recipientBundle.registrationId) ||
        (state.peerSignedPreKeyPub && state.peerSignedPreKeyPub !== recipientBundle.signedPreKey.publicKey));
    if (!state || isStale) {
      const { sharedSecret, x3dhHeader } = x3dhInitiate(myIdentity, recipientBundle);
      state = initSenderSession(sharedSecret, recipientBundle.signedPreKey.publicKey, x3dhHeader, {
        peerIdentityKeyPub: recipientBundle.identityKeyPub,
        peerRegistrationId: recipientBundle.registrationId,
        peerSignedPreKeyPub: recipientBundle.signedPreKey.publicKey,
        initX3dhEphemeralPub: x3dhHeader.ephemeralKeyPub,
      });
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
  });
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
  opts?: { clientMsgId?: string },
): Promise<{
  isEncrypted: true;
  encryptionVersion: number;
  senderDeviceId: string;
  encryptedPayloads: EncryptedWireEnvelope[];
} | null> {
  try {
    if (opts?.clientMsgId) {
      await saveEncryptedSession(myUserId, `ptc:${opts.clientMsgId}`, {
        plaintext: plaintextJson,
      }).catch(() => {});
    }
    const myIdentity = await getOrCreateIdentity(myUserId);
    const myDeviceId = await getCurrentDeviceId(token);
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

    // Self-copy encrypted to sender's own active device(s) so history survives refresh.
    // Always synthesize a local bundle for the current device if the server lacks it yet.
    const selfBundles = await fetchPeerBundles(myUserId, token).catch(() => []);
    const selfTargets: PublicPreKeyBundle[] = [...selfBundles];
    if (!selfTargets.some((b) => b.deviceId === myDeviceId)) {
      selfTargets.push({
        userId: myUserId,
        deviceId: myDeviceId,
        registrationId: myIdentity.registrationId,
        identityKeyPub: myIdentity.identityDh.pub,
        identitySignPub: myIdentity.identitySign.pub,
        signedPreKey: {
          keyId: myIdentity.signedPreKey.keyId,
          publicKey: myIdentity.signedPreKey.pub,
          signature: myIdentity.signedPreKey.signature,
        },
        oneTimePreKey: null,
      });
      void ensureE2EEReady(myUserId, token);
    }
    for (const selfB of selfTargets) {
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
    clientMsgId?: string | null;
    editedAt?: string | null;
    isEncrypted?: boolean;
    encryptedPayloads?: EncryptedWireEnvelope[];
  },
): Promise<string | null> {
  if (!msg?.isEncrypted) return null;
  const myUidStr = String(myUserId || '').trim();
  const ptCacheKey = msg._id
    ? msg.editedAt
      ? `pt:${msg._id}:e:${msg.editedAt}`
      : `pt:${msg._id}`
    : null;

  // Check cached decrypted plaintext first (even if encryptedPayloads is empty on legacy self rows)
  if (ptCacheKey) {
    const cachedPt = await loadEncryptedSession<{ plaintext: string }>(myUidStr, ptCacheKey);
    if (cachedPt?.plaintext != null) return cachedPt.plaintext;
  }
  if (!msg.editedAt && msg.clientMsgId) {
    const cachedByClient = await loadEncryptedSession<{ plaintext: string }>(
      myUidStr,
      `ptc:${msg.clientMsgId}`,
    );
    if (cachedByClient?.plaintext != null) {
      if (msg._id) {
        await saveEncryptedSession(myUidStr, `pt:${msg._id}`, {
          plaintext: cachedByClient.plaintext,
        }).catch(() => {});
      }
      return cachedByClient.plaintext;
    }
  }

  if (!Array.isArray(msg.encryptedPayloads) || !msg.encryptedPayloads.length) {
    return null;
  }

  const myDeviceId = await getCurrentDeviceId();
  const myIdentity = await getOrCreateIdentity(myUidStr);
  const senderId = String(msg.senderId || '').trim();
  const receiverId = String(msg.receiverId || '').trim();
  const roomId = msg.roomId || (senderId && receiverId ? canonicalRoomId(senderId, receiverId) : '');
  const senderDeviceId = String(msg.senderDeviceId || '').trim();

  // Order candidate envelopes: exact device match first, then any other envelope for myUserId
  const exactMatch = msg.encryptedPayloads.filter(
    (p) =>
      String(p?.recipientUserId || '').trim() === myUidStr &&
      String(p?.recipientDeviceId || '').trim() === myDeviceId,
  );
  const otherMatches = msg.encryptedPayloads.filter(
    (p) =>
      String(p?.recipientUserId || '').trim() === myUidStr &&
      String(p?.recipientDeviceId || '').trim() !== myDeviceId,
  );
  const candidates = [...exactMatch, ...otherMatches];
  if (!candidates.length) return null;

  const isSelfCopy = senderId === myUidStr;

  for (const target of candidates) {
    const sKey = directSessionKey(
      senderId,
      senderDeviceId || target.recipientDeviceId,
      isSelfCopy ? 'self_in' : 'std',
    );
    const decryptedText = await withSessionLock(`${myUidStr}:${sKey}`, async () => {
      // Re-check cached plaintext INSIDE the lock so concurrent callers never double-ratchet
      if (ptCacheKey) {
        const cachedPt = await loadEncryptedSession<{ plaintext: string }>(myUidStr, ptCacheKey);
        if (cachedPt?.plaintext != null) return cachedPt.plaintext;
      }
      if (!msg.editedAt && msg.clientMsgId) {
        const cachedByClient = await loadEncryptedSession<{ plaintext: string }>(
          myUidStr,
          `ptc:${msg.clientMsgId}`,
        );
        if (cachedByClient?.plaintext != null) {
          if (msg._id) {
            await saveEncryptedSession(myUidStr, `pt:${msg._id}`, {
              plaintext: cachedByClient.plaintext,
            }).catch(() => {});
          }
          return cachedByClient.plaintext;
        }
      }

      const validX3dh = hasValidX3dh(target.x3dh) ? target.x3dh : undefined;
      const primaryReceiverId = String(target.recipientUserId || '').trim() || receiverId;
      const aadPrimary = buildConversationAAD({
        senderId,
        receiverId: primaryReceiverId,
        roomId,
        senderDeviceId,
        recipientDeviceId: target.recipientDeviceId,
      });
      const aadFallback =
        receiverId && receiverId !== primaryReceiverId
          ? buildConversationAAD({
              senderId,
              receiverId,
              roomId,
              senderDeviceId,
              recipientDeviceId: target.recipientDeviceId,
            })
          : null;

      const env: RatchetEnvelope = {
        header: target.header,
        nonce: target.nonce,
        ciphertext: target.ciphertext,
        x3dh: validX3dh,
      };

      const decryptWithAad = (st: RatchetState) => {
        try {
          return ratchetDecrypt(st, env, aadPrimary);
        } catch (err) {
          if (aadFallback) {
            return ratchetDecrypt(st, env, aadFallback);
          }
          throw err;
        }
      };

      const tryFreshX3dh = async (): Promise<{ nextState: RatchetState; plaintext: string } | null> => {
        if (!validX3dh) return null;
        try {
          const { sharedSecret, usedOpkId } = x3dhRespond(myIdentity, validX3dh);
          const freshState = initReceiverSession(
            sharedSecret,
            myIdentity.signedPreKey.priv,
            myIdentity.signedPreKey.pub,
            {
              peerIdentityKeyPub: validX3dh.identityKeyPub,
              initX3dhEphemeralPub: validX3dh.ephemeralKeyPub,
            },
          );
          const result = decryptWithAad(freshState);
          // Only consume the one-time prekey AFTER AES-GCM decryption succeeds
          if (usedOpkId != null) {
            myIdentity.oneTimePreKeys = myIdentity.oneTimePreKeys.filter((k) => k.keyId !== usedOpkId);
            await saveDeviceIdentityRecord(myUidStr, myIdentity);
          }
          return result;
        } catch {
          return null;
        }
      };

      const state = await loadEncryptedSession<RatchetState>(myUidStr, sKey);
      let decrypted: { nextState: RatchetState; plaintext: string } | null = null;

      if (
        state &&
        validX3dh &&
        state.peerIdentityKeyPub &&
        validX3dh.identityKeyPub !== state.peerIdentityKeyPub
      ) {
        // Sender reinstalled / rotated identity key — start fresh X3DH immediately
        decrypted = await tryFreshX3dh();
      } else if (state) {
        try {
          decrypted = decryptWithAad(state);
        } catch {
          // Recover seamlessly if message carries a valid X3DH init header (state/OPKs only mutate on GCM success)
          if (validX3dh) {
            decrypted = await tryFreshX3dh();
          }
        }
      } else if (validX3dh) {
        decrypted = await tryFreshX3dh();
      }

      if (!decrypted) return null;
      await saveEncryptedSession(myUidStr, sKey, decrypted.nextState);
      if (ptCacheKey) {
        await saveEncryptedSession(myUidStr, ptCacheKey, { plaintext: decrypted.plaintext });
        if (msg.editedAt && msg._id) {
          await saveEncryptedSession(myUidStr, `pt:${msg._id}`, { plaintext: decrypted.plaintext });
        }
      }
      return decrypted.plaintext;
    });

    if (decryptedText !== null) return decryptedText;
  }
  return null;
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

/** Pre-cache outgoing plaintext keyed by clientMsgId before server ack / socket echo arrives. */
export async function cacheSentPlaintextByClientMsgId(
  myUserId: string,
  clientMsgId: string,
  plaintext: string,
): Promise<void> {
  if (!myUserId || !clientMsgId) return;
  await saveEncryptedSession(myUserId, `ptc:${clientMsgId}`, { plaintext }).catch(() => {});
}

/** Cache outgoing group plaintext locally so sender sees own group messages after reload. */
export async function cacheSentGroupPlaintext(
  myUserId: string,
  messageId: string,
  plaintext: string,
): Promise<void> {
  if (!myUserId || !messageId) return;
  await saveEncryptedSession(myUserId, `gpt:${messageId}`, { plaintext }).catch(() => {});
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
      // Store own inbound sender key copy so sender can always decrypt own group messages
      await saveEncryptedSession(
        myUserId,
        `sk_in:${groupId}:${myUserId}:${sk.senderKeyId}`,
        importSenderKeyDistribution(dist),
      );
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
    clientMsgId?: string | null;
    editedAt?: string | null;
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

export async function resetPeerRatchetSession(
  myUserId: string,
  peerUserId: string,
  peerDeviceId?: string | null,
): Promise<void> {
  if (!myUserId || !peerUserId) return;
  const lockKey = peerDeviceId
    ? `${myUserId}:${directSessionKey(peerUserId, peerDeviceId, 'std')}`
    : `${myUserId}:reset:${peerUserId}`;
  await withSessionLock(lockKey, async () => {
    await deletePeerRatchetSessions(myUserId, peerUserId, peerDeviceId);
  });
}

export async function clearE2EESessionsOnLogout(userId: string): Promise<void> {
  if (!userId) return;
  identityCacheByUser.delete(userId);
  identityPromiseByUser.delete(userId);
  readyPromiseByUser.delete(userId);
  cachedDeviceId = null;
  await clearUserE2EEStorage(userId);
}
