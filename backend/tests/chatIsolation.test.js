/**
 * 3-user (A, B, C) privacy & isolation tests for chat:
 *   1. Frontend conversation isolation helper (frontend/utils/chatIsolation.ts)
 *   2. Backend REST query scoping, validation, authorization & cache keys (routes/chat.js)
 *   3. Backend Socket.IO realtime delivery isolation across 3 live clients (socket/index.js)
 *
 * Uses in-memory stubbed Mongoose models so it runs cleanly without a local MongoDB daemon.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const express = require('express');
const jwt = require('jsonwebtoken');
const { Server } = require('socket.io');
const { io: ioClient } = require('socket.io-client');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'chat-isolation-test-secret';

const Message = require('../models/Message');
const User = require('../models/User');
const Friendship = require('../models/Friendship');
const ConversationState = require('../models/ConversationState');
const cache = require('../utils/cache');
const { invalidateActiveDevice, setCachedActiveDevice } = require('../utils/deviceSessionCache');
const chatTokens = require('../services/chatTokens');
const notifications = require('../services/notifications');
const blockState = require('../utils/blockState');
const presence = require('../utils/presence');
const activeChat = require('../utils/activeChat');
const chatMediaAccess = require('../utils/chatMediaAccess');
const mediaStore = require('../services/mediaStore');
const chatRouter = require('../routes/chat');
// Note: socket/index.js destructures service functions at load time, so the Socket.IO test
// stubs the underlying Mongoose methods (Friendship.findOne, etc.) and requires it cleanly.

const USER_A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const USER_B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const USER_C = 'cccccccccccccccccccccccc';

const USERS = new Map([
  [USER_A, { _id: USER_A, name: 'Alice', photo: '', gender: 'Woman', activeDeviceId: 'dev-a', isBanned: false, isOnline: true, lastSeen: new Date() }],
  [USER_B, { _id: USER_B, name: 'Bob', photo: '', gender: 'Man', activeDeviceId: 'dev-b', isBanned: false, isOnline: true, lastSeen: new Date() }],
  [USER_C, { _id: USER_C, name: 'Charlie', photo: '', gender: 'Man', activeDeviceId: 'dev-c', isBanned: false, isOnline: true, lastSeen: new Date() }],
]);

function roomId(a, b) {
  return [String(a), String(b)].sort().join('_');
}

function tokenFor(uid) {
  const user = USERS.get(uid);
  return jwt.sign({ userId: uid, deviceId: user.activeDeviceId }, process.env.JWT_SECRET, {
    algorithm: 'HS256',
    expiresIn: '1h',
  });
}

function makeChain(value) {
  let rows = Array.isArray(value) ? [...value] : value;
  const chain = {
    sort(spec) {
      if (Array.isArray(rows) && spec && spec.createdAt != null) {
        const dir = Number(spec.createdAt) >= 0 ? 1 : -1;
        rows.sort((a, b) => (new Date(a.createdAt) - new Date(b.createdAt)) * dir);
      }
      return chain;
    },
    limit(n) {
      if (Array.isArray(rows) && typeof n === 'number') {
        rows = rows.slice(0, n);
      }
      return chain;
    },
    select() { return chain; },
    populate() { return chain; },
    lean: async () => rows,
    then(resolve, reject) {
      return Promise.resolve(rows).then(resolve, reject);
    },
  };
  return chain;
}

/** Matches the subset of Mongo filter operators used by chat routes. */
function matchesFilter(doc, filter) {
  if (!filter || typeof filter !== 'object') return true;
  for (const [k, cond] of Object.entries(filter)) {
    if (k === '$and') {
      if (!cond.every((sub) => matchesFilter(doc, sub))) return false;
      continue;
    }
    if (k === '$or') {
      if (!cond.some((sub) => matchesFilter(doc, sub))) return false;
      continue;
    }
    const raw = doc[k];
    const val = raw != null ? String(raw) : raw;
    if (cond && typeof cond === 'object' && !Array.isArray(cond) && !(cond instanceof Date) && !cond._bsontype) {
      if ('$ne' in cond) {
        if (val === (cond.$ne != null ? String(cond.$ne) : cond.$ne)) return false;
      }
      if ('$nin' in cond) {
        const arr = Array.isArray(raw) ? raw.map(String) : [];
        if (cond.$nin.some((x) => arr.includes(String(x)))) return false;
      }
      if ('$in' in cond) {
        if (!cond.$in.map(String).includes(String(val))) return false;
      }
      if ('$gt' in cond) {
        if (!(new Date(raw).getTime() > new Date(cond.$gt).getTime())) return false;
      }
      if ('$lt' in cond) {
        if (!(new Date(raw).getTime() < new Date(cond.$lt).getTime())) return false;
      }
    } else {
      if (String(val) !== String(cond)) return false;
    }
  }
  return true;
}

function waitForEvent(socket, event, timeoutMs = 1500) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`Timed out waiting for ${event}`));
    }, timeoutMs);
    const handler = (payload) => {
      clearTimeout(timer);
      socket.off(event, handler);
      resolve(payload);
    };
    socket.on(event, handler);
  });
}

function expectNoEvent(socket, event, ms = 250) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      resolve();
    }, ms);
    const handler = (payload) => {
      clearTimeout(timer);
      socket.off(event, handler);
      reject(new Error(`Unexpected ${event}: ${JSON.stringify(payload)}`));
    };
    socket.on(event, handler);
  });
}

