const jwt = require('jsonwebtoken');
const Message = require('../models/Message');
const User = require('../models/User');
const Friendship = require('../models/Friendship');
const ConversationState = require('../models/ConversationState');
const { 
  ensureChatSession, 
  canSendMessage, 
  incrementMessageCount, 
  resetMessageCount 
} = require('../services/chatTokens');
const { createNotification } = require('../services/notifications');
const { getBlockState } = require('../utils/blockState');
const {
  markViewing,
  touchViewing,
  clearViewing,
  isViewingChat,
  getViewingSet,
} = require('../utils/activeChat');
const presence = require('../utils/presence');
const { notifyUser } = require('../utils/realtime');
const { isReady: redisReady } = require('../utils/redis');
const calls = require('../services/calls');
const exploreMatchmaking = require('../services/exploreMatchmaking');
const { hasBidirectionalChat } = require('../utils/chatMediaAccess');
const { toPersistentMediaUrl } = require('../utils/mediaUrl');
const { signMediaUrl } = require('../utils/mediaSign');
const { markMediaPrivate } = require('../services/mediaStore');
const { checkDiscoverPremiumAccess } = require('../services/discoverPremium');

function normalizeMessageMediaUrl(url) {
  const n = toPersistentMediaUrl(url);
  return n || null;
}
// Helper: mutual like / friends (calls unlock)
async function areFriends(userId1, userId2) {
  const { userA, userB } = Friendship.getSortedPair(userId1, userId2);
  const friendship = await Friendship.findOne({
    userA,
    userB,
    status: { $in: ['friends', 'mutual_match'] },
  });
  return !!friendship;
}

// Helper: validate 24-hex Mongo ObjectId string
function isValidObjectId(v) {
  return typeof v === 'string' && /^[0-9a-f]{24}$/i.test(v);
}

// Helper: generate a consistent room ID from two user IDs
function roomId(a, b) {
  return [String(a), String(b)].sort().join('_');
}

const MAX_MEDIA_THUMB_CHARS = 16000;

function sanitizeMediaThumb(raw) {
  if (typeof raw !== 'string') return null;
  const thumb = raw.trim();
  if (!thumb || thumb.length > MAX_MEDIA_THUMB_CHARS) return null;
  if (!/^data:image\/(jpeg|jpg|png|webp);base64,/i.test(thumb)) return null;
  return thumb;
}

/** Reply quotes must never expose view-once media or leak peer E2EE envelopes. */
function shapeReplyToSnapshot(parent, viewerId) {
  if (!parent) return null;
  const isViewOnce = !!parent.viewOnce;
  return {
    _id: parent._id,
    senderId: parent.senderId,
    receiverId: parent.receiverId || null,
    text: parent.isDeleted ? '' : parent.text || '',
    type: parent.type || 'text',
    mediaUrl:
      parent.isDeleted || isViewOnce
        ? null
        : signMediaUrl(normalizeMessageMediaUrl(parent.mediaUrl)),
    isDeleted: !!parent.isDeleted,
    viewOnce: isViewOnce,
    viewOnceOpened: !!parent.viewOnceOpened,
    isEncrypted: !!parent.isEncrypted,
    senderDeviceId: parent.senderDeviceId || null,
    editedAt: parent.editedAt || null,
    clientMsgId: parent.clientMsgId || null,
    encryptedPayloads:
      !parent.isDeleted && viewerId && Array.isArray(parent.encryptedPayloads)
        ? parent.encryptedPayloads.filter(
            (p) => String(p?.recipientUserId || '') === String(viewerId),
          )
        : [],
    createdAt: parent.createdAt,
  };
}

const REPLY_TO_SELECT =
  'senderId receiverId text type mediaUrl isDeleted viewOnce viewOnceOpened isEncrypted senderDeviceId encryptedPayloads editedAt clientMsgId createdAt';

