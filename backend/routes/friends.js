const express = require('express');
const router = express.Router();
const Friendship = require('../models/Friendship');
const User = require('../models/User');
const Notification = require('../models/Notification');
const auth = require('../middleware/auth');
const { emitFriendUpdate, emitFriendSync } = require('../utils/realtime');
const { createNotification } = require('../services/notifications');
const {
  buildMatchCopy,
  buildLikeCopy,
  shouldPushIncomingLike,
} = require('../services/tinderNotificationCopy');
const { hasBidirectionalChat } = require('../utils/chatMediaAccess');
const { checkDiscoverPremiumAccess } = require('../services/discoverPremium');
const {
  checkAndConsumeDailyLike,
  getDailyLikeQuota,
  evaluateUserSpamSignals,
} = require('../services/antiSpam');

/**
 * Tinder-style incoming like notification with anti-flood coalescing.
 * Every like is persisted in Notification Center; phone pushes are throttled
 * on burst activity (1st, 2nd, 3rd, 5th, every 10th, or after >= 3h gap).
 */
async function notifyIncomingLike(io, reqUserId, targetUserId) {
  const dayStart = new Date();
  dayStart.setUTCHours(0, 0, 0, 0);

  const [todayCountExisting, lastLikeNotif, sender] = await Promise.all([
    Notification.countDocuments({
      userId: targetUserId,
      type: { $in: ['friend_request', 'like'] },
      createdAt: { $gte: dayStart },
    }).catch(() => 0),
    Notification.findOne({
      userId: targetUserId,
      type: { $in: ['friend_request', 'like'] },
    })
      .sort({ createdAt: -1 })
      .select('createdAt')
      .lean()
      .catch(() => null),
    User.findById(reqUserId).select('name').lean().catch(() => null),
  ]);

  const todayCount = (todayCountExisting || 0) + 1;
  const msSinceLast = lastLikeNotif?.createdAt
    ? Date.now() - new Date(lastLikeNotif.createdAt).getTime()
    : Infinity;
  const shouldPush = shouldPushIncomingLike(todayCount, msSinceLast);
  const copy = buildLikeCopy({ actorName: sender?.name, todayCount });

  await createNotification(io, {
    userId: targetUserId,
    type: 'friend_request',
    title: copy.title,
    body: copy.body,
    actorId: reqUserId,
    deepLink: '/(tabs)/chat?filter=Request',
    groupKey: todayCount > 1 ? 'likes:incoming' : undefined,
    push: shouldPush,
    data: {
      screen: 'chat',
      filter: 'Request',
      userId: String(reqUserId),
      todayCount: String(todayCount),
    },
  });
}

/** Notify both sides of a mutual match; skip redundant push to the tapper. */
async function notifyMutualMatch(io, actorUserId, waitingUserId) {
  const users = await User.find({ _id: { $in: [actorUserId, waitingUserId] } })
    .select('_id name')
    .lean()
    .catch(() => []);
  const byId = new Map(users.map((u) => [String(u._id), u.name]));
  const seed = Date.now();
  const forWaiting = buildMatchCopy(byId.get(String(actorUserId)), seed);
  const forActor = buildMatchCopy(byId.get(String(waitingUserId)), seed + 1);

  await createNotification(io, {
    userId: waitingUserId,
    type: 'match',
    title: forWaiting.title,
    body: forWaiting.body,
    actorId: actorUserId,
    deepLink: `/messages/${actorUserId}`,
    push: true,
    data: { screen: 'messages', userId: String(actorUserId) },
  });
  await createNotification(io, {
    userId: actorUserId,
    type: 'match',
    title: forActor.title,
    body: forActor.body,
    actorId: waitingUserId,
    deepLink: `/messages/${waitingUserId}`,
    push: false,
    data: { screen: 'messages', userId: String(waitingUserId) },
  });
}

/**
 * List endpoints return plain arrays (app contract), so paging is a hard cap
 * plus optional `?limit=`; `X-Has-More: 1` tells the client rows were cut.
 */
const LIST_MAX = 500;
function listLimit(req) {
  return Math.min(Math.max(parseInt(req.query.limit, 10) || LIST_MAX, 1), LIST_MAX);
}
function capRows(res, rows, limit) {
  if (rows.length <= limit) return rows;
  res.setHeader('X-Has-More', '1');
  return rows.slice(0, limit);
}

