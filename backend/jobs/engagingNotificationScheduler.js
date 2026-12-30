/**
 * Engaging Notification Scheduler
 * 
 * Intelligently schedules and sends WhatsApp & dating app style notifications
 * based on user context, activity patterns, and optimal timing.
 * 
 * Features:
 * - Real-time nearby user detection
 * - Activity-based notifications (active now, popular)
 * - Engagement notifications (streaks, conversation starters)
 * - Smart timing (sends when user is most likely to engage)
 * - Rate limiting (never overwhelming)
 */

const mongoose = require('mongoose');
const User = require('../models/User');
const Friendship = require('../models/Friendship');
const Message = require('../models/Message');
const ProfileView = require('../models/ProfileView');
const NotificationHistory = require('../models/NotificationHistory');
const {
  sendNearbyNotification,
  sendActiveNowNotification,
  sendPopularNearbyNotification,
  sendConversationStarterNotification,
  sendStreakNotification,
  sendComeBackNotification,
  sendProfileBoostNotification,
  sendMutualInterestNotification,
  calculateDistance,
  CONFIG,
} = require('../services/engagingNotifications');
const { hasRealLocation } = require('../services/discovery');
const {
  canSendAuto,
  filterWithinBudget,
  isQuietHours,
  recordAutoSent,
} = require('../services/autoNotificationPolicy');
const { getSpinStatus } = require('../services/subscriptions');
const { buildSmartRetentionCopy } = require('../services/tinderNotificationCopy');
const { createPersonalNotifications } = require('../services/notifications');

const ENABLED = process.env.ENGAGING_NOTIFS_ENABLED !== 'false';
const TZ_OFFSET_MINUTES = parseInt(process.env.DAILY_SUGGESTION_TZ_OFFSET_MINUTES, 10) || 0;
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const SMART_PAGE_SIZE = 500;

function getLocalHour(now = new Date()) {
  return new Date(now.getTime() + TZ_OFFSET_MINUTES * 60 * 1000).getUTCHours();
}

/**
 * Process nearby users and send notifications
 */
async function processNearbyNotifications(io) {
  if (!ENABLED) return { processed: 0, sent: 0 };

  const stats = { processed: 0, sent: 0 };

  try {
    // Get active users with location
    const activeUsers = await User.find({
      isDeactivated: { $ne: true },
      'location.coordinates': { $exists: true },
      lastSeen: { $gte: new Date(Date.now() - 30 * 60 * 1000) }, // Active in last 30 min
      'notificationPrefs.promotions': { $ne: false },
    })
      .select('_id location gender showMe interests lastSeen')
      .limit(500)
      .lean();

    stats.processed = activeUsers.length;

    // For each user, find nearby users who just came online
    for (const user of activeUsers) {
      if (!hasRealLocation(user.location?.coordinates)) continue;

      // Check daily limit
      const todayStart = new Date();
      todayStart.setHours(0, 0, 0, 0);

      const todayCount = await NotificationHistory.countDocuments({
        userId: user._id,
        type: 'suggestion',
        'data.code': 'NEARBY_USER',
        createdAt: { $gte: todayStart },
      });

      if (todayCount >= CONFIG.MAX_NEARBY_NOTIFS_PER_DAY) continue;

      // Find nearby users who became active in last 10 minutes
      const nearby = await User.find({
        _id: { $ne: user._id },
        isDeactivated: { $ne: true },
        lastSeen: {
          $gte: new Date(Date.now() - 10 * 60 * 1000),
          $lt: new Date(Date.now() - 2 * 60 * 1000),
        },
        location: {
          $nearSphere: {
            $geometry: {
              type: 'Point',
              coordinates: user.location.coordinates,
            },
            $maxDistance: CONFIG.NEARBY_RADIUS_KM * 1000,
          },
        },
      })
        .select('_id name photo bio interests location gender')
        .limit(5)
        .lean();

      if (nearby.length === 0) continue;

      // Send notification for best match
      const bestMatch = nearby[0];
      const commonInterests = user.interests?.filter(i =>
        bestMatch.interests?.includes(i)
      );

      const result = await sendNearbyNotification(io, user._id, bestMatch._id, {
        commonInterests,
      });

      if (result) stats.sent++;
    }

    return stats;
  } catch (error) {
    console.error('processNearbyNotifications error:', error);
    return stats;
  }
}