module.exports = function initSocket(io) {
  calls.setIo(io);
  /** Throttle Mongo lastSeen writes — Redis TTL is the live source of truth. */
  const lastSeenWriteAt = new Map();
  /** uid → timeout — finalize Offline after disconnect grace (app kill / drop). */
  const pendingOfflineTimers = new Map();

  // Map: userId → socket.id (latest socket for direct messaging)
  const onlineUsers = new Map();
  // Map: userId → Set of socket.ids (support SocketContext + chat screen sockets)
  const onlineSockets = new Map();
  // Bounded idempotency cache: `${room}:${uid}:${clientMsgId}` → { payload, at }
  const RECENT_MSG_TTL_MS = 5 * 60_000;
  const RECENT_MSG_MAX = 5_000;
  const recentClientMsgIds = new Map();
  const getCachedClientMsg = (key) => {
    const hit = recentClientMsgIds.get(key);
    if (!hit) return null;
    if (Date.now() - hit.at > RECENT_MSG_TTL_MS) {
      recentClientMsgIds.delete(key);
      return null;
    }
    return hit.payload;
  };
  const setCachedClientMsg = (key, payload) => {
    if (recentClientMsgIds.size >= RECENT_MSG_MAX) {
      const oldest = recentClientMsgIds.keys().next().value;
      if (oldest !== undefined) recentClientMsgIds.delete(oldest);
    }
    recentClientMsgIds.set(key, { payload, at: Date.now() });
  };
  // Expose for REST routes (e.g. delete notify)
  io.onlineUsers = onlineUsers;
  io.onlineSockets = onlineSockets;
  const setPrimarySocket = (userId) => {
    const set = onlineSockets.get(String(userId));
    if (set && set.size > 0) {
      onlineUsers.set(String(userId), [...set][set.size - 1]);
    } else {
      onlineUsers.delete(String(userId));
    }
  };

  const cancelPendingOffline = (userId) => {
    const uid = String(userId);
    const t = pendingOfflineTimers.get(uid);
    if (t) clearTimeout(t);
    pendingOfflineTimers.delete(uid);
  };

  const emitUserOffline = async (
    userId,
    { broadcastSocket, touchLastSeen = true } = {},
  ) => {
    const uid = String(userId);
    const now = new Date();
    const update = touchLastSeen
      ? { isOnline: false, lastSeen: now }
      : { isOnline: false };
    const doc = await User.findByIdAndUpdate(uid, update, {
      new: true,
      select: 'lastSeen',
    }).lean();
    const lastSeenIso = doc?.lastSeen
      ? new Date(doc.lastSeen).toISOString()
      : now.toISOString();
    const payload = {
      userId: uid,
      isOnline: false,
      lastSeen: lastSeenIso,
    };
    if (broadcastSocket) {
      broadcastSocket.broadcast.emit('user:offline', payload);
    } else {
      io.emit('user:offline', payload);
    }
  };

  const finalizeOffline = async (userId, { broadcastSocket } = {}) => {
    const uid = String(userId);
    cancelPendingOffline(uid);
    const stillSockets =
      onlineSockets.has(uid) && (onlineSockets.get(uid)?.size || 0) > 0;
    if (stillSockets) return false;

    await presence.forceOffline(uid);
    // Keep lastSeen at last successful heartbeat — not when TTL was noticed
    await emitUserOffline(uid, { broadcastSocket, touchLastSeen: false });

    try {
      await calls.handleUserDisconnect(uid);
    } catch (err) {
      console.error('call disconnect cleanup:', err.message);
    }
    exploreMatchmaking.leaveQueue(uid);
    return true;
  };

  /**
   * App kill / transport drop: do not flip Offline immediately — wait for alive TTL
   * so background/kill with network still up is not an instant Offline.
   */
  const schedulePendingOffline = (userId, broadcastSocket) => {
    const uid = String(userId);
    cancelPendingOffline(uid);
    const delay = Math.max(5_000, presence.ALIVE_TTL_MS || 90_000);
    const t = setTimeout(() => {
      pendingOfflineTimers.delete(uid);
      finalizeOffline(uid, { broadcastSocket: null }).catch((err) =>
        console.warn('presence grace offline failed:', err.message),
      );
    }, delay);
    pendingOfflineTimers.set(uid, t);
  };

  // JWT + single-device auth middleware for Socket.IO
  io.use(async (socket, next) => {
    const token = socket.handshake.auth?.token || socket.handshake.query?.token;
    if (!token) return next(new Error('Authentication error: No token'));
    try {
      const decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
      if (!decoded.userId || !decoded.deviceId) {
        return next(new Error('Authentication error: Invalid token'));
      }
      let user;
      try {
        user = await User.findById(decoded.userId).select(
          'activeDeviceId name photo gender isBanned',
        );
      } catch (err) {
        // Not an auth failure — the client retries on this message
        console.warn('socket auth: user lookup failed:', err?.message || err);
        return next(new Error('Server busy'));
      }
      if (
        !user ||
        user.isBanned === true ||
        !user.activeDeviceId ||
        String(user.activeDeviceId).trim() !== String(decoded.deviceId || '').trim()
      ) {
        return next(new Error('Authentication error: Device mismatch'));
      }
      socket.userId = String(decoded.userId);
      socket.deviceId = String(decoded.deviceId);
      socket.userName = String(user.name || '').trim() || 'Someone';
      socket.userPhoto = String(user.photo || '');
      socket.userGender = String(user.gender || '');
      next();
    } catch {
      next(new Error('Authentication error: Invalid token'));
    }
  });

  io.on('connection', (socket) => {
    const uid = socket.userId;
    console.log(`✅ Socket connected: ${uid}`);

    // Room used by notifyUser across all horizontally scaled nodes
    socket.join(`user:${uid}`);

    const existing = onlineSockets.get(uid) || new Set();
    existing.add(socket.id);
    onlineSockets.set(uid, existing);
    setPrimarySocket(uid);

    /**
     * Presence broadcast + delivery flush. Deliberately NOT awaited before the
     * socket.on(...) registrations below: Socket.IO drops any event that arrives
     * while no listener is attached, so awaiting Mongo here silently swallowed
     * call:invite / chat:send / chat:join emitted right after connect.
     */
    const bootstrapPresence = async () => {
      // Ensure Redis adapter room subscription has completed before presence broadcasts
      try {
        await socket.join(`user:${uid}`);
      } catch {
        /* ignore */
      }
      cancelPendingOffline(uid);
      const presenceState = await presence.socketConnected(uid);
      const becameOnline = redisReady()
        ? presenceState.becameOnline
        : existing.size === 1;

      if (becameOnline) {
        const now = new Date();
        await User.findByIdAndUpdate(uid, { isOnline: true, lastSeen: now });
        // Instant presence for Discover / Chat / open chats (all other sockets)
        socket.broadcast.emit('user:online', {
          userId: uid,
          isOnline: true,
          lastSeen: now.toISOString(),
        });

        // Honest delivery receipts: NEVER blindly mark messages delivered on connect.
        // Instead tell the reconnecting device to sync pending messages and send real acks.
        try {
          const pendingCount = await Message.countDocuments({
            receiverId: uid,
            delivered: { $ne: true },
            undelivered: { $ne: true },
            isDeleted: { $ne: true },
            deletedFor: { $nin: [uid] },
          });
          if (pendingCount > 0) {
            socket.emit('chat:pending-sync', { count: pendingCount });
          }
        } catch (err) {
          console.error('pending sync check error:', err.message);
        }

        // Auto-join all group rooms the user belongs to
        try {
          const GroupConversation = require('../models/GroupConversation');
          const groups = await GroupConversation.find({ 'members.userId': uid })
            .select('_id')
            .lean();
          for (const g of groups) {
            socket.join(`group:${String(g._id)}`);
          }
        } catch {
          /* non-fatal */
        }
      } else {
        // Another socket for same user / reconnect while still in ONLINE_SET
        await User.findByIdAndUpdate(uid, {
          isOnline: true,
          lastSeen: new Date(),
        });
      }

      // Also notify active chat rooms (skip blocked pairs — both look offline)
      const activeChatSet = await getViewingSet(uid);
      for (const otherUserId of activeChatSet) {
        try {
          const block = await getBlockState(uid, otherUserId);
          if (block.blocked) continue;
          const room = [String(uid), String(otherUserId)].sort().join('_');
          io.to(room).emit('user:online', {
            userId: uid,
            isOnline: true,
            lastSeen: new Date().toISOString(),
          });
        } catch {
          /* ignore */
        }
      }

      // If someone is ringing this user, deliver the incoming call now that
      // their socket is back (covers offline→online during the ring window).
      try {
        const ringing = calls.getRingingIncomingForUser(uid);
        if (ringing) {
          const caller = await calls.actorSnapshot(ringing.callerId);
          socket.emit('call:incoming', {
            callId: ringing.callId,
            from: ringing.callerId,
            callType: ringing.callType,
            roomId: ringing.roomId,
            caller,
            iceServers: calls.getIceServers(),
            ringTimeoutMs: calls.RING_TIMEOUT_MS,
          });
        }
      } catch (err) {
        console.error('deliver ringing call error:', err.message);
      }
    };

    // ── Join a chat room ──────────────────────────────
    socket.on('chat:join', async ({ otherUserId } = {}, ack) => {
      const safeAck = (res) => {
        if (typeof ack === 'function') {
          try {
            ack(res);
          } catch {
            /* client disconnected */
          }
        }
      };
      try {
        const peer = String(otherUserId || '').trim();
        if (!isValidObjectId(peer) || peer === String(uid)) {
          return safeAck({ ok: false, error: 'Invalid otherUserId' });
        }
        const room = roomId(uid, peer);
        // Self-heal both personal and conversation room memberships (await for Redis adapter)
        await socket.join(`user:${uid}`);
        await socket.join(room);
        console.log(`📌 ${uid} joined room ${room}`);
        safeAck({ ok: true, roomId: room });

        // Only the joining user is "viewing" — WhatsApp: suppress their pushes only
        await markViewing(uid, peer);

        const block = await getBlockState(uid, peer);
        if (block.blocked) {
          // Blocked either way → both sides always look offline
          socket.emit('user:offline', {
            userId: peer,
            isOnline: false,
          });
          return;
        }

        let otherOnline = false;
        let otherLastSeen = null;
        try {
          otherOnline = !!(await presence.isUserOnline(peer));
        } catch {
          otherOnline =
            onlineSockets.has(peer) &&
            (onlineSockets.get(peer)?.size || 0) > 0;
        }
        if (!otherOnline) {
          try {
            const peerDoc = await User.findById(peer)
              .select('lastSeen')
              .lean();
            otherLastSeen = peerDoc?.lastSeen
              ? new Date(peerDoc.lastSeen).toISOString()
              : null;
          } catch {
            /* ignore */
          }
        }
        socket.emit(otherOnline ? 'user:online' : 'user:offline', {
          userId: peer,
          isOnline: otherOnline,
          ...(otherLastSeen ? { lastSeen: otherLastSeen } : {}),
        });

        io.to(room).emit('user:online', {
          userId: uid,
          isOnline: true,
          lastSeen: new Date().toISOString(),
        });
      } catch (err) {
        console.error('chat:join error:', err.message);
      }
    });

    // ── Leave a chat room (restore pushes) ────────────
    socket.on('chat:leave', async ({ otherUserId } = {}) => {
      try {
        if (otherUserId) {
          const peer = String(otherUserId).trim();
          if (!isValidObjectId(peer)) return;
          const room = roomId(uid, peer);
          socket.leave(room);
          await clearViewing(uid, peer);
          console.log(`📌 ${uid} left room ${room}`);
        } else {
          await clearViewing(uid);
        }
      } catch (err) {
        console.error('chat:leave error:', err.message);
      }
    });

    // Keep push-suppress alive while chat stays open
    socket.on('chat:heartbeat', async ({ otherUserId } = {}) => {
      try {
        if (!otherUserId) return;
        await touchViewing(uid, otherUserId);
      } catch (err) {
        console.error('chat:heartbeat error:', err.message);
      }
    });

    // Heartbeat — refresh Redis TTL + lastSeen while the client can reach us.
    // Closing the app alone does not clear presence; TTL / presence:away does.
    // Optional ack: the app uses it on resume to detect a half-open socket.
    socket.on('presence:ping', async (ack) => {
      if (typeof ack === 'function') {
        try {
          ack({ ok: true });
        } catch {
          /* client gone */
        }
      }
      try {
        const hb = await presence.heartbeat(uid);
        if (hb.ok === false) return;
        const lastWrite = lastSeenWriteAt.get(uid) || 0;
        if (Date.now() - lastWrite < 45_000) return;
        lastSeenWriteAt.set(uid, Date.now());
        await User.findByIdAndUpdate(uid, {
          isOnline: true,
          lastSeen: new Date(),
        });
      } catch (err) {
        console.error('presence:ping error:', err.message);
      }
    });

    // Explicit Offline — logout / session end only. Network loss uses disconnect
    // grace + alive TTL so short blips do not flicker Offline for peers.
    socket.on('presence:away', async () => {
      try {
        cancelPendingOffline(uid);
        await presence.markAway(uid);
        const now = new Date();
        await User.findByIdAndUpdate(uid, {
          isOnline: false,
          lastSeen: now,
        });
        try {
          await clearViewing(uid);
        } catch {
          /* ignore */
        }
        socket.broadcast.emit('user:offline', {
          userId: uid,
          isOnline: false,
          lastSeen: now.toISOString(),
        });
      } catch (err) {
        console.error('presence:away error:', err.message);
      }
    });

    // ── Send a message ────────────────────────────────
    socket.on('chat:message', async (data, ack) => {
      const safeAck = (res) => {
        if (typeof ack === 'function') {
          try {
            ack(res);
          } catch {
            /* client disconnected before ack */
          }
        }
      };
      const failSend = (errPayload) => {
        socket.emit('chat:error', errPayload);
        safeAck({ ok: false, ...errPayload });
      };
      try {
        const {
          receiverId,
          text,
          type = 'text',
          mediaUrl = null,
          clientMsgId,
          replyTo = null,
          viewOnce = false,
          mediaThumb = null,
          isEncrypted = false,
          encryptionVersion = 0,
          senderDeviceId = null,
          encryptedPayloads = [],
          encryptedMedia = false,
          fileName = null,
          fileSize = null,
          mimeType = null,
          durationSec = null,
          forwarded = false,
        } = data || {};
        if (!receiverId || (!isEncrypted && !text && !mediaUrl)) {
          return safeAck({ ok: false, error: 'Missing receiverId or content' });
        }

        const persistentMediaUrl = mediaUrl
          ? normalizeMessageMediaUrl(mediaUrl)
          : null;
        if (
          (type === 'image' || type === 'audio' || type === 'video' || type === 'document') &&
          mediaUrl &&
          !persistentMediaUrl
        ) {
          return failSend({
            error: 'Invalid media URL — upload first',
            code: 'INVALID_MEDIA_URL',
            clientMsgId,
          });
        }

        const targetId = String(receiverId || '').trim();
        if (!isValidObjectId(targetId)) {
          return failSend({
            error: 'Invalid receiverId',
            code: 'INVALID_RECEIVER',
            clientMsgId,
          });
        }

        if (targetId === String(uid)) {
          return failSend({
            error: 'Cannot send message to yourself',
            clientMsgId,
          });
        }

        const validEnvelopes =
          isEncrypted && Array.isArray(encryptedPayloads)
            ? encryptedPayloads.filter((p) => {
                const rid = String(p?.recipientUserId || '').trim();
                return (
                  (rid === String(uid) || rid === targetId) &&
                  typeof p?.ciphertext === 'string' &&
                  p.ciphertext.length > 0 &&
                  typeof p?.nonce === 'string' &&
                  p.nonce.length > 0
                );
              })
            : [];
        if (isEncrypted && !validEnvelopes.length && !persistentMediaUrl) {
          return failSend({
            error: 'Missing encrypted payload for recipient',
            code: 'INVALID_CIPHERTEXT',
            clientMsgId,
          });
        }

        const room = roomId(uid, targetId);
        const safeClientMsgId =
          typeof clientMsgId === 'string' && clientMsgId.trim()
            ? clientMsgId.trim().slice(0, 100)
            : null;
        const idempKey = safeClientMsgId
          ? `${room}:${uid}:${safeClientMsgId}`
          : null;

        // Fast idempotency hit — 0 DB queries on retry / reconnect outbox flush
        if (idempKey) {
          const cachedPayload = getCachedClientMsg(idempKey);
          if (cachedPayload) {
            safeAck({ ok: true, message: cachedPayload });
            socket.emit('chat:message', cachedPayload);
            return;
          }
        }

        // Collapse all hot-path reads into ONE parallel round-trip
        const hasLocalSocket =
          (onlineSockets.get(targetId)?.size || 0) > 0;
        const validReplyId =
          replyTo && isValidObjectId(String(replyTo)) ? String(replyTo) : null;

        const [
          block,
          discoverPrem,
          access,
          canSend,
          receiverOnlineRaw,
          replyParent,
        ] = await Promise.all([
          getBlockState(uid, targetId),
          checkDiscoverPremiumAccess(uid, targetId),
          ensureChatSession(uid, targetId),
          canSendMessage(uid, targetId, type),
          hasLocalSocket
            ? Promise.resolve(true)
            : presence.isUserOnline(targetId).catch(() => false),
          validReplyId
            ? Message.findById(validReplyId)
                .select(`roomId ${REPLY_TO_SELECT}`)
                .lean()
            : Promise.resolve(null),
        ]);

        if (block.iBlocked) {
          return failSend({
            error: 'Unblock this person to send messages',
            code: 'BLOCKED',
            clientMsgId,
          });
        }
        if (!discoverPrem.allowed) {
          return failSend({
            error: discoverPrem.error,
            code: discoverPrem.code,
            priceInr: discoverPrem.priceInr,
            durationDays: discoverPrem.durationDays,
            clientMsgId,
          });
        }
        const undelivered = !!block.theyBlocked;

        if (!access.ok) {
          return failSend({
            error: access.message,
            code: access.code || 'INSUFFICIENT_TOKENS',
            tokenBalance: access.tokenBalance,
            remainingMs: access.remainingMs,
            sessionExpiresAt: access.sessionExpiresAt,
            freePeopleLimit: access.freePeopleLimit,
            freePeopleUsed: access.freePeopleUsed,
            freePeopleRemaining: access.freePeopleRemaining,
            unlockPriceInr: access.unlockPriceInr,
            unlockDurationHours: access.unlockDurationHours,
            resetAt: access.resetAt || access.dailyChatResetAt || null,
            remainingResetMs: access.remainingResetMs,
            clientMsgId,
          });
        }

        if (type !== 'text') {
          if (undelivered) {
            return failSend({
              error: 'Only text messages can be sent while blocked.',
              code: 'BLOCKED_MEDIA',
              clientMsgId,
            });
          }
          // Image / voice: friends always; strangers need a two-way chat first
          if (type === 'image' || type === 'audio') {
            const friendsStatus = await areFriends(uid, targetId);
            if (!friendsStatus) {
              const bothMessaged = await hasBidirectionalChat(uid, targetId);
              if (!bothMessaged) {
                return failSend({
                  error:
                    'Photos and voice unlock when they reply to your message.',
                  code: 'MEDIA_LOCKED',
                  requiresReply: true,
                  clientMsgId,
                });
              }
            }
          } else {
            const friendsStatus = await areFriends(uid, targetId);
            if (!friendsStatus) {
              return failSend({
                error:
                  'Only friends can send files. Send a like and become friends first!',
                code: 'NOT_FRIENDS',
                requiresFriendship: true,
                clientMsgId,
              });
            }
          }
        }

        if (!undelivered && !canSend.ok) {
          return failSend({
            error: canSend.message,
            code: canSend.code,
            consecutiveCount: canSend.consecutiveCount,
            clientMsgId,
          });
        }

        const receiverOnline = undelivered ? false : !!receiverOnlineRaw;
        const now = new Date();

        let replyToId = null;
        let replyToPayload = null;
        if (replyParent) {
          const parentParticipantsOk =
            (String(replyParent.senderId) === String(uid) &&
              String(replyParent.receiverId) === targetId) ||
            (String(replyParent.senderId) === targetId &&
              String(replyParent.receiverId) === String(uid));
          if (replyParent.roomId === room && parentParticipantsOk) {
            replyToId = replyParent._id;
            replyToPayload = shapeReplyToSnapshot(replyParent);
          }
        }

        const isViewOnce = !!(viewOnce && type === 'image');
        const liveThumb = isViewOnce || isEncrypted ? null : sanitizeMediaThumb(mediaThumb);
        const convMeta = await ConversationState.findOne({
          userId: uid,
          otherUserId: targetId,
        })
          .select('disappearingTtlSec')
          .lean()
          .catch(() => null);
        const expiresAt =
          convMeta?.disappearingTtlSec > 0
            ? new Date(Date.now() + convMeta.disappearingTtlSec * 1000)
            : null;
        let message;
        try {
          const [created] = await Promise.all([
            Message.create({
              roomId: room,
              conversationType: 'direct',
              senderId: uid,
              receiverId: targetId,
              text: isEncrypted ? '' : text || '',
              type: ['text', 'image', 'video', 'audio', 'document'].includes(type) ? type : 'text',
              mediaUrl: persistentMediaUrl,
              encryptedMedia: !!encryptedMedia,
              fileName: fileName ? String(fileName).slice(0, 200) : null,
              fileSize: fileSize != null ? Math.max(0, Number(fileSize) || 0) : null,
              mimeType: mimeType ? String(mimeType).slice(0, 120) : null,
              durationSec: durationSec != null ? Math.max(0, Number(durationSec) || 0) : null,
              isEncrypted: !!isEncrypted,
              encryptionVersion: isEncrypted ? Number(encryptionVersion) || 1 : 0,
              senderDeviceId: senderDeviceId || socket.deviceId || null,
              encryptedPayloads: isEncrypted ? validEnvelopes : [],
              undelivered,
              // Honest delivery receipts: NEVER mark delivered until recipient device acks!
              delivered: false,
              deliveredAt: null,
              read: false,
              replyTo: replyToId,
              viewOnce: isViewOnce,
              viewOnceOpened: false,
              forwarded: !!forwarded,
              expiresAt,
              clientMsgId: safeClientMsgId,
            }),
            // Reopen a previously cleared chat BEFORE emitting so immediate /conversations includes it
            !undelivered
              ? ConversationState.updateOne(
                  { userId: targetId, otherUserId: uid, clearedAt: { $ne: null } },
                  { $set: { clearedAt: null, roomId: room } },
                ).catch(() => {})
              : Promise.resolve(),
          ]);
          message = created;
        } catch (createErr) {
          // Unique partial index duplicate on (roomId, senderId, clientMsgId)
          if (createErr?.code === 11000 && safeClientMsgId) {
            const existingMsg = await Message.findOne({
              roomId: room,
              senderId: uid,
              clientMsgId: safeClientMsgId,
            })
              .populate({ path: 'replyTo', select: REPLY_TO_SELECT })
              .lean();
            if (existingMsg) {
              const existingPayload = {
                _id: String(existingMsg._id),
                roomId: String(room),
                conversationType: 'direct',
                senderId: String(uid),
                receiverId: String(targetId),
                text: existingMsg.text,
                type: existingMsg.type,
                mediaUrl: signMediaUrl(existingMsg.mediaUrl),
                encryptedMedia: !!existingMsg.encryptedMedia,
                fileName: existingMsg.fileName || null,
                fileSize: existingMsg.fileSize ?? null,
                mimeType: existingMsg.mimeType || null,
                durationSec: existingMsg.durationSec ?? null,
                isEncrypted: !!existingMsg.isEncrypted,
                encryptionVersion: existingMsg.encryptionVersion || 0,
                senderDeviceId: existingMsg.senderDeviceId || null,
                encryptedPayloads: existingMsg.isEncrypted
                  ? (existingMsg.encryptedPayloads || []).filter(
                      (p) => String(p?.recipientUserId) === String(uid),
                    )
                  : [],
                forwarded: !!existingMsg.forwarded,
                expiresAt: existingMsg.expiresAt || null,
                editedAt: existingMsg.editedAt || null,
                reactions: Array.isArray(existingMsg.reactions) ? existingMsg.reactions : [],
                delivered: !!existingMsg.delivered,
                read: !!existingMsg.read,
                undelivered: !!existingMsg.undelivered,
                createdAt: existingMsg.createdAt
                  ? new Date(existingMsg.createdAt).toISOString()
                  : new Date().toISOString(),
                clientMsgId: safeClientMsgId,
                replyTo: existingMsg.replyTo
                  ? shapeReplyToSnapshot(existingMsg.replyTo, uid)
                  : null,
                viewOnce: !!existingMsg.viewOnce,
                viewOnceOpened: !!existingMsg.viewOnceOpened,
                fromName: socket.userName || 'Someone',
                fromPhoto: socket.userPhoto || '',
                fromGender: socket.userGender || '',
                senderName: socket.userName || 'Someone',
                senderPhoto: socket.userPhoto || '',
                senderGender: socket.userGender || '',
              };
              if (idempKey) setCachedClientMsg(idempKey, existingPayload);
              safeAck({ ok: true, message: existingPayload });
              socket.emit('chat:message', existingPayload);
              return;
            }
          }
          throw createErr;
        }

        if (persistentMediaUrl) void markMediaPrivate(persistentMediaUrl);

        const payload = {
          _id: String(message._id),
          roomId: String(room),
          conversationType: 'direct',
          senderId: String(uid),
          receiverId: String(targetId),
          text: message.text,
          type: message.type,
          mediaUrl: signMediaUrl(message.mediaUrl),
          encryptedMedia: !!message.encryptedMedia,
          fileName: message.fileName,
          fileSize: message.fileSize,
          mimeType: message.mimeType,
          durationSec: message.durationSec,
          isEncrypted: !!message.isEncrypted,
          encryptionVersion: message.encryptionVersion,
          senderDeviceId: message.senderDeviceId,
          encryptedPayloads: message.encryptedPayloads || [],
          forwarded: !!message.forwarded,
          expiresAt: message.expiresAt,
          reactions: [],
          delivered: false,
          read: false,
          undelivered: !!message.undelivered,
          createdAt: message.createdAt
            ? new Date(message.createdAt).toISOString()
            : new Date().toISOString(),
          clientMsgId: safeClientMsgId || clientMsgId,
          replyTo: replyToPayload,
          viewOnce: !!message.viewOnce,
          viewOnceOpened: !!message.viewOnceOpened,
          mediaThumb: liveThumb || undefined,
          // Instant list/toast enrichment (no extra DB round-trip)
          fromName: socket.userName || 'Someone',
          fromPhoto: socket.userPhoto || '',
          fromGender: socket.userGender || '',
          senderName: socket.userName || 'Someone',
          senderPhoto: socket.userPhoto || '',
          senderGender: socket.userGender || '',
        };
        const senderPayload = {
          ...payload,
          replyTo: replyToId ? shapeReplyToSnapshot(replyParent, uid) : null,
          ...(message.isEncrypted
            ? {
                encryptedPayloads: (payload.encryptedPayloads || []).filter(
                  (p) => String(p.recipientUserId) === String(uid),
                ),
              }
            : {}),
        };
        if (idempKey) setCachedClientMsg(idempKey, senderPayload);
        const receiverPayload = {
          ...(message.viewOnce ? { ...payload, mediaUrl: null, mediaThumb: undefined } : payload),
          replyTo: replyToId ? shapeReplyToSnapshot(replyParent, targetId) : null,
          ...(message.isEncrypted
            ? {
                encryptedPayloads: (payload.encryptedPayloads || []).filter(
                  (p) => String(p.recipientUserId) === targetId,
                ),
              }
            : {}),
        };

        const preview = message.isEncrypted
          ? message.viewOnce
            ? '📷 View once photo'
            : message.type === 'image'
              ? '📷 Photo'
              : message.type === 'video'
                ? '🎥 Video'
                : message.type === 'audio'
                  ? '🎤 Voice message'
                  : message.type === 'document'
                    ? '📄 Document'
                    : 'New message'
          : message.viewOnce
            ? '📷 View once photo'
            : message.type === 'image'
              ? '📷 Photo'
              : message.type === 'video'
                ? '🎬 Video'
                : message.type === 'audio'
                  ? '🎵 Voice message'
                  : message.type === 'document'
                    ? '📎 Document'
                    : message.text || 'New message';

        // Direct ack callback + single fan-out via user rooms (active socket + any sibling sender sockets)
        safeAck({ ok: true, message: senderPayload });
        socket.emit('chat:message', senderPayload);
        socket.to(`user:${uid}`).emit('chat:message', senderPayload);

        if (!undelivered) {
          notifyUser(io, targetId, 'chat:message', receiverPayload);
          // Privacy-safe notification payload (never leak E2EE plaintext)
          notifyUser(io, targetId, 'chat:notification', {
            from: uid,
            roomId: room,
            text: message.isEncrypted ? '' : message.text,
            preview,
            isEncrypted: !!message.isEncrypted,
            type: message.type,
            messageId: String(message._id),
            fromName: socket.userName || 'Someone',
            fromPhoto: socket.userPhoto || '',
            fromGender: socket.userGender || '',
          });
        }

        // Push + counters off the critical path (must not delay realtime)
        setImmediate(() => {
          (async () => {
            try {
              if (!undelivered) {
                const ConversationState = require('../models/ConversationState');
                const { createNotification } = require('../services/notifications');

                // Offline / no live socket → always FCM (WhatsApp killed-app path).
                // Only suppress when they have a live socket AND are viewing this chat
                // (in-app toast already covers that case).
                let push = true;
                if (receiverOnline) {
                  const live =
                    onlineSockets.has(targetId) &&
                    (onlineSockets.get(targetId)?.size || 0) > 0;
                  if (live && (await isViewingChat(targetId, uid))) {
                    push = false;
                  }
                }

                // Mute/archive checked inside queuePush — don't block here
                void createNotification(io, {
                  userId: targetId,
                  type: 'chat',
                  title: socket.userName || 'New message',
                  body: preview,
                  actorId: uid,
                  actorName: socket.userName || 'Someone',
                  actorPhoto: socket.userPhoto || '',
                  actorGender: socket.userGender || '',
                  imageUrl: socket.userPhoto || '',
                  groupKey: `chat:${room}`,
                  deepLink: `/messages/${uid}`,
                  push,
                  data: {
                    screen: 'messages',
                    userId: String(uid),
                    roomId: room,
                    messageId: String(message._id),
                  },
                });

                await Promise.all([
                  incrementMessageCount(uid, targetId),
                  resetMessageCount(uid, targetId),
                ]);
              }
            } catch (err) {
              console.error('chat:message side-effects error:', err.message);
            }
          })();
        });
      } catch (err) {
        console.error('chat:message error:', err);
        failSend({
          error: 'Failed to send message',
          clientMsgId: data?.clientMsgId,
        });
      }
    });

    // Tiny JPEG preview while the full photo is still uploading (not stored)
    socket.on('chat:image-preview', async (data = {}) => {
      try {
        const targetId = String(data.receiverId || '').trim();
        const clientMsgId = data.clientMsgId;
        if (!isValidObjectId(targetId) || !clientMsgId) return;
        if (targetId === String(uid)) return;

        const block = await getBlockState(uid, targetId);
        if (block.iBlocked || block.theyBlocked) return;
        if (!(await hasBidirectionalChat(uid, targetId))) return;

        const room = roomId(uid, targetId);
        if (data.cancelled) {
          const payload = {
            senderId: uid,
            receiverId: targetId,
            roomId: room,
            clientMsgId,
            cancelled: true,
          };
          notifyUser(io, targetId, 'chat:image-preview', payload);
          return;
        }

        if (data.viewOnce) return;
        const mediaThumb = sanitizeMediaThumb(data.mediaThumb);
        if (!mediaThumb) return;

        const payload = {
          senderId: uid,
          receiverId: targetId,
          roomId: room,
          clientMsgId,
          type: 'image',
          mediaThumb,
          createdAt: Date.now(),
        };
        notifyUser(io, targetId, 'chat:image-preview', payload);
      } catch (err) {
        console.error('chat:image-preview error:', err.message);
      }
    });

    // ── View-once photo open (receiver only, one time) ─
    socket.on('chat:view-once-open', async (data = {}) => {
      try {
        const messageId = data.messageId;
        if (!messageId || !String(messageId).match(/^[0-9a-f]{24}$/i)) {
          return socket.emit('chat:view-once-open', {
            messageId,
            error: 'INVALID',
          });
        }

        const message = await Message.findById(messageId);
        if (!message || !message.viewOnce || message.type !== 'image') {
          return socket.emit('chat:view-once-open', {
            messageId,
            error: 'NOT_FOUND',
          });
        }
        if (String(message.receiverId) !== String(uid)) {
          return socket.emit('chat:view-once-open', {
            messageId,
            error: 'FORBIDDEN',
          });
        }
        if (message.viewOnceOpened) {
          return socket.emit('chat:view-once-open', {
            messageId,
            error: 'ALREADY_OPENED',
            viewOnceOpened: true,
            mediaUrl: null,
          });
        }

        message.viewOnceOpened = true;
        message.viewOnceOpenedAt = new Date();
        await message.save();

        const mediaUrl = signMediaUrl(message.mediaUrl) || null;
        socket.emit('chat:view-once-open', {
          messageId: String(message._id),
          mediaUrl,
          viewOnceOpened: true,
        });

        const openedPayload = {
          messageId: String(message._id),
          roomId: message.roomId,
          viewOnceOpened: true,
          by: String(uid),
        };
        notifyUser(io, message.senderId, 'chat:view-once-opened', openedPayload);
        notifyUser(io, message.receiverId, 'chat:view-once-opened', openedPayload);
      } catch (err) {
        console.error('chat:view-once-open error:', err);
        socket.emit('chat:view-once-open', {
          messageId: data?.messageId,
          error: 'FAILED',
        });
      }
    });

    // ── Voice / video calling (WebRTC signaling) ──────
    socket.on('call:invite', async (payload = {}) => {
      try {
        const { receiverId, callType = 'voice', callId: preferredId } = payload;
        if (!receiverId) return;
        if (!['voice', 'video'].includes(callType)) return;

        const block = await getBlockState(uid, receiverId);
        if (block.blocked) {
          socket.emit('call:error', {
            error: block.iBlocked
              ? 'Unblock this person to call them'
              : 'You cannot call this person',
            code: 'BLOCKED',
          });
          return;
        }

        if (!(await areFriends(uid, receiverId))) {
          socket.emit('call:error', {
            error: 'You can only call friends',
            code: 'NOT_FRIENDS',
          });
          return;
        }

        let calleeOnline = false;
        try {
          calleeOnline = !!(await presence.isUserOnline(receiverId));
        } catch {
          calleeOnline =
            onlineSockets.has(String(receiverId)) &&
            (onlineSockets.get(String(receiverId))?.size || 0) > 0;
        }

        const room = roomId(uid, receiverId);

        // WhatsApp-style: always start a ringing session + FCM wake-up, even if
        // the callee has no live socket (app backgrounded / killed / locked).
        // Ring timeout → missed; reconnect delivers via call:sync / connect bootstrap.
        const result = await calls.startOutgoing({
          callerId: uid,
          calleeId: receiverId,
          callType,
          callId: preferredId,
          roomId: room,
        });

        if (!result.ok) {
          socket.emit('call:error', {
            error: result.error,
            code: result.code,
            callId: result.callId,
          });
          if (result.code === 'BUSY') {
            notifyUser(io, receiverId, 'call:missed_busy', {
              from: uid,
              callType,
            });
            try {
              const { postCallChatEvent } = require('../utils/callChatMessage');
              await postCallChatEvent(io, {
                callerId: uid,
                calleeId: receiverId,
                roomId: room,
                callId: result.callId,
                callType,
                status: 'busy',
                endReason: 'busy',
                durationSec: 0,
              });
            } catch (err) {
              console.error('busy call chat:', err.message);
            }
            try {
              const { pushMissedCall } = require('../utils/callPush');
              const snap = await calls.actorSnapshot(uid);
              await pushMissedCall(io, {
                calleeId: receiverId,
                callerId: uid,
                callerName: snap?.name,
                callId: result.callId,
                callType,
                roomId: room,
                reason: 'busy',
              });
            } catch (err) {
              console.error('busy missed push:', err.message);
            }
          }
          return;
        }

        const incomingPayload = {
          callId: result.session.callId,
          from: uid,
          callType: result.session.callType,
          roomId: room,
          caller: result.caller,
          iceServers: result.iceServers,
          ringTimeoutMs: result.ringTimeoutMs,
          calleeOnline,
        };

        // Deliver over socket when they have one (in-app UI / local tray)
        notifyUser(io, receiverId, 'call:incoming', incomingPayload);

        // ALWAYS send high-priority FCM for incoming calls — even if a socket
        // looks "live". Locked / Doze phones often keep a zombie Socket.IO
        // connection while JS is frozen, so skipping FCM meant no tray at all.
        // Client dedupes by callId (same Notifee / expo identifier).
        try {
          const { pushIncomingCall } = require('../utils/callPush');
          await pushIncomingCall(io, {
            calleeId: receiverId,
            caller: result.caller,
            callerId: uid,
            callId: result.session.callId,
            callType: result.session.callType,
            roomId: room,
            calleeOnline,
          });
        } catch (err) {
          console.error('incoming call push:', err.message);
        }

        socket.emit('call:ringing', {
          callId: result.session.callId,
          receiverId: String(receiverId),
          callee: result.callee,
          iceServers: result.iceServers,
          ringTimeoutMs: result.ringTimeoutMs,
          callType: result.session.callType,
          calleeOnline,
        });
      } catch (err) {
        console.error('call:invite error:', err.message);
        socket.emit('call:error', { error: 'Could not start the call', code: 'ERROR' });
      }
    });

    socket.on('call:accept', async ({ callId } = {}) => {
      try {
        if (!callId) return;
        const result = await calls.acceptCall(callId, uid);
        if (!result.ok) {
          socket.emit('call:error', { error: result.error, code: result.code, callId });
          return;
        }
        const session = result.session;
        const otherId = calls.otherParty(session, uid);
        notifyUser(io, otherId, 'call:accepted', {
          callId,
          from: uid,
          iceServers: result.iceServers,
          session,
        });
        socket.emit('call:accepted', {
          callId,
          from: uid,
          iceServers: result.iceServers,
          session,
          isCallee: true,
        });

        // Replay offer/ICE buffered while this user was offline
        const pending = calls.takePendingSignaling(callId);
        if (pending.offer?.sdp) {
          socket.emit('call:offer', {
            callId,
            sdp: pending.offer.sdp,
            from: pending.offer.from,
          });
        }
        for (const ice of pending.ice) {
          socket.emit('call:ice-candidate', {
            callId,
            candidate: ice.candidate,
            from: ice.from,
          });
        }
      } catch (err) {
        console.error('call:accept error:', err.message);
        socket.emit('call:error', { error: 'Could not accept call', callId });
      }
    });

    socket.on('call:decline', async ({ callId } = {}) => {
      try {
        if (!callId) return;
        const session = calls.getSession(callId);
        if (!session || !calls.isParticipant(session, uid)) return;
        await calls.destroySession(callId, {
          status: 'rejected',
          endReason: 'decline',
          endedBy: uid,
        });
      } catch (err) {
        console.error('call:decline error:', err.message);
      }
    });

    socket.on('call:cancel', async ({ callId } = {}) => {
      try {
        if (!callId) return;
        const session = calls.getSession(callId);
        if (!session) {
          // Invite may still be in flight — remember cancel so we don't ring
          calls.markPendingCancel(callId);
          return;
        }
        if (String(session.callerId) !== String(uid)) return;
        await calls.destroySession(callId, {
          status: 'cancelled',
          endReason: 'cancel',
          endedBy: uid,
        });
      } catch (err) {
        console.error('call:cancel error:', err.message);
      }
    });

    // Re-deliver ringing incoming after push wake / app reopen.
    // Also replay offer/ICE if the socket flapped while connecting (long-range).
    socket.on('call:sync', async () => {
      try {
        const ringing = calls.getRingingIncomingForUser(uid);
        if (ringing) {
          const caller = await calls.actorSnapshot(ringing.callerId);
          socket.emit('call:incoming', {
            callId: ringing.callId,
            from: ringing.callerId,
            callType: ringing.callType,
            roomId: ringing.roomId,
            caller,
            iceServers: calls.getIceServers(),
            ringTimeoutMs: calls.RING_TIMEOUT_MS,
          });
          return;
        }
        const active = calls.getActiveCallForUser(uid);
        if (
          active &&
          (active.status === 'connecting' || active.status === 'connected')
        ) {
          const pending = calls.peekPendingSignaling(active.callId);
          if (pending.offer?.sdp) {
            socket.emit('call:offer', {
              callId: active.callId,
              sdp: pending.offer.sdp,
              from: pending.offer.from,
            });
          }
          if (pending.answer?.sdp) {
            socket.emit('call:answer', {
              callId: active.callId,
              sdp: pending.answer.sdp,
              from: pending.answer.from,
            });
          }
          for (const ice of pending.ice) {
            socket.emit('call:ice-candidate', {
              callId: active.callId,
              candidate: ice.candidate,
              from: ice.from,
            });
          }
        }
      } catch (err) {
        console.error('call:sync error:', err.message);
      }
    });

    socket.on('call:end', async ({ callId } = {}) => {
      try {
        if (!callId) return;
        const session = calls.getSession(callId);
        if (!session || !calls.isParticipant(session, uid)) return;
        const status =
          session.status === 'ringing'
            ? String(uid) === session.callerId
              ? 'cancelled'
              : 'rejected'
            : 'ended';
        const endReason =
          session.status === 'ringing'
            ? String(uid) === session.callerId
              ? 'cancel'
              : 'decline'
            : 'hangup';
        await calls.destroySession(callId, { status, endReason, endedBy: uid });
      } catch (err) {
        console.error('call:end error:', err.message);
      }
    });

    // Legacy alias (older clients)
    socket.on('call:respond', async ({ receiverId, callId, action } = {}) => {
      if (!callId || !action) return;
      if (action === 'accept') {
        const result = await calls.acceptCall(callId, uid);
        if (!result.ok) {
          socket.emit('call:error', { error: result.error, code: result.code, callId });
          return;
        }
        const otherId = calls.otherParty(result.session, uid);
        notifyUser(io, otherId, 'call:accepted', {
          callId,
          from: uid,
          iceServers: result.iceServers,
          session: result.session,
        });
        socket.emit('call:accepted', {
          callId,
          from: uid,
          iceServers: result.iceServers,
          session: result.session,
          isCallee: true,
        });
        return;
      }
      if (action === 'decline') {
        await calls.destroySession(callId, {
          status: 'rejected',
          endReason: 'decline',
          endedBy: uid,
        });
        return;
      }
      if (action === 'end') {
        const session = calls.getSession(callId);
        if (!session) {
          if (receiverId) {
            notifyUser(io, receiverId, 'call:ended', {
              callId,
              status: 'ended',
              endReason: 'hangup',
              endedBy: uid,
            });
          }
          return;
        }
        await calls.destroySession(callId, {
          status: session.status === 'ringing' ? 'cancelled' : 'ended',
          endReason: session.status === 'ringing' ? 'cancel' : 'hangup',
          endedBy: uid,
        });
      }
    });

    socket.on('call:offer', ({ callId, sdp } = {}) => {
      const session = calls.getSession(callId);
      if (!session || !calls.isParticipant(session, uid) || !sdp) return;
      const otherId = calls.otherParty(session, uid);
      // Keep a copy until connected so a socket flap can replay (any-range ICE)
      if (session.status === 'ringing' || session.status === 'connecting') {
        calls.storePendingOffer(callId, sdp, uid);
      }
      if (session.status === 'ringing') return;
      notifyUser(io, otherId, 'call:offer', { callId, sdp, from: uid });
    });

    socket.on('call:answer', ({ callId, sdp } = {}) => {
      const session = calls.getSession(callId);
      if (!session || !calls.isParticipant(session, uid) || !sdp) return;
      const otherId = calls.otherParty(session, uid);
      if (session.status === 'connecting') {
        calls.storePendingAnswer(callId, sdp, uid);
      }
      notifyUser(io, otherId, 'call:answer', { callId, sdp, from: uid });
    });

    socket.on('call:ice-candidate', ({ callId, candidate } = {}) => {
      const session = calls.getSession(callId);
      if (!session || !calls.isParticipant(session, uid) || !candidate) return;
      const otherId = calls.otherParty(session, uid);
      // Buffer until connected — TURN relay candidates often arrive late
      if (session.status !== 'connected') {
        calls.storePendingIce(callId, candidate, uid);
      }
      if (session.status === 'ringing') return;
      notifyUser(io, otherId, 'call:ice-candidate', {
        callId,
        candidate,
        from: uid,
      });
    });

    socket.on('call:renegotiate', ({ callId, sdp, callType } = {}) => {
      const session = calls.getSession(callId);
      if (!session || !calls.isParticipant(session, uid) || !sdp) return;
      if (callType === 'voice' || callType === 'video') {
        session.callType = callType;
      }
      const otherId = calls.otherParty(session, uid);
      notifyUser(io, otherId, 'call:renegotiate', {
        callId,
        sdp,
        callType: session.callType,
        from: uid,
      });
    });

    socket.on('call:media-state', ({ callId, muted, cameraOff, speaker } = {}) => {
      const session = calls.getSession(callId);
      if (!session || !calls.isParticipant(session, uid)) return;
      const otherId = calls.otherParty(session, uid);
      notifyUser(io, otherId, 'call:media-state', {
        callId,
        from: uid,
        muted: !!muted,
        cameraOff: cameraOff !== undefined ? !!cameraOff : undefined,
        speaker: speaker !== undefined ? !!speaker : undefined,
      });
    });

    socket.on('call:connected', async ({ callId } = {}) => {
      if (!callId) return;
      const result = await calls.markConnected(callId, uid);
      if (!result.ok) return;
      const otherId = calls.otherParty(result.session, uid);
      notifyUser(io, otherId, 'call:connected', { callId, from: uid });
      socket.emit('call:connected', { callId, from: uid });
    });

    socket.on('call:heartbeat', ({ callId } = {}) => {
      if (!callId) return;
      calls.touchHeartbeat(callId, uid);
    });

    socket.on('call:quality', ({ callId, quality } = {}) => {
      const session = calls.getSession(callId);
      if (!session || !calls.isParticipant(session, uid)) return;
      const otherId = calls.otherParty(session, uid);
      notifyUser(io, otherId, 'call:quality', {
        callId,
        from: uid,
        quality: quality || 'unknown',
      });
    });

    // ── Anonymous Explore (independent video / voice queues) ───────
    socket.on('explore:join', async (payload = {}) => {
      try {
        const { callType = 'voice', prefs: clientPrefs } = payload;
        const type = callType === 'video' ? 'video' : 'voice';

        // Only block on a real active call (friend or explore) — not leftover UI state
        const active = calls.getActiveCallForUser(uid);
        if (active) {
          socket.emit('explore:error', {
            error: active.explore
              ? 'You are already in an Explore call'
              : 'Finish your current call before joining Explore',
            code: 'BUSY',
          });
          return;
        }

        const profile = await exploreMatchmaking.loadJoinProfile(uid);
        if (!profile) {
          socket.emit('explore:error', {
            error: 'Account not found',
            code: 'NOT_FOUND',
          });
          return;
        }

        // Explore filters require Explore Plus (₹99) or a higher plan
        let canUseExplorePrefs = false;
        try {
          const {
            getPlanEntitlements,
          } = require('../services/subscriptions');
          const User = require('../models/User');
          const subUser = await User.findById(uid).select(
            'subscriptionPlan subscriptionExpiresAt',
          );
          canUseExplorePrefs = !!getPlanEntitlements(subUser).explorePrefs;
        } catch {
          canUseExplorePrefs = false;
        }

        const requestedShowMe =
          clientPrefs?.showMe !== undefined
            ? clientPrefs.showMe
            : profile.showMe;
        const requestedVerified =
          clientPrefs?.verifiedOnly !== undefined
            ? !!clientPrefs.verifiedOnly
            : profile.verifiedOnly;

        const normalized = exploreMatchmaking.normalizePrefs({
          showMe: canUseExplorePrefs ? requestedShowMe : 'All',
          verifiedOnly: canUseExplorePrefs ? requestedVerified : false,
        });

        // Persist latest Explore prefs (best-effort)
        try {
          const User = require('../models/User');
          await User.findByIdAndUpdate(uid, {
            $set: {
              'explorePrefs.showMe': normalized.showMe,
              'explorePrefs.verifiedOnly': normalized.verifiedOnly,
              'explorePrefs.updatedAt': new Date(),
            },
          });
        } catch {
          /* ignore */
        }

        exploreMatchmaking.joinQueue(uid, type, {
          gender: profile.gender,
          photoVerified: profile.photoVerified,
          showMe: normalized.showMe,
          verifiedOnly: normalized.verifiedOnly,
        });
        socket.emit('explore:searching', {
          callType: type,
          prefs: normalized,
        });

        const result = await exploreMatchmaking.tryMatch(io, notifyUser, type);
        if (result && !result.ok) {
          exploreMatchmaking.leaveQueue(uid, type);
          socket.emit('explore:error', {
            error: result.error || 'Could not start Explore call',
            code: result.code || 'ERROR',
            callType: type,
          });
        }
      } catch (err) {
        console.error('explore:join error:', err.message);
        exploreMatchmaking.leaveQueue(uid);
        socket.emit('explore:error', {
          error: 'Explore matchmaking failed',
          code: 'ERROR',
        });
      }
    });

    socket.on('explore:skip', ({ callType } = {}) => {
      const type = callType === 'video' || callType === 'voice' ? callType : undefined;
      exploreMatchmaking.leaveQueue(uid, type);
      socket.emit('explore:idle', { callType: type || null });
    });

    socket.on('explore:leave', ({ callType } = {}) => {
      const type = callType === 'video' || callType === 'voice' ? callType : undefined;
      exploreMatchmaking.leaveQueue(uid, type);
      socket.emit('explore:idle', { callType: type || null });
    });

    // ── Typing indicator ──────────────────────────────
    socket.on('chat:typing', async ({ receiverId, isTyping } = {}) => {
      try {
        const targetId = String(receiverId || '').trim();
        if (!isValidObjectId(targetId) || targetId === String(uid)) return;
        const block = await getBlockState(uid, targetId);
        // Don't show typing across a block (either direction)
        if (block.blocked) return;
        const room = roomId(uid, targetId);
        socket.to(room).emit('chat:typing', {
          senderId: uid,
          receiverId: targetId,
          roomId: room,
          isTyping: !!isTyping,
        });
      } catch {
        /* ignore */
      }
    });

    // ── Mark messages as read ─────────────────────────
    socket.on('chat:read', async ({ otherUserId } = {}) => {
      try {
        const peer = String(otherUserId || '').trim();
        if (!isValidObjectId(peer) || peer === String(uid)) return;
        const room = roomId(uid, peer);
        const now = new Date();

        // Ensure delivered + read (WhatsApp blue ticks)
        const unread = await Message.find({
          roomId: room,
          senderId: peer,
          receiverId: uid,
          read: { $ne: true },
          undelivered: { $ne: true },
          isDeleted: { $ne: true },
          deletedFor: { $nin: [uid] },
        })
          .select('_id')
          .lean();

        if (unread.length) {
          const messageIds = unread.map((m) => String(m._id));
          await Message.updateMany(
            { _id: { $in: unread.map((m) => m._id) } },
            {
              $set: {
                delivered: true,
                deliveredAt: now,
                read: true,
                readAt: now,
              },
            },
          );

          const payload = { by: uid, messageIds, roomId: room };
          // Multi-node safe (Redis adapter) — same as history markRead path
          notifyUser(io, peer, 'chat:read', payload);
        }

        // Keep the notification badge in sync off the critical path
        setImmediate(() => {
          (async () => {
            try {
              const Notification = require('../models/Notification');
              const result = await Notification.updateMany(
                { userId: uid, type: 'chat', actorId: peer, read: false },
                { $set: { read: true, readAt: new Date() } },
              );
              if (result.modifiedCount) {
                socket.emit('notification:sync', { reason: 'chat_read' });
              }
            } catch {
              /* badge sync is best-effort */
            }
          })();
        });
      } catch (err) {
        console.error('chat:read error:', err);
      }
    });

    // ── Delete messages (WhatsApp-style) ──────────────
    // scope: "everyone" — only own messages, both sides
    // scope: "me" — hide from this user only
    socket.on('chat:delete', async ({ messageIds, scope: rawScope }) => {
      try {
        const ids = Array.isArray(messageIds)
          ? messageIds.filter((id) => String(id).match(/^[0-9a-f]{24}$/i))
          : [];
        if (!ids.length) return;

        const scope = rawScope === 'everyone' ? 'everyone' : 'me';
        const mongoose = require('mongoose');
        const myObjId = new mongoose.Types.ObjectId(uid);
        const objectIds = ids.map((id) => new mongoose.Types.ObjectId(id));
        const now = new Date();

        if (scope === 'everyone') {
          const messages = await Message.find({
            _id: { $in: objectIds },
            senderId: myObjId,
            isDeleted: { $ne: true },
          });
          if (!messages.length) return;

          await Message.updateMany(
            { _id: { $in: messages.map((m) => m._id) } },
            {
              $set: {
                isDeleted: true,
                deletedAt: now,
                deletedBy: myObjId,
                text: '',
                mediaUrl: null,
              },
            },
          );

          const byRoom = new Map();
          for (const m of messages) {
            if (!byRoom.has(m.roomId)) byRoom.set(m.roomId, []);
            byRoom.get(m.roomId).push(String(m._id));
          }
          for (const [room, roomIds] of byRoom.entries()) {
            const payload = {
              messageIds: roomIds,
              roomId: room,
              scope: 'everyone',
              deletedBy: uid,
              deletedAt: now.toISOString(),
            };
            for (const userId of new Set(String(room).split('_'))) {
              notifyUser(io, userId, 'chat:deleted', payload);
            }
          }
          return;
        }

        // Delete for me only
        const messages = await Message.find({
          _id: { $in: objectIds },
          $or: [{ senderId: myObjId }, { receiverId: myObjId }],
          deletedFor: { $nin: [myObjId] },
        });
        if (!messages.length) return;

        await Message.updateMany(
          { _id: { $in: messages.map((m) => m._id) } },
          { $addToSet: { deletedFor: myObjId } },
        );

        const byRoom = new Map();
        for (const m of messages) {
          const r = String(m.roomId || '');
          if (!byRoom.has(r)) byRoom.set(r, []);
          byRoom.get(r).push(String(m._id));
        }
        for (const [room, roomIds] of byRoom.entries()) {
          notifyUser(io, uid, 'chat:deleted-for-me', {
            messageIds: roomIds,
            roomId: room,
            scope: 'me',
            deletedBy: uid,
            deletedAt: now.toISOString(),
          });
        }
      } catch (err) {
        console.error('chat:delete error:', err);
        socket.emit('chat:error', { error: 'Failed to delete messages' });
      }
    });

    // ── Disconnect ────────────────────────────────────
    socket.on('disconnect', async () => {
      const set = onlineSockets.get(uid);
      if (set) {
        set.delete(socket.id);
        if (set.size === 0) {
          onlineSockets.delete(uid);
          onlineUsers.delete(uid);
        } else {
          setPrimarySocket(uid);
        }
      }

      const stillConnected =
        onlineSockets.has(uid) && (onlineSockets.get(uid)?.size || 0) > 0;

      // Always clear viewing on disconnect so a killed phone never stays
      // "in chat" and suppresses FCM. Open chats re-mark via chat:join.
      try {
        await clearViewing(uid);
      } catch (err) {
        console.warn('clearViewing on disconnect:', err.message);
      }

      if (stillConnected) {
        await presence.socketDisconnected(uid, {
          stillConnected: true,
          immediate: false,
        });
        console.log(`❌ Socket disconnected: ${uid} (other sockets remain)`);
        return;
      }

      // Last socket: grace Offline (app kill / background OS drop). Explicit
      // presence:away already cleared presence for network-loss cases.
      const disc = await presence.socketDisconnected(uid, {
        stillConnected: false,
        immediate: false,
      });

      if (disc.becameOffline) {
        await emitUserOffline(uid, { broadcastSocket: socket });
        try {
          await calls.handleUserDisconnect(uid);
        } catch (err) {
          console.error('call disconnect cleanup:', err.message);
        }
        exploreMatchmaking.leaveQueue(uid);
      } else if (disc.grace) {
        // Stay Online for peers until alive TTL expires / grace timer fires
        schedulePendingOffline(uid, socket);
        // End ringing/calls quickly even if presence stays Online briefly
        try {
          await calls.handleUserDisconnect(uid);
        } catch (err) {
          console.error('call disconnect cleanup:', err.message);
        }
        exploreMatchmaking.leaveQueue(uid);
      }

      console.log(`❌ Socket disconnected: ${uid}`);
    });

    // ── Honest delivery receipt ack (recipient device ONLY) ───────────
    socket.on('chat:delivered-ack', async ({ messageIds = [], roomId: ackRoom } = {}, ack) => {
      try {
        const ids = Array.isArray(messageIds)
          ? messageIds.filter((id) => isValidObjectId(String(id || ''))).slice(0, 200)
          : [];
        if (!ids.length) {
          if (typeof ack === 'function') ack({ ok: true, updated: 0 });
          return;
        }
        const rows = await Message.find({
          _id: { $in: ids },
          receiverId: uid,
          delivered: { $ne: true },
          undelivered: { $ne: true },
        })
          .select('_id senderId roomId')
          .lean();
        if (!rows.length) {
          if (typeof ack === 'function') ack({ ok: true, updated: 0 });
          return;
        }
        const now = new Date();
        await Message.updateMany(
          { _id: { $in: rows.map((r) => r._id) } },
          { $set: { delivered: true, deliveredAt: now } },
        );
        const bySender = new Map();
        for (const r of rows) {
          const key = `${String(r.senderId)}|${String(r.roomId)}`;
          if (!bySender.has(key)) {
            bySender.set(key, { senderId: String(r.senderId), roomId: String(r.roomId), ids: [] });
          }
          bySender.get(key).ids.push(String(r._id));
        }
        for (const { senderId, roomId: r, ids: mIds } of bySender.values()) {
          notifyUser(io, senderId, 'chat:delivered', {
            by: uid,
            roomId: r || ackRoom,
            messageIds: mIds,
            deliveredAt: now.toISOString(),
          });
        }
        if (typeof ack === 'function') ack({ ok: true, updated: rows.length });
      } catch (err) {
        console.error('chat:delivered-ack error:', err.message);
        if (typeof ack === 'function') ack({ ok: false });
      }
    });

    // ── E2EE session self-heal relay (zero message content) ───────────
    socket.on('e2ee:session-reset', ({ toUserId, deviceId } = {}) => {
      try {
        const targetId = String(toUserId || '').trim();
        if (!isValidObjectId(targetId) || targetId === String(uid)) return;
        const cleanDeviceId = deviceId
          ? String(deviceId).trim().slice(0, 128)
          : socket.deviceId || null;
        notifyUser(io, targetId, 'e2ee:session-reset', {
          fromUserId: String(uid),
          deviceId: cleanDeviceId,
        });
      } catch (err) {
        console.error('e2ee:session-reset error:', err.message);
      }
    });

    // ── Group room join & typing ──────────────────────────────────────
    socket.on('group:join', async ({ groupId } = {}, ack) => {
      try {
        if (!isValidObjectId(String(groupId || ''))) {
          if (typeof ack === 'function') ack({ ok: false });
          return;
        }
        const GroupConversation = require('../models/GroupConversation');
        const isMember = await GroupConversation.exists({
          _id: groupId,
          'members.userId': uid,
        });
        if (!isMember) {
          if (typeof ack === 'function') ack({ ok: false, error: 'Forbidden' });
          return;
        }
        await socket.join(`group:${groupId}`);
        if (typeof ack === 'function') ack({ ok: true });
      } catch {
        if (typeof ack === 'function') ack({ ok: false });
      }
    });

    socket.on('group:typing', async ({ groupId, isTyping } = {}) => {
      try {
        if (!isValidObjectId(String(groupId || ''))) return;
        const GroupConversation = require('../models/GroupConversation');
        const isMember = await GroupConversation.exists({
          _id: groupId,
          'members.userId': uid,
        });
        if (!isMember) return;
        socket.to(`group:${groupId}`).emit('group:typing', {
          groupId: String(groupId),
          userId: uid,
          name: socket.userName || 'Someone',
          isTyping: !!isTyping,
        });
      } catch {
        /* ignore */
      }
    });

    // Every listener is attached now — safe to do the async presence work.
    bootstrapPresence().catch((err) =>
      console.error('socket bootstrap error:', err.message),
    );
  });

  // Sweep stale Online when alive TTL expires without a clean disconnect
  // (zombie sockets, kill without TCP teardown, multi-instance races).
  const sweepIv = setInterval(() => {
    (async () => {
      let expired = [];
      try {
        expired = await presence.sweepExpiredOnline();
      } catch (err) {
        console.warn('presence sweep list failed:', err.message);
        return;
      }
      for (const uid of expired) {
        const stillSockets =
          onlineSockets.has(uid) && (onlineSockets.get(uid)?.size || 0) > 0;
        if (stillSockets) continue;
        try {
          await finalizeOffline(uid, { broadcastSocket: null });
        } catch (err) {
          console.warn('presence sweep finalize failed:', err.message);
        }
      }

      // Mongo sticky flags with stale lastSeen (no live presence)
      try {
        const { STALE_MS } = require('../utils/onlineStatus');
        const cutoff = new Date(Date.now() - STALE_MS);
        const stale = await User.find({
          isOnline: true,
          $or: [{ lastSeen: { $lt: cutoff } }, { lastSeen: null }],
        })
          .select('_id')
          .limit(100)
          .lean();
        for (const row of stale) {
          const uid = String(row._id);
          const stillSockets =
            onlineSockets.has(uid) && (onlineSockets.get(uid)?.size || 0) > 0;
          if (stillSockets) continue;
          if (await presence.isUserOnline(uid)) continue;
          await finalizeOffline(uid, { broadcastSocket: null });
        }
      } catch (err) {
        console.warn('presence mongo sweep failed:', err.message);
      }
    })().catch(() => {});
  }, 30_000);
  if (typeof sweepIv.unref === 'function') sweepIv.unref();

  return io;
};
