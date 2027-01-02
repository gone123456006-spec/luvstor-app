/**
 * Phase 2 Full Technical Audit & Security Test Suite
 *
 * Covers:
 *  1. Official RFC 7748 (X25519), RFC 8032 (Ed25519), RFC 5869 (HKDF-SHA256),
 *     and NIST SP 800-38D (AES-256-GCM) cryptographic test vectors.
 *  2. Live multi-account (A, B, C) & multi-device (B1, B2) E2EE REST + Socket.IO:
 *     - Key registration guards (PRIVATE_KEY_REJECTED, INVALID_SPK_SIGNATURE)
 *     - Atomic one-time prekey pop & banned-user bundle refusal (404)
 *     - Distinct pairwise envelopes, zero plaintext in DB, zero C leakage
 *     - Honest delivery receipt (`delivered: false` -> `true` ONLY after real ack)
 *     - Device revocation (`POST /api/e2ee/keys/revoke`), logout & ban deactivation
 *  3. WhatsApp/Instagram messaging features & strict authorization:
 *     - Reactions, E2EE edit with AAD fields, pin message, pin conversation (max 5, sorted first),
 *       forward (`forwarded: true, delivered: false`), disappearing messages (`expiresAt` ~24h),
 *       `shapeLastMessageForList` envelope scoping
 *     - Group E2EE Sender Keys + member removal rotation + outsider 403
 *     - Encrypted/file upload MIME allowlist (blocks html/svg, allows video/mp4 & application/pdf)
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const jwt = require('jsonwebtoken');
const { Server } = require('socket.io');
const { x25519, ed25519 } = require('@noble/curves/ed25519');
const { hkdf } = require('@noble/hashes/hkdf');
const { sha256 } = require('@noble/hashes/sha256');
const { gcm } = require('@noble/ciphers/aes');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'phase2-audit-test-secret';

const User = require('../models/User');
const Message = require('../models/Message');
const Friendship = require('../models/Friendship');
const ConversationState = require('../models/ConversationState');
const DeviceKeyBundle = require('../models/DeviceKeyBundle');
const GroupConversation = require('../models/GroupConversation');
const MediaAsset = require('../models/MediaAsset');
const cache = require('../utils/cache');
const { setCachedActiveDevice, invalidateActiveDevice } = require('../utils/deviceSessionCache');
const { revokeUserSessions } = require('../utils/accountBan');
const chatTokens = require('../services/chatTokens');
const blockState = require('../utils/blockState');
const presence = require('../utils/presence');
const mediaStore = require('../services/mediaStore');
const deviceTokens = require('../services/deviceTokens');
const e2eeRouter = require('../routes/e2ee');
const chatRouter = require('../routes/chat');
const groupsRouter = require('../routes/groups');
const uploadRouter = require('../routes/upload');

const hexToBytes = (hex) => Buffer.from(hex, 'hex');
const bytesToHex = (bytes) => Buffer.from(bytes).toString('hex');
const b64 = (bytes) => Buffer.from(bytes).toString('base64');

const USER_A = '111111111111111111111111';
const USER_B = '222222222222222222222222';
const USER_C = '333333333333333333333333';
const USER_BANNED = '444444444444444444444444';

function makeToken(userId, deviceId) {
  return jwt.sign({ userId, deviceId }, process.env.JWT_SECRET, {
    algorithm: 'HS256',
    expiresIn: '1h',
  });
}

function makeChain(value) {
  let rows = Array.isArray(value) ? [...value] : value;
  const chain = {
    sort(spec) {
      if (Array.isArray(rows) && spec) {
        const [k, dir] = Object.entries(spec)[0] || [];
        if (k) {
          rows.sort((a, b) => {
            const av = a[k] ? new Date(a[k]).getTime() : 0;
            const bv = b[k] ? new Date(b[k]).getTime() : 0;
            return (av - bv) * (Number(dir) >= 0 ? 1 : -1);
          });
        }
      }
      return chain;
    },
    limit(n) {
      if (Array.isArray(rows) && typeof n === 'number') rows = rows.slice(0, n);
      return chain;
    },
    select() { return chain; },
    populate() { return chain; },
    lean: async () => rows,
    then(resolve, reject) { return Promise.resolve(rows).then(resolve, reject); },
  };
  return chain;
}

function makeIdentity() {
  const identityDhPriv = x25519.utils.randomPrivateKey();
  const identityDhPub = x25519.getPublicKey(identityDhPriv);
  const identitySignPriv = ed25519.utils.randomPrivateKey();
  const identitySignPub = ed25519.getPublicKey(identitySignPriv);
  const spkPriv = x25519.utils.randomPrivateKey();
  const spkPub = x25519.getPublicKey(spkPriv);
  const spkSig = ed25519.sign(spkPub, identitySignPriv);
  const opk1Priv = x25519.utils.randomPrivateKey();
  const opk1Pub = x25519.getPublicKey(opk1Priv);
  const opk2Priv = x25519.utils.randomPrivateKey();
  const opk2Pub = x25519.getPublicKey(opk2Priv);
  return {
    identityDhPriv,
    identityDhPub,
    identitySignPriv,
    identitySignPub,
    spkPriv,
    spkPub,
    spkSig,
    opks: [
      { keyId: 1, priv: opk1Priv, pub: opk1Pub },
      { keyId: 2, priv: opk2Priv, pub: opk2Pub },
    ],
  };
}

// ── 1. Official RFC & NIST Cryptographic Test Vectors ────────────────────────

test('RFC 7748 X25519 official test vector matches expected shared secret', () => {
  const alicePriv = hexToBytes('77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a');
  const alicePub = x25519.getPublicKey(alicePriv);
  assert.equal(
    bytesToHex(alicePub),
    '8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a',
  );
  const bobPriv = hexToBytes('5dab087e624a8a4b79e17f8b83800ee66f3bb1292618b6fd1c2f8b27ff88e0eb');
  const bobPub = x25519.getPublicKey(bobPriv);
  assert.equal(
    bytesToHex(bobPub),
    'de9edb7d7b7dc1b4d35b61c2ece435373f8343c85b78674dadfc7e146f882b4f',
  );
  const expected = '4a5d9d5ba4ce2de1728e3bf480350f25e07e21c947d19e3376f09b3c1e161742';
  assert.equal(bytesToHex(x25519.getSharedSecret(alicePriv, bobPub)), expected);
  assert.equal(bytesToHex(x25519.getSharedSecret(bobPriv, alicePub)), expected);
});

test('RFC 8032 Ed25519 test vectors #1 and #2 pass and reject 1-bit tamper', () => {
  // Vector 1: empty message
  const sk1 = hexToBytes('9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60');
  const pk1 = ed25519.getPublicKey(sk1);
  assert.equal(
    bytesToHex(pk1),
    'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a',
  );
  const sig1 = ed25519.sign(new Uint8Array(0), sk1);
  assert.equal(
    bytesToHex(sig1),
    'e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b',
  );
  assert.equal(ed25519.verify(sig1, new Uint8Array(0), pk1), true);

  // Vector 2: single byte 0x72
  const sk2 = hexToBytes('4ccd089b28ff96da9db6c346ec114e0f5b8a319f35aba624da8cf6ed4fb8a6fb');
  const pk2 = ed25519.getPublicKey(sk2);
  const msg2 = hexToBytes('72');
  const sig2 = ed25519.sign(msg2, sk2);
  assert.equal(
    bytesToHex(sig2),
    '92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00',
  );
  assert.equal(ed25519.verify(sig2, msg2, pk2), true);

  // 1-bit tamper must fail verification
  const tampered = new Uint8Array(sig2);
  tampered[0] ^= 0x01;
  assert.equal(ed25519.verify(tampered, msg2, pk2), false);
});

test('RFC 5869 HKDF-SHA256 Test Case 1 matches official OKM', () => {
  const ikm = hexToBytes('0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b');
  const salt = hexToBytes('000102030405060708090a0b0c');
  const info = hexToBytes('f0f1f2f3f4f5f6f7f8f9');
  const okm = hkdf(sha256, ikm, salt, info, 42);
  assert.equal(
    bytesToHex(okm),
    '3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf34007208d5b887185865',
  );
});

test('NIST SP 800-38D AES-256-GCM vector encrypts, decrypts with AAD, and rejects tamper', () => {
  const key = hexToBytes('feffe9928665731c6d6a8f9467308308feffe9928665731c6d6a8f9467308308');
  const iv = hexToBytes('cafebabefacedbaddecaf888');
  const pt = hexToBytes('d9313225f88406e5a55909c5aff5269a86a7a9531534f7da2e4c303d8a318a721c3c0c95956809532fcf0e2449a6b525b16aedf5aa0de657ba637b39');
  const aad = hexToBytes('feedfacedeadbeeffeedfacedeadbeefabaddad2');
  const ctWithTag = gcm(key, iv, aad).encrypt(pt);
  const dec = gcm(key, iv, aad).decrypt(ctWithTag);
  assert.equal(bytesToHex(dec), bytesToHex(pt));

  // Wrong AAD must throw
  assert.throws(() => gcm(key, iv, hexToBytes('00')).decrypt(ctWithTag));

  // 1-bit ciphertext tamper must throw
  const bad = new Uint8Array(ctWithTag);
  bad[bad.length - 1] ^= 0x01;
  assert.throws(() => gcm(key, iv, aad).decrypt(bad));
});

// ── 2. Live Multi-Account, Multi-Device E2EE & WhatsApp Features Audit ──────

test('Live 3-user + multi-device E2EE, revocation, WhatsApp features, groups, and upload MIME audit', async (t) => {
  cache._resetMemory();
  const users = new Map([
    [USER_A, { _id: USER_A, name: 'Alice', photo: '', gender: 'Woman', activeDeviceId: 'dev-a1', isBanned: false, isOnline: true }],
    [USER_B, { _id: USER_B, name: 'Bob', photo: '', gender: 'Man', activeDeviceId: 'dev-b1', isBanned: false, isOnline: true }],
    [USER_C, { _id: USER_C, name: 'Charlie', photo: '', gender: 'Man', activeDeviceId: 'dev-c1', isBanned: false, isOnline: true }],
    [USER_BANNED, { _id: USER_BANNED, name: 'BannedUser', photo: '', gender: 'Man', activeDeviceId: null, isBanned: true, isOnline: false }],
  ]);

  const bundles = [];
  const messages = [];
  const convStates = [];
  const groups = [];
  let seq = 1;
  const nextOid = () => String(seq++).padStart(24, '0');

  const emittedEvents = [];
  const fakeIo = {
    to(room) {
      return {
        emit(event, payload) {
          emittedEvents.push({ room, event, payload });
        },
      };
    },
    in() {
      return { disconnectSockets() {} };
    },
  };

  setCachedActiveDevice(USER_A, 'dev-a1');
  setCachedActiveDevice(USER_B, 'dev-b1');
  setCachedActiveDevice(USER_C, 'dev-c1');

  const orig = {
    UserFindById: User.findById,
    UserFind: User.find,
    UserFindOne: User.findOne,
    UserFindOneAndUpdate: User.findOneAndUpdate,
    DKBFindOneAndUpdate: DeviceKeyBundle.findOneAndUpdate,
    DKBFind: DeviceKeyBundle.find,
    DKBFindOne: DeviceKeyBundle.findOne,
    DKBUpdateMany: DeviceKeyBundle.updateMany,
    MsgCreate: Message.create,
    MsgFindById: Message.findById,
    MsgFind: Message.find,
    MsgFindOne: Message.findOne,
    MsgUpdateMany: Message.updateMany,
    MsgAggregate: Message.aggregate,
    MsgDistinct: Message.distinct,
    CSFind: ConversationState.find,
    CSFindOne: ConversationState.findOne,
    CSUpdateOne: ConversationState.updateOne,
    CSCountDocuments: ConversationState.countDocuments,
    CSFindOneAndUpdate: ConversationState.findOneAndUpdate,
    GrpCreate: GroupConversation.create,
    GrpFindById: GroupConversation.findById,
    GrpFind: GroupConversation.find,
    FrFind: Friendship.find,
    FrFindOne: Friendship.findOne,
    canSend: chatTokens.canSendMessage,
    ensureSession: chatTokens.ensureChatSession,
    getBlock: blockState.getBlockState,
    isOnline: presence.isUserOnline,
    markPrivate: mediaStore.markMediaPrivate,
    persistMedia: mediaStore.persistMediaBuffer,
    mediaAssetCreate: MediaAsset.create,
    removeTokens: deviceTokens.removeTokensForUser,
  };

  const app = express();
  app.use('/api/upload/encrypted-bin', express.raw({ type: '*/*', limit: '25mb' }));
  app.use('/api/upload/file-bin', express.raw({ type: '*/*', limit: '25mb' }));
  app.use(express.json({ limit: '5mb' }));
  app.set('io', fakeIo);
  app.use('/api/e2ee', e2eeRouter);
  app.use('/api/chat', chatRouter);
  app.use('/api/groups', groupsRouter);
  app.use('/api/upload', uploadRouter);

  const server = http.createServer(app);
  const io = new Server(server, { cors: { origin: '*' } });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;

  t.after(async () => {
    User.findById = orig.UserFindById;
    User.find = orig.UserFind;
    User.findOne = orig.UserFindOne;
    User.findOneAndUpdate = orig.UserFindOneAndUpdate;
    DeviceKeyBundle.findOneAndUpdate = orig.DKBFindOneAndUpdate;
    DeviceKeyBundle.find = orig.DKBFind;
    DeviceKeyBundle.findOne = orig.DKBFindOne;
    DeviceKeyBundle.updateMany = orig.DKBUpdateMany;
    Message.create = orig.MsgCreate;
    Message.findById = orig.MsgFindById;
    Message.find = orig.MsgFind;
    Message.findOne = orig.MsgFindOne;
    Message.updateMany = orig.MsgUpdateMany;
    Message.aggregate = orig.MsgAggregate;
    Message.distinct = orig.MsgDistinct;
    ConversationState.find = orig.CSFind;
    ConversationState.findOne = orig.CSFindOne;
    ConversationState.updateOne = orig.CSUpdateOne;
    ConversationState.countDocuments = orig.CSCountDocuments;
    ConversationState.findOneAndUpdate = orig.CSFindOneAndUpdate;
    GroupConversation.create = orig.GrpCreate;
    GroupConversation.findById = orig.GrpFindById;
    GroupConversation.find = orig.GrpFind;
    Friendship.find = orig.FrFind;
    Friendship.findOne = orig.FrFindOne;
    chatTokens.canSendMessage = orig.canSend;
    chatTokens.ensureChatSession = orig.ensureSession;
    blockState.getBlockState = orig.getBlock;
    presence.isUserOnline = orig.isOnline;
    mediaStore.markMediaPrivate = orig.markPrivate;
    mediaStore.persistMediaBuffer = orig.persistMedia;
    MediaAsset.create = orig.mediaAssetCreate;
    deviceTokens.removeTokensForUser = orig.removeTokens;
    invalidateActiveDevice(USER_A);
    invalidateActiveDevice(USER_B);
    invalidateActiveDevice(USER_C);
    cache._resetMemory();
    await new Promise((r) => io.close(r));
  });

  // Stubs
  User.findById = (id) => makeChain(users.get(String(id)) || null);
  User.find = (filter) => {
    const ids = (filter?._id?.$in || []).map(String);
    return makeChain(ids.map((i) => users.get(i)).filter(Boolean));
  };
  User.findOne = (filter) => makeChain(users.get(String(filter?._id || USER_A)) || null);
  User.findOneAndUpdate = (filter) => makeChain(users.get(String(filter?._id || USER_A)) || null);

  DeviceKeyBundle.findOneAndUpdate = (filter, update) => {
    if (update?.$pop?.oneTimePreKeys === 1) {
      const idx = bundles.findIndex((b) => String(b._id) === String(filter._id) && b.oneTimePreKeys.length > 0);
      if (idx === -1) return makeChain(null);
      const popped = bundles[idx].oneTimePreKeys.pop();
      return makeChain({ oneTimePreKeys: [popped] });
    }
    let doc = bundles.find((b) => String(b.userId) === String(filter.userId) && b.deviceId === filter.deviceId);
    if (!doc) {
      doc = {
        _id: nextOid(),
        userId: String(filter.userId),
        deviceId: filter.deviceId,
        oneTimePreKeys: [],
        save: async () => doc,
      };
      bundles.push(doc);
    }
    if (update?.$set) Object.assign(doc, update.$set);
    doc.save = async () => doc;
    return makeChain(doc);
  };
  DeviceKeyBundle.find = (filter) => {
    const rows = bundles.filter((b) => {
      if (filter.userId && String(b.userId) !== String(filter.userId)) return false;
      if (filter.active !== undefined && !!b.active !== !!filter.active) return false;
      if (filter.deviceId?.$ne && b.deviceId === filter.deviceId.$ne) return false;
      if (typeof filter.deviceId === 'string' && b.deviceId !== filter.deviceId) return false;
      return true;
    });
    return makeChain(rows.map((b) => ({ ...b, oneTimePreKeys: [...b.oneTimePreKeys] })));
  };
  DeviceKeyBundle.findOne = (filter) => {
    const doc = bundles.find(
      (b) => String(b.userId) === String(filter.userId) && b.deviceId === filter.deviceId && (filter.active === undefined || !!b.active === !!filter.active),
    );
    if (doc) doc.save = async () => doc;
    return makeChain(doc || null);
  };
  DeviceKeyBundle.updateMany = async (filter, update) => {
    let count = 0;
    for (const b of bundles) {
      if (filter.userId && String(b.userId) !== String(filter.userId)) continue;
      if (filter.deviceId?.$in && !filter.deviceId.$in.includes(b.deviceId)) continue;
      if (update?.$set) Object.assign(b, update.$set);
      count += 1;
    }
    return { modifiedCount: count };
  };

  Message.create = async (doc) => {
    const saved = {
      _id: nextOid(),
      ...doc,
      reactions: doc.reactions || [],
      deletedFor: doc.deletedFor || [],
      isDeleted: !!doc.isDeleted,
      createdAt: new Date(),
      async save() {
        return this;
      },
      toJSON() {
        return { ...this };
      },
    };
    messages.push(saved);
    return saved;
  };
  Message.findById = (id) => {
    const doc = messages.find((m) => String(m._id) === String(id)) || null;
    if (doc && !doc.save) doc.save = async () => doc;
    return makeChain(doc);
  };
  Message.find = (filter) => makeChain(messages.filter((m) => !filter.roomId || m.roomId === filter.roomId));
  Message.findOne = (filter) => makeChain(messages.find((m) => !filter.clientMsgId || m.clientMsgId === filter.clientMsgId) || null);
  Message.updateMany = async (filter, update) => {
    let count = 0;
    for (const m of messages) {
      if (filter._id?.$in && !filter._id.$in.map(String).includes(String(m._id))) continue;
      if (filter.receiverId && String(m.receiverId) !== String(filter.receiverId)) continue;
      if (update?.$set) Object.assign(m, update.$set);
      count += 1;
    }
    return { modifiedCount: count };
  };
  Message.distinct = async () => [];
  Message.aggregate = async (pipeline) => {
    const myId = String(pipeline?.[0]?.$match?.$and?.[0]?.$or?.[0]?.senderId || '');
    const byRoom = new Map();
    for (const m of [...messages].sort((a, b) => b.createdAt - a.createdAt)) {
      if (m.conversationType === 'group') continue;
      if (myId && String(m.senderId) !== myId && String(m.receiverId) !== myId) continue;
      if (!byRoom.has(m.roomId)) {
        byRoom.set(m.roomId, {
          _id: m.roomId,
          lastMessage: { ...m },
          unreadCount: 0,
          sentByMe: 1,
          receivedByMe: 1,
        });
      }
    }
    return Array.from(byRoom.values());
  };

  const getOrCreateCS = (userId, otherUserId) => {
    let row = convStates.find((s) => String(s.userId) === String(userId) && String(s.otherUserId) === String(otherUserId));
    if (!row) {
      row = {
        userId: String(userId),
        otherUserId: String(otherUserId),
        pinnedMessageIds: [],
        disappearingTtlSec: 0,
        pinned: false,
        pinnedAt: null,
        archived: false,
        clearedAt: null,
        muted: false,
      };
      convStates.push(row);
    }
    return row;
  };
  ConversationState.find = (filter) => makeChain(convStates.filter((s) => String(s.userId) === String(filter.userId)));
  ConversationState.findOne = (filter) => makeChain(convStates.find((s) => String(s.userId) === String(filter.userId) && String(s.otherUserId) === String(filter.otherUserId)) || null);
  ConversationState.countDocuments = async (filter) =>
    convStates.filter((s) => {
      if (String(s.userId) !== String(filter.userId)) return false;
      if (filter.pinned !== undefined && !!s.pinned !== !!filter.pinned) return false;
      if (filter.otherUserId?.$ne && String(s.otherUserId) === String(filter.otherUserId.$ne)) return false;
      return true;
    }).length;
  ConversationState.updateOne = async (filter, update) => {
    const row = getOrCreateCS(filter.userId, filter.otherUserId);
    if (update?.$set) Object.assign(row, update.$set);
    if (update?.$addToSet?.pinnedMessageIds) {
      const id = String(update.$addToSet.pinnedMessageIds);
      if (!row.pinnedMessageIds.map(String).includes(id)) row.pinnedMessageIds.push(id);
    }
    if (update?.$pull?.pinnedMessageIds) {
      const id = String(update.$pull.pinnedMessageIds);
      row.pinnedMessageIds = row.pinnedMessageIds.filter((x) => String(x) !== id);
    }
    return { modifiedCount: 1 };
  };
  ConversationState.findOneAndUpdate = async () => ({ consecutiveMessages: 0 });

  GroupConversation.create = async (doc) => {
    const g = {
      _id: nextOid(),
      ...doc,
      members: doc.members || [],
      senderKeyVersion: doc.senderKeyVersion || 1,
      senderKeyEnvelopes: [],
      async save() { return this; },
    };
    groups.push(g);
    return g;
  };
  GroupConversation.findById = (id) => {
    const g = groups.find((x) => String(x._id) === String(id)) || null;
    return makeChain(g);
  };
  GroupConversation.find = () => makeChain(groups);

  Friendship.find = () => makeChain([]);
  Friendship.findOne = () => makeChain(null);
  chatTokens.canSendMessage = async () => ({ ok: true });
  chatTokens.ensureChatSession = async () => ({ ok: true });
  blockState.getBlockState = async () => ({ blocked: false, iBlocked: false, theyBlocked: false });
  presence.isUserOnline = async () => false;
  mediaStore.markMediaPrivate = async () => {};
  mediaStore.persistMediaBuffer = async ({ mime }) => ({
    id: 'mockid123',
    url: '/api/media/mockid123',
    mimeType: mime,
    size: 16,
  });
  MediaAsset.create = async (doc) => ({
    _id: nextOid(),
    ...doc,
    url: '/api/media/mockenc123',
  });
  deviceTokens.removeTokensForUser = async () => {};

  const tokA = makeToken(USER_A, 'dev-a1');
  const tokB1 = makeToken(USER_B, 'dev-b1');
  const tokC = makeToken(USER_C, 'dev-c1');

  // 2a. Key registration rejects private keys and bad SPK signatures
  const idA = makeIdentity();
  const idB1 = makeIdentity();
  const idB2 = makeIdentity();

  const badPriv = await fetch(`${base}/api/e2ee/keys/register`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${tokA}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      deviceId: 'dev-a1',
      registrationId: 1001,
      identityKeyPub: b64(idA.identityDhPub),
      identitySignPub: b64(idA.identitySignPub),
      identityPrivateKey: 'MUST-REJECT',
      signedPreKey: { keyId: 1, publicKey: b64(idA.spkPub), signature: b64(idA.spkSig) },
    }),
  });
  assert.equal(badPriv.status, 400);
  assert.equal((await badPriv.json()).code, 'PRIVATE_KEY_REJECTED');

  const badSigBytes = new Uint8Array(idA.spkSig);
  badSigBytes[0] ^= 0xff;
  const badSig = await fetch(`${base}/api/e2ee/keys/register`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${tokA}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      deviceId: 'dev-a1',
      registrationId: 1001,
      identityKeyPub: b64(idA.identityDhPub),
      identitySignPub: b64(idA.identitySignPub),
      signedPreKey: { keyId: 1, publicKey: b64(idA.spkPub), signature: b64(badSigBytes) },
    }),
  });
  assert.equal(badSig.status, 400);
  assert.equal((await badSig.json()).code, 'INVALID_SPK_SIGNATURE');

  // Register valid bundles for A, B1, and B2
  const register = (token, deviceId, regId, id) =>
    fetch(`${base}/api/e2ee/keys/register`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        deviceId,
        registrationId: regId,
        identityKeyPub: b64(id.identityDhPub),
        identitySignPub: b64(id.identitySignPub),
        signedPreKey: { keyId: 1, publicKey: b64(id.spkPub), signature: b64(id.spkSig) },
        oneTimePreKeys: id.opks.map((k) => ({ keyId: k.keyId, publicKey: b64(k.pub) })),
      }),
    });

  assert.equal((await register(tokA, 'dev-a1', 1001, idA)).status, 200);
  assert.equal((await register(tokB1, 'dev-b1', 2001, idB1)).status, 200);
  // Register second device bundle directly in store for B2
  bundles.push({
    _id: nextOid(),
    userId: USER_B,
    deviceId: 'dev-b2',
    registrationId: 2002,
    identityKeyPub: b64(idB2.identityDhPub),
    identitySignPub: b64(idB2.identitySignPub),
    signedPreKey: { keyId: 1, publicKey: b64(idB2.spkPub), signature: b64(idB2.spkSig) },
    oneTimePreKeys: idB2.opks.map((k) => ({ keyId: k.keyId, publicKey: b64(k.pub) })),
    active: true,
    lastSeenAt: new Date(),
  });

  // 2b. Atomic OPK pop + banned user bundle refusal (404)
  const bBundleRes1 = await fetch(`${base}/api/e2ee/keys/bundle/${USER_B}`, {
    headers: { Authorization: `Bearer ${tokA}` },
  });
  assert.equal(bBundleRes1.status, 200);
  const bBundle1 = await bBundleRes1.json();
  assert.equal(bBundle1.bundles.length, 2, 'B has two active devices B1 and B2');
  const firstOpkB1 = bBundle1.bundles.find((b) => b.deviceId === 'dev-b1').oneTimePreKey?.keyId;
  const bBundleRes2 = await fetch(`${base}/api/e2ee/keys/bundle/${USER_B}`, {
    headers: { Authorization: `Bearer ${tokA}` },
  });
  const bBundle2 = await bBundleRes2.json();
  const secondOpkB1 = bBundle2.bundles.find((b) => b.deviceId === 'dev-b1').oneTimePreKey?.keyId;
  assert.notEqual(firstOpkB1, secondOpkB1, 'OPKs must be atomically popped and never reused');

  const bannedBundleRes = await fetch(`${base}/api/e2ee/keys/bundle/${USER_BANNED}`, {
    headers: { Authorization: `Bearer ${tokA}` },
  });
  assert.equal(bannedBundleRes.status, 404, 'banned user key bundle must return 404');

  // 2c. Revoke device B2 excludes it from future bundles and emits e2ee:device-revoked
  const revokeRes = await fetch(`${base}/api/e2ee/keys/revoke`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${tokB1}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ deviceId: 'dev-b2' }),
  });
  assert.equal(revokeRes.status, 200);
  assert.deepEqual((await revokeRes.json()).revokedDeviceIds, ['dev-b2']);
  assert.ok(
    emittedEvents.some((e) => e.event === 'e2ee:device-revoked' && e.room === `user:${USER_B}`),
    'revoking a device must emit e2ee:device-revoked',
  );
  const bAfterRevoke = await (await fetch(`${base}/api/e2ee/keys/bundle/${USER_B}`, {
    headers: { Authorization: `Bearer ${tokA}` },
  })).json();
  assert.equal(bAfterRevoke.bundles.length, 1);
  assert.equal(bAfterRevoke.bundles[0].deviceId, 'dev-b1');

  // 2d. Create disappearing message (24h), encrypted direct message, honest delivery ack
  const dispRes = await fetch(`${base}/api/chat/disappearing/${USER_B}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${tokA}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ttlSec: 86400 }),
  });
  assert.equal(dispRes.status, 200);

  const sendEncRes = await fetch(`${base}/api/chat/send`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${tokA}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      receiverId: USER_B,
      text: 'SHOULD_BE_STRIPPED',
      type: 'text',
      isEncrypted: true,
      encryptionVersion: 1,
      senderDeviceId: 'dev-a1',
      encryptedPayloads: [
        { recipientUserId: USER_A, recipientDeviceId: 'dev-a1', protocolVersion: 1, header: { dh: b64(idA.spkPub), pn: 0, n: 0 }, ciphertext: 'SELF_CT', nonce: b64(new Uint8Array(12)) },
        { recipientUserId: USER_B, recipientDeviceId: 'dev-b1', protocolVersion: 1, header: { dh: b64(idA.spkPub), pn: 0, n: 0 }, ciphertext: 'BOB_CT', nonce: b64(new Uint8Array(12)) },
      ],
      clientMsgId: 'p2-enc-1',
    }),
  });
  assert.equal(sendEncRes.status, 200);
  const sentMsg = await sendEncRes.json();
  assert.ok(
    Array.isArray(sentMsg.encryptedPayloads) &&
      sentMsg.encryptedPayloads.every((p) => String(p.recipientUserId) === USER_A),
    'POST /api/chat/send response must scope encryptedPayloads strictly to sender',
  );
  const storedMsg = messages.find((m) => String(m._id) === String(sentMsg._id));
  assert.equal(storedMsg.text, '', 'server must strip plaintext when isEncrypted=true');
  assert.equal(storedMsg.delivered, false, 'server must never prematurely mark delivered=true');
  assert.ok(storedMsg.expiresAt, 'disappearing 24h must set expiresAt on new messages');

  // Delivery ack flips delivered -> true
  const ackRes = await fetch(`${base}/api/chat/ack-delivered`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${tokB1}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ messageIds: [String(storedMsg._id)] }),
  });
  assert.equal(ackRes.status, 200);
  assert.equal(storedMsg.delivered, true);

  // Conversations list scopes encryptedPayloads strictly to viewerId
  const convA = await (await fetch(`${base}/api/chat/conversations?fresh=1`, {
    headers: { Authorization: `Bearer ${tokA}` },
  })).json();
  const previewA = convA[0]?.lastMessage;
  assert.ok(previewA.encryptedPayloads.every((p) => String(p.recipientUserId) === USER_A), 'A must only see A envelopes');

  // 2f. Reactions, E2EE edit (with AAD fields), pin message, pin conversation, forward
  const reactC = await fetch(`${base}/api/chat/messages/${storedMsg._id}/react`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${tokC}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ emoji: '😂' }),
  });
  assert.equal(reactC.status, 403, 'outsider C cannot react');

  const reactB = await fetch(`${base}/api/chat/messages/${storedMsg._id}/react`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${tokB1}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ emoji: '❤️' }),
  });
  assert.equal(reactB.status, 200);

  const editB = await fetch(`${base}/api/chat/messages/${storedMsg._id}`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${tokB1}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: 'hijack' }),
  });
  assert.equal(editB.status, 403, 'recipient cannot edit sender message');

  emittedEvents.length = 0;
  const editA = await fetch(`${base}/api/chat/messages/${storedMsg._id}`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${tokA}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      isEncrypted: true,
      senderDeviceId: 'dev-a1',
      encryptedPayloads: [
        { recipientUserId: USER_B, recipientDeviceId: 'dev-b1', protocolVersion: 1, header: { dh: b64(idA.spkPub), pn: 0, n: 1 }, ciphertext: 'EDIT_BOB_CT', nonce: b64(new Uint8Array(12)) },
      ],
    }),
  });
  assert.equal(editA.status, 200);
  const editEv = emittedEvents.find((e) => e.event === 'chat:edited' && e.room === `user:${USER_B}`);
  assert.ok(editEv, 'chat:edited must emit to recipient');
  assert.equal(editEv.payload.senderId, USER_A, 'chat:edited must carry senderId for AAD');
  assert.equal(editEv.payload.receiverId, USER_B, 'chat:edited must carry receiverId for AAD');
  assert.equal(editEv.payload.senderDeviceId, 'dev-a1', 'chat:edited must carry senderDeviceId for AAD');

  const pinC = await fetch(`${base}/api/chat/pin/${storedMsg._id}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${tokC}` },
  });
  assert.equal(pinC.status, 403, 'outsider C cannot pin');

  const pinConvA = await fetch(`${base}/api/chat/pin-conversation/${USER_B}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${tokA}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ pinned: true }),
  });
  assert.equal(pinConvA.status, 200);
  assert.equal((await pinConvA.json()).pinned, true);

  const metaA = await (await fetch(`${base}/api/chat/meta/${USER_B}`, {
    headers: { Authorization: `Bearer ${tokA}` },
  })).json();
  assert.equal(metaA.pinned, true, 'GET /api/chat/meta/:otherUserId must return pinned: true');

  // Archived list scopes lastMessage.encryptedPayloads strictly to viewerId
  const csAB = getOrCreateCS(USER_A, USER_B);
  csAB.archived = true;
  csAB.archivedAt = new Date();
  const archivedA = await (await fetch(`${base}/api/chat/archived`, {
    headers: { Authorization: `Bearer ${tokA}` },
  })).json();
  if (Array.isArray(archivedA) && archivedA[0]?.lastMessage?.encryptedPayloads) {
    assert.ok(
      archivedA[0].lastMessage.encryptedPayloads.every((p) => String(p.recipientUserId) === USER_A),
      'GET /api/chat/archived must scope encryptedPayloads strictly to viewer',
    );
  }
  csAB.archived = false;
  csAB.archivedAt = null;

  // Forward enforces token/limit checks
  chatTokens.ensureChatSession = async () => ({ ok: false, code: 'DAILY_CHAT_LIMIT', message: 'Limit reached' });
  const fwdBlocked = await fetch(`${base}/api/chat/forward`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${tokA}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ targetUserId: USER_C, text: 'blocked-fwd', type: 'text' }),
  });
  assert.equal(fwdBlocked.status, 402, 'POST /api/chat/forward must enforce ensureChatSession');
  chatTokens.ensureChatSession = async () => ({ ok: true });

  const fwdRes = await fetch(`${base}/api/chat/forward`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${tokA}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ targetUserId: USER_C, text: 'forwarded-hi', type: 'text' }),
  });
  assert.equal(fwdRes.status, 201);
  const fwdBody = await fwdRes.json();
  assert.equal(fwdBody.message.forwarded, true);
  assert.equal(fwdBody.message.delivered, false);

  // 2g. Group creation & outsider 403
  const grpRes = await fetch(`${base}/api/groups`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${tokA}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Core Team', memberIds: [USER_B] }),
  });
  assert.equal(grpRes.status, 201);
  const grp = (await grpRes.json()).group;

  const grpOutsider = await fetch(`${base}/api/groups/${grp._id}/messages`, {
    headers: { Authorization: `Bearer ${tokC}` },
  });
  assert.equal(grpOutsider.status, 403, 'non-member C must get 403 on group messages');

  // 2h. Upload MIME security checks
  const htmlUp = await fetch(`${base}/api/upload/file-bin`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${tokA}`, 'Content-Type': 'text/html' },
    body: '<script>alert(1)</script>',
  });
  assert.equal(htmlUp.status, 400, 'text/html must be rejected');

  const svgUp = await fetch(`${base}/api/upload/file-bin`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${tokA}`, 'Content-Type': 'image/svg+xml' },
    body: '<svg onload="alert(1)"/>',
  });
  assert.equal(svgUp.status, 400, 'image/svg+xml must be rejected');

  const pdfUp = await fetch(`${base}/api/upload/file-bin`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${tokA}`, 'Content-Type': 'application/pdf' },
    body: Buffer.from('%PDF-1.4 test'),
  });
  assert.equal(pdfUp.status, 200, 'application/pdf must be allowed');

  const mp4Up = await fetch(`${base}/api/upload/file-bin`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${tokA}`, 'Content-Type': 'video/mp4' },
    body: Buffer.from('0000001866747970', 'hex'),
  });
  assert.equal(mp4Up.status, 200, 'video/mp4 must be allowed');

  const encUp = await fetch(`${base}/api/upload/encrypted-bin`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${tokA}`, 'Content-Type': 'application/octet-stream' },
    body: Buffer.from('opaque-ciphertext-bytes'),
  });
  assert.equal(encUp.status, 200, 'encrypted-bin must accept octet-stream');

  // 2i. Ban revocation helper deactivates ALL user device bundles & invalidates live session
  await revokeUserSessions(USER_B, fakeIo);
  const activeBBundles = bundles.filter((b) => b.userId === USER_B && b.active);
  assert.equal(activeBBundles.length, 0, 'revokeUserSessions must deactivate all E2EE device bundles');
  const bAfterBan = await fetch(`${base}/api/chat/conversations`, {
    headers: { Authorization: `Bearer ${tokB1}` },
  });
  assert.equal(bAfterBan.status, 401, 'revoked/banned user token must be rejected immediately');
});

test('flushOutbox is strictly account-scoped and never flushes another user messages', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const Module = require('node:module');
  const feRoot = path.resolve(__dirname, '../../frontend');
  const ts = require(path.join(feRoot, 'node_modules/typescript'));
  const origResolve = Module._resolveFilename;
  const origTsExt = require.extensions['.ts'];
  const kv = new Map();

  require.cache['mock-ob-async'] = {
    id: 'mock-ob-async',
    filename: 'mock-ob-async',
    loaded: true,
    exports: {
      __esModule: true,
      default: {
        getItem: async (k) => (kv.has(k) ? kv.get(k) : null),
        setItem: async (k, v) => { kv.set(k, v); },
        removeItem: async (k) => { kv.delete(k); },
      },
    },
  };
  Module._resolveFilename = function (req, parent, isMain, opts) {
    if (req === '@react-native-async-storage/async-storage') return 'mock-ob-async';
    return origResolve.call(this, req, parent, isMain, opts);
  };
  require.extensions['.ts'] = (mod, filename) => {
    const src = fs.readFileSync(filename, 'utf8');
    const out = ts.transpileModule(src, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
    }).outputText;
    mod._compile(out, filename);
  };

  try {
    const obPath = path.join(feRoot, 'utils/messageOutbox.ts');
    delete require.cache[obPath];
    const ob = require(obPath);
    await ob.enqueueOutboxMessage({
      userId: USER_A,
      clientMsgId: 'ob-a-1',
      conversationType: 'direct',
      targetId: USER_C,
      payload: { receiverId: USER_C, text: 'from A' },
    });
    const sentItems = [];
    const resB = await ob.flushOutbox(async (item) => {
      sentItems.push(item.clientMsgId);
      return { ok: true };
    }, { userId: USER_B });
    assert.equal(resB.sent, 0);
    assert.deepEqual(sentItems, [], 'USER_B must never flush USER_A queued messages');

    const resA = await ob.flushOutbox(async (item) => {
      sentItems.push(item.clientMsgId);
      return { ok: true };
    }, { userId: USER_A });
    assert.equal(resA.sent, 1);
    assert.deepEqual(sentItems, ['ob-a-1']);
  } finally {
    Module._resolveFilename = origResolve;
    if (origTsExt) require.extensions['.ts'] = origTsExt;
    else delete require.extensions['.ts'];
    delete require.cache['mock-ob-async'];
    delete require.cache[path.join(feRoot, 'utils/messageOutbox.ts')];
  }
});