/**
 * Process "Active now" notifications for viewed profiles
 */
async function processActiveNowNotifications(io) {
  if (!ENABLED) return { processed: 0, sent: 0 };

  const stats = { processed: 0, sent: 0 };

  try {
    // Get recent profile views (last 7 days)
    const recentViews = await ProfileView.find({
      lastViewedAt: { $gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) },
    })
      .select('viewerId profileOwnerId')
      .lean();

    const viewMap = new Map();
    for (const view of recentViews) {
      const viewerId = String(view.viewerId);
      if (!viewMap.has(viewerId)) viewMap.set(viewerId, []);
      viewMap.get(viewerId).push(String(view.profileOwnerId));
    }

    // Get users who just came online
    const justActive = await User.find({
      lastSeen: {
        $gte: new Date(Date.now() - CONFIG.ACTIVE_NOW_THRESHOLD_MIN * 60 * 1000),
        $lt: new Date(Date.now() - 1 * 60 * 1000),
      },
      isDeactivated: { $ne: true },
    })
      .select('_id')
      .lean();

    const activeIds = new Set(justActive.map(u => String(u._id)));

    // Send notifications to viewers
    for (const [viewerId, viewedIds] of viewMap.entries()) {
      stats.processed++;

      // Check if any viewed profiles just came online
      const justActiveViewed = viewedIds.filter(id => activeIds.has(id));
      if (justActiveViewed.length === 0) continue;

      // Check daily limit
      const todayStart = new Date();
      todayStart.setHours(0, 0, 0, 0);

      const todayCount = await NotificationHistory.countDocuments({
        userId: viewerId,
        type: 'suggestion',
        'data.code': 'ACTIVE_NOW',
        createdAt: { $gte: todayStart },
      });

      if (todayCount >= CONFIG.MAX_ACTIVITY_NOTIFS_PER_DAY) continue;

      // Send notification for first match
      const result = await sendActiveNowNotification(
        io,
        viewerId,
        justActiveViewed[0]
      );

      if (result) stats.sent++;
    }

    return stats;
  } catch (error) {
    console.error('processActiveNowNotifications error:', error);
    return stats;
  }
}

/**
 * Process "Popular nearby" notifications
 */
async function processPopularNearbyNotifications(io) {
  if (!ENABLED) return { processed: 0, sent: 0 };

  const stats = { processed: 0, sent: 0 };

  try {
    // Find trending profiles (high views/likes today)
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);

    const viewStats = await ProfileView.aggregate([
      {
        $match: {
          lastViewedAt: { $gte: todayStart },
        },
      },
      {
        $group: {
          _id: '$profileOwnerId',
          viewCount: { $sum: 1 },
          uniqueViewers: { $addToSet: '$viewerId' },
        },
      },
      {
        $match: {
          viewCount: { $gte: CONFIG.POPULAR_MIN_VIEWS },
        },
      },
      {
        $project: {
          profileId: '$_id',
          viewCount: 1,
          viewerCount: { $size: '$uniqueViewers' },
        },
      },
      {
        $sort: { viewCount: -1 },
      },
      {
        $limit: 20,
      },
    ]);

    if (viewStats.length === 0) return stats;

    // Get like counts for popular profiles
    const popularIds = viewStats.map(s => s.profileId);
    const likeStats = await Friendship.aggregate([
      {
        $match: {
          $or: [
            { userB: { $in: popularIds }, status: 'pending_like' },
          ],
          likedAt: { $gte: todayStart },
        },
      },
      {
        $group: {
          _id: '$userB',
          likeCount: { $sum: 1 },
        },
      },
    ]);

    const likeMap = new Map(
      likeStats.map(s => [String(s._id), s.likeCount])
    );

    // Send notifications to nearby users
    for (const popularStat of viewStats.slice(0, 5)) {
      const popularId = String(popularStat.profileId);
      const popularUser = await User.findById(popularId)
        .select('location')
        .lean();

      if (!popularUser || !hasRealLocation(popularUser.location?.coordinates)) {
        continue;
      }

      // Find nearby users
      const nearbyUsers = await User.find({
        _id: { $ne: popularId },
        isDeactivated: { $ne: true },
        lastSeen: { $gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
        location: {
          $nearSphere: {
            $geometry: {
              type: 'Point',
              coordinates: popularUser.location.coordinates,
            },
            $maxDistance: CONFIG.NEARBY_RADIUS_KM * 1000,
          },
        },
        'notificationPrefs.promotions': { $ne: false },
      })
        .select('_id')
        .limit(50)
        .lean();

      for (const user of nearbyUsers) {
        stats.processed++;

        // Check if already notified about this popular person
        const alreadyNotified = await NotificationHistory.exists({
          userId: user._id,
          type: 'suggestion',
          'data.code': 'POPULAR_NEARBY',
          actorId: popularId,
          createdAt: { $gte: todayStart },
        });

        if (alreadyNotified) continue;

        const result = await sendPopularNearbyNotification(io, user._id, popularId, {
          viewCount: popularStat.viewCount,
          likeCount: likeMap.get(popularId) || 0,
        });

        if (result) stats.sent++;
      }
    }

    return stats;
  } catch (error) {
    console.error('processPopularNearbyNotifications error:', error);
    return stats;
  }
}