function connectClient(port, token) {
  return new Promise((resolve, reject) => {
    const socket = ioClient(`http://127.0.0.1:${port}`, {
      auth: { token },
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
    });
    const timer = setTimeout(() => reject(new Error('connect timeout')), 4000);
    socket.on('connect', () => {
      clearTimeout(timer);
      resolve(socket);
    });
    socket.on('connect_error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

test('frontend chatIsolation helper enforces strict 1:1 room boundaries and fails closed', async () => {
  const helperPath = path.resolve(__dirname, '../../frontend/utils/chatIsolation.ts');
  const {
    canonicalRoomId,
    belongsToConversation,
    belongsToCachedRoom,
    makeClientMsgId,
    compareMessagesChronologically,
  } = await import(pathToFileURL(helperPath).href);

  // Rapid optimistic ID generation must never collide
  const ids = new Set(Array.from({ length: 50 }, () => makeClientMsgId('opt')));
  assert.equal(ids.size, 50, 'makeClientMsgId must generate unique IDs in a tight loop');

  // Deterministic server-timestamp sort (with ID tie-breaker)
  const unsorted = [
    { _id: 'b', createdAt: 1000 },
    { _id: 'a', createdAt: 1000 },
    { _id: 'c', createdAt: 500 },
    { _id: 'd', createdAt: 2000 },
  ];
  assert.deepEqual(
    unsorted.sort(compareMessagesChronologically).map((m) => m._id),
    ['c', 'a', 'b', 'd'],
  );

  const roomAB = canonicalRoomId(USER_A, USER_B);
  const roomAC = canonicalRoomId(USER_A, USER_C);
  assert.equal(roomAB, canonicalRoomId(USER_B, USER_A));
  assert.notEqual(roomAB, roomAC);

  // User A viewing chat with User B
  assert.equal(
    belongsToConversation({ senderId: USER_B, receiverId: USER_A, roomId: roomAB }, USER_A, USER_B),
    true,
  );
  assert.equal(
    belongsToConversation({ senderId: USER_A, receiverId: USER_B, roomId: roomAB }, USER_A, USER_B),
    true,
  );

  // User C messages must NEVER pass while viewing A <-> B
  assert.equal(
    belongsToConversation({ senderId: USER_C, receiverId: USER_A, roomId: roomAC }, USER_A, USER_B),
    false,
  );
  assert.equal(
    belongsToConversation({ senderId: USER_A, receiverId: USER_C, roomId: roomAC }, USER_A, USER_B),
    false,
  );
  assert.equal(
    belongsToConversation({ senderId: USER_C, receiverId: USER_B, roomId: canonicalRoomId(USER_C, USER_B) }, USER_A, USER_B),
    false,
  );

  // Spoofed/mismatched roomId or missing identity fails closed
  assert.equal(
    belongsToConversation({ senderId: USER_B, receiverId: USER_A, roomId: roomAC }, USER_A, USER_B),
    false,
  );
  assert.equal(belongsToConversation({ text: 'missing ids' }, USER_A, USER_B), false);
  assert.equal(belongsToConversation({ senderId: USER_B, receiverId: USER_A }, USER_A, USER_A), false);

  // Cached messages from A <-> B must be rejected when switching to A <-> C
  assert.equal(belongsToCachedRoom({ roomId: roomAB }, USER_A, USER_B), true);
  assert.equal(belongsToCachedRoom({ roomId: roomAB }, USER_A, USER_C), false);
  assert.equal(belongsToCachedRoom({}, USER_A, USER_C), false);
});

test('REST chat endpoints strictly isolate A, B, and C messages, authorization, and cache keys', async (t) => {
  cache._resetMemory();
  const capturedQueries = [];
  const baseTime = Date.now() - 60_000;

  const store = [
    {
      _id: '111111111111111111111111',
      roomId: roomId(USER_A, USER_B),
      senderId: USER_A,
      receiverId: USER_B,
      text: 'AB-1',
      type: 'text',
      read: false,
      undelivered: false,
      isDeleted: false,
      deletedFor: [],
      createdAt: new Date(baseTime + 1000),
    },
    {
      _id: '222222222222222222222222',
      roomId: roomId(USER_A, USER_B),
      senderId: USER_B,
      receiverId: USER_A,
      text: 'AB-2',
      type: 'image',
      mediaUrl: '/api/media/photoab',
      viewOnce: true,
      viewOnceOpened: false,
      read: false,
      undelivered: false,
      isDeleted: false,
      deletedFor: [],
      createdAt: new Date(baseTime + 2000),
    },
    {
      _id: '333333333333333333333333',
      roomId: roomId(USER_A, USER_C),
      senderId: USER_C,
      receiverId: USER_A,
      text: 'AC-1',
      type: 'text',
      read: false,
      undelivered: false,
      isDeleted: false,
      deletedFor: [],
      createdAt: new Date(baseTime + 3000),
    },
    {
      _id: '444444444444444444444444',
      roomId: roomId(USER_B, USER_C),
      senderId: USER_B,
      receiverId: USER_C,
      text: 'BC-1',
      type: 'text',
      read: false,
      undelivered: false,
      isDeleted: false,
      deletedFor: [],
      createdAt: new Date(baseTime + 4000),
    },
    // Deliberately poisoned row: roomId claims A_B, but sender is C
    {
      _id: '555555555555555555555555',
      roomId: roomId(USER_A, USER_B),
      senderId: USER_C,
      receiverId: USER_A,
      text: 'POISONED-C-IN-AB',
      type: 'text',
      read: false,
      undelivered: false,
      isDeleted: false,
      deletedFor: [],
      createdAt: new Date(baseTime + 5000),
    },
  ];

  // Seed active device cache so auth middleware doesn't hit Mongo
  for (const [uid, u] of USERS.entries()) {
    setCachedActiveDevice(uid, u.activeDeviceId);
  }

  const origFind = Message.find;
  const origFindOne = Message.findOne;
  const origFindById = Message.findById;
  const origCreate = Message.create;
  const origAggregate = Message.aggregate;
  const origUpdateMany = Message.updateMany;
  const origDistinct = Message.distinct;
  const origUserFind = User.find;
  const origUserFindById = User.findById;
  const origUserFindOne = User.findOne;
  const origUserFindOneAndUpdate = User.findOneAndUpdate;
  const origFriendshipFind = Friendship.find;
  const origFriendshipFindOne = Friendship.findOne;
  const origStateFind = ConversationState.find;
  const origStateFindOne = ConversationState.findOne;
  const origStateUpdateOne = ConversationState.updateOne;
  const origStateFindOneAndUpdate = ConversationState.findOneAndUpdate;
  const origEnsureSession = chatTokens.ensureChatSession;
  const origCanSend = chatTokens.canSendMessage;
  const origBlockState = blockState.getBlockState;
  const origPresenceOnline = presence.isUserOnline;

  let restSeq = 0;
  Message.find = (filter) => {
    capturedQueries.push(filter);
    return makeChain(store.filter((d) => matchesFilter(d, filter)));
  };
  Message.findOne = (filter) => makeChain(store.find((d) => matchesFilter(d, filter)) || null);
  Message.findById = async (id) => store.find((d) => String(d._id) === String(id)) || null;
  Message.create = async (doc) => {
    if (
      doc.clientMsgId &&
      store.some(
        (m) =>
          m.roomId === doc.roomId &&
          String(m.senderId) === String(doc.senderId) &&
          m.clientMsgId === doc.clientMsgId,
      )
    ) {
      const dupErr = new Error('E11000 duplicate key error');
      dupErr.code = 11000;
      throw dupErr;
    }
    restSeq += 1;
    const created = {
      ...doc,
      _id: `aa00000000000000000000${String(restSeq).padStart(2, '0')}`,
      createdAt: new Date(),
      toJSON() {
        return { ...this };
      },
    };
    store.push(created);
    return created;
  };
  ConversationState.findOneAndUpdate = async () => ({ consecutiveMessages: 0 });
  Message.updateMany = async () => ({ modifiedCount: 0 });
  Message.distinct = async () => [];
  Message.aggregate = async (pipeline) => {
    const match = pipeline[0]?.$match || {};
    const matched = store.filter((d) => matchesFilter(d, match));
    const byRoom = new Map();
    for (const m of matched.sort((a, b) => b.createdAt - a.createdAt)) {
      if (!byRoom.has(m.roomId)) {
        byRoom.set(m.roomId, {
          _id: m.roomId,
          lastMessage: m,
          unreadCount: 0,
          sentByMe: 0,
          receivedByMe: 0,
        });
      }
    }
    return Array.from(byRoom.values());
  };
  User.find = (filter) => {
    const ids = filter?._id?.$in?.map(String) || [];
    const rows = ids.map((id) => USERS.get(id)).filter(Boolean);
    return makeChain(rows);
  };
  Friendship.find = () => makeChain([]);
  ConversationState.find = () => makeChain([]);

  const app = express();
  app.use(express.json());
  app.use('/api/chat', chatRouter);
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();

  t.after(async () => {
    Message.find = origFind;
    Message.findOne = origFindOne;
    Message.findById = origFindById;
    Message.create = origCreate;
    Message.aggregate = origAggregate;
    Message.updateMany = origUpdateMany;
    Message.distinct = origDistinct;
    User.find = origUserFind;
    User.findById = origUserFindById;
    User.findOne = origUserFindOne;
    User.findOneAndUpdate = origUserFindOneAndUpdate;
    Friendship.find = origFriendshipFind;
    Friendship.findOne = origFriendshipFindOne;
    ConversationState.find = origStateFind;
    ConversationState.findOne = origStateFindOne;
    ConversationState.updateOne = origStateUpdateOne;
    ConversationState.findOneAndUpdate = origStateFindOneAndUpdate;
    chatTokens.ensureChatSession = origEnsureSession;
    chatTokens.canSendMessage = origCanSend;
    blockState.getBlockState = origBlockState;
    presence.isUserOnline = origPresenceOnline;
    for (const uid of USERS.keys()) invalidateActiveDevice(uid);
    cache._resetMemory();
    await new Promise((r) => server.close(r));
  });

  // 1. A fetching history with B sees ONLY real A<->B messages (no AC, no BC, no poisoned C)
  const histAB = await fetch(`http://127.0.0.1:${port}/api/chat/history/${USER_B}`, {
    headers: { Authorization: `Bearer ${tokenFor(USER_A)}` },
  });
  assert.equal(histAB.status, 200);
  const rowsAB = await histAB.json();
  assert.deepEqual(rowsAB.map((m) => m.text), ['AB-1', 'AB-2']);
  assert.ok(
    capturedQueries.some((q) =>
      Array.isArray(q.$and) && q.$and.some((part) => part.roomId === roomId(USER_A, USER_B) && Array.isArray(part.$or)),
    ),
    'history query must include both roomId and explicit sender/receiver participant filter',
  );

  // 2. A fetching history with C sees ONLY A<->C
  const histAC = await fetch(`http://127.0.0.1:${port}/api/chat/history/${USER_C}`, {
    headers: { Authorization: `Bearer ${tokenFor(USER_A)}` },
  });
  assert.equal(histAC.status, 200);
  const rowsAC = await histAC.json();
  assert.deepEqual(rowsAC.map((m) => m.text), ['AC-1']);

  // 3. Poll endpoint filters strictly and rejects invalid peer / cursor
  const pollAB = await fetch(
    `http://127.0.0.1:${port}/api/chat/poll/${USER_B}?after=${encodeURIComponent(new Date(baseTime).toISOString())}`,
    { headers: { Authorization: `Bearer ${tokenFor(USER_A)}` } },
  );
  assert.equal(pollAB.status, 200);
  const polledRows = await pollAB.json();
  assert.deepEqual(polledRows.map((m) => m.text), ['AB-1', 'AB-2']);

  const badPeer = await fetch(`http://127.0.0.1:${port}/api/chat/poll/not-an-id`, {
    headers: { Authorization: `Bearer ${tokenFor(USER_A)}` },
  });
  assert.equal(badPeer.status, 400);

  const badAfter = await fetch(`http://127.0.0.1:${port}/api/chat/poll/${USER_B}?after=not-a-date`, {
    headers: { Authorization: `Bearer ${tokenFor(USER_A)}` },
  });
  assert.equal(badAfter.status, 400);

  // 4. User C cannot open User B's view-once photo addressed to A
  const viewOnceRes = await fetch(
    `http://127.0.0.1:${port}/api/chat/view-once/222222222222222222222222`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenFor(USER_C)}` },
    },
  );
  assert.equal(viewOnceRes.status, 403);

  // 5. User C cannot delete User A's message for everyone
  const deleteRes = await fetch(`http://127.0.0.1:${port}/api/chat/delete`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${tokenFor(USER_C)}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ messageIds: ['111111111111111111111111'], scope: 'everyone' }),
  });
  assert.equal(deleteRes.status, 200);
  const deleteBody = await deleteRes.json();
  assert.deepEqual(deleteBody.deletedIds, []);

  // 6. Conversation list cache is isolated per user (no cross-user cache leak)
  const convARes = await fetch(`http://127.0.0.1:${port}/api/chat/conversations`, {
    headers: { Authorization: `Bearer ${tokenFor(USER_A)}` },
  });
  const convBRes = await fetch(`http://127.0.0.1:${port}/api/chat/conversations`, {
    headers: { Authorization: `Bearer ${tokenFor(USER_B)}` },
  });
  const convCRes = await fetch(`http://127.0.0.1:${port}/api/chat/conversations`, {
    headers: { Authorization: `Bearer ${tokenFor(USER_C)}` },
  });
  assert.equal(convARes.status, 200);
  assert.equal(convBRes.status, 200);
  assert.equal(convCRes.status, 200);
  const convA = await convARes.json();
  const convB = await convBRes.json();
  const convC = await convCRes.json();
  assert.ok(!convA.some((c) => c._id === roomId(USER_B, USER_C)), 'A must never see B<->C conversation');
  assert.ok(!convB.some((c) => c._id === roomId(USER_A, USER_C)), 'B must never see A<->C conversation');
  assert.ok(!convC.some((c) => c._id === roomId(USER_A, USER_B)), 'C must never see A<->B conversation');

  // 7. REST POST /api/chat/send is idempotent on clientMsgId (retry creates no duplicate)
  const restRoutePath = require.resolve('../routes/chat');
  assert.ok(restRoutePath);
  chatTokens.ensureChatSession = async () => ({ ok: true });
  chatTokens.canSendMessage = async () => ({ ok: true });
  blockState.getBlockState = async () => ({ blocked: false, iBlocked: false, theyBlocked: false });
  presence.isUserOnline = async () => false;
  Friendship.findOne = () => makeChain(null);
  ConversationState.findOne = () =>
    makeChain({
      chatSessionExpiresAt: new Date(Date.now() + 3600_000),
      consecutiveMessages: 0,
      waitingForReply: false,
    });
  ConversationState.updateOne = async () => ({ modifiedCount: 1 });
  User.findById = (id) => {
    const u = USERS.get(String(id));
    return makeChain(u ? { ...u, tokens: 100, subscriptionPlan: 'gold', subscriptionExpiresAt: new Date(Date.now() + 86400_000) } : null);
  };
  User.findOne = (filter) => {
    const id = filter?._id || USER_A;
    const u = USERS.get(String(id));
    return makeChain(u ? { ...u, tokens: 100, subscriptionPlan: 'gold', subscriptionExpiresAt: new Date(Date.now() + 86400_000) } : null);
  };
  User.findOneAndUpdate = (filter) => {
    const id = filter?._id || USER_A;
    const u = USERS.get(String(id));
    return makeChain(u ? { ...u, tokens: 90, subscriptionPlan: 'gold', subscriptionExpiresAt: new Date(Date.now() + 86400_000) } : null);
  };

  const appWithSend = express();
  appWithSend.use(express.json());
  appWithSend.use('/api/chat', chatRouter);
  const sendServer = http.createServer(appWithSend);
  await new Promise((r) => sendServer.listen(0, '127.0.0.1', r));
  const sendPort = sendServer.address().port;
  try {
    const beforeCount = store.length;
    const firstSend = await fetch(`http://127.0.0.1:${sendPort}/api/chat/send`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenFor(USER_A)}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        receiverId: USER_B,
        text: 'idempotent-rest-msg',
        type: 'text',
        clientMsgId: 'rest-dup-key-1',
      }),
    });
    assert.equal(firstSend.status, 200);
    const firstBody = await firstSend.json();

    const retrySend = await fetch(`http://127.0.0.1:${sendPort}/api/chat/send`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenFor(USER_A)}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        receiverId: USER_B,
        text: 'idempotent-rest-msg',
        type: 'text',
        clientMsgId: 'rest-dup-key-1',
      }),
    });
    assert.equal(retrySend.status, 200);
    const retryBody = await retrySend.json();
    assert.equal(String(retryBody._id), String(firstBody._id));
    assert.equal(store.length, beforeCount + 1, 'REST retry with same clientMsgId must not create a duplicate');
  } finally {
    await new Promise((r) => sendServer.close(r));
  }
});

