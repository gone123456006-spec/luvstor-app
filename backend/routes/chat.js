const express = require('express');
const rateLimit = require('express-rate-limit');
const { ipKeyGenerator } = require('express-rate-limit');
const router = express.Router();
const Message = require('../models/Message');
const Friendship = require('../models/Friendship');
const auth = require('../middleware/auth');

const chatMutationLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => (req.userId ? `chatmut:${req.userId}` : ipKeyGenerator(req.ip || '')),
  handler: (_req, res) =>
    res.status(429).json({
      error: 'Too many chat actions. Please slow down briefly.',
      code: 'RATE_LIMITED',
    }),
});
const chatTokens = require('../services/chatTokens');
const { 
  ensureChatSession, 
  canSendMessage, 
  incrementMessageCount, 
  resetMessageCount,
  getConversationRestrictions,
} = chatTokens;
const blockState = require('../utils/blockState');
const { getBlockState } = blockState;
const { applyBlockPrivacy } = require('../utils/blockPrivacy');
const { hasBidirectionalChat } = require('../utils/chatMediaAccess');
const { toPersistentMediaUrl } = require('../utils/mediaUrl');
const { signMediaUrl, signMessageMedia } = require('../utils/mediaSign');
const { markMediaPrivate } = require('../services/mediaStore');
const { checkDiscoverPremiumAccess } = require('../services/discoverPremium');
const cache = require('../utils/cache');

const CONVERSATIONS_TTL_SEC = 10;

/** Store / return only durable media refs (never file:// or LAN host absolutes). */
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
function isValidObjectId(id) {
  return typeof id === 'string' && /^[0-9a-f]{24}$/i.test(id);
}

// Helper: generate a consistent room ID from two user IDs
function roomId(a, b) {
  return [String(a), String(b)].sort().join('_');
}

// Helper: strict 1:1 participant filter (roomId AND exact sender/receiver pair)
function conversationParticipantsFilter(myObjId, otherObjId) {
  return {
    roomId: roomId(myObjId, otherObjId),
    $or: [
      { senderId: myObjId, receiverId: otherObjId },
      { senderId: otherObjId, receiverId: myObjId },
    ],
  };
}

async function ensureConversationState(userId, otherUserId) {
  const ConversationState = require('../models/ConversationState');
  const room = roomId(userId, otherUserId);
  return ConversationState.findOneAndUpdate(
    { userId, otherUserId },
    {
      $setOnInsert: {
        roomId: room,
        consecutiveMessages: 0,
        waitingForReply: false,
      },
    },
    { upsert: true, new: true },
  );
}

async function getConversationVisibility(userId) {
  const ConversationState = require('../models/ConversationState');
  const states = await ConversationState.find({ userId })
    .select('otherUserId archived clearedAt pinned pinnedAt muted disappearingTtlSec')
    .lean();
  const archived = new Set();
  const cleared = new Set();
  const metaMap = new Map();
  for (const s of states) {
    const oid = String(s.otherUserId);
    if (s.clearedAt) cleared.add(oid);
    else if (s.archived) archived.add(oid);
    metaMap.set(oid, {
      pinned: !!s.pinned,
      pinnedAt: s.pinnedAt || null,
      muted: !!s.muted,
      disappearingTtlSec: Number(s.disappearingTtlSec) || 0,
    });
  }
  return { archived, cleared, metaMap };
}

/** New message restores a deleted chat. Archived chats stay archived (WhatsApp keep-archived). */
async function reopenConversationForReceiver(receiverId, senderId) {
  const ConversationState = require('../models/ConversationState');
  const room = roomId(receiverId, senderId);
  await ConversationState.updateOne(
    { userId: receiverId, otherUserId: senderId },
    {
      $set: {
        clearedAt: null,
        roomId: room,
      },
    },
  );
}

async function isConversationArchived(userId, otherUserId) {
  const ConversationState = require('../models/ConversationState');
  const row = await ConversationState.exists({
    userId,
    otherUserId,
    archived: true,
  });
  return !!row;
}

async function countUnreadForPair(userId, otherUserId) {
  const mongoose = require('mongoose');
  const myObjId = new mongoose.Types.ObjectId(userId);
  const room = roomId(userId, otherUserId);
  return Message.countDocuments({
    roomId: room,
    receiverId: myObjId,
    read: false,
    isDeleted: { $ne: true },
    undelivered: { $ne: true },
    deletedFor: { $nin: [myObjId] },
  });
}

async function enrichConversationRow(reqUserId, c) {
  const [row] = await enrichConversationsBatch(reqUserId, [c]);
  return row;
}

/**
 * Batch-enrich conversation rows: 2–3 DB queries total instead of ~7 per chat.
 * Uses aggregation sentByMe/receivedByMe for canSendMedia when present.
 */
async function enrichConversationsBatch(reqUserId, conversations) {
  if (!conversations?.length) return [];

  const User = require('../models/User');
  const me = String(reqUserId);

  const otherIds = [];
  const otherIdByIndex = [];
  for (const c of conversations) {
    const msg = c.lastMessage;
    const otherId =
      String(msg.senderId) === me ? String(msg.receiverId) : String(msg.senderId);
    otherIds.push(otherId);
    otherIdByIndex.push(otherId);
  }

  const uniqueOtherIds = [...new Set(otherIds)];

  const friendshipOr = uniqueOtherIds.map((oid) => {
    const { userA, userB } = Friendship.getSortedPair(me, oid);
    return { userA, userB };
  });

  const [users, friendships] = await Promise.all([
    User.find({ _id: { $in: uniqueOtherIds } })
      .select('name bio photo gender isOnline lastSeen')
      .lean(),
    friendshipOr.length
      ? Friendship.find({ $or: friendshipOr }).lean()
      : Promise.resolve([]),
  ]);

  const { resolveOnlineMap } = require('../utils/onlineStatus');
  const onlineMap = await resolveOnlineMap(users);
  const userMap = new Map(
    users.map((u) => {
      const id = String(u._id);
      return [id, { ...u, isOnline: onlineMap.get(id) === true }];
    }),
  );
  const friendshipMap = new Map();
  for (const f of friendships) {
    friendshipMap.set(`${String(f.userA)}_${String(f.userB)}`, f);
  }

  // Rooms missing sent/received counts (e.g. archived) need one bidirectional check
  const roomsNeedingMedia = [];
  for (let i = 0; i < conversations.length; i++) {
    const c = conversations[i];
    if (typeof c.sentByMe === 'number' && typeof c.receivedByMe === 'number') {
      continue;
    }
    roomsNeedingMedia.push(roomId(me, otherIdByIndex[i]));
  }

  const bidirectionalRooms = new Set();
  if (roomsNeedingMedia.length) {
    const Message = require('../models/Message');
    const base = {
      roomId: { $in: roomsNeedingMedia },
      isDeleted: { $ne: true },
      type: { $in: ['text', 'image', 'audio'] },
    };
    const [sentByMe, sentByOther] = await Promise.all([
      Message.distinct('roomId', { ...base, senderId: me }),
      Message.distinct('roomId', {
        ...base,
        senderId: { $in: uniqueOtherIds },
      }),
    ]);
    const otherSet = new Set(sentByOther.map(String));
    for (const r of sentByMe) {
      if (otherSet.has(String(r))) bidirectionalRooms.add(String(r));
    }
  }

  return conversations.map((c, i) => {
    const otherId = otherIdByIndex[i];
    const other = userMap.get(otherId) || null;
    const { userA, userB } = Friendship.getSortedPair(me, otherId);
    const friendship = friendshipMap.get(`${String(userA)}_${String(userB)}`) || null;

    const block = blockFromFriendship(me, otherId, friendship);
    const safeOther = applyBlockPrivacySync(other, block);

    const friendsStatus =
      !!friendship &&
      (friendship.status === 'friends' || friendship.status === 'mutual_match');

    let category = 'stranger';
    if (friendsStatus) {
      category = 'friend';
    } else if (
      friendship &&
      (friendship.status === 'mutual_match' ||
        (friendship.status === 'pending_like' &&
          String(friendship.initiatedBy) !== me))
    ) {
      category = 'request';
    }

    const iLiked =
      friendsStatus ||
      friendship?.status === 'mutual_match' ||
      (friendship?.status === 'pending_like' &&
        String(friendship.initiatedBy) === me);
    const theyLiked =
      friendsStatus ||
      friendship?.status === 'mutual_match' ||
      (friendship?.status === 'pending_like' &&
        String(friendship.initiatedBy) !== me);

    const otherForClient = safeOther
      ? {
          ...safeOther,
          id: String(safeOther._id || otherId),
          _id: safeOther._id || otherId,
          isOnline: block.blocked ? false : !!safeOther.isOnline,
          lastSeen: block.blocked ? null : safeOther.lastSeen,
        }
      : null;

    let canSendMedia = false;
    if (friendsStatus && !block.blocked) {
      canSendMedia = true;
    } else if (typeof c.sentByMe === 'number' && typeof c.receivedByMe === 'number') {
      canSendMedia = c.sentByMe > 0 && c.receivedByMe > 0;
    } else {
      canSendMedia = bidirectionalRooms.has(roomId(me, otherId));
    }

    return {
      ...c,
      otherUser: otherForClient,
      category: block.blocked ? 'stranger' : category,
      friendshipStatus: friendship?.status || 'none',
      areFriends: friendsStatus && !block.blocked,
      iLiked: !!iLiked && !block.blocked,
      theyLiked: !!theyLiked && !block.blocked,
      iBlocked: block.iBlocked,
      theyBlocked: block.theyBlocked,
      privacyHidden: !!safeOther?.privacyHidden,
      blockedAt: block.blockedAt,
      canCall: friendsStatus && !block.blocked,
      canSendMedia: !block.blocked && canSendMedia,
    };
  });
}

function blockFromFriendship(viewerId, otherId, friendship) {
  const empty = {
    blocked: false,
    iBlocked: false,
    theyBlocked: false,
    blockedAt: null,
    blockedBy: null,
  };
  if (!friendship || friendship.status !== 'blocked') return empty;
  const blockedBy = friendship.blockedBy ? String(friendship.blockedBy) : null;
  return {
    blocked: true,
    iBlocked: blockedBy === String(viewerId),
    theyBlocked: blockedBy === String(otherId),
    blockedAt: friendship.blockedAt || null,
    blockedBy,
  };
}

