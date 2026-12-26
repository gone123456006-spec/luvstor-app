/**
 * Mandatory 3-account (A, B, C) end-to-end real-time synchronization test suite.
 *
 * Tests the full message lifecycle:
 *   Sender -> Socket.IO -> MongoDB (in-memory unique-index stub) -> Socket.IO ->
 *   Receiver unified single-event pipeline:
 *     (A) threadCache (Frame-1 instant open)
 *     (B) active conversation screen state
 *     (C) Chats list (preview, timestamp, sort order, unread count)
 *     (D) navigation badge (strictly derived from Chats list unreads)
 *
 * Scenarios covered:
 *   1. Receiver B on the Chats list
 *   2. Receiver B already inside A <-> B conversation
 *   3. Receiver B on another app screen (Discover)
 *   4. Multiple simultaneous conversations (A<->B, C<->B, A<->C)
 *   5. Internet disconnection & reconnection with missed-message catch-up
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

process.env.JWT_SECRET = process.env.JWT_SECRET || 'chat-sync-e2e-test-secret';

const Message = require('../models/Message');
const User = require('../models/User');
const Friendship = require('../models/Friendship');
const ConversationState = require('../models/ConversationState');
const cache = require('../utils/cache');
const {
  setCachedActiveDevice,
  invalidateActiveDevice,
} = require('../utils/deviceSessionCache');
const chatTokens = require('../services/chatTokens');
const notifications = require('../services/notifications');
const blockState = require('../utils/blockState');
const presence = require('../utils/presence');
const activeChat = require('../utils/activeChat');
const chatMediaAccess = require('../utils/chatMediaAccess');
const mediaStore = require('../services/mediaStore');
const chatRouter = require('../routes/chat');

const USER_A = '111111111111111111111111';
const USER_B = '222222222222222222222222';
const USER_C = '333333333333333333333333';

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
      if ('$ne' in cond && val === (cond.$ne != null ? String(cond.$ne) : cond.$ne)) return false;
      if ('$nin' in cond) {
        const arr = Array.isArray(raw) ? raw.map(String) : [];
        if (cond.$nin.some((x) => arr.includes(String(x)))) return false;
      }
      if ('$in' in cond && !cond.$in.map(String).includes(String(val))) return false;
      if ('$gt' in cond && !(new Date(raw).getTime() > new Date(cond.$gt).getTime())) return false;
      if ('$lt' in cond && !(new Date(raw).getTime() < new Date(cond.$lt).getTime())) return false;
    } else if (String(val) !== String(cond)) {
      return false;
    }
  }
  return true;
}

/**
 * Mirrors the exact unified single-event frontend pipeline introduced in
 * SocketContext.tsx + chat.tsx + messages/[id].tsx.
 */