test('Socket.IO delivers chat:message, chat:typing, and chat:image-preview strictly to conversation participants', async (t) => {
  const origUserFindById = User.findById;
  const origUserFindByIdAndUpdate = User.findByIdAndUpdate;
  const origMessageFind = Message.find;
  const origMessageFindOne = Message.findOne;
  const origMessageFindById = Message.findById;
  const origMessageCreate = Message.create;
  const origMessageUpdateMany = Message.updateMany;
  const origEnsureChatSession = chatTokens.ensureChatSession;
  const origCanSendMessage = chatTokens.canSendMessage;
  const origInc = chatTokens.incrementMessageCount;
  const origReset = chatTokens.resetMessageCount;
  const origCreateNotif = notifications.createNotification;
  const origGetBlockState = blockState.getBlockState;
  const origPresenceConn = presence.socketConnected;
  const origPresenceDisconn = presence.socketDisconnected;
  const origPresenceOnline = presence.isUserOnline;
  const origForceOffline = presence.forceOffline;
  const origMarkViewing = activeChat.markViewing;
  const origClearViewing = activeChat.clearViewing;
  const origGetViewingSet = activeChat.getViewingSet;
  const origIsViewing = activeChat.isViewingChat;
  const origHasBi = chatMediaAccess.hasBidirectionalChat;
  const origMarkPrivate = mediaStore.markMediaPrivate;
  const origConvUpdateOne = ConversationState.updateOne;
  const origConvFindOne = ConversationState.findOne;
  const origGroupFind = require('../models/GroupConversation').find;
  const GroupConversation = require('../models/GroupConversation');

  const BC_MSG_ID = '999999999999999999999999';
  const socketStore = [];
  let msgSeq = 0;
  User.findById = (id) => makeChain(USERS.get(String(id)) || null);
  User.findByIdAndUpdate = async () => ({});
  Message.find = (filter) =>
    makeChain(socketStore.filter((d) => matchesFilter(d, filter)));
  Message.findOne = (filter) =>
    makeChain(socketStore.find((d) => matchesFilter(d, filter)) || null);
  Message.updateMany = async (filter, update) => {
    let modified = 0;
    for (const d of socketStore) {
      if (matchesFilter(d, filter)) {
        if (update?.$set) Object.assign(d, update.$set);
        modified += 1;
      }
    }
    return { modifiedCount: modified };
  };
  Message.findById = (id) => {
    if (String(id) === BC_MSG_ID) {
      return makeChain({
        _id: BC_MSG_ID,
        roomId: roomId(USER_B, USER_C),
        senderId: USER_B,
        receiverId: USER_C,
        text: 'private-BC-secret',
        type: 'text',
        isDeleted: false,
        viewOnce: false,
        viewOnceOpened: false,
        createdAt: new Date(),
      });
    }
    return makeChain(null);
  };
  Message.create = async (doc) => {
    if (
      doc.clientMsgId &&
      socketStore.some(
        (m) =>
          m.roomId === doc.roomId &&
          String(m.senderId) === String(doc.senderId) &&
          m.clientMsgId === doc.clientMsgId,
      )
    ) {
      const dupErr = new Error('E11000 duplicate key error');
      dupErr.code = 11000;
      throw dupErr;
    }
    msgSeq += 1;
    const saved = {
      ...doc,
      _id: String(msgSeq).padStart(24, '0'),
      createdAt: new Date(),
    };
    socketStore.push(saved);
    return saved;
  };
  chatTokens.ensureChatSession = async () => ({ ok: true });
  chatTokens.canSendMessage = async () => ({ ok: true });
  chatTokens.incrementMessageCount = async () => ({});
  chatTokens.resetMessageCount = async () => ({});
  notifications.createNotification = async () => null;
  blockState.getBlockState = async () => ({ blocked: false, iBlocked: false, theyBlocked: false });
  presence.socketConnected = async () => ({ becameOnline: false });
  presence.socketDisconnected = async () => ({});
  presence.isUserOnline = async () => true;
  presence.forceOffline = async () => ({});
  activeChat.markViewing = async () => {};
  activeChat.clearViewing = async () => {};
  activeChat.getViewingSet = async () => new Set();
  activeChat.isViewingChat = async () => false;
  chatMediaAccess.hasBidirectionalChat = async () => true;
  mediaStore.markMediaPrivate = async () => {};
  ConversationState.updateOne = async () => ({});
  ConversationState.findOne = () => makeChain(null);
  GroupConversation.find = () => makeChain([]);

  const server = http.createServer();
  const io = new Server(server, { cors: { origin: '*' } });
  const socketModPath = require.resolve('../socket/index');
  delete require.cache[socketModPath];
  const initSocket = require('../socket/index');
  initSocket(io);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();

  let sockA;
  let sockB;
  let sockC;
  t.after(async () => {
    try { sockA?.disconnect(); } catch { /* ignore */ }
    try { sockB?.disconnect(); } catch { /* ignore */ }
    try { sockC?.disconnect(); } catch { /* ignore */ }
    await new Promise((r) => io.close(r));
    delete require.cache[socketModPath];
    User.findById = origUserFindById;
    User.findByIdAndUpdate = origUserFindByIdAndUpdate;
    Message.find = origMessageFind;
    Message.findOne = origMessageFindOne;
    Message.findById = origMessageFindById;
    Message.create = origMessageCreate;
    Message.updateMany = origMessageUpdateMany;
    chatTokens.ensureChatSession = origEnsureChatSession;
    chatTokens.canSendMessage = origCanSendMessage;
    chatTokens.incrementMessageCount = origInc;
    chatTokens.resetMessageCount = origReset;
    notifications.createNotification = origCreateNotif;
    blockState.getBlockState = origGetBlockState;
    presence.socketConnected = origPresenceConn;
    presence.socketDisconnected = origPresenceDisconn;
    presence.isUserOnline = origPresenceOnline;
    presence.forceOffline = origForceOffline;
    activeChat.markViewing = origMarkViewing;
    activeChat.clearViewing = origClearViewing;
    activeChat.getViewingSet = origGetViewingSet;
    activeChat.isViewingChat = origIsViewing;
    chatMediaAccess.hasBidirectionalChat = origHasBi;
    mediaStore.markMediaPrivate = origMarkPrivate;
    ConversationState.updateOne = origConvUpdateOne;
    ConversationState.findOne = origConvFindOne;
    GroupConversation.find = origGroupFind;
  });

  [sockA, sockB, sockC] = await Promise.all([
    connectClient(port, tokenFor(USER_A)),
    connectClient(port, tokenFor(USER_B)),
    connectClient(port, tokenFor(USER_C)),
  ]);

  // A & B join A<->B room; C joins A<->C room
  sockA.emit('chat:join', { otherUserId: USER_B });
  sockB.emit('chat:join', { otherUserId: USER_A });
  sockC.emit('chat:join', { otherUserId: USER_A });
  await new Promise((r) => setTimeout(r, 80));

  // 1. A -> B message: only A and B receive it; C gets nothing
  const aRecv1 = waitForEvent(sockA, 'chat:message');
  const bRecv1 = waitForEvent(sockB, 'chat:message');
  const cSilent1 = expectNoEvent(sockC, 'chat:message', 250);
  sockA.emit('chat:message', { receiverId: USER_B, text: 'secret-for-B', clientMsgId: 'opt-1' });
  const [msgOnA, msgOnB] = await Promise.all([aRecv1, bRecv1, cSilent1]);
  assert.equal(msgOnA.roomId, roomId(USER_A, USER_B));
  assert.equal(msgOnB.roomId, roomId(USER_A, USER_B));
  assert.equal(msgOnB.text, 'secret-for-B');

  // 2. C -> A message: only A and C receive it; B gets nothing
  const aRecv2 = waitForEvent(sockA, 'chat:message');
  const cRecv2 = waitForEvent(sockC, 'chat:message');
  const bSilent2 = expectNoEvent(sockB, 'chat:message', 250);
  sockC.emit('chat:message', { receiverId: USER_A, text: 'secret-from-C', clientMsgId: 'opt-2' });
  const [msgACOnA, msgACOnC] = await Promise.all([aRecv2, cRecv2, bSilent2]);
  assert.equal(msgACOnA.roomId, roomId(USER_A, USER_C));
  assert.equal(msgACOnC.roomId, roomId(USER_A, USER_C));
  assert.equal(msgACOnA.text, 'secret-from-C');

  // 3. A typing to B: B receives it with roomId(A, B); C gets nothing
  const bTyping = waitForEvent(sockB, 'chat:typing');
  const cTypingSilent = expectNoEvent(sockC, 'chat:typing', 250);
  sockA.emit('chat:typing', { receiverId: USER_B, isTyping: true });
  const [typingPayload] = await Promise.all([bTyping, cTypingSilent]);
  assert.equal(typingPayload.roomId, roomId(USER_A, USER_B));
  assert.equal(typingPayload.senderId, USER_A);

  // 4. C image-preview to A: A receives it with roomId(A, C); B gets nothing
  const aPreview = waitForEvent(sockA, 'chat:image-preview');
  const bPreviewSilent = expectNoEvent(sockB, 'chat:image-preview', 250);
  sockC.emit('chat:image-preview', {
    receiverId: USER_A,
    clientMsgId: 'opt-img-c',
    mediaThumb: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
  });
  const [previewPayload] = await Promise.all([aPreview, bPreviewSilent]);
  assert.equal(previewPayload.roomId, roomId(USER_A, USER_C));
  assert.equal(previewPayload.senderId, USER_C);

  // 5. Whitespace-padded receiverId is normalized AND cross-room replyTo spoofing is stripped
  const aTrim = waitForEvent(sockA, 'chat:message');
  const bTrim = waitForEvent(sockB, 'chat:message');
  const cTrimSilent = expectNoEvent(sockC, 'chat:message', 250);
  sockA.emit('chat:message', {
    receiverId: `  ${USER_B}  `,
    text: 'trimmed-and-no-spoof',
    replyTo: BC_MSG_ID,
    clientMsgId: 'opt-trim-spoof',
  });
  const [trimOnA, trimOnB] = await Promise.all([aTrim, bTrim, cTrimSilent]);
  assert.equal(trimOnA.receiverId, USER_B);
  assert.equal(trimOnA.roomId, roomId(USER_A, USER_B));
  assert.equal(trimOnB.roomId, roomId(USER_A, USER_B));
  assert.equal(trimOnA.replyTo, null, 'cross-room replyTo from B<->C must be stripped');
  assert.equal(trimOnB.replyTo, null, 'cross-room replyTo from B<->C must be stripped');

  // 6. Disconnect + reconnect User A, re-join room(A, B): B<->C traffic still never reaches A
  sockA.disconnect();
  await new Promise((r) => setTimeout(r, 80));
  const sockAReconnected = await connectClient(port, tokenFor(USER_A));
  sockAReconnected.emit('chat:join', { otherUserId: USER_B });
  await new Promise((r) => setTimeout(r, 80));

  const bBC = waitForEvent(sockB, 'chat:message');
  const cBC = waitForEvent(sockC, 'chat:message');
  const aBCSilent = expectNoEvent(sockAReconnected, 'chat:message', 250);
  sockB.emit('chat:message', { receiverId: USER_C, text: 'after-reconnect-BC', clientMsgId: 'opt-bc' });
  const [bcOnB, bcOnC] = await Promise.all([bBC, cBC, aBCSilent]);
  assert.equal(bcOnB.roomId, roomId(USER_B, USER_C));
  assert.equal(bcOnC.roomId, roomId(USER_B, USER_C));

  // Verify A<->B still works cleanly after reconnect with C silent
  const aAB = waitForEvent(sockAReconnected, 'chat:message');
  const bAB = waitForEvent(sockB, 'chat:message');
  const cABSilent = expectNoEvent(sockC, 'chat:message', 250);
  sockAReconnected.emit('chat:message', { receiverId: USER_B, text: 'after-reconnect-AB', clientMsgId: 'opt-ab2' });
  const [abOnA, abOnB] = await Promise.all([aAB, bAB, cABSilent]);
  assert.equal(abOnA.roomId, roomId(USER_A, USER_B));
  assert.equal(abOnB.text, 'after-reconnect-AB');

  // 7. Rapid sending of 20 messages A -> B: all 20 delivered, 0 to C
  const receivedByB = [];
  const receivedByC = [];
  const onBRapid = (m) => receivedByB.push(m);
  const onCRapid = (m) => receivedByC.push(m);
  sockB.on('chat:message', onBRapid);
  sockC.on('chat:message', onCRapid);

  const countBeforeRapid = socketStore.length;
  for (let i = 1; i <= 20; i += 1) {
    sockAReconnected.emit('chat:message', {
      receiverId: USER_B,
      text: `rapid-${i}`,
      clientMsgId: `rapid-key-${i}`,
    });
  }

  const deadline = Date.now() + 3000;
  while (receivedByB.length < 20 && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 25));
  }
  await new Promise((r) => setTimeout(r, 150));
  sockB.off('chat:message', onBRapid);
  sockC.off('chat:message', onCRapid);

  assert.equal(receivedByB.length, 20, 'all 20 rapid messages must reach B');
  assert.equal(receivedByC.length, 0, 'zero rapid A->B messages may reach C');
  assert.equal(new Set(receivedByB.map((m) => String(m._id))).size, 20, 'all 20 must have distinct IDs');
  assert.equal(socketStore.length, countBeforeRapid + 20);

  // 8. Socket.IO retry with duplicate clientMsgId: returns existing row via ack + echo, no duplicate saved or pushed to B
  const dupAckPromise = waitForEvent(sockAReconnected, 'chat:message');
  const bNoDup = expectNoEvent(sockB, 'chat:message', 200);
  const dupCb = await new Promise((resolve) => {
    sockAReconnected.emit(
      'chat:message',
      {
        receiverId: USER_B,
        text: 'rapid-20',
        clientMsgId: 'rapid-key-20',
      },
      resolve,
    );
  });
  const [dupAck] = await Promise.all([dupAckPromise, bNoDup]);
  assert.equal(dupCb.ok, true);
  assert.equal(dupCb.message.clientMsgId, 'rapid-key-20');
  assert.equal(dupCb.message.text, 'rapid-20');
  assert.equal(dupAck.clientMsgId, 'rapid-key-20');
  assert.equal(dupAck.text, 'rapid-20');
  assert.equal(socketStore.length, countBeforeRapid + 20, 'duplicate clientMsgId must not create a second DB row');

  // 9. Fresh message ack callback returns saved server payload immediately
  const bFresh = waitForEvent(sockB, 'chat:message');
  const freshCb = await new Promise((resolve) => {
    sockAReconnected.emit(
      'chat:message',
      {
        receiverId: USER_B,
        text: 'instant-ack-check',
        clientMsgId: 'ack-key-1',
      },
      resolve,
    );
  });
  const freshOnB = await bFresh;
  assert.equal(freshCb.ok, true);
  assert.equal(freshCb.message.text, 'instant-ack-check');
  assert.equal(freshCb.message.roomId, roomId(USER_A, USER_B));
  assert.equal(freshCb.message.delivered, false, 'must stay undelivered until recipient device acknowledges receipt');
  assert.equal(freshCb.message.clientMsgId, 'ack-key-1');
  assert.equal(String(freshCb.message._id), String(freshOnB._id));

  // 9b. Real recipient device ack flips delivered -> true and notifies sender (not C)
  const aDelivered = waitForEvent(sockAReconnected, 'chat:delivered');
  const cDeliveredSilent = expectNoEvent(sockC, 'chat:delivered', 200);
  sockB.emit('chat:delivered-ack', {
    otherUserId: USER_A,
    messageIds: [String(freshOnB._id)],
  });
  const [delivPayload] = await Promise.all([aDelivered, cDeliveredSilent]);
  assert.equal(delivPayload.roomId, roomId(USER_A, USER_B));
  assert.ok(delivPayload.messageIds.includes(String(freshOnB._id)));

  // 10. chat:read immediately sends blue-tick read receipt to sender (and not to C)
  const aReadReceipt = waitForEvent(sockAReconnected, 'chat:read');
  const cReadSilent = expectNoEvent(sockC, 'chat:read', 200);
  sockB.emit('chat:read', { otherUserId: USER_A });
  const [readPayload] = await Promise.all([aReadReceipt, cReadSilent]);
  assert.equal(readPayload.by, USER_B);
  assert.equal(readPayload.roomId, roomId(USER_A, USER_B));
  assert.ok(readPayload.messageIds.includes(String(freshOnB._id)));

  // 11. Unjoined receiver (on Chat List / Discover tab) STILL receives chat:message + chat:notification via user:{id}
  sockB.emit('chat:leave', { otherUserId: USER_A });
  await new Promise((r) => setTimeout(r, 60));
  const bUnjoinedMsg = waitForEvent(sockB, 'chat:message');
  const bUnjoinedNotif = waitForEvent(sockB, 'chat:notification');
  const cUnjoinedSilent = expectNoEvent(sockC, 'chat:message', 200);
  sockAReconnected.emit('chat:message', {
    receiverId: USER_B,
    text: 'while-B-on-chat-list',
    clientMsgId: 'sync-unjoined-1',
  });
  const [unjoinedMsg, unjoinedNotif] = await Promise.all([
    bUnjoinedMsg,
    bUnjoinedNotif,
    cUnjoinedSilent,
  ]);
  assert.equal(unjoinedMsg.text, 'while-B-on-chat-list');
  assert.equal(unjoinedMsg.roomId, roomId(USER_A, USER_B));
  assert.equal(unjoinedNotif.from, USER_A);
  assert.equal(unjoinedNotif.roomId, roomId(USER_A, USER_B));

  // 12. Dual-socket sender sync: active socket gets 1 echo + sibling socket gets 1 echo; C gets 0
  const sockASibling = await connectClient(port, tokenFor(USER_A));
  let activeCount = 0;
  let siblingCount = 0;
  const onAActive = (m) => { if (m.clientMsgId === 'sync-dual-1') activeCount += 1; };
  const onASibling = (m) => { if (m.clientMsgId === 'sync-dual-1') siblingCount += 1; };
  sockAReconnected.on('chat:message', onAActive);
  sockASibling.on('chat:message', onASibling);
  const bDualMsg = waitForEvent(sockB, 'chat:message');
  const cDualSilent = expectNoEvent(sockC, 'chat:message', 200);
  const dualCb = await new Promise((resolve) => {
    sockAReconnected.emit(
      'chat:message',
      {
        receiverId: USER_B,
        text: 'dual-socket-sync',
        clientMsgId: 'sync-dual-1',
      },
      resolve,
    );
  });
  await Promise.all([bDualMsg, cDualSilent]);
  await new Promise((r) => setTimeout(r, 80));
  sockAReconnected.off('chat:message', onAActive);
  sockASibling.off('chat:message', onASibling);
  assert.equal(dualCb.ok, true);
  assert.equal(activeCount, 1, 'emitting socket must receive exactly one echo (no double delivery)');
  assert.equal(siblingCount, 1, 'sibling sender socket must also stay synced');
  sockASibling.disconnect();

  // 13. Offline receiver -> reconnect + chat:join -> receives live messages immediately & missed rows exist in store
  const beforeOfflineAt = Date.now();
  sockB.disconnect();
  await new Promise((r) => setTimeout(r, 80));
  const offCb1 = await new Promise((resolve) => {
    sockAReconnected.emit(
      'chat:message',
      { receiverId: USER_B, text: 'missed-while-offline-1', clientMsgId: 'off-1' },
      resolve,
    );
  });
  const offCb2 = await new Promise((resolve) => {
    sockAReconnected.emit(
      'chat:message',
      { receiverId: USER_B, text: 'missed-while-offline-2', clientMsgId: 'off-2' },
      resolve,
    );
  });
  assert.equal(offCb1.ok, true);
  assert.equal(offCb2.ok, true);
  const missedInRoom = socketStore.filter(
    (m) =>
      m.roomId === roomId(USER_A, USER_B) &&
      new Date(m.createdAt).getTime() >= beforeOfflineAt - 10,
  );
  assert.ok(missedInRoom.some((m) => m.text === 'missed-while-offline-1'));
  assert.ok(missedInRoom.some((m) => m.text === 'missed-while-offline-2'));

  const sockBReconnected = await connectClient(port, tokenFor(USER_B));
  sockBReconnected.emit('chat:join', { otherUserId: USER_A });
  await new Promise((r) => setTimeout(r, 80));
  const bAfterRec = waitForEvent(sockBReconnected, 'chat:message');
  const cAfterRecSilent = expectNoEvent(sockC, 'chat:message', 200);
  sockAReconnected.emit('chat:message', {
    receiverId: USER_B,
    text: 'live-after-B-reconnect',
    clientMsgId: 'off-3',
  });
  const [liveAfterRec] = await Promise.all([bAfterRec, cAfterRecSilent]);
  assert.equal(liveAfterRec.text, 'live-after-B-reconnect');
  assert.equal(liveAfterRec.roomId, roomId(USER_A, USER_B));

  sockBReconnected.disconnect();
  sockAReconnected.disconnect();
});

test('canSendMessage text fast path executes a single ConversationState.findOne and zero User.findById', async (t) => {
  const origUserFindById = User.findById;
  const origConvFindOne = ConversationState.findOne;
  const origConvCreate = ConversationState.create;
  let userCalls = 0;
  let convCalls = 0;
  let createCalls = 0;

  User.findById = () => {
    userCalls += 1;
    return makeChain(null);
  };
  ConversationState.findOne = () => {
    convCalls += 1;
    return makeChain(null);
  };
  ConversationState.create = async () => {
    createCalls += 1;
    return {};
  };
  t.after(() => {
    User.findById = origUserFindById;
    ConversationState.findOne = origConvFindOne;
    ConversationState.create = origConvCreate;
  });

  const res = await chatTokens.canSendMessage(USER_A, USER_B, 'text');
  assert.equal(res.ok, true);
  assert.equal(res.consecutiveCount, 0);
  assert.equal(userCalls, 0, 'text fast path must not query User.findById');
  assert.equal(convCalls, 1, 'text fast path must run exactly one ConversationState.findOne');
  assert.equal(createCalls, 0, 'text fast path must not synchronously create ConversationState');
});