/**
 * Process conversation starter reminders (Tinder-style silent match nudge, 4h–48h)
 */
async function processConversationStarters(io) {
  if (!ENABLED) return { processed: 0, sent: 0 };

  const stats = { processed: 0, sent: 0 };
  const nowMs = Date.now();
  const activeCutoff = nowMs - 10 * 60 * 1000;

  try {
    // Find recent matches without messages (4h–48h old)
    const recentMatches = await Friendship.find({
      status: { $in: ['friends', 'mutual_match'] },
      matchedAt: {
        $gte: new Date(nowMs - 48 * HOUR_MS),
        $lt: new Date(nowMs - 4 * HOUR_MS),
      },
    })
      .select('userA userB matchedAt')
      .lean();

    for (const match of recentMatches) {
      stats.processed++;

      // Check if they have messages
      const hasMessages = await Message.exists({
        $or: [
          { senderId: match.userA, receiverId: match.userB },
          { senderId: match.userB, receiverId: match.userA },
        ],
      });

      if (hasMessages) continue;

      for (const userId of [match.userA, match.userB]) {
        const otherId = String(userId) === String(match.userA) ? match.userB : match.userA;

        // Skip users currently active in the app
        const recipient = await User.findById(userId).select('lastSeen').lean();
        if (recipient?.lastSeen && new Date(recipient.lastSeen).getTime() >= activeCutoff) {
          continue;
        }
        if (!(await canSendAuto(userId))) continue;

        const result = await sendConversationStarterNotification(io, userId, otherId, {
          dedupeKey: `conversation-starter:${otherId}`,
        });

        if (result) {
          stats.sent++;
          await recordAutoSent([userId], 'CONVERSATION_STARTER');
        }
      }
    }

    return stats;
  } catch (error) {
    console.error('processConversationStarters error:', error);
    return stats;
  }
}

/**
 * Bulk-count incoming pending likes waiting at least 6h per recipient.
 */
async function collectPendingLikesBulk(userIds, now = new Date()) {
  const counts = new Map();
  if (!userIds.length) return counts;

  const cutoff = new Date(now.getTime() - 6 * HOUR_MS);
  const rows = await Friendship.find({
    status: 'pending_like',
    likedAt: { $lte: cutoff },
    $or: [{ userA: { $in: userIds } }, { userB: { $in: userIds } }],
  })
    .select('userA userB initiatedBy')
    .lean();

  const inPage = new Set(userIds.map(String));
  for (const row of rows) {
    const a = String(row.userA);
    const b = String(row.userB);
    const recipient = String(row.initiatedBy) === a ? b : a;
    if (inPage.has(recipient)) {
      counts.set(recipient, (counts.get(recipient) || 0) + 1);
    }
  }
  return counts;
}