function createVirtualClient(userId, port, isolationMod) {
  const { canonicalRoomId, belongsToConversation, compareMessagesChronologically } = isolationMod;
  const state = {
    userId,
    screen: 'discover', // 'discover' | 'chats' | 'thread'
    activePeerId: null,
    chats: [], // [{ otherId, name, lastMessage, lastMessageAt, unread }]
    threads: new Map(), // peerId -> [{ _id, roomId, sender, text, createdAt }]
    activeMessages: [],
    navBadge: 0,
    rawEvents: [],
    socket: null,
  };

  function deriveNavBadge() {
    state.navBadge = state.chats.reduce((sum, r) => sum + Math.max(0, r.unread || 0), 0);
  }

  function applyMessage(msg) {
    if (msg?.undelivered && String(msg.receiverId) === userId) return;
    const senderId = String(msg?.senderId || '').trim();
    const receiverId = String(msg?.receiverId || '').trim();
    if (!senderId || !receiverId) return;
    if (senderId !== userId && receiverId !== userId) return;
    const otherId = senderId === userId ? receiverId : senderId;
    const expectedRoom = canonicalRoomId(userId, otherId);
    if (msg.roomId && String(msg.roomId).trim() !== expectedRoom) return;
    const fromMe = senderId === userId;
    const onThatChat = state.screen === 'thread' && state.activePeerId === otherId;
    const createdAt = new Date(msg.createdAt).getTime();

    const mapped = {
      _id: String(msg._id),
      roomId: expectedRoom,
      sender: fromMe ? 'me' : 'other',
      text: msg.text || '',
      createdAt,
    };

    // Step A: threadCache update
    const list = state.threads.get(otherId) || [];
    if (!list.some((m) => m._id === mapped._id)) {
      const nextThread = [...list, mapped].sort(compareMessagesChronologically);
      state.threads.set(otherId, nextThread);
    }

    // Step B: active conversation state update (only if open & strictly isolated)
    if (onThatChat && belongsToConversation(msg, userId, otherId)) {
      if (!state.activeMessages.some((m) => m._id === mapped._id)) {
        state.activeMessages = [...state.activeMessages, mapped].sort(compareMessagesChronologically);
      }
    }

    // Step C: Chats list update (latest preview, timestamp, top sort, unread)
    const idx = state.chats.findIndex((r) => r.otherId === otherId);
    const prevRow = idx >= 0 ? state.chats[idx] : null;
    const unread =
      fromMe || onThatChat
        ? 0
        : (prevRow?.unread || 0) + (list.some((m) => m._id === mapped._id) ? 0 : 1);
    const nextRow = {
      otherId,
      name: fromMe ? prevRow?.name || USERS.get(otherId)?.name || 'User' : msg.fromName || prevRow?.name || 'User',
      lastMessage: fromMe ? `You: ${mapped.text}` : mapped.text,
      lastMessageAt: Math.max(prevRow?.lastMessageAt || 0, createdAt),
      unread,
    };
    const rest = state.chats.filter((r) => r.otherId !== otherId);
    state.chats = [nextRow, ...rest].sort((a, b) => b.lastMessageAt - a.lastMessageAt);

    // Step D: Navigation badge strictly derived from Chats list
    deriveNavBadge();
  }

  function attachListeners(socket) {
    socket.on('chat:message', (msg) => {
      state.rawEvents.push(msg);
      applyMessage(msg);
    });
  }

  return {
    state,
    applyMessage,
    async connect() {
      const socket = ioClient(`http://127.0.0.1:${port}`, {
        transports: ['websocket', 'polling'],
        auth: { token: tokenFor(userId) },
        reconnection: false,
      });
      attachListeners(socket);
      await new Promise((resolve, reject) => {
        socket.once('connect', resolve);
        socket.once('connect_error', reject);
      });
      state.socket = socket;
    },
    disconnect() {
      state.socket?.disconnect();
      state.socket = null;
    },
    openScreen(screen, peerId = null) {
      state.screen = screen;
      state.activePeerId = screen === 'thread' ? peerId : null;
      if (screen === 'thread' && peerId) {
        state.activeMessages = [...(state.threads.get(peerId) || [])];
        state.chats = state.chats.map((r) => (r.otherId === peerId ? { ...r, unread: 0 } : r));
        deriveNavBadge();
      }
    },
    async joinRoom(peerId) {
      await new Promise((resolve) => {
        state.socket.emit('chat:join', { otherUserId: peerId }, resolve);
      });
    },
    async sendText(receiverId, text, clientMsgId) {
      const ack = await new Promise((resolve) => {
        state.socket.emit('chat:message', { receiverId, text, type: 'text', clientMsgId }, resolve);
      });
      if (ack?.ok && ack.message) applyMessage(ack.message);
      return ack;
    },
    async syncAfterReconnect(peerIds) {
      for (const peerId of peerIds) {
        const res = await fetch(`http://127.0.0.1:${port}/api/chat/poll/${peerId}?after=${encodeURIComponent(new Date(0).toISOString())}`, {
          headers: { Authorization: `Bearer ${tokenFor(userId)}` },
        });
        const rows = await res.json();
        for (const msg of rows) applyMessage(msg);
      }
      const convRes = await fetch(`http://127.0.0.1:${port}/api/chat/conversations?fresh=1`, {
        headers: { Authorization: `Bearer ${tokenFor(userId)}` },
      });
      const convs = await convRes.json();
      assert.ok(Array.isArray(convs));
    },
  };
}