/** Sync version of applyBlockPrivacy when block state is already known. */
function applyBlockPrivacySync(otherUser, block) {
  if (!otherUser) return null;
  if (!block?.blocked) {
    return {
      ...otherUser,
      iBlocked: false,
      theyBlocked: false,
      blockedAt: null,
      privacyHidden: false,
    };
  }
  if (block.theyBlocked) {
    return {
      ...otherUser,
      photo: '',
      photos: [],
      isOnline: false,
      lastSeen: null,
      iBlocked: false,
      theyBlocked: true,
      blockedAt: block.blockedAt,
      privacyHidden: true,
    };
  }
  return {
    ...otherUser,
    isOnline: false,
    lastSeen: null,
    iBlocked: true,
    theyBlocked: false,
    blockedAt: block.blockedAt,
    privacyHidden: false,
  };
}

/** Redact view-once media for the viewer (WhatsApp-style). */
function shapeViewOnceForViewer(msg, viewerId) {
  if (!msg) return msg;
  let out = { ...msg };
  // Always normalize so LAN absolutes / bad URIs don't blank after reinstall
  if (out.mediaUrl) {
    out.mediaUrl = signMediaUrl(normalizeMessageMediaUrl(out.mediaUrl));
  }
  // Strict E2EE envelope scoping: return ONLY envelopes meant for the authenticated viewer
  if (Array.isArray(out.encryptedPayloads) && out.encryptedPayloads.length) {
    const me = String(viewerId);
    out.encryptedPayloads = out.encryptedPayloads.filter(
      (p) => String(p?.recipientUserId || '') === me,
    );
  }
  if (msg.viewOnce) {
    const isSender = String(msg.senderId) === String(viewerId);
    if (msg.viewOnceOpened) {
      out.mediaUrl = null;
    } else if (!isSender) {
      out.mediaUrl = null;
    }
  }
  // Nested reply quotes must never leak view-once media or peer E2EE envelopes
  if (out.replyTo && typeof out.replyTo === 'object') {
    out = {
      ...out,
      replyTo: shapeReplyToSnapshot(out.replyTo, viewerId),
    };
  }
  return out;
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

/** Chat-list preview row: signed media, view-once hidden, E2EE envelopes scoped strictly to viewerId */
function shapeLastMessageForList(msg, viewerId) {
  if (!msg) return msg;
  const viewer = String(viewerId);
  const out = { ...msg };
  if (Array.isArray(out.encryptedPayloads)) {
    out.encryptedPayloads = out.encryptedPayloads.filter(
      (p) => String(p?.recipientUserId) === viewer,
    );
  }
  if (out.mediaUrl) {
    const hidden =
      out.viewOnce && (out.viewOnceOpened || String(out.senderId) !== viewer);
    out.mediaUrl = hidden ? null : signMediaUrl(normalizeMessageMediaUrl(out.mediaUrl));
  }
  return out;
}

const REPLY_TO_SELECT =
  'senderId receiverId text type mediaUrl isDeleted viewOnce viewOnceOpened isEncrypted senderDeviceId encryptedPayloads editedAt clientMsgId createdAt';

// ─────────────────────────────────────────────
// GET /api/chat/history/:otherUserId
// Fetch last N messages between me and another user
// Ownership: only the two parties in the room can access
// ─────────────────────────────────────────────
router.get('/history/:otherUserId', auth, async (req, res) => {
  try {
    const { otherUserId } = req.params;

    // Validation: other user must be a valid ID
    if (!isValidObjectId(otherUserId)) {
      return res.status(400).json({ error: 'Invalid otherUserId' });
    }

    // Validation: cannot message yourself
    if (otherUserId === req.userId.toString()) {
      return res.status(400).json({ error: 'Cannot fetch conversation with yourself' });
    }

    const room = roomId(req.userId, otherUserId);
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 30, 1), 200);
    const before = req.query.before; // ISO date cursor for pagination

    // Hide undelivered messages from the blocked recipient; enforce exact participant pair
    const mongoose = require('mongoose');
    const myObjId = new mongoose.Types.ObjectId(req.userId);
    const otherObjId = new mongoose.Types.ObjectId(otherUserId);
    const query = {
      deletedFor: { $nin: [myObjId] },
      $and: [
        conversationParticipantsFilter(myObjId, otherObjId),
        {
          $or: [
            { undelivered: { $ne: true } },
            { senderId: myObjId },
          ],
        },
      ],
    };
    if (before) query.createdAt = { $lt: new Date(before) };

    const messages = await Message.find(query)
      .sort({ createdAt: -1 })
      .limit(limit)
      .populate({
        path: 'replyTo',
        select: REPLY_TO_SELECT,
      })
      .lean();

    // Respond immediately — mark read + emit blue ticks off the response path
    res.json(messages.reverse().map((m) => shapeViewOnceForViewer(m, req.userId))); // oldest first

    const markRead =
      req.query.markRead === '1' || req.query.markRead === 'true';
    if (markRead) {
      const io = req.app.get('io');
      const readerId = String(req.userId);
      setImmediate(() => {
        (async () => {
          try {
            const now = new Date();
            const unread = await Message.find({
              roomId: room,
              senderId: otherObjId,
              receiverId: myObjId,
              read: { $ne: true },
              undelivered: { $ne: true },
              isDeleted: { $ne: true },
              deletedFor: { $nin: [myObjId] },
            })
              .select('_id senderId')
              .lean();

            if (!unread.length) return;
            const messageIds = unread.map((m) => String(m._id));
            await Message.updateMany(
              { _id: { $in: unread.map((m) => m._id) } },
              {
                $set: {
                  read: true,
                  readAt: now,
                  delivered: true,
                  deliveredAt: now,
                },
              },
            );

            if (io) {
              const { notifyUser } = require('../utils/realtime');
              notifyUser(io, otherUserId, 'chat:read', {
                by: readerId,
                messageIds,
                roomId: room,
              });
            }
          } catch (err) {
            console.error('chat/history markRead error:', err.message);
          }
        })();
      });
    }
  } catch (err) {
    console.error('chat/history error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ─────────────────────────────────────────────
// GET /api/chat/conversations
// Get list of all conversations (last message per room)
// ─────────────────────────────────────────────
router.get('/conversations', auth, async (req, res) => {
  try {
    const mongoose = require('mongoose');
    const myObjId = new mongoose.Types.ObjectId(req.userId);

    // Raw rows are cached per message-version; ?fresh=1 bypasses cache on reconnect/new-chat reconcile
    const forceFresh = req.query.fresh === '1' || req.query.fresh === 'true';
    const msgVersion = await cache.version('msg', req.userId);
    const loadAgg = () => Message.aggregate([
      {
        $match: {
          isDeleted: { $ne: true },
          deletedFor: { $nin: [myObjId] },
          $and: [
            { $or: [{ senderId: myObjId }, { receiverId: myObjId }] },
            // Undelivered (blocked) messages are only visible to the sender
            {
              $or: [
                { undelivered: { $ne: true } },
                { senderId: myObjId },
              ],
            },
          ],
        },
      },
      { $sort: { createdAt: -1 } },
      {
        $group: {
          _id: '$roomId',
          lastMessage: { $first: '$$ROOT' },
          unreadCount: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $eq: ['$read', false] },
                    { $eq: ['$receiverId', myObjId] },
                    { $ne: ['$undelivered', true] },
                  ],
                },
                1,
                0,
              ],
            },
          },
          // Used to classify Friend vs Request
          sentByMe: {
            $sum: {
              $cond: [{ $eq: ['$senderId', myObjId] }, 1, 0],
            },
          },
          receivedByMe: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $eq: ['$receiverId', myObjId] },
                    { $ne: ['$undelivered', true] },
                  ],
                },
                1,
                0,
              ],
            },
          },
        },
      },
      { $sort: { 'lastMessage.createdAt': -1 } },
    ]);
    const conversations = forceFresh
      ? await loadAgg()
      : await cache.getOrSet(`conv:${req.userId}:${msgVersion}`, CONVERSATIONS_TTL_SEC, loadAgg);

    // Populate the other user's profile for each conversation
    const { archived: archivedIds, cleared: clearedIds, metaMap } =
      await getConversationVisibility(req.userId);

    const me = String(req.userId);
    const visible = conversations.filter((c) => {
      const msg = c.lastMessage;
      if (!msg) return false;
      const senderId = String(msg.senderId);
      const receiverId = String(msg.receiverId);
      if (senderId !== me && receiverId !== me) return false;
      const otherId = senderId === me ? receiverId : senderId;
      if (!otherId || otherId === me) return false;
      const expectedRoom = roomId(senderId, receiverId);
      if (c._id && String(c._id) !== expectedRoom) return false;
      return !archivedIds.has(otherId) && !clearedIds.has(otherId);
    });

    const enriched = await enrichConversationsBatch(
      req.userId,
      visible.map((c) => ({ ...c, lastMessage: shapeLastMessageForList(c.lastMessage, req.userId) })),
    );

    // Attach pin/mute/disappearing metadata and sort pinned conversations to top
    const withMeta = enriched.map((c) => {
      const otherId = String(c.otherUser?._id || c.otherUser?.id || '');
      const meta = metaMap?.get(otherId);
      return {
        ...c,
        pinned: !!meta?.pinned,
        pinnedAt: meta?.pinnedAt || null,
        muted: !!meta?.muted,
        disappearingTtlSec: meta?.disappearingTtlSec || 0,
      };
    });
    withMeta.sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      if (a.pinned && b.pinned) {
        const pa = a.pinnedAt ? new Date(a.pinnedAt).getTime() : 0;
        const pb = b.pinnedAt ? new Date(b.pinnedAt).getTime() : 0;
        if (pa !== pb) return pb - pa;
      }
      const ta = a.lastMessage?.createdAt ? new Date(a.lastMessage.createdAt).getTime() : 0;
      const tb = b.lastMessage?.createdAt ? new Date(b.lastMessage.createdAt).getTime() : 0;
      return tb - ta;
    });

    res.json(withMeta);
  } catch (err) {
    console.error('conversations error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ─────────────────────────────────────────────
// POST /api/chat/send
// Send a message via REST (used when socket client unavailable)
// Ownership: sender must be authenticated user
// ─────────────────────────────────────────────
router.post('/send', auth, chatMutationLimiter, async (req, res) => {
  try {
    const {
      receiverId,
      text,
      type = 'text',
      mediaUrl = null,
      replyTo = null,
      viewOnce = false,
      clientMsgId = null,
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
    } = req.body;

    const validEnvelopes =
      isEncrypted && Array.isArray(encryptedPayloads)
        ? encryptedPayloads.filter((p) => {
            const rid = String(p?.recipientUserId || '').trim();
            return (
              (rid === String(req.userId) || rid === String(receiverId)) &&
              typeof p?.ciphertext === 'string' &&
              p.ciphertext.length > 0 &&
              typeof p?.nonce === 'string' &&
              p.nonce.length > 0
            );
          })
        : [];

    if (!receiverId || (!isEncrypted && !text && !mediaUrl) || (isEncrypted && !validEnvelopes.length && !mediaUrl)) {
      return res.status(400).json({ error: 'receiverId and valid message content are required' });
    }

    const persistentMediaUrl = mediaUrl ? normalizeMessageMediaUrl(mediaUrl) : null;
    if ((type === 'image' || type === 'audio' || type === 'video' || type === 'document') && mediaUrl && !persistentMediaUrl) {
      return res.status(400).json({
        error: 'Invalid media URL — upload the file first, then send the server path',
        code: 'INVALID_MEDIA_URL',
      });
    }

    // Validation: receiver must be a valid ID
    if (!receiverId.match(/^[0-9a-f]{24}$/i)) {
      return res.status(400).json({ error: 'Invalid receiverId' });
    }

    // Validation: cannot message yourself
    if (receiverId === req.userId.toString()) {
      return res.status(400).json({ error: 'Cannot send message to yourself' });
    }

    const io = req.app.get('io');
    const User = require('../models/User');
    const { notifyUser, actorPayload } = require('../utils/realtime');
    const presence = require('../utils/presence');

    const room = roomId(req.userId, receiverId);
    const safeClientMsgId =
      typeof clientMsgId === 'string' && clientMsgId.trim()
        ? clientMsgId.trim().slice(0, 100)
        : null;
    const hasLocalSocket =
      io?.onlineSockets instanceof Map &&
      (io.onlineSockets.get(String(receiverId))?.size || 0) > 0;
    const validReplyId =
      replyTo && isValidObjectId(String(replyTo)) ? String(replyTo) : null;

    // One parallel round-trip for block, Discover Plus access, session, spam limit, presence, replyTo & actor
    const [
      block,
      discoverPrem,
      access,
      canSend,
      receiverOnlineRaw,
      replyParent,
      actorRaw,
    ] = await Promise.all([
      getBlockState(req.userId, receiverId),
      checkDiscoverPremiumAccess(req.userId, receiverId),
      ensureChatSession(req.userId, receiverId),
      canSendMessage(req.userId, receiverId, type),
      hasLocalSocket
        ? Promise.resolve(true)
        : presence.isUserOnline(receiverId).catch(() => {
            const onlineUsers = io?.onlineUsers;
            return onlineUsers instanceof Map && onlineUsers.has(String(receiverId));
          }),
      validReplyId
        ? Message.findById(validReplyId)
            .select(`roomId ${REPLY_TO_SELECT}`)
            .lean()
        : Promise.resolve(null),
      io
        ? actorPayload(User, req.userId).catch(() => null)
        : Promise.resolve(null),
    ]);

    if (block.iBlocked) {
      return res.status(403).json({
        error: 'Unblock this person to send messages',
        code: 'BLOCKED',
      });
    }
    if (!discoverPrem.allowed) {
      return res.status(402).json(discoverPrem);
    }
    const undelivered = !!block.theyBlocked;

    if (!access.ok) {
      return res.status(402).json(access);
    }

    // Image / voice: friends always; strangers need a two-way chat first
    if (type !== 'text') {
      if (undelivered) {
        return res.status(403).json({
          error: 'Only text messages can be sent while blocked.',
          code: 'BLOCKED_MEDIA',
        });
      }
      if (type === 'image' || type === 'audio') {
        const friendsStatus = await areFriends(req.userId, receiverId);
        if (!friendsStatus) {
          const bothMessaged = await hasBidirectionalChat(
            req.userId,
            receiverId,
          );
          if (!bothMessaged) {
            return res.status(403).json({
              error:
                'Photos and voice unlock when they reply to your message.',
              code: 'MEDIA_LOCKED',
              requiresReply: true,
            });
          }
        }
      } else {
        const friendsStatus = await areFriends(req.userId, receiverId);
        if (!friendsStatus) {
          return res.status(403).json({
            error:
              'Only friends can send files. Send a like and become friends first!',
            code: 'NOT_FRIENDS',
            requiresFriendship: true,
          });
        }
      }
    }

    // Check message limits (skip while undelivered — local-only sends)
    if (!undelivered && !canSend.ok) {
      return res.status(403).json({
        error: canSend.message,
        code: canSend.code,
        consecutiveCount: canSend.consecutiveCount,
      });
    }

    const receiverOnline = undelivered ? false : !!receiverOnlineRaw;
    const now = new Date();

    let replyToId = null;
    let replyToPayload = null;
    if (replyParent) {
      const parentParticipantsOk =
        (String(replyParent.senderId) === String(req.userId) &&
          String(replyParent.receiverId) === String(receiverId)) ||
        (String(replyParent.senderId) === String(receiverId) &&
          String(replyParent.receiverId) === String(req.userId));
      if (replyParent.roomId === room && parentParticipantsOk) {
        replyToId = replyParent._id;
        replyToPayload = shapeReplyToSnapshot(replyParent);
      }
    }

    const isViewOnce = !!(viewOnce && type === 'image');
    const ConversationState = require('../models/ConversationState');
    const convState = await ConversationState.findOne({
      userId: req.userId,
      otherUserId: receiverId,
    })
      .select('disappearingTtlSec')
      .lean();
    const expiresAt =
      convState?.disappearingTtlSec > 0
        ? new Date(Date.now() + convState.disappearingTtlSec * 1000)
        : null;

    let message;
    try {
      message = await Message.create({
        roomId: room,
        conversationType: 'direct',
        senderId: req.userId,
        receiverId,
        // Never store plaintext when message is E2EE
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
        senderDeviceId: senderDeviceId || req.deviceId || null,
        encryptedPayloads: isEncrypted ? validEnvelopes : [],
        undelivered,
        // Honest delivery receipt: NEVER mark delivered until recipient device acks!
        delivered: false,
        deliveredAt: null,
        read: false,
        replyTo: replyToId,
        viewOnce: isViewOnce,
        viewOnceOpened: false,
        forwarded: !!forwarded,
        expiresAt,
        clientMsgId: safeClientMsgId,
      });
    } catch (createErr) {
      if (createErr?.code === 11000 && safeClientMsgId) {
        const existingMsg = await Message.findOne({
          roomId: room,
          senderId: req.userId,
          clientMsgId: safeClientMsgId,
        })
          .populate({ path: 'replyTo', select: REPLY_TO_SELECT })
          .lean();
        if (existingMsg) {
          return res.json(shapeViewOnceForViewer(existingMsg, req.userId));
        }
      }
      throw createErr;
    }

    if (persistentMediaUrl) void markMediaPrivate(persistentMediaUrl);

    if (!undelivered) {
      // Counters off the hot path — respond + socket first
      setImmediate(() => {
        Promise.all([
          incrementMessageCount(req.userId, receiverId),
          resetMessageCount(req.userId, receiverId),
          reopenConversationForReceiver(receiverId, req.userId),
        ]).catch((err) =>
          console.error('chat/send counters error:', err.message),
        );
      });
    }

    // Also emit via Socket.IO so the other user gets it in real time if online
    if (io) {
      const actor = actorRaw || {
        fromName: 'Someone',
        fromPhoto: '',
        fromGender: '',
      };

      const payload = {
        _id: String(message._id),
        roomId: String(room),
        conversationType: 'direct',
        senderId: String(req.userId),
        receiverId: String(receiverId),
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
        clientMsgId: safeClientMsgId,
        replyTo: replyToPayload,
        viewOnce: !!message.viewOnce,
        viewOnceOpened: !!message.viewOnceOpened,
        fromName: actor.fromName,
        fromPhoto: actor.fromPhoto,
        fromGender: actor.fromGender,
        senderName: actor.fromName,
        senderPhoto: actor.fromPhoto,
        senderGender: actor.fromGender,
      };
      const senderReplyTo =
        replyParent && replyToId ? shapeReplyToSnapshot(replyParent, req.userId) : null;
      const receiverReplyTo =
        replyParent && replyToId ? shapeReplyToSnapshot(replyParent, receiverId) : null;
      const senderScopedPayload = {
        ...payload,
        replyTo: senderReplyTo,
        ...(message.isEncrypted
          ? {
              encryptedPayloads: (payload.encryptedPayloads || []).filter(
                (p) => String(p.recipientUserId) === String(req.userId),
              ),
            }
          : {}),
      };
      const receiverScopedPayload = {
        ...(message.viewOnce ? { ...payload, mediaUrl: null } : payload),
        replyTo: receiverReplyTo,
        ...(message.isEncrypted
          ? {
              encryptedPayloads: (payload.encryptedPayloads || []).filter(
                (p) => String(p.recipientUserId) === String(receiverId),
              ),
            }
          : {}),
      };

      // Instant ack to sender
      notifyUser(io, req.userId, 'chat:message', senderScopedPayload);

      if (!undelivered) {
        notifyUser(io, receiverId, 'chat:message', receiverScopedPayload);
        const safePreview = message.isEncrypted
          ? message.type === 'image'
            ? '📷 Photo'
            : message.type === 'video'
              ? '🎥 Video'
              : message.type === 'audio'
                ? '🎤 Voice message'
                : message.type === 'document'
                  ? '📄 Document'
                  : 'New message'
          : message.text || 'New message';
        notifyUser(io, receiverId, 'chat:notification', {
          from: req.userId,
          roomId: room,
          text: message.isEncrypted ? '' : message.text,
          preview: safePreview,
          isEncrypted: !!message.isEncrypted,
          type: message.type,
          messageId: String(message._id),
          fromName: actor.fromName,
          fromPhoto: actor.fromPhoto,
          fromGender: actor.fromGender,
        });

        // Push after response (don't block HTTP)
        setImmediate(() => {
          (async () => {
            try {
              const { createNotification } = require('../services/notifications');
              const { isViewingChat } = require('../utils/activeChat');
              const onlineSockets = io?.onlineSockets;
              let recipientInChat = false;
              if (receiverOnline) {
                const live =
                  onlineSockets instanceof Map &&
                  onlineSockets.has(String(receiverId)) &&
                  (onlineSockets.get(String(receiverId))?.size || 0) > 0;
                if (live) {
                  recipientInChat = await isViewingChat(
                    receiverId,
                    req.userId,
                  );
                }
              }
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
              void createNotification(io, {
                userId: receiverId,
                type: 'chat',
                title: actor.fromName || 'New message',
                body: preview,
                actorId: req.userId,
                actorName: actor.fromName,
                actorPhoto: actor.fromPhoto,
                actorGender: actor.fromGender,
                imageUrl: actor.fromPhoto || '',
                groupKey: `chat:${room}`,
                deepLink: `/messages/${req.userId}`,
                push: !recipientInChat,
                data: {
                  screen: 'messages',
                  userId: String(req.userId),
                  roomId: room,
                  messageId: String(message._id),
                },
              });
            } catch (err) {
              console.error('chat/send push error:', err.message);
            }
          })();
        });
      }
    }

    res.json(shapeViewOnceForViewer(message.toJSON(), req.userId));
  } catch (err) {
    console.error('chat/send error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ─────────────────────────────────────────────
// GET /api/chat/poll/:otherUserId?after=<ISO>
// Poll for new messages since a given timestamp
// ─────────────────────────────────────────────
router.get('/poll/:otherUserId', auth, async (req, res) => {
  try {
    const otherUserId = String(req.params.otherUserId || '');
    if (!isValidObjectId(otherUserId) || otherUserId === req.userId.toString()) {
      return res.status(400).json({ error: 'Invalid otherUserId' });
    }

    const after = req.query.after ? new Date(req.query.after) : new Date(0);
    if (Number.isNaN(after.getTime())) {
      return res.status(400).json({ error: 'Invalid after cursor' });
    }

    const room = roomId(req.userId, otherUserId);
    const mongoose = require('mongoose');
    const myObjId = new mongoose.Types.ObjectId(req.userId);
    const otherObjId = new mongoose.Types.ObjectId(otherUserId);

    // WhatsApp-like: undelivered (blocked) messages are sender-only; enforce exact participant pair
    const messages = await Message.find({
      createdAt: { $gt: after },
      deletedFor: { $nin: [myObjId] },
      $and: [
        conversationParticipantsFilter(myObjId, otherObjId),
        {
          $or: [
            { undelivered: { $ne: true } },
            { senderId: myObjId },
          ],
        },
      ],
    })
      .sort({ createdAt: 1 })
      .limit(50)
      .populate({
        path: 'replyTo',
        select: REPLY_TO_SELECT,
      })
      .lean();

    // Respond immediately — mark read + emit blue ticks off the response path
    res.json(messages.map((m) => shapeViewOnceForViewer(m, req.userId)));

    // Mark read only when the open chat thread polls (not background list sync)
    const markRead =
      req.query.markRead === '1' || req.query.markRead === 'true';
    if (markRead) {
      const io = req.app.get('io');
      const readerId = String(req.userId);
      setImmediate(() => {
        (async () => {
          try {
            const now = new Date();
            const unread = await Message.find({
              roomId: room,
              senderId: otherObjId,
              receiverId: myObjId,
              read: { $ne: true },
              undelivered: { $ne: true },
              isDeleted: { $ne: true },
              deletedFor: { $nin: [myObjId] },
            })
              .select('_id senderId')
              .lean();

            if (!unread.length) return;
            const messageIds = unread.map((m) => String(m._id));
            await Message.updateMany(
              { _id: { $in: unread.map((m) => m._id) } },
              {
                $set: {
                  read: true,
                  readAt: now,
                  delivered: true,
                  deliveredAt: now,
                },
              },
            );

            if (io) {
              const { notifyUser } = require('../utils/realtime');
              notifyUser(io, otherUserId, 'chat:read', {
                by: readerId,
                messageIds,
                roomId: room,
              });
            }
          } catch (err) {
            console.error('chat/poll markRead error:', err.message);
          }
        })();
      });
    }
  } catch (err) {
    console.error('chat/poll error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ─────────────────────────────────────────────
// POST /api/chat/view-once/:messageId
// Receiver opens a view-once photo (one time)
// ─────────────────────────────────────────────
router.post('/view-once/:messageId', auth, async (req, res) => {
  try {
    const { messageId } = req.params;
    if (!messageId || !String(messageId).match(/^[0-9a-f]{24}$/i)) {
      return res.status(400).json({ error: 'Invalid messageId' });
    }

    const message = await Message.findById(messageId);
    if (!message || !message.viewOnce || message.type !== 'image') {
      return res.status(404).json({ error: 'View-once photo not found' });
    }
    if (String(message.receiverId) !== String(req.userId)) {
      return res.status(403).json({ error: 'Only the recipient can open this photo' });
    }
    if (message.viewOnceOpened) {
      return res.status(410).json({
        error: 'Already opened',
        code: 'ALREADY_OPENED',
        viewOnceOpened: true,
        mediaUrl: null,
      });
    }

    message.viewOnceOpened = true;
    message.viewOnceOpenedAt = new Date();
    await message.save();

    const io = req.app.get('io');
    if (io) {
      const { notifyUser } = require('../utils/realtime');
      const openedPayload = {
        messageId: String(message._id),
        roomId: message.roomId,
        viewOnceOpened: true,
        by: String(req.userId),
      };
      notifyUser(io, message.senderId, 'chat:view-once-opened', openedPayload);
      notifyUser(io, message.receiverId, 'chat:view-once-opened', openedPayload);
    }

    res.json({
      messageId: String(message._id),
      mediaUrl: signMediaUrl(message.mediaUrl) || null,
      viewOnceOpened: true,
    });
  } catch (err) {
    console.error('view-once open error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ─────────────────────────────────────────────
// POST /api/chat/delete
// WhatsApp-style:
//   scope: "everyone" — only YOUR messages; soft-delete for both
//   scope: "me"       — hide from your chat only (any message)
// Body: { messageIds: string[], scope?: "me" | "everyone" }
// ─────────────────────────────────────────────
router.post('/delete', auth, chatMutationLimiter, async (req, res) => {
  try {
    const messageIds = Array.isArray(req.body.messageIds) ? req.body.messageIds : [];
    const scope = req.body.scope === 'everyone' ? 'everyone' : 'me';
    if (!messageIds.length) {
      return res.status(400).json({ error: 'messageIds array is required' });
    }

    const validIds = messageIds.filter((id) => String(id).match(/^[0-9a-f]{24}$/i));
    if (!validIds.length) {
      return res.status(400).json({ error: 'No valid message IDs' });
    }

    const mongoose = require('mongoose');
    const myObjId = new mongoose.Types.ObjectId(req.userId);
    const objectIds = validIds.map((id) => new mongoose.Types.ObjectId(id));
    const now = new Date();

    if (scope === 'everyone') {
      // Only the sender can delete their own messages for everyone
      const messages = await Message.find({
        _id: { $in: objectIds },
        senderId: myObjId,
        isDeleted: { $ne: true },
      });

      if (!messages.length) {
        return res.json({
          success: true,
          scope,
          deletedIds: [],
          message: 'No messages to delete for everyone',
        });
      }

      const deletedIds = messages.map((m) => String(m._id));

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

      const io = req.app.get('io');
      if (io) {
        const { notifyUser } = require('../utils/realtime');
        const byRoom = new Map();
        for (const m of messages) {
          if (!byRoom.has(m.roomId)) byRoom.set(m.roomId, []);
          byRoom.get(m.roomId).push(String(m._id));
        }

        for (const [room, ids] of byRoom.entries()) {
          const payload = {
            messageIds: ids,
            roomId: room,
            scope: 'everyone',
            deletedBy: String(req.userId),
            deletedAt: now.toISOString(),
          };
          for (const uid of new Set(String(room).split('_'))) {
            notifyUser(io, uid, 'chat:deleted', payload);
          }
        }
      }

      return res.json({ success: true, scope, deletedIds });
    }

    // Delete for me — hide from this user only (own or others' messages)
    const messages = await Message.find({
      _id: { $in: objectIds },
      $or: [{ senderId: myObjId }, { receiverId: myObjId }],
      deletedFor: { $nin: [myObjId] },
    });

    if (!messages.length) {
      return res.json({
        success: true,
        scope: 'me',
        deletedIds: [],
        message: 'No messages to delete',
      });
    }

    const deletedIds = messages.map((m) => String(m._id));

    await Message.updateMany(
      { _id: { $in: messages.map((m) => m._id) } },
      { $addToSet: { deletedFor: myObjId } },
    );

    // Notify only this user's devices (not the other person), scoped per room
    const io = req.app.get('io');
    if (io) {
      const { notifyUser } = require('../utils/realtime');
      const byRoom = new Map();
      for (const m of messages) {
        const r = String(m.roomId || '');
        if (!byRoom.has(r)) byRoom.set(r, []);
        byRoom.get(r).push(String(m._id));
      }
      for (const [room, ids] of byRoom.entries()) {
        notifyUser(io, String(req.userId), 'chat:deleted-for-me', {
          messageIds: ids,
          roomId: room,
          scope: 'me',
          deletedBy: String(req.userId),
          deletedAt: now.toISOString(),
        });
      }
    }

    res.json({ success: true, scope: 'me', deletedIds });
  } catch (err) {
    console.error('chat/delete error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ─────────────────────────────────────────────
// GET /api/chat/unread-count
// Global unread message count
// ─────────────────────────────────────────────
router.get('/unread-count', auth, async (req, res) => {
  try {
    // WhatsApp: archived unread lives under Archive, not the main badge
    const { cachedChatUnread } = require('../services/notifications');
    const count = await cachedChatUnread(req.userId);
    res.json({ unread: count });
  } catch (err) {
    console.error('chat/unread-count error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ─────────────────────────────────────────────
// GET /api/chat/restrictions
// Get conversation restrictions and blocked conversations
// ─────────────────────────────────────────────
router.get('/restrictions', auth, async (req, res) => {
  try {
    const restrictions = await getConversationRestrictions(req.userId);
    res.json(restrictions);
  } catch (err) {
    console.error('chat/restrictions error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ─────────────────────────────────────────────
// GET /api/chat/conversation-status/:otherUserId
// Get status for a specific conversation (message count, blocked state)
// ─────────────────────────────────────────────
router.get('/conversation-status/:otherUserId', auth, async (req, res) => {
  try {
    const { otherUserId } = req.params;

    if (!otherUserId || !otherUserId.match(/^[0-9a-f]{24}$/i)) {
      return res.status(400).json({ error: 'Invalid otherUserId' });
    }

    const ConversationState = require('../models/ConversationState');
    const canSend = await canSendMessage(req.userId, otherUserId, 'text');
    const state = await ConversationState.findOne({
      userId: req.userId,
      otherUserId,
    })
      .select('muted mutedAt consecutiveMessages')
      .lean();

    res.json({
      canSend: canSend.ok,
      code: canSend.code,
      message: canSend.message,
      consecutiveCount: canSend.consecutiveCount || state?.consecutiveMessages || 0,
      muted: !!state?.muted,
      mutedAt: state?.mutedAt || null,
    });
  } catch (err) {
    console.error('chat/conversation-status error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ─────────────────────────────────────────────
// POST /api/chat/mute/:otherUserId  { muted: boolean }
// WhatsApp-style mute for this conversation only
// ─────────────────────────────────────────────
router.post('/mute/:otherUserId', auth, async (req, res) => {
  try {
    const { otherUserId } = req.params;
    const muted = !!req.body?.muted;

    if (!otherUserId || !otherUserId.match(/^[0-9a-f]{24}$/i)) {
      return res.status(400).json({ error: 'Invalid otherUserId' });
    }

    const ConversationState = require('../models/ConversationState');
    const room = roomId(req.userId, otherUserId);
    const state = await ConversationState.findOneAndUpdate(
      { userId: req.userId, otherUserId },
      {
        $set: {
          muted,
          mutedAt: muted ? new Date() : null,
          roomId: room,
        },
        $setOnInsert: {
          consecutiveMessages: 0,
          waitingForReply: false,
        },
      },
      { upsert: true, new: true },
    );

    res.json({ ok: true, muted: !!state.muted, mutedAt: state.mutedAt });
  } catch (err) {
    console.error('chat/mute error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ─────────────────────────────────────────────
// GET /api/chat/archived
// Archived conversations (WhatsApp-style)
// ─────────────────────────────────────────────
router.get('/archived', auth, async (req, res) => {
  try {
    const mongoose = require('mongoose');
    const ConversationState = require('../models/ConversationState');
    const User = require('../models/User');
    const myObjId = new mongoose.Types.ObjectId(req.userId);

    const archivedStates = await ConversationState.find({
      userId: req.userId,
      archived: true,
      clearedAt: null,
    })
      .sort({ archivedAt: -1 })
      .lean();

    if (!archivedStates.length) {
      return res.json([]);
    }

    const rooms = archivedStates.map((s) =>
      roomId(req.userId, String(s.otherUserId)),
    );

    // One query for latest message per archived room
    const lastMessages = await Message.aggregate([
      {
        $match: {
          roomId: { $in: rooms },
          isDeleted: { $ne: true },
          deletedFor: { $nin: [myObjId] },
          $and: [
            { $or: [{ senderId: myObjId }, { receiverId: myObjId }] },
            { $or: [{ undelivered: { $ne: true } }, { senderId: myObjId }] },
          ],
        },
      },
      { $sort: { createdAt: -1 } },
      {
        $group: {
          _id: '$roomId',
          lastMessage: { $first: '$$ROOT' },
          unreadCount: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $eq: ['$read', false] },
                    { $eq: ['$receiverId', myObjId] },
                    { $ne: ['$undelivered', true] },
                  ],
                },
                1,
                0,
              ],
            },
          },
          sentByMe: {
            $sum: { $cond: [{ $eq: ['$senderId', myObjId] }, 1, 0] },
          },
          receivedByMe: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $eq: ['$receiverId', myObjId] },
                    { $ne: ['$undelivered', true] },
                  ],
                },
                1,
                0,
              ],
            },
          },
        },
      },
    ]);

    const lastByRoom = new Map(lastMessages.map((r) => [String(r._id), r]));

    const withMsg = [];
    const withoutMsg = [];
    for (const state of archivedStates) {
      const otherUserId = String(state.otherUserId);
      const room = roomId(req.userId, otherUserId);
      const agg = lastByRoom.get(room);
      if (agg?.lastMessage) {
        withMsg.push({
          _id: room,
          lastMessage: shapeLastMessageForList(agg.lastMessage, req.userId),
          unreadCount: agg.unreadCount || 0,
          sentByMe: agg.sentByMe || 0,
          receivedByMe: agg.receivedByMe || 0,
          archivedAt: state.archivedAt,
        });
      } else {
        withoutMsg.push({ state, otherUserId, room });
      }
    }

    const enrichedWithMsg = await enrichConversationsBatch(req.userId, withMsg);

    let emptyRows = [];
    if (withoutMsg.length) {
      const ids = withoutMsg.map((x) => x.otherUserId);
      const users = await User.find({ _id: { $in: ids } })
        .select('name photo gender isOnline lastSeen')
        .lean();
      const { resolveOnlineMap } = require('../utils/onlineStatus');
      const onlineMap = await resolveOnlineMap(users);
      const userMap = new Map(
        users.map((u) => {
          const id = String(u._id);
          return [id, { ...u, isOnline: onlineMap.get(id) === true }];
        }),
      );
      const friendshipOr = ids.map((oid) => {
        const { userA, userB } = Friendship.getSortedPair(req.userId, oid);
        return { userA, userB };
      });
      const friendships = friendshipOr.length
        ? await Friendship.find({ $or: friendshipOr }).lean()
        : [];
      const fMap = new Map(
        friendships.map((f) => [`${String(f.userA)}_${String(f.userB)}`, f]),
      );

      emptyRows = withoutMsg.map(({ state, otherUserId, room }) => {
        const { userA, userB } = Friendship.getSortedPair(
          req.userId,
          otherUserId,
        );
        const friendship = fMap.get(`${String(userA)}_${String(userB)}`);
        const block = blockFromFriendship(req.userId, otherUserId, friendship);
        const other = userMap.get(otherUserId) || null;
        const safeOther = applyBlockPrivacySync(other, block);
        return {
          _id: room,
          lastMessage: {
            _id: `archived_${otherUserId}`,
            senderId: myObjId,
            receiverId: otherUserId,
            text: 'Archived chat',
            type: 'text',
            createdAt: state.archivedAt || state.updatedAt,
          },
          unreadCount: 0,
          otherUser: safeOther
            ? {
                ...safeOther,
                isOnline: block.blocked ? false : !!safeOther.isOnline,
              }
            : null,
          archivedAt: state.archivedAt,
        };
      });
    }

    const byRoom = new Map(
      enrichedWithMsg.map((r) => [
        String(r._id),
        { ...r, archivedAt: r.archivedAt },
      ]),
    );
    for (const row of emptyRows) byRoom.set(String(row._id), row);

    // Preserve archived sort order
    const rows = archivedStates
      .map((s) => byRoom.get(roomId(req.userId, String(s.otherUserId))))
      .filter(Boolean);

    res.json(rows);
  } catch (err) {
    console.error('chat/archived error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ─────────────────────────────────────────────
// POST /api/chat/archive/:otherUserId
// ─────────────────────────────────────────────
router.post('/archive/:otherUserId', auth, async (req, res) => {
  try {
    const { otherUserId } = req.params;
    if (!otherUserId || !otherUserId.match(/^[0-9a-f]{24}$/i)) {
      return res.status(400).json({ error: 'Invalid otherUserId' });
    }
    if (otherUserId === req.userId) {
      return res.status(400).json({ error: 'Invalid otherUserId' });
    }

    const state = await ensureConversationState(req.userId, otherUserId);
    state.archived = true;
    state.archivedAt = new Date();
    state.clearedAt = null;
    await state.save();

    res.json({ success: true, archived: true, archivedAt: state.archivedAt });
  } catch (err) {
    console.error('chat/archive error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ─────────────────────────────────────────────
// POST /api/chat/unarchive/:otherUserId
// ─────────────────────────────────────────────
router.post('/unarchive/:otherUserId', auth, async (req, res) => {
  try {
    const { otherUserId } = req.params;
    if (!otherUserId || !otherUserId.match(/^[0-9a-f]{24}$/i)) {
      return res.status(400).json({ error: 'Invalid otherUserId' });
    }

    const ConversationState = require('../models/ConversationState');
    await ConversationState.findOneAndUpdate(
      { userId: req.userId, otherUserId },
      { archived: false, archivedAt: null },
    );

    res.json({ success: true, archived: false });
  } catch (err) {
    console.error('chat/unarchive error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ─────────────────────────────────────────────
// DELETE /api/chat/conversation/:otherUserId
// Permanently delete chat + remove friendship
// ─────────────────────────────────────────────
router.delete('/conversation/:otherUserId', auth, async (req, res) => {
  try {
    const { otherUserId } = req.params;
    if (!otherUserId || !otherUserId.match(/^[0-9a-f]{24}$/i)) {
      return res.status(400).json({ error: 'Invalid otherUserId' });
    }
    if (otherUserId === req.userId) {
      return res.status(400).json({ error: 'Invalid otherUserId' });
    }

    const mongoose = require('mongoose');
    const ConversationState = require('../models/ConversationState');
    const User = require('../models/User');
    const myObjId = new mongoose.Types.ObjectId(req.userId);
    const otherObjId = new mongoose.Types.ObjectId(otherUserId);
    const room = roomId(req.userId, otherUserId);

    await Message.updateMany(
      {
        ...conversationParticipantsFilter(myObjId, otherObjId),
        deletedFor: { $nin: [myObjId] },
      },
      { $addToSet: { deletedFor: myObjId } },
    );

    const { userA, userB } = Friendship.getSortedPair(req.userId, otherUserId);
    await Friendship.deleteOne({ userA, userB });

    await ConversationState.findOneAndUpdate(
      { userId: req.userId, otherUserId },
      {
        archived: false,
        archivedAt: null,
        clearedAt: new Date(),
        roomId: room,
      },
      { upsert: true },
    );

    const io = req.app.get('io');
    if (io) {
      const { emitFriendUpdate, emitFriendSync, notifyUser } = require('../utils/realtime');
      await emitFriendUpdate(io, User, otherUserId, req.userId, 'unlike', 'stranger');
      await emitFriendSync(io, User, req.userId, otherUserId, 'stranger');
      notifyUser(io, req.userId, 'conversation:deleted', {
        otherUserId: String(otherUserId),
      });
    }

    res.json({ success: true, deleted: true });
  } catch (err) {
    console.error('chat/conversation delete error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ─────────────────────────────────────────────
// POST /api/chat/ack-delivered
// Honest delivery receipt: marks delivered ONLY when recipient device acks
// ─────────────────────────────────────────────
router.post('/ack-delivered', auth, async (req, res) => {
  try {
    const mongoose = require('mongoose');
    const rawIds = Array.isArray(req.body?.messageIds) ? req.body.messageIds : [];
    const validIds = rawIds.filter((id) => isValidObjectId(String(id || ''))).slice(0, 200);
    if (!validIds.length) return res.json({ ok: true, updated: 0 });

    const myObjId = new mongoose.Types.ObjectId(req.userId);
    const objIds = validIds.map((id) => new mongoose.Types.ObjectId(id));
    const messages = await Message.find({
      _id: { $in: objIds },
      receiverId: myObjId,
      delivered: { $ne: true },
      undelivered: { $ne: true },
    })
      .select('_id senderId roomId')
      .lean();

    if (!messages.length) return res.json({ ok: true, updated: 0 });
    const now = new Date();
    await Message.updateMany(
      { _id: { $in: messages.map((m) => m._id) } },
      { $set: { delivered: true, deliveredAt: now } },
    );

    const io = req.app.get('io');
    if (io) {
      const { notifyUser } = require('../utils/realtime');
      const bySender = new Map();
      for (const m of messages) {
        const key = `${String(m.senderId)}|${String(m.roomId)}`;
        if (!bySender.has(key)) bySender.set(key, { senderId: String(m.senderId), roomId: String(m.roomId), ids: [] });
        bySender.get(key).ids.push(String(m._id));
      }
      for (const { senderId, roomId: r, ids } of bySender.values()) {
        notifyUser(io, senderId, 'chat:delivered', {
          by: String(req.userId),
          roomId: r,
          messageIds: ids,
          deliveredAt: now.toISOString(),
        });
      }
    }
    res.json({ ok: true, updated: messages.length });
  } catch (err) {
    console.error('ack-delivered error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ─────────────────────────────────────────────
// POST /api/chat/messages/:messageId/react  { emoji }
// ─────────────────────────────────────────────
router.post('/messages/:messageId/react', auth, chatMutationLimiter, async (req, res) => {
  try {
    const { messageId } = req.params;
    const emoji = String(req.body?.emoji || '').trim().slice(0, 16);
    if (!isValidObjectId(messageId)) return res.status(400).json({ error: 'Invalid messageId' });

    const msg = await Message.findById(messageId);
    if (!msg || msg.isDeleted) return res.status(404).json({ error: 'Message not found' });

    const me = String(req.userId);
    let participants = [];
    if (msg.conversationType === 'group' && msg.groupId) {
      const GroupConversation = require('../models/GroupConversation');
      const group = await GroupConversation.findById(msg.groupId).select('members.userId').lean();
      if (!group || !group.members.some((m) => String(m.userId) === me)) {
        return res.status(403).json({ error: 'Forbidden' });
      }
      participants = group.members.map((m) => String(m.userId));
    } else {
      if (String(msg.senderId) !== me && String(msg.receiverId) !== me) {
        return res.status(403).json({ error: 'Forbidden' });
      }
      participants = [String(msg.senderId), String(msg.receiverId)];
    }

    const list = Array.isArray(msg.reactions) ? [...msg.reactions] : [];
    const idx = list.findIndex((r) => String(r.userId) === me);
    if (!emoji || (idx >= 0 && list[idx].emoji === emoji)) {
      if (idx >= 0) list.splice(idx, 1);
    } else if (idx >= 0) {
      list[idx] = { userId: req.userId, emoji, createdAt: new Date() };
    } else {
      list.push({ userId: req.userId, emoji, createdAt: new Date() });
    }
    msg.reactions = list;
    await msg.save();

    const reactions = msg.reactions.map((r) => ({
      userId: String(r.userId),
      emoji: r.emoji,
      createdAt: r.createdAt,
    }));
    const io = req.app.get('io');
    if (io) {
      const { notifyUser } = require('../utils/realtime');
      for (const uid of new Set(participants)) {
        notifyUser(io, uid, 'chat:reacted', {
          messageId: String(msg._id),
          roomId: msg.roomId,
          reactions,
        });
      }
    }
    res.json({ ok: true, messageId: String(msg._id), reactions });
  } catch (err) {
    console.error('chat/react error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ─────────────────────────────────────────────
// PATCH /api/chat/messages/:messageId — sender edits within 15 minutes
// ─────────────────────────────────────────────
router.patch('/messages/:messageId', auth, chatMutationLimiter, async (req, res) => {
  try {
    const { messageId } = req.params;
    if (!isValidObjectId(messageId)) return res.status(400).json({ error: 'Invalid messageId' });

    const msg = await Message.findById(messageId);
    if (!msg || msg.isDeleted) return res.status(404).json({ error: 'Message not found' });
    if (String(msg.senderId) !== String(req.userId)) {
      return res.status(403).json({ error: 'Only the sender can edit this message' });
    }
    if (Date.now() - new Date(msg.createdAt).getTime() > 15 * 60 * 1000) {
      return res.status(403).json({ error: 'Messages can only be edited within 15 minutes' });
    }

    const { text, isEncrypted, encryptedPayloads, senderKeyEnvelope, senderDeviceId } = req.body || {};
    if (isEncrypted && Array.isArray(encryptedPayloads) && encryptedPayloads.length) {
      msg.isEncrypted = true;
      msg.text = '';
      if (senderDeviceId && typeof senderDeviceId === 'string') {
        msg.senderDeviceId = senderDeviceId.trim().slice(0, 128);
      }
      msg.encryptedPayloads = encryptedPayloads.filter((p) => {
        const rid = String(p?.recipientUserId || '');
        return rid === String(msg.senderId) || rid === String(msg.receiverId);
      });
    } else if (isEncrypted && senderKeyEnvelope?.ciphertext) {
      msg.isEncrypted = true;
      msg.text = '';
      if (senderDeviceId && typeof senderDeviceId === 'string') {
        msg.senderDeviceId = senderDeviceId.trim().slice(0, 128);
      }
      msg.senderKeyEnvelope = senderKeyEnvelope;
    } else if (typeof text === 'string' && text.trim()) {
      msg.text = text.trim().slice(0, 4000);
    } else {
      return res.status(400).json({ error: 'Updated text or ciphertext is required' });
    }
    msg.editedAt = new Date();
    await msg.save();

    const io = req.app.get('io');
    if (io) {
      const { notifyUser } = require('../utils/realtime');
      const base = {
        messageId: String(msg._id),
        roomId: msg.roomId,
        senderId: String(msg.senderId),
        receiverId: msg.receiverId ? String(msg.receiverId) : null,
        senderDeviceId: msg.senderDeviceId || null,
        editedAt: msg.editedAt.toISOString(),
        isEncrypted: !!msg.isEncrypted,
      };
      if (msg.conversationType === 'group' && msg.groupId) {
        const GroupConversation = require('../models/GroupConversation');
        const group = await GroupConversation.findById(msg.groupId).select('members.userId').lean();
        for (const m of group?.members || []) {
          notifyUser(io, m.userId, 'chat:edited', {
            ...base,
            text: msg.text,
            senderKeyEnvelope: msg.senderKeyEnvelope,
          });
        }
      } else {
        for (const uid of [String(msg.senderId), String(msg.receiverId)]) {
          notifyUser(io, uid, 'chat:edited', {
            ...base,
            text: msg.text,
            encryptedPayloads: (msg.encryptedPayloads || []).filter(
              (p) => String(p.recipientUserId) === uid,
            ),
          });
        }
      }
    }
    res.json({ ok: true, messageId: String(msg._id), editedAt: msg.editedAt });
  } catch (err) {
    console.error('chat/edit error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ─────────────────────────────────────────────
// POST /api/chat/pin/:messageId  &  DELETE /api/chat/pin/:messageId
// ─────────────────────────────────────────────
router.post('/pin/:messageId', auth, chatMutationLimiter, async (req, res) => {
  try {
    const { messageId } = req.params;
    if (!isValidObjectId(messageId)) return res.status(400).json({ error: 'Invalid messageId' });
    const msg = await Message.findById(messageId).lean();
    if (!msg || msg.isDeleted) return res.status(404).json({ error: 'Message not found' });

    const me = String(req.userId);
    const io = req.app.get('io');
    if (msg.conversationType === 'group' && msg.groupId) {
      const GroupConversation = require('../models/GroupConversation');
      const group = await GroupConversation.findById(msg.groupId);
      if (!group || !group.members.some((m) => String(m.userId) === me)) {
        return res.status(403).json({ error: 'Forbidden' });
      }
      const next = [...new Set([...group.pinnedMessageIds.map(String), String(msg._id)])].slice(-3);
      group.pinnedMessageIds = next;
      await group.save();
      if (io) {
        const { notifyUser } = require('../utils/realtime');
        for (const m of group.members) {
          notifyUser(io, m.userId, 'chat:pinned', { roomId: msg.roomId, pinnedMessageIds: next });
        }
      }
      return res.json({ ok: true, pinnedMessageIds: next });
    }

    if (String(msg.senderId) !== me && String(msg.receiverId) !== me) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    const otherId = String(msg.senderId) === me ? String(msg.receiverId) : String(msg.senderId);
    const state = await ensureConversationState(me, otherId);
    const next = [...new Set([...(state.pinnedMessageIds || []).map(String), String(msg._id)])].slice(-3);
    const ConversationState = require('../models/ConversationState');
    await Promise.all([
      ConversationState.updateOne({ userId: me, otherUserId: otherId }, { $set: { pinnedMessageIds: next, roomId: msg.roomId } }, { upsert: true }),
      ConversationState.updateOne({ userId: otherId, otherUserId: me }, { $set: { pinnedMessageIds: next, roomId: msg.roomId } }, { upsert: true }),
    ]);
    if (io) {
      const { notifyUser } = require('../utils/realtime');
      notifyUser(io, me, 'chat:pinned', { roomId: msg.roomId, pinnedMessageIds: next });
      notifyUser(io, otherId, 'chat:pinned', { roomId: msg.roomId, pinnedMessageIds: next });
    }
    res.json({ ok: true, pinnedMessageIds: next });
  } catch (err) {
    console.error('chat/pin error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

router.delete('/pin/:messageId', auth, chatMutationLimiter, async (req, res) => {
  try {
    const { messageId } = req.params;
    if (!isValidObjectId(messageId)) return res.status(400).json({ error: 'Invalid messageId' });
    const msg = await Message.findById(messageId).lean();
    if (!msg) return res.status(404).json({ error: 'Message not found' });

    const me = String(req.userId);
    const io = req.app.get('io');
    if (msg.conversationType === 'group' && msg.groupId) {
      const GroupConversation = require('../models/GroupConversation');
      const group = await GroupConversation.findById(msg.groupId);
      if (!group || !group.members.some((m) => String(m.userId) === me)) {
        return res.status(403).json({ error: 'Forbidden' });
      }
      const next = group.pinnedMessageIds.map(String).filter((id) => id !== String(msg._id));
      group.pinnedMessageIds = next;
      await group.save();
      if (io) {
        const { notifyUser } = require('../utils/realtime');
        for (const m of group.members) {
          notifyUser(io, m.userId, 'chat:pinned', { roomId: msg.roomId, pinnedMessageIds: next });
        }
      }
      return res.json({ ok: true, pinnedMessageIds: next });
    }

    if (String(msg.senderId) !== me && String(msg.receiverId) !== me) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    const otherId = String(msg.senderId) === me ? String(msg.receiverId) : String(msg.senderId);
    const ConversationState = require('../models/ConversationState');
    const state = await ConversationState.findOne({ userId: me, otherUserId: otherId }).lean();
    const next = (state?.pinnedMessageIds || []).map(String).filter((id) => id !== String(msg._id));
    await Promise.all([
      ConversationState.updateOne({ userId: me, otherUserId: otherId }, { $set: { pinnedMessageIds: next } }),
      ConversationState.updateOne({ userId: otherId, otherUserId: me }, { $set: { pinnedMessageIds: next } }),
    ]);
    if (io) {
      const { notifyUser } = require('../utils/realtime');
      notifyUser(io, me, 'chat:pinned', { roomId: msg.roomId, pinnedMessageIds: next });
      notifyUser(io, otherId, 'chat:pinned', { roomId: msg.roomId, pinnedMessageIds: next });
    }
    res.json({ ok: true, pinnedMessageIds: next });
  } catch (err) {
    console.error('chat/unpin error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ─────────────────────────────────────────────
// POST /api/chat/disappearing/:otherUserId  { ttlSec }
// ─────────────────────────────────────────────
const ALLOWED_DISAPPEARING_TTL = new Set([0, 86400, 604800, 7776000]);
router.post('/disappearing/:otherUserId', auth, chatMutationLimiter, async (req, res) => {
  try {
    const { otherUserId } = req.params;
    const ttlSec = Number(req.body?.ttlSec);
    if (!isValidObjectId(otherUserId) || otherUserId === String(req.userId)) {
      return res.status(400).json({ error: 'Invalid otherUserId' });
    }
    if (!ALLOWED_DISAPPEARING_TTL.has(ttlSec)) {
      return res.status(400).json({ error: 'ttlSec must be 0, 86400, 604800, or 7776000' });
    }
    const ConversationState = require('../models/ConversationState');
    const room = roomId(req.userId, otherUserId);
    await Promise.all([
      ConversationState.updateOne(
        { userId: req.userId, otherUserId },
        { $set: { disappearingTtlSec: ttlSec, roomId: room } },
        { upsert: true },
      ),
      ConversationState.updateOne(
        { userId: otherUserId, otherUserId: req.userId },
        { $set: { disappearingTtlSec: ttlSec, roomId: room } },
        { upsert: true },
      ),
    ]);
    const io = req.app.get('io');
    if (io) {
      const { notifyUser } = require('../utils/realtime');
      notifyUser(io, req.userId, 'chat:disappearing', { roomId: room, ttlSec });
      notifyUser(io, otherUserId, 'chat:disappearing', { roomId: room, ttlSec });
    }
    res.json({ ok: true, ttlSec });
  } catch (err) {
    console.error('chat/disappearing error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ─────────────────────────────────────────────
// GET /api/chat/meta/:otherUserId — pinned IDs & disappearing timer
// ─────────────────────────────────────────────
router.get('/meta/:otherUserId', auth, async (req, res) => {
  try {
    const { otherUserId } = req.params;
    if (!isValidObjectId(otherUserId)) return res.status(400).json({ error: 'Invalid otherUserId' });
    const ConversationState = require('../models/ConversationState');
    const state = await ConversationState.findOne({
      userId: req.userId,
      otherUserId,
    })
      .select('pinnedMessageIds disappearingTtlSec muted archived pinned pinnedAt')
      .lean();
    res.json({
      pinnedMessageIds: (state?.pinnedMessageIds || []).map(String),
      disappearingTtlSec: state?.disappearingTtlSec || 0,
      muted: !!state?.muted,
      archived: !!state?.archived,
      pinned: !!state?.pinned,
      pinnedAt: state?.pinnedAt || null,
    });
  } catch (err) {
    console.error('chat/meta error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ─────────────────────────────────────────────
// POST /api/chat/pin-conversation/:otherUserId  { pinned: boolean }
// Pins or unpins a 1:1 conversation in caller's own chat list (max 5)
// ─────────────────────────────────────────────
router.post('/pin-conversation/:otherUserId', auth, chatMutationLimiter, async (req, res) => {
  try {
    const { otherUserId } = req.params;
    if (!isValidObjectId(otherUserId) || otherUserId === String(req.userId)) {
      return res.status(400).json({ error: 'Invalid otherUserId' });
    }
    const pinned = req.body?.pinned === true;
    const ConversationState = require('../models/ConversationState');
    const room = roomId(req.userId, otherUserId);

    if (pinned) {
      const existingCount = await ConversationState.countDocuments({
        userId: req.userId,
        pinned: true,
        otherUserId: { $ne: otherUserId },
      });
      if (existingCount >= 5) {
        return res.status(400).json({ error: 'You can pin up to 5 conversations', code: 'PIN_LIMIT' });
      }
    }

    const pinnedAt = pinned ? new Date() : null;
    await ConversationState.updateOne(
      { userId: req.userId, otherUserId },
      { $set: { pinned, pinnedAt, roomId: room } },
      { upsert: true },
    );

    const io = req.app?.get?.('io');
    if (io) {
      const { notifyUser } = require('../utils/realtime');
      notifyUser(io, req.userId, 'chat:conversation-pinned', {
        otherUserId: String(otherUserId),
        roomId: room,
        pinned,
        pinnedAt: pinnedAt ? pinnedAt.toISOString() : null,
      });
    }
    res.json({ ok: true, pinned, pinnedAt });
  } catch (err) {
    console.error('chat/pin-conversation error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ─────────────────────────────────────────────
// POST /api/chat/forward
// Forwards a message to a 1:1 user OR a group (strictly validated)
// ─────────────────────────────────────────────
router.post('/forward', auth, chatMutationLimiter, async (req, res) => {
  try {
    const {
      targetUserId,
      targetGroupId,
      text = '',
      type = 'text',
      mediaUrl = null,
      isEncrypted = false,
      encryptionVersion = 0,
      senderDeviceId = null,
      encryptedPayloads = [],
      senderKeyEnvelope = null,
      encryptedMedia = false,
      fileName = null,
      fileSize = null,
      mimeType = null,
      durationSec = null,
    } = req.body || {};

    const safeType = ['text', 'image', 'video', 'audio', 'document'].includes(type)
      ? type
      : 'text';
    const persistentMediaUrl = mediaUrl ? normalizeMessageMediaUrl(mediaUrl) : null;
    const io = req.app.get('io');
    const User = require('../models/User');
    const { notifyUser, actorPayload } = require('../utils/realtime');
    const actor = io ? await actorPayload(User, req.userId).catch(() => null) : null;

    if (targetGroupId) {
      if (!isValidObjectId(String(targetGroupId))) {
        return res.status(400).json({ error: 'Invalid targetGroupId' });
      }
      const GroupConversation = require('../models/GroupConversation');
      const group = await GroupConversation.findById(targetGroupId);
      if (!group || !group.members.some((m) => String(m.userId) === String(req.userId))) {
        return res.status(403).json({ error: 'Not a member of target group' });
      }
      const room = `group:${group._id}`;
      const expiresAt =
        group.disappearingTtlSec > 0
          ? new Date(Date.now() + group.disappearingTtlSec * 1000)
          : null;
      const msg = await Message.create({
        roomId: room,
        conversationType: 'group',
        groupId: group._id,
        senderId: req.userId,
        receiverId: null,
        text: isEncrypted ? '' : String(text || '').slice(0, 4000),
        type: safeType,
        mediaUrl: persistentMediaUrl,
        encryptedMedia: !!encryptedMedia,
        fileName: fileName ? String(fileName).slice(0, 200) : null,
        fileSize: fileSize != null ? Math.max(0, Number(fileSize) || 0) : null,
        mimeType: mimeType ? String(mimeType).slice(0, 120) : null,
        durationSec: durationSec != null ? Math.max(0, Number(durationSec) || 0) : null,
        isEncrypted: !!isEncrypted,
        encryptionVersion: isEncrypted ? Number(encryptionVersion) || 1 : 0,
        senderDeviceId: senderDeviceId || req.deviceId || null,
        senderKeyEnvelope: isEncrypted && senderKeyEnvelope ? senderKeyEnvelope : undefined,
        delivered: false,
        deliveredAt: null,
        read: false,
        forwarded: true,
        expiresAt,
      });
      if (persistentMediaUrl) void markMediaPrivate(persistentMediaUrl);
      group.lastMessageAt = new Date();
      await group.save();

      const payload = {
        _id: String(msg._id),
        roomId: room,
        conversationType: 'group',
        groupId: String(group._id),
        senderId: String(req.userId),
        senderName: actor?.fromName || 'User',
        senderPhoto: actor?.fromPhoto || '',
        text: msg.text,
        type: msg.type,
        mediaUrl: signMediaUrl(msg.mediaUrl),
        encryptedMedia: !!msg.encryptedMedia,
        fileName: msg.fileName,
        fileSize: msg.fileSize,
        mimeType: msg.mimeType,
        durationSec: msg.durationSec,
        isEncrypted: !!msg.isEncrypted,
        encryptionVersion: msg.encryptionVersion,
        senderKeyEnvelope: msg.senderKeyEnvelope,
        forwarded: true,
        expiresAt: msg.expiresAt,
        reactions: [],
        delivered: false,
        createdAt: msg.createdAt.toISOString(),
      };
      if (io) {
        for (const m of group.members) {
          notifyUser(io, m.userId, 'group:message', payload);
        }
      }
      return res.status(201).json({ ok: true, message: payload });
    }

    const peerId = String(targetUserId || '').trim();
    if (!isValidObjectId(peerId) || peerId === String(req.userId)) {
      return res.status(400).json({ error: 'Valid targetUserId or targetGroupId is required' });
    }
    const [block, discoverPrem, access, canSend] = await Promise.all([
      blockState.getBlockState(req.userId, peerId),
      checkDiscoverPremiumAccess(req.userId, peerId),
      chatTokens.ensureChatSession(req.userId, peerId),
      chatTokens.canSendMessage(req.userId, peerId, safeType),
    ]);
    if (block.iBlocked) {
      return res.status(403).json({ error: 'Unblock this person to forward messages', code: 'BLOCKED' });
    }
    if (!discoverPrem.allowed) {
      return res.status(402).json(discoverPrem);
    }
    if (!access.ok) {
      return res.status(402).json(access);
    }
    const undelivered = !!block.theyBlocked;
    if (safeType !== 'text') {
      if (undelivered) {
        return res.status(403).json({
          error: 'Only text messages can be sent while blocked.',
          code: 'BLOCKED_MEDIA',
        });
      }
      if (safeType === 'image' || safeType === 'audio') {
        const friendsStatus = await areFriends(req.userId, peerId);
        if (!friendsStatus) {
          const bothMessaged = await hasBidirectionalChat(req.userId, peerId);
          if (!bothMessaged) {
            return res.status(403).json({
              error: 'Photos and voice unlock when they reply to your message.',
              code: 'MEDIA_LOCKED',
              requiresReply: true,
            });
          }
        }
      } else {
        const friendsStatus = await areFriends(req.userId, peerId);
        if (!friendsStatus) {
          return res.status(403).json({
            error: 'Only friends can send files. Send a like and become friends first!',
            code: 'NOT_FRIENDS',
            requiresFriendship: true,
          });
        }
      }
    }
    if (!undelivered && !canSend.ok) {
      return res.status(403).json({
        error: canSend.message,
        code: canSend.code,
        consecutiveCount: canSend.consecutiveCount,
      });
    }
    const room = roomId(req.userId, peerId);
    const validEnvelopes =
      isEncrypted && Array.isArray(encryptedPayloads)
        ? encryptedPayloads.filter((p) => {
            const rid = String(p?.recipientUserId || '').trim();
            return (
              (rid === String(req.userId) || rid === peerId) &&
              typeof p?.ciphertext === 'string' &&
              p.ciphertext.length > 0 &&
              typeof p?.nonce === 'string' &&
              p.nonce.length > 0
            );
          })
        : [];
    if (!isEncrypted && !text && !persistentMediaUrl) {
      return res.status(400).json({ error: 'Message content is required' });
    }

    const ConversationState = require('../models/ConversationState');
    const convState = await ConversationState.findOne({
      userId: req.userId,
      otherUserId: peerId,
    })
      .select('disappearingTtlSec')
      .lean();
    const expiresAt =
      convState?.disappearingTtlSec > 0
        ? new Date(Date.now() + convState.disappearingTtlSec * 1000)
        : null;

    const msg = await Message.create({
      roomId: room,
      conversationType: 'direct',
      senderId: req.userId,
      receiverId: peerId,
      text: isEncrypted ? '' : String(text || '').slice(0, 4000),
      type: safeType,
      mediaUrl: persistentMediaUrl,
      encryptedMedia: !!encryptedMedia,
      fileName: fileName ? String(fileName).slice(0, 200) : null,
      fileSize: fileSize != null ? Math.max(0, Number(fileSize) || 0) : null,
      mimeType: mimeType ? String(mimeType).slice(0, 120) : null,
      durationSec: durationSec != null ? Math.max(0, Number(durationSec) || 0) : null,
      isEncrypted: !!isEncrypted,
      encryptionVersion: isEncrypted ? Number(encryptionVersion) || 1 : 0,
      senderDeviceId: senderDeviceId || req.deviceId || null,
      encryptedPayloads: isEncrypted ? validEnvelopes : [],
      undelivered,
      delivered: false,
      deliveredAt: null,
      read: false,
      forwarded: true,
      expiresAt,
    });
    if (persistentMediaUrl) void markMediaPrivate(persistentMediaUrl);

    const basePayload = {
      _id: String(msg._id),
      roomId: room,
      conversationType: 'direct',
      senderId: String(req.userId),
      receiverId: peerId,
      text: msg.text,
      type: msg.type,
      mediaUrl: signMediaUrl(msg.mediaUrl),
      encryptedMedia: !!msg.encryptedMedia,
      fileName: msg.fileName,
      fileSize: msg.fileSize,
      mimeType: msg.mimeType,
      durationSec: msg.durationSec,
      isEncrypted: !!msg.isEncrypted,
      encryptionVersion: msg.encryptionVersion,
      senderDeviceId: msg.senderDeviceId,
      encryptedPayloads: msg.encryptedPayloads || [],
      forwarded: true,
      expiresAt: msg.expiresAt,
      reactions: [],
      delivered: false,
      read: false,
      undelivered,
      createdAt: msg.createdAt.toISOString(),
      fromName: actor?.fromName || 'Someone',
      fromPhoto: actor?.fromPhoto || '',
      fromGender: actor?.fromGender || '',
    };
    if (io) {
      const senderScoped = msg.isEncrypted
        ? {
            ...basePayload,
            encryptedPayloads: basePayload.encryptedPayloads.filter(
              (p) => String(p.recipientUserId) === String(req.userId),
            ),
          }
        : basePayload;
      notifyUser(io, req.userId, 'chat:message', senderScoped);
      if (!undelivered) {
        const receiverScoped = msg.isEncrypted
          ? {
              ...basePayload,
              encryptedPayloads: basePayload.encryptedPayloads.filter(
                (p) => String(p.recipientUserId) === peerId,
              ),
            }
          : basePayload;
        notifyUser(io, peerId, 'chat:message', receiverScoped);
      }
    }
    if (!undelivered) {
      const mongoose = require('mongoose');
      const safeForwardPreview = msg.isEncrypted
        ? msg.type === 'image'
          ? '📷 Photo'
          : msg.type === 'video'
            ? '🎥 Video'
            : msg.type === 'audio'
              ? '🎤 Voice message'
              : msg.type === 'document'
                ? '📄 Document'
                : 'New message'
        : msg.type === 'image'
          ? '📷 Photo'
          : msg.type === 'video'
            ? '🎬 Video'
            : msg.type === 'audio'
              ? '🎵 Voice message'
              : msg.type === 'document'
                ? '📎 Document'
                : msg.text || 'New message';
      if (io) {
        notifyUser(io, peerId, 'chat:notification', {
          from: req.userId,
          roomId: room,
          text: msg.isEncrypted ? '' : msg.text,
          preview: safeForwardPreview,
          isEncrypted: !!msg.isEncrypted,
          type: msg.type,
          messageId: String(msg._id),
          fromName: actor?.fromName || 'Someone',
          fromPhoto: actor?.fromPhoto || '',
          fromGender: actor?.fromGender || '',
        });
      }
      setImmediate(() => {
        Promise.all([
          chatTokens.incrementMessageCount(req.userId, peerId),
          chatTokens.resetMessageCount(req.userId, peerId),
          reopenConversationForReceiver(peerId, req.userId),
        ]).catch(() => {});
        if (mongoose.connection.readyState === 1) {
          (async () => {
            try {
              const { createNotification } = require('../services/notifications');
              const { isViewingChat } = require('../utils/activeChat');
              const onlineSockets = io?.onlineSockets;
              const live =
                onlineSockets instanceof Map &&
                onlineSockets.has(String(peerId)) &&
                (onlineSockets.get(String(peerId))?.size || 0) > 0;
              const recipientInChat = live ? await isViewingChat(peerId, req.userId) : false;
              void createNotification(io, {
                userId: peerId,
                type: 'chat',
                title: actor?.fromName || 'New message',
                body: safeForwardPreview,
                actorId: req.userId,
                actorName: actor?.fromName || 'Someone',
                actorPhoto: actor?.fromPhoto || '',
                actorGender: actor?.fromGender || '',
                imageUrl: actor?.fromPhoto || '',
                groupKey: `chat:${room}`,
                deepLink: `/messages/${req.userId}`,
                push: !recipientInChat,
                data: {
                  screen: 'messages',
                  userId: String(req.userId),
                  roomId: room,
                  messageId: String(msg._id),
                },
              });
            } catch {
              /* non-fatal */
            }
          })();
        }
      });
    }
    res.status(201).json({ ok: true, message: shapeViewOnceForViewer(basePayload, req.userId) });
  } catch (err) {
    console.error('chat/forward error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;
module.exports.roomId = roomId;
module.exports.conversationParticipantsFilter = conversationParticipantsFilter;
module.exports.isConversationArchived = isConversationArchived;
module.exports.reopenConversationForReceiver = reopenConversationForReceiver;