/**
 * Tinder-style smart retention waterfall (peak evening hours 18:00–21:59 local).
 * Sends at most 1 notification per eligible user respecting the shared weekly budget.
 */
async function processTinderSmartNudges(io, { now = new Date(), force = false } = {}) {
  const stats = { processed: 0, sent: 0, skipped: null };
  if (!ENABLED) return { ...stats, skipped: 'disabled' };
  if (!force && isQuietHours(now)) return { ...stats, skipped: 'quiet-hours' };

  const localHour = getLocalHour(now);
  if (!force && (localHour < 18 || localHour >= 22)) {
    return { ...stats, skipped: 'outside-peak-window' };
  }

  const minIdleAt = new Date(now.getTime() - 18 * HOUR_MS);
  const maxIdleAt = new Date(now.getTime() - 30 * DAY_MS);
  const verifyAgeCutoff = now.getTime() - DAY_MS;
  let cursor = null;

  try {
    for (;;) {
      const filter = {
        isVerified: true,
        isDeactivated: { $ne: true },
        deletionScheduledAt: null,
        name: { $nin: [null, ''] },
        lastSeen: { $gte: maxIdleAt, $lte: minIdleAt },
        'notificationPrefs.promotions': { $ne: false },
      };
      if (cursor) filter._id = { $gt: cursor };

      const page = await User.find(filter)
        .select(
          '_id createdAt lastSeen tokenBalance photoVerification subscriptionPlan subscriptionExpiresAt subscriptionSpinsUsedToday subscriptionSpinsDate spinTokensWonToday lastSpinDate spinWindowStartedAt',
        )
        .sort({ _id: 1 })
        .limit(SMART_PAGE_SIZE)
        .lean();

      if (!page.length) break;
      cursor = page[page.length - 1]._id;
      stats.processed += page.length;

      const ids = page.map((u) => u._id);
      const [withinBudget, pendingLikesMap] = await Promise.all([
        filterWithinBudget(ids, now),
        collectPendingLikesBulk(ids, now),
      ]);

      const items = [];
      for (const user of page) {
        const id = String(user._id);
        if (!withinBudget.has(id)) continue;

        const inactiveDays = user.lastSeen
          ? (now.getTime() - new Date(user.lastSeen).getTime()) / DAY_MS
          : 0;
        const createdAtMs = user.createdAt ? new Date(user.createdAt).getTime() : 0;
        const pvStatus = user.photoVerification?.status;
        const needsPhotoVerify =
          createdAtMs > 0 &&
          createdAtMs <= verifyAgeCutoff &&
          pvStatus !== 'approved' &&
          pvStatus !== 'pending';
        let luckySpinReady = false;
        try {
          luckySpinReady = !!getSpinStatus(user, now)?.canSpin;
        } catch {
          luckySpinReady = false;
        }
        const explorePeak =
          localHour >= 19 && localHour < 22 && inactiveDays < 7;

        const copy = buildSmartRetentionCopy(
          {
            pendingLikes: pendingLikesMap.get(id) || 0,
            luckySpinReady,
            tokenBalance: Number(user.tokenBalance || 0),
            needsPhotoVerify,
            explorePeak,
            inactiveDays,
            tzOffsetMinutes: TZ_OFFSET_MINUTES,
          },
          now,
        );
        if (!copy) continue;

        items.push({
          userId: id,
          title: copy.title,
          body: copy.body,
          deepLink: copy.deepLink,
          dedupeKey: copy.dedupeKey,
          data: copy.data,
        });
      }

      if (items.length) {
        const result = await createPersonalNotifications(io, items, {
          type: 'suggestion',
          groupKey: 'smart-nudge',
        });
        stats.sent += result.created;
        await recordAutoSent(
          items.map((i) => i.userId),
          'TINDER_SMART_NUDGE',
          now,
        );
      }

      if (page.length < SMART_PAGE_SIZE) break;
    }

    return stats;
  } catch (error) {
    console.error('processTinderSmartNudges error:', error);
    return stats;
  }
}