test('3-account E2E real-time sync: Chats list, open thread, other screen, multi-chat & reconnect', async (t) => {
  const isolationUrl = pathToFileURL(path.resolve(__dirname, '../../frontend/utils/chatIsolation.ts')).href;
  const isolationMod = await import(isolationUrl);

  const orig = {
    userFind: User.find,
    userFindById: User.findById,
    userFindByIdAndUpdate: User.findByIdAndUpdate,
    msgFind: Message.find,
    msgFindOne: Message.findOne,
    msgFindById: Message.findById,
    msgCreate: Message.create,
    msgUpdateMany: Message.updateMany,
    msgAggregate: Message.aggregate,
    msgDistinct: Message.distinct,
    friendshipFind: Friendship.find,
    friendshipFindOne: Friendship.findOne,
    stateFind: ConversationState.find,
    stateFindOne: ConversationState.findOne,
    stateUpdateOne: ConversationState.updateOne,
    ensureSession: chatTokens.ensureChatSession,
    canSend: chatTokens.canSendMessage,
    incCount: chatTokens.incrementMessageCount,
    resetCount: chatTokens.resetMessageCount,
    createNotif: notifications.createNotification,
    getBlockState: blockState.getBlockState,
    pConn: presence.socketConnected,
    pDisc: presence.socketDisconnected,
    pOnline: presence.isUserOnline,
    pForce: presence.forceOffline,
    aMark: activeChat.markViewing,
    aClear: activeChat.clearViewing,
    aGet: activeChat.getViewingSet,
    aIs: activeChat.isViewingChat,
    hasBi: chatMediaAccess.hasBidirectionalChat,
    markPriv: mediaStore.markMediaPrivate,
  };

  const store = [];
  let seq = 0;

  for (const [uid, u] of USERS.entries()) setCachedActiveDevice(uid, u.activeDeviceId);

  User.find = (filter) => {
    const ids = filter?._id?.$in?.map(String) || [];
    return makeChain(ids.map((id) => USERS.get(id)).filter(Boolean));
  };
  User.findById = (id) => makeChain(USERS.get(String(id)) || null);
  User.findByIdAndUpdate = async () => ({});
  Message.find = (filter) => makeChain(store.filter((d) => matchesFilter(d, filter)));
  Message.findOne = (filter) => makeChain(store.find((d) => matchesFilter(d, filter)) || null);
  Message.findById = (id) => makeChain(store.find((d) => String(d._id) === String(id)) || null);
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
      const err = new Error('E11000 duplicate key');
      err.code = 11000;
      throw err;
    }
    seq += 1;
    const row = {
      ...doc,
      _id: String(seq).padStart(24, '0'),
      createdAt: new Date(Date.now() + seq),
      toJSON() {
        return { ...this };
      },
    };
    store.push(row);
    return row;
  };
  Message.updateMany = async (filter, update) => {
    let modifiedCount = 0;
    for (const d of store) {
      if (matchesFilter(d, filter)) {
        if (update?.$set) Object.assign(d, update.$set);
        modifiedCount += 1;
      }
    }
    return { modifiedCount };
  };
  Message.distinct = async () => [];
  Message.aggregate = async (pipeline) => {
    const match = pipeline[0]?.$match || {};
    const matched = store.filter((d) => matchesFilter(d, match));
    const byRoom = new Map();
    for (const m of matched.sort((a, b) => b.createdAt - a.createdAt)) {
      if (!byRoom.has(m.roomId)) {
        byRoom.set(m.roomId, { _id: m.roomId, lastMessage: m, unreadCount: 0, sentByMe: 0, receivedByMe: 0 });
      }
    }
    return Array.from(byRoom.values());
  };
  Friendship.find = () => makeChain([]);
  Friendship.findOne = () => makeChain(null);
  ConversationState.find = () => makeChain([]);
  ConversationState.findOne = () => makeChain(null);
  ConversationState.updateOne = async () => ({ modifiedCount: 0 });
  chatTokens.ensureChatSession = async () => ({ ok: true });
  chatTokens.canSendMessage = async () => ({ ok: true });
  chatTokens.incrementMessageCount = async () => ({});
  chatTokens.resetMessageCount = async () => ({});
  notifications.createNotification = async () => null;
  blockState.getBlockState = async () => ({ blocked: false, iBlocked: false, theyBlocked: false });
  presence.socketConnected = async () => ({ becameOnline: false });
  presence.socketDisconnected = async () => ({});
  presence.isUserOnline = async () => true;
  presence.forceOffline = async () => {};
  activeChat.markViewing = async () => {};
  activeChat.clearViewing = async () => {};
  activeChat.getViewingSet = async () => [];
  activeChat.isViewingChat = async () => false;
  chatMediaAccess.hasBidirectionalChat = async () => true;
  mediaStore.markMediaPrivate = async () => {};

  const app = express();
  app.use(express.json());
  const server = http.createServer(app);
  const io = new Server(server, { cors: { origin: '*' }, perMessageDeflate: false });
  app.set('io', io);
  app.use('/api/chat', chatRouter);

  const socketModPath = require.resolve('../socket/index');
  delete require.cache[socketModPath];
  require('../socket/index')(io);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();

  const clientA = createVirtualClient(USER_A, port, isolationMod);
  const clientB = createVirtualClient(USER_B, port, isolationMod);
  const clientC = createVirtualClient(USER_C, port, isolationMod);

  t.after(async () => {
    clientA.disconnect();
    clientB.disconnect();
    clientC.disconnect();
    await new Promise((r) => io.close(r));
    delete require.cache[socketModPath];
    User.find = orig.userFind;
    User.findById = orig.userFindById;
    User.findByIdAndUpdate = orig.userFindByIdAndUpdate;
    Message.find = orig.msgFind;
    Message.findOne = orig.msgFindOne;
    Message.findById = orig.msgFindById;
    Message.create = orig.msgCreate;
    Message.updateMany = orig.msgUpdateMany;
    Message.aggregate = orig.msgAggregate;
    Message.distinct = orig.msgDistinct;
    Friendship.find = orig.friendshipFind;
    Friendship.findOne = orig.friendshipFindOne;
    ConversationState.find = orig.stateFind;
    ConversationState.findOne = orig.stateFindOne;
    ConversationState.updateOne = orig.stateUpdateOne;
    chatTokens.ensureChatSession = orig.ensureSession;
    chatTokens.canSendMessage = orig.canSend;
    chatTokens.incrementMessageCount = orig.incCount;
    chatTokens.resetMessageCount = orig.resetCount;
    notifications.createNotification = orig.createNotif;
    blockState.getBlockState = orig.getBlockState;
    presence.socketConnected = orig.pConn;
    presence.socketDisconnected = orig.pDisc;
    presence.isUserOnline = orig.pOnline;
    presence.forceOffline = orig.pForce;
    activeChat.markViewing = orig.aMark;
    activeChat.clearViewing = orig.aClear;
    activeChat.getViewingSet = orig.aGet;
    activeChat.isViewingChat = orig.aIs;
    chatMediaAccess.hasBidirectionalChat = orig.hasBi;
    mediaStore.markMediaPrivate = orig.markPriv;
    for (const uid of USERS.keys()) invalidateActiveDevice(uid);
    cache._resetMemory();
  });

  await Promise.all([clientA.connect(), clientB.connect(), clientC.connect()]);
  const wait = (ms = 80) => new Promise((r) => setTimeout(r, ms));

  // Scenario 1: Receiver B on the Chats list (NOT inside thread)
  clientB.openScreen('chats');
  clientC.openScreen('chats');
  const ack1 = await clientA.sendText(USER_B, 'hello-on-chats-list', 'e2e-1');
  assert.equal(ack1.ok, true);
  await wait();
  assert.equal(clientB.state.navBadge, 1);
  assert.equal(clientB.state.chats[0].otherId, USER_A);
  assert.equal(clientB.state.chats[0].lastMessage, 'hello-on-chats-list');
  assert.equal(clientB.state.chats[0].unread, 1);
  assert.equal(clientB.state.threads.get(USER_A).length, 1);
  assert.equal(clientC.state.rawEvents.length, 0);
  assert.equal(clientC.state.navBadge, 0);

  // Scenario 2: Receiver B already inside A <-> B conversation
  clientB.openScreen('thread', USER_A);
  await clientB.joinRoom(USER_A);
  assert.equal(clientB.state.navBadge, 0);
  assert.equal(clientB.state.activeMessages.length, 1);
  await clientA.sendText(USER_B, 'hello-inside-thread', 'e2e-2');
  await wait();
  assert.equal(clientB.state.activeMessages.length, 2);
  assert.equal(clientB.state.activeMessages[1].text, 'hello-inside-thread');
  assert.equal(clientB.state.chats[0].lastMessage, 'hello-inside-thread');
  assert.equal(clientB.state.navBadge, 0);
  assert.equal(clientC.state.rawEvents.length, 0);

  // Scenario 3: Receiver B on another app screen (Discover)
  clientB.openScreen('discover');
  await clientA.sendText(USER_B, 'hello-on-discover', 'e2e-3');
  await wait();
  assert.equal(clientB.state.navBadge, 1);
  assert.equal(clientB.state.chats[0].lastMessage, 'hello-on-discover');
  assert.equal(clientB.state.chats[0].unread, 1);
  assert.equal(clientB.state.threads.get(USER_A).at(-1).text, 'hello-on-discover');
  assert.equal(clientC.state.rawEvents.length, 0);

  // Scenario 4: Multiple simultaneous conversations (A->B, C->B, A->C)
  clientB.openScreen('chats');
  await Promise.all([
    clientA.sendText(USER_B, 'sim-AB-1', 'e2e-4-ab1'),
    clientC.sendText(USER_B, 'sim-CB-1', 'e2e-4-cb1'),
    clientA.sendText(USER_C, 'sim-AC-1', 'e2e-4-ac1'),
    clientC.sendText(USER_B, 'sim-CB-2', 'e2e-4-cb2'),
  ]);
  await wait(120);
  assert.equal(clientB.state.navBadge, 4); // 2 from A (incl. e2e-3) + 2 from C
  assert.equal(
    clientB.state.navBadge,
    clientB.state.chats.reduce((s, r) => s + r.unread, 0),
  );
  assert.ok(clientB.state.threads.get(USER_A).every((m) => m.roomId === roomId(USER_A, USER_B)));
  assert.ok(clientB.state.threads.get(USER_C).every((m) => m.roomId === roomId(USER_B, USER_C)));
  assert.equal(clientC.state.navBadge, 1); // ONLY sim-AC-1
  assert.equal(clientC.state.chats.find((r) => r.otherId === USER_A).lastMessage, 'sim-AC-1');

  // Scenario 5: Disconnect & reconnect with missed-message catch-up
  clientB.disconnect();
  await wait(60);
  await Promise.all([
    clientA.sendText(USER_B, 'offline-AB-1', 'e2e-5-ab1'),
    clientA.sendText(USER_B, 'offline-AB-2', 'e2e-5-ab2'),
    clientC.sendText(USER_B, 'offline-CB-1', 'e2e-5-cb1'),
  ]);
  await clientB.connect();
  await clientB.syncAfterReconnect([USER_A, USER_C]);
  assert.equal(clientB.state.navBadge, 7);
  assert.equal(
    clientB.state.threads.get(USER_A).map((m) => m.text).slice(-2).join(','),
    'offline-AB-1,offline-AB-2',
  );
  assert.equal(clientB.state.threads.get(USER_C).at(-1).text, 'offline-CB-1');
  // No duplicates across reconnect
  const aIds = clientB.state.threads.get(USER_A).map((m) => m._id);
  assert.equal(new Set(aIds).size, aIds.length);
  // Live delivery immediately resumes after reconnect
  await clientA.sendText(USER_B, 'after-reconnect-live', 'e2e-5-live');
  await wait();
  assert.equal(clientB.state.threads.get(USER_A).at(-1).text, 'after-reconnect-live');
  assert.equal(clientB.state.chats[0].lastMessage, 'after-reconnect-live');
  assert.equal(clientB.state.navBadge, 8);
});