// ─────────────────────────────────────────────
// POST /api/friends/like
// Send a like to another user
// ─────────────────────────────────────────────
router.post('/like', auth, async (req, res) => {
  try {
    const { userId: targetUserId } = req.body;

    if (!targetUserId || !targetUserId.match(/^[0-9a-f]{24}$/i)) {
      return res.status(400).json({ error: 'Invalid userId' });
    }

    // Can't like yourself
    if (targetUserId === req.userId) {
      return res.status(400).json({ error: 'Cannot like yourself' });
    }

    // Check if target user exists
    const targetUser = await User.findById(targetUserId);
    if (!targetUser) {
      return res.status(404).json({ error: 'User not found' });
    }

    // Gate liking the 50 extra Discover profiles until ₹49/week subscription is active
    const discoverPrem = await checkDiscoverPremiumAccess(req.userId, targetUserId);
    if (!discoverPrem.allowed) {
      return res.status(402).json(discoverPrem);
    }

    // Get sorted pair for consistent storage
    const { userA, userB } = Friendship.getSortedPair(req.userId, targetUserId);

    // Check if friendship already exists
    let friendship = await Friendship.findOne({ userA, userB });

    if (friendship) {
      // Already friends or pending
      if (friendship.status === 'friends') {
        return res.json({ 
          message: 'Already friends', 
          status: 'friends',
          friendship 
        });
      }
      
      if (friendship.status === 'mutual_match') {
        return res.json({ 
          message: 'Mutual match already exists', 
          status: 'mutual_match',
          friendship 
        });
      }

      // If pending_like, check if this user already liked
      if (friendship.status === 'pending_like') {
        // Check if current user is the one who initiated
        if (String(friendship.initiatedBy) === req.userId) {
          return res.json({ 
            message: 'You already liked this user', 
            status: 'pending_like',
            friendship 
          });
        } else {
          // Like-back completes the mutual decision and creates the friendship.
          // The first like is the sender's approval; this like is the recipient's.
          friendship.status = 'friends';
          friendship.matchedAt = new Date();
          friendship.friendsSince = new Date();
          friendship.acceptedBy = [friendship.initiatedBy, req.userId];
          await friendship.save();

          const io = req.app.get('io');
          await emitFriendUpdate(io, User, targetUserId, req.userId, 'friends', 'friends');
          await emitFriendSync(io, User, req.userId, targetUserId, 'friends');
          // Mutual like → it's a match for both sides (push only to the waiting user)
          await notifyMutualMatch(io, req.userId, targetUserId);
          
          return res.json({ 
            message: 'You are now friends!', 
            status: 'friends',
            friendship 
          });
        }
      }

      if (friendship.status === 'blocked') {
        return res.status(403).json({
          error: 'Cannot like this user',
          status: friendship.status,
        });
      }

      // They cut the request — allow a new like, keep declinedAt for low Nearby rank.
      if (friendship.status === 'declined') {
        const quota = await checkAndConsumeDailyLike(req.userId);
        if (!quota.allowed) {
          return res.status(quota.code === 'USER_NOT_FOUND' ? 404 : 429).json(quota);
        }

        friendship.status = 'pending_like';
        friendship.initiatedBy = req.userId;
        friendship.likedAt = new Date();
        friendship.acceptedBy = [];
        friendship.matchedAt = null;
        friendship.friendsSince = null;
        await friendship.save();

        const io = req.app.get('io');
        await emitFriendUpdate(io, User, targetUserId, req.userId, 'like', 'pending_like');
        await emitFriendSync(io, User, req.userId, targetUserId, 'pending_like');
        await notifyIncomingLike(io, req.userId, targetUserId);

        return res.json({
          message: 'Like sent successfully',
          status: 'pending_like',
          friendship,
          likesQuota: quota,
        });
      }
    }

    // Enforce free daily like limit (25/day; Gold/Platinum/Black unlimited).
    // Mutual like-backs above never consume quota.
    const quota = await checkAndConsumeDailyLike(req.userId);
    if (!quota.allowed) {
      return res.status(quota.code === 'USER_NOT_FOUND' ? 404 : 429).json(quota);
    }

    // Create new friendship with pending_like status
    friendship = await Friendship.create({
      userA,
      userB,
      status: 'pending_like',
      initiatedBy: req.userId,
      likedAt: new Date(),
    });

    const io = req.app.get('io');
    await emitFriendUpdate(io, User, targetUserId, req.userId, 'like', 'pending_like');
    await emitFriendSync(io, User, req.userId, targetUserId, 'pending_like');
    await notifyIncomingLike(io, req.userId, targetUserId);

    res.json({ 
      message: 'Like sent successfully', 
      status: 'pending_like',
      friendship,
      likesQuota: quota,
    });
  } catch (err) {
    console.error('friends/like error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ─────────────────────────────────────────────
// GET /api/friends/like-quota
// Current daily outgoing like quota for the logged-in user
// ─────────────────────────────────────────────
router.get('/like-quota', auth, async (req, res) => {
  try {
    const user = await User.findById(req.userId)
      .select('subscriptionPlan subscriptionExpiresAt dailyLikesCount dailyLikesDate')
      .lean();
    if (!user) return res.status(404).json({ error: 'User not found' });
    res.json(getDailyLikeQuota(user));
  } catch (err) {
    console.error('friends/like-quota error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ─────────────────────────────────────────────
// GET /api/friends/requests
// Get incoming likes and mutual matches (friend requests)
// ─────────────────────────────────────────────
router.get('/requests', auth, async (req, res) => {
  try {
    const mongoose = require('mongoose');
    const myObjId = new mongoose.Types.ObjectId(req.userId);

    // Incoming one-way likes (someone liked ME) + leftover mutual matches.
    // Outgoing likes I sent must never appear here.
    const limit = listLimit(req);
    const matchRows = await Friendship.find({
      $and: [
        { $or: [{ userA: myObjId }, { userB: myObjId }] },
        {
          $or: [
            { status: 'mutual_match' },
            {
              status: 'pending_like',
              initiatedBy: { $nin: [myObjId, String(req.userId)] },
            },
          ],
        },
      ],
    })
      .sort({ updatedAt: -1 })
      .limit(limit + 1)
      .lean();
    const matches = capRows(res, matchRows, limit);

    const incoming = matches.filter(
      (m) => m.status !== 'pending_like' || String(m.initiatedBy) !== req.userId,
    );

    // Populate the other user's info (one User query, not N)
    const otherIds = incoming.map((m) =>
      String(m.userA) === req.userId ? m.userB : m.userA,
    );
    const others = await User.find({ _id: { $in: otherIds } })
      .select('name photo gender age bio isOnline lastSeen')
      .lean();
    const { resolveOnlineMap } = require('../utils/onlineStatus');
    const onlineMap = await resolveOnlineMap(others);
    const otherMap = new Map(
      others.map((u) => {
        const id = String(u._id);
        return [id, { ...u, isOnline: onlineMap.get(id) === true }];
      }),
    );
    const enriched = incoming.map((m) => {
      const otherId = String(m.userA) === req.userId ? m.userB : m.userA;
      return {
        ...m,
        otherUser: otherMap.get(String(otherId)) || null,
        otherId: String(otherId),
        requestType: m.status === 'pending_like' ? 'incoming_like' : 'mutual_match',
        acceptedByMe: (m.acceptedBy || []).some((id) => String(id) === req.userId),
        theyLiked: true,
        iLiked: m.status === 'mutual_match',
      };
    });

    res.json(enriched);
  } catch (err) {
    console.error('friends/requests error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ─────────────────────────────────────────────
// POST /api/friends/accept
// Accept a mutual friend request (mutual match -> friends)
// ─────────────────────────────────────────────
router.post('/accept', auth, async (req, res) => {
  try {
    const { userId: targetUserId } = req.body;

    if (!targetUserId || !targetUserId.match(/^[0-9a-f]{24}$/i)) {
      return res.status(400).json({ error: 'Invalid userId' });
    }

    const { userA, userB } = Friendship.getSortedPair(req.userId, targetUserId);

    const friendship = await Friendship.findOne({ userA, userB });

    if (!friendship) {
      return res.status(404).json({ error: 'Friendship not found' });
    }

    const mongoose = require('mongoose');
    const myObjId = new mongoose.Types.ObjectId(req.userId);

    // Incoming one-way like: Like back / Accept → friends.
    if (friendship.status === 'pending_like') {
      if (String(friendship.initiatedBy) === req.userId) {
        return res.status(400).json({
          error: 'You already sent this request',
          status: 'pending_like',
        });
      }
      friendship.status = 'friends';
      friendship.matchedAt = friendship.matchedAt || new Date();
      friendship.friendsSince = new Date();
      friendship.acceptedBy = [friendship.initiatedBy, req.userId];
      await friendship.save();

      const io = req.app.get('io');
      await emitFriendUpdate(io, User, targetUserId, req.userId, 'friends', 'friends');
      await emitFriendSync(io, User, req.userId, targetUserId, 'friends');
      await notifyMutualMatch(io, req.userId, targetUserId);

      return res.json({
        message: 'You are now friends!',
        status: 'friends',
        friendship,
      });
    }

    if (friendship.status !== 'mutual_match') {
      return res.status(400).json({
        error: 'Can only accept incoming requests',
        status: friendship.status,
      });
    }

    if (!friendship.acceptedBy.some((id) => id.equals(myObjId))) {
      friendship.acceptedBy.push(myObjId);
    }

    friendship.status = 'friends';
    friendship.friendsSince = new Date();

    await friendship.save();

    const io = req.app.get('io');
    await emitFriendUpdate(io, User, targetUserId, req.userId, 'friends', 'friends');
    await emitFriendSync(io, User, req.userId, targetUserId, 'friends');
    await createNotification(io, {
      userId: targetUserId,
      type: 'friends',
      title: "You're friends!",
      body: 'Your friend request was accepted.',
      actorId: req.userId,
      deepLink: `/messages/${req.userId}`,
      data: { screen: 'messages', userId: String(req.userId) },
    });

    res.json({ 
      message: 'You are now friends!',
      status: friendship.status,
      friendship 
    });
  } catch (err) {
    console.error('friends/accept error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ─────────────────────────────────────────────
// POST /api/friends/decline
// Decline a friend request
// ─────────────────────────────────────────────
router.post('/decline', auth, async (req, res) => {
  try {
    const { userId: targetUserId } = req.body;

    if (!targetUserId || !targetUserId.match(/^[0-9a-f]{24}$/i)) {
      return res.status(400).json({ error: 'Invalid userId' });
    }

    const { userA, userB } = Friendship.getSortedPair(req.userId, targetUserId);

    const friendship = await Friendship.findOne({ userA, userB });

    if (!friendship) {
      return res.status(404).json({ error: 'Friendship not found' });
    }

    if (friendship.status !== 'mutual_match' && friendship.status !== 'pending_like') {
      return res.status(400).json({ 
        error: 'Can only decline pending requests or matches', 
        status: friendship.status 
      });
    }

    friendship.status = 'declined';
    friendship.declinedAt = new Date();
    await friendship.save();

    const io = req.app.get('io');
    await emitFriendUpdate(io, User, targetUserId, req.userId, 'decline', 'declined');
    await emitFriendSync(io, User, req.userId, targetUserId, 'declined');

    res.json({ 
      message: 'Friend request declined',
      status: 'declined',
      friendship 
    });
  } catch (err) {
    console.error('friends/decline error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ─────────────────────────────────────────────
// GET /api/friends/list
// Get list of friends
// ─────────────────────────────────────────────
router.get('/list', auth, async (req, res) => {
  try {
    const mongoose = require('mongoose');
    const myObjId = new mongoose.Types.ObjectId(req.userId);

    // Find all friendships where I'm either userA or userB and status is friends
    const limit = listLimit(req);
    const friendRows = await Friendship.find({
      $or: [
        { userA: myObjId, status: 'friends' },
        { userB: myObjId, status: 'friends' },
      ],
    })
      .sort({ updatedAt: -1 })
      .limit(limit + 1)
      .lean();
    const friendships = capRows(res, friendRows, limit);

    // Populate the other user's info (one User query, not N)
    const otherIds = friendships.map((f) =>
      String(f.userA) === req.userId ? f.userB : f.userA,
    );
    const others = await User.find({ _id: { $in: otherIds } })
      .select('name photo gender age bio isOnline lastSeen')
      .lean();
    const { resolveOnlineMap } = require('../utils/onlineStatus');
    const onlineMap = await resolveOnlineMap(others);
    const otherMap = new Map(
      others.map((u) => {
        const id = String(u._id);
        return [id, { ...u, isOnline: onlineMap.get(id) === true }];
      }),
    );
    const enriched = friendships.map((f) => {
      const otherId = String(f.userA) === req.userId ? f.userB : f.userA;
      return {
        ...f,
        otherUser: otherMap.get(String(otherId)) || null,
        otherId: String(otherId),
      };
    });

    res.json(enriched);
  } catch (err) {
    console.error('friends/list error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ─────────────────────────────────────────────
// GET /api/friends/likes
// Outgoing one-way likes I sent (pending_like initiated by me)
// ─────────────────────────────────────────────
router.get('/likes', auth, async (req, res) => {
  try {
    const mongoose = require('mongoose');
    const myObjId = new mongoose.Types.ObjectId(req.userId);

    const limit = listLimit(req);
    const likeRows = await Friendship.find({
      status: 'pending_like',
      initiatedBy: { $in: [myObjId, String(req.userId)] },
      $or: [{ userA: myObjId }, { userB: myObjId }],
    })
      .sort({ likedAt: -1, updatedAt: -1 })
      .limit(limit + 1)
      .lean();
    const likes = capRows(res, likeRows, limit);

    const otherIds = likes.map((m) =>
      String(m.userA) === req.userId ? m.userB : m.userA,
    );
    const others = await User.find({ _id: { $in: otherIds } })
      .select('name photo gender age bio isOnline lastSeen')
      .lean();
    const otherMap = new Map(others.map((u) => [String(u._id), u]));
    const enriched = likes.map((m) => {
      const otherId = String(m.userA) === req.userId ? m.userB : m.userA;
      return {
        ...m,
        otherUser: otherMap.get(String(otherId)) || null,
        otherId: String(otherId),
        requestType: 'outgoing_like',
        iLiked: true,
      };
    });

    res.json(enriched);
  } catch (err) {
    console.error('friends/likes error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ─────────────────────────────────────────────
// GET /api/friends/blocked
// Users the current account has blocked
// ─────────────────────────────────────────────
router.get('/blocked', auth, async (req, res) => {
  try {
    const mongoose = require('mongoose');
    const myObjId = new mongoose.Types.ObjectId(req.userId);

    const limit = listLimit(req);
    const blockedRows = await Friendship.find({
      status: 'blocked',
      blockedBy: myObjId,
      $or: [{ userA: myObjId }, { userB: myObjId }],
    })
      .sort({ blockedAt: -1 })
      .limit(limit + 1)
      .lean();
    const rows = capRows(res, blockedRows, limit);

    const otherIds = rows.map((f) =>
      String(f.userA) === req.userId ? f.userB : f.userA,
    );
    const others = await User.find({ _id: { $in: otherIds } })
      .select('name photo gender age bio publicId isOnline')
      .lean();
    const otherMap = new Map(others.map((u) => [String(u._id), u]));
    const blocked = rows.map((f) => {
      const otherId = String(f.userA) === req.userId ? f.userB : f.userA;
      const other = otherMap.get(String(otherId));
      return {
        _id: String(f._id),
        otherId: String(otherId),
        blockedAt: f.blockedAt || f.updatedAt,
        otherUser: other
          ? {
              id: String(other._id),
              name: other.name || '',
              photo: other.photo || '',
              gender: other.gender || '',
              age: other.age ?? null,
              bio: other.bio || '',
              publicId: other.publicId || '',
              isOnline: !!other.isOnline,
            }
          : {
              id: String(otherId),
              name: 'Deleted user',
              photo: '',
              gender: '',
              age: null,
              bio: '',
              publicId: '',
              isOnline: false,
            },
      };
    });

    res.json({ blocked });
  } catch (err) {
    console.error('friends/blocked error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ─────────────────────────────────────────────
// GET /api/friends/status/:userId
// Check friendship status with a specific user
// ─────────────────────────────────────────────
router.get('/status/:userId', auth, async (req, res) => {
  try {
    const { userId: targetUserId } = req.params;

    if (!targetUserId || !targetUserId.match(/^[0-9a-f]{24}$/i)) {
      return res.status(400).json({ error: 'Invalid userId' });
    }

    if (targetUserId === req.userId) {
      return res.json({ status: 'self', areFriends: false });
    }

    const { userA, userB } = Friendship.getSortedPair(req.userId, targetUserId);

    const friendship = await Friendship.findOne({ userA, userB }).lean();

    const matched =
      friendship &&
      (friendship.status === 'friends' || friendship.status === 'mutual_match');
    const canSendMedia =
      !!matched || (await hasBidirectionalChat(req.userId, targetUserId));

    if (!friendship) {
      return res.json({
        status: 'stranger',
        areFriends: false,
        canSendMedia,
        canCall: false,
        iLiked: false,
        theyLiked: false,
      });
    }

    const liveLike =
      friendship.status === 'pending_like' ||
      friendship.status === 'mutual_match' ||
      friendship.status === 'friends';
    const iLiked =
      !!matched ||
      (liveLike && String(friendship.initiatedBy) === req.userId);
    const theyLiked =
      !!matched ||
      (liveLike && String(friendship.initiatedBy) === targetUserId);

    res.json({
      status: friendship.status,
      areFriends: !!matched,
      canSendMedia,
      canCall: !!matched,
      iLiked,
      theyLiked,
      iBlocked: friendship.status === 'blocked' && String(friendship.blockedBy) === req.userId,
      theyBlocked: friendship.status === 'blocked' && String(friendship.blockedBy) === targetUserId,
      blockedAt: friendship.status === 'blocked' ? (friendship.blockedAt || friendship.updatedAt || null) : null,
      privacyHidden: friendship.status === 'blocked' && String(friendship.blockedBy) === targetUserId,
      friendship,
    });
  } catch (err) {
    console.error('friends/status error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ─────────────────────────────────────────────
// POST /api/friends/unlike
// Undo a like / remove friendship
// - pending_like you sent → remove request
// - friends / mutual_match → remove relationship
// ─────────────────────────────────────────────
router.post('/unlike', auth, async (req, res) => {
  try {
    const { userId: targetUserId } = req.body;

    if (!targetUserId || !targetUserId.match(/^[0-9a-f]{24}$/i)) {
      return res.status(400).json({ error: 'Invalid userId' });
    }

    if (targetUserId === req.userId) {
      return res.status(400).json({ error: 'Cannot unlike yourself' });
    }

    const { userA, userB } = Friendship.getSortedPair(req.userId, targetUserId);
    const friendship = await Friendship.findOne({ userA, userB });

    if (!friendship) {
      return res.json({
        message: 'No like to remove',
        status: 'stranger',
      });
    }

    if (friendship.status === 'blocked') {
      return res.status(403).json({
        error: 'Cannot unlike a blocked relationship',
        status: 'blocked',
      });
    }

    // One-way like: only the sender can remove their own like
    if (friendship.status === 'pending_like') {
      if (String(friendship.initiatedBy) !== req.userId) {
        return res.status(403).json({
          error: 'You have not liked this user',
          status: 'pending_like',
        });
      }
      await Friendship.deleteOne({ _id: friendship._id });
      const io = req.app.get('io');
      await emitFriendUpdate(io, User, targetUserId, req.userId, 'unlike', 'stranger');
      await emitFriendSync(io, User, req.userId, targetUserId, 'stranger');
      return res.json({
        message: 'Like removed',
        status: 'stranger',
      });
    }

    // Friends or mutual match: remove the relationship entirely
    if (
      friendship.status === 'friends' ||
      friendship.status === 'mutual_match' ||
      friendship.status === 'declined'
    ) {
      const prevStatus = friendship.status;
      await Friendship.deleteOne({ _id: friendship._id });
      const io = req.app.get('io');
      await emitFriendUpdate(io, User, targetUserId, req.userId, 'unlike', 'stranger');
      await emitFriendSync(io, User, req.userId, targetUserId, 'stranger');
      return res.json({
        message:
          prevStatus === 'friends'
            ? 'Friendship removed'
            : 'Relationship removed',
        status: 'stranger',
      });
    }

    return res.status(400).json({
      error: 'Cannot unlike in this state',
      status: friendship.status,
    });
  } catch (err) {
    console.error('friends/unlike error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ─────────────────────────────────────────────
// DELETE /api/friends/unfriend
// Remove a friend (friends -> no relationship)
// ─────────────────────────────────────────────
router.delete('/unfriend', auth, async (req, res) => {
  try {
    const { userId: targetUserId } = req.body;

    if (!targetUserId || !targetUserId.match(/^[0-9a-f]{24}$/i)) {
      return res.status(400).json({ error: 'Invalid userId' });
    }

    const { userA, userB } = Friendship.getSortedPair(req.userId, targetUserId);

    const result = await Friendship.deleteOne({ userA, userB, status: 'friends' });

    if (result.deletedCount === 0) {
      return res.status(404).json({ error: 'Friendship not found or not friends' });
    }

    const io = req.app.get('io');
    await emitFriendUpdate(io, User, targetUserId, req.userId, 'unlike', 'stranger');
    await emitFriendSync(io, User, req.userId, targetUserId, 'stranger');

    res.json({ message: 'Friendship removed successfully' });
  } catch (err) {
    console.error('friends/unfriend error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ─────────────────────────────────────────────
// POST /api/friends/block
// ─────────────────────────────────────────────
router.post('/block', auth, async (req, res) => {
  try {
    const { userId: targetUserId } = req.body;

    if (!targetUserId || !targetUserId.match(/^[0-9a-f]{24}$/i)) {
      return res.status(400).json({ error: 'Invalid userId' });
    }
    if (targetUserId === req.userId) {
      return res.status(400).json({ error: 'Cannot block yourself' });
    }

    const target = await User.findById(targetUserId).select('_id');
    if (!target) {
      return res.status(404).json({ error: 'User not found' });
    }

    const { userA, userB } = Friendship.getSortedPair(req.userId, targetUserId);
    let friendship = await Friendship.findOne({ userA, userB });

    if (friendship?.status === 'blocked' && String(friendship.blockedBy) === req.userId) {
      return res.json({ message: 'User already blocked', status: 'blocked' });
    }

    if (!friendship) {
      friendship = await Friendship.create({
        userA,
        userB,
        status: 'blocked',
        initiatedBy: req.userId,
        blockedBy: req.userId,
        blockedAt: new Date(),
      });
    } else {
      friendship.status = 'blocked';
      friendship.blockedBy = req.userId;
      friendship.blockedAt = new Date();
      friendship.friendsSince = null;
      friendship.acceptedBy = [];
      await friendship.save();
    }

    const io = req.app.get('io');
    await emitFriendUpdate(io, User, targetUserId, req.userId, 'block', 'blocked');

    // Both sides look offline to each other after a block
    try {
      const { notifyUser } = require('../utils/realtime');
      notifyUser(io, targetUserId, 'user:offline', {
        userId: String(req.userId),
        isOnline: false,
      });
      notifyUser(io, req.userId, 'user:offline', {
        userId: String(targetUserId),
        isOnline: false,
      });
      const room = [String(req.userId), String(targetUserId)].sort().join('_');
      if (io) {
        io.to(room).emit('user:offline', {
          userId: String(req.userId),
          isOnline: false,
        });
        io.to(room).emit('user:offline', {
          userId: String(targetUserId),
          isOnline: false,
        });
      }
    } catch {
      /* presence sync is best-effort */
    }

    res.json({ message: 'User blocked', status: 'blocked' });
  } catch (err) {
    console.error('friends/block error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ─────────────────────────────────────────────
// POST /api/friends/unblock
// ─────────────────────────────────────────────
router.post('/unblock', auth, async (req, res) => {
  try {
    const { userId: targetUserId } = req.body;

    if (!targetUserId || !targetUserId.match(/^[0-9a-f]{24}$/i)) {
      return res.status(400).json({ error: 'Invalid userId' });
    }

    const { userA, userB } = Friendship.getSortedPair(req.userId, targetUserId);
    const friendship = await Friendship.findOne({ userA, userB });

    if (!friendship || friendship.status !== 'blocked') {
      return res.json({ message: 'User is not blocked', status: 'stranger' });
    }
    if (String(friendship.blockedBy) !== req.userId) {
      return res.status(403).json({
        error: 'Only the user who blocked can unblock',
        status: 'blocked',
      });
    }

    await Friendship.deleteOne({ _id: friendship._id });

    const io = req.app.get('io');
    await emitFriendUpdate(io, User, targetUserId, req.userId, 'unblock', 'stranger');

    // Instantly restore real online status for both sides
    try {
      const { notifyUser } = require('../utils/realtime');
      const multi = io?.onlineSockets;
      const single = io?.onlineUsers;
      const isUserOnline = (uid) => {
        const id = String(uid);
        if (multi instanceof Map) {
          const set = multi.get(id);
          if (set && set.size > 0) return true;
        }
        if (single instanceof Map && single.has(id)) return true;
        return false;
      };

      const meOnline = isUserOnline(req.userId);
      const themOnline = isUserOnline(targetUserId);
      const room = [String(req.userId), String(targetUserId)].sort().join('_');

      const mePayload = {
        userId: String(req.userId),
        isOnline: meOnline,
      };
      const themPayload = {
        userId: String(targetUserId),
        isOnline: themOnline,
      };

      notifyUser(
        io,
        targetUserId,
        meOnline ? 'user:online' : 'user:offline',
        mePayload,
      );
      notifyUser(
        io,
        req.userId,
        themOnline ? 'user:online' : 'user:offline',
        themPayload,
      );

      if (io) {
        io.to(room).emit(meOnline ? 'user:online' : 'user:offline', mePayload);
        io.to(room).emit(
          themOnline ? 'user:online' : 'user:offline',
          themPayload,
        );
      }
    } catch {
      /* presence sync is best-effort */
    }

    res.json({ message: 'User unblocked', status: 'stranger' });
  } catch (err) {
    console.error('friends/unblock error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

const REPORT_WARNING_AT = 3;
const REPORT_WARNING_LIMIT = 5;

/**
 * Warn a user once when REPORT_WARNING_AT different people have reported them
 * (dismissed reports don't count). The dedupe key keeps it to a single warning.
 */
async function sendReportWarningIfNeeded(io, Report, reportedUserId) {
  try {
    const reporters = await Report.distinct('reporterId', {
      reportedUserId,
      status: { $ne: 'dismissed' },
    });
    if (reporters.length < REPORT_WARNING_AT) return;
    const remaining = REPORT_WARNING_LIMIT - REPORT_WARNING_AT;
    await createNotification(io, {
      userId: String(reportedUserId),
      type: 'security',
      title: 'Warning: your account has been reported',
      body:
        `Your account has been reported by ${reporters.length} people. ` +
        `${remaining} more reports may lead to your account being permanently blocked. ` +
        'Please be respectful and follow our Community Guidelines.',
      dedupeKey: `report-warning-${REPORT_WARNING_AT}`,
      priority: 'high',
    });
  } catch (err) {
    console.warn('report warning failed:', err?.message || err);
  }
}

// ─────────────────────────────────────────────
// POST /api/friends/report
// Body: { userId, reason, details?, alsoBlock? }
// ─────────────────────────────────────────────
router.post('/report', auth, async (req, res) => {
  try {
    const Report = require('../models/Report');
    const { userId: targetUserId, reason, details = '', alsoBlock = false } = req.body || {};

    const REASONS = [
      'spam',
      'harassment',
      'inappropriate',
      'fake_profile',
      'underage',
      'child_safety',
      'other',
    ];

    if (!targetUserId || !targetUserId.match(/^[0-9a-f]{24}$/i)) {
      return res.status(400).json({ error: 'Invalid userId' });
    }
    if (targetUserId === req.userId) {
      return res.status(400).json({ error: 'Cannot report yourself' });
    }
    if (!REASONS.includes(reason)) {
      return res.status(400).json({
        error: `reason must be one of: ${REASONS.join(', ')}`,
      });
    }

    const target = await User.findById(targetUserId).select('_id');
    if (!target) {
      return res.status(404).json({ error: 'User not found' });
    }

    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const recent = await Report.findOne({
      reporterId: req.userId,
      reportedUserId: targetUserId,
      createdAt: { $gte: since },
    }).select('_id');

    if (recent) {
      return res.status(429).json({
        error: 'You already reported this user recently. Thanks for helping keep Luvstor safe.',
        code: 'ALREADY_REPORTED',
      });
    }

    await Report.create({
      reporterId: req.userId,
      reportedUserId: targetUserId,
      reason,
      details: String(details || '').slice(0, 1000),
    });
    void sendReportWarningIfNeeded(req.app.get('io'), Report, targetUserId);
    void evaluateUserSpamSignals(targetUserId).catch(() => {});

    let blocked = false;
    if (alsoBlock) {
      const { userA, userB } = Friendship.getSortedPair(req.userId, targetUserId);
      let friendship = await Friendship.findOne({ userA, userB });
      if (!friendship) {
        await Friendship.create({
          userA,
          userB,
          status: 'blocked',
          initiatedBy: req.userId,
          blockedBy: req.userId,
          blockedAt: new Date(),
        });
      } else if (
        friendship.status !== 'blocked' ||
        String(friendship.blockedBy) !== req.userId
      ) {
        friendship.status = 'blocked';
        friendship.blockedBy = req.userId;
        friendship.blockedAt = new Date();
        friendship.friendsSince = null;
        friendship.acceptedBy = [];
        await friendship.save();
      }
      blocked = true;

      const io = req.app.get('io');
      await emitFriendUpdate(io, User, targetUserId, req.userId, 'block', 'blocked');
    }

    res.json({
      message: 'Report submitted. Thank you for helping keep Luvstor safe.',
      blocked,
    });
  } catch (err) {
    console.error('friends/report error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;