/**
 * Process activity streak notifications
 */
async function processStreakNotifications(io) {
  if (!ENABLED) return { processed: 0, sent: 0 };

  const stats = { processed: 0, sent: 0 };

  try {
    // Get active users from today
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);

    const activeToday = await User.find({
      lastSeen: { $gte: todayStart },
      isDeactivated: { $ne: true },
    })
      .select('_id lastSeen')
      .lean();

    for (const user of activeToday) {
      stats.processed++;

      // Calculate streak
      const streak = await calculateStreak(user._id);

      if (streak < CONFIG.STREAK_MIN_DAYS) continue;

      // Send only on milestone days
      if (![3, 7, 14, 30].includes(streak) && streak % 7 !== 0) continue;

      // Check if already sent today
      const alreadySent = await NotificationHistory.exists({
        userId: user._id,
        type: 'system',
        'data.code': 'STREAK',
        'data.days': String(streak),
        createdAt: { $gte: todayStart },
      });

      if (alreadySent) continue;

      const result = await sendStreakNotification(io, user._id, streak);

      if (result) stats.sent++;
    }

    return stats;
  } catch (error) {
    console.error('processStreakNotifications error:', error);
    return stats;
  }
}

/**
 * Calculate user's current activity streak
 */
async function calculateStreak(userId) {
  try {
    const user = await User.findById(userId).select('lastSeen').lean();
    if (!user) return 0;

    let streak = 1; // Today counts
    let checkDate = new Date();
    checkDate.setHours(0, 0, 0, 0);
    checkDate = new Date(checkDate.getTime() - 24 * 60 * 60 * 1000); // Yesterday

    // Check last 60 days
    for (let i = 0; i < 60; i++) {
      const nextDay = new Date(checkDate.getTime() + 24 * 60 * 60 * 1000);

      const wasActive = await User.exists({
        _id: userId,
        lastSeen: {
          $gte: checkDate,
          $lt: nextDay,
        },
      });

      if (!wasActive) break;

      streak++;
      checkDate = new Date(checkDate.getTime() - 24 * 60 * 60 * 1000);
    }

    return streak;
  } catch {
    return 0;
  }
}

/**
 * Main scheduler function - run every 10 minutes
 */
async function runEngagingNotifications(io) {
  if (!ENABLED) {
    return {
      skipped: 'disabled',
      timestamp: new Date(),
    };
  }

  const startTime = Date.now();
  console.log('[EngagingNotifications] Starting run...');

  const results = {
    timestamp: new Date(),
    nearby: { processed: 0, sent: 0 },
    activeNow: { processed: 0, sent: 0 },
    popular: { processed: 0, sent: 0 },
    conversationStarters: { processed: 0, sent: 0 },
    smartNudges: { processed: 0, sent: 0 },
    streaks: { processed: 0, sent: 0 },
    duration: 0,
  };

  if (isQuietHours()) {
    return { ...results, skipped: 'quiet-hours' };
  }

  try {
    // Run silent-match icebreakers (4h–48h) and peak-hour Tinder-style smart nudges
    // within the shared weekly auto-notification budget.
    results.conversationStarters = await processConversationStarters(io);
    results.smartNudges = await processTinderSmartNudges(io);

    results.duration = Date.now() - startTime;

    const totalSent =
      results.nearby.sent +
      results.activeNow.sent +
      results.popular.sent +
      results.conversationStarters.sent +
      results.smartNudges.sent +
      results.streaks.sent;

    console.log(
      `[EngagingNotifications] Completed in ${results.duration}ms. Sent ${totalSent} notifications.`
    );

    return results;
  } catch (error) {
    console.error('[EngagingNotifications] Run failed:', error);
    results.error = error.message;
    results.duration = Date.now() - startTime;
    return results;
  }
}

module.exports = {
  runEngagingNotifications,
  processNearbyNotifications,
  processActiveNowNotifications,
  processPopularNearbyNotifications,
  processConversationStarters,
  processTinderSmartNudges,
  processStreakNotifications,
  ENABLED,
};
