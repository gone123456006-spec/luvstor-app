const mongoose = require('mongoose');
const ProfileView = require('../models/ProfileView');
const Friendship = require('../models/Friendship');
const { getBlockState } = require('../utils/blockState');

function toObjectId(id) {
  try {
    return new mongoose.Types.ObjectId(String(id));
  } catch {
    return null;
  }
}

const MAX_PROFILE_VIEW_PUSHES_PER_DAY = 3;

/** UTC day key for once-per-day dedupe (YYYY-MM-DD). */
function utcDayKey(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

/**
 * Notify the profile owner that someone viewed them.
 * Rate-limited: one notification per viewer→target per calendar day.
 * Skips self, blocks, and existing friends.
 */
async function notifyProfileViewed(io, viewerId, targetId) {
  try {
    if (!viewerId || !targetId) return null;
    if (String(viewerId) === String(targetId)) return null;

    const block = await getBlockState(viewerId, targetId);
    if (block?.blocked || block?.iBlocked || block?.theyBlocked) return null;

    // Friends already chat — skip noisy profile-view pings
    try {
      const { userA, userB } = Friendship.getSortedPair(viewerId, targetId);
      const friendship = await Friendship.findOne({ userA, userB })
        .select('status')
        .lean();
      if (
        friendship &&
        (friendship.status === 'friends' || friendship.status === 'mutual_match')
      ) {
        return null;
      }
    } catch {
      /* friendship check is best-effort */
    }

    const { createNotification } = require('./notifications');
    const Notification = require('../models/Notification');
    const User = require('../models/User');
    const day = utcDayKey();

    // Popular profiles: after a few pushes a day, further visits land in the
    // in-app list silently instead of buzzing the phone again.
    let pushedToday = 0;
    let viewer = null;
    try {
      [pushedToday, viewer] = await Promise.all([
        Notification.countDocuments({
          userId: targetId,
          type: 'profile_view',
          createdAt: { $gte: new Date(`${day}T00:00:00.000Z`) },
        }),
        User.findById(viewerId).select('publicId name').lean(),
      ]);
    } catch {
      /* count/viewer lookup is best-effort */
    }

    const viewsToday = (pushedToday || 0) + 1;
    const actorPublicId = viewer?.publicId ? String(viewer.publicId).toUpperCase() : '';
    const deepLink = actorPublicId
      ? `/u/${actorPublicId}`
      : `/profile/${String(viewerId)}`;

    return await createNotification(io, {
      userId: String(targetId),
      type: 'profile_view',
      title: 'Someone just checked out your profile 👀',
      body: 'Tap to view their profile or say hi.',
      actorId: String(viewerId),
      actorName: viewer?.name || '',
      data: {
        userId: String(viewerId),
        actorPublicId,
        action: 'profile_view',
        viewsToday: String(viewsToday),
      },
      deepLink,
      // Coalesce repeat view tray alerts into one slot per day
      groupKey: 'profile_view:daily',
      // One alert per viewer per day — re-views same day are silent
      dedupeKey: `profile_view:${viewerId}:${day}`,
      priority: 'normal',
      push: pushedToday < MAX_PROFILE_VIEW_PUSHES_PER_DAY,
    });
  } catch (err) {
    console.warn('[profileViews] notify failed:', err?.message || err);
    return null;
  }
}

/**
 * Record that `viewerId` opened `targetId`'s profile.
 *
 * Best-effort and never awaited by the request path — a failure to log a view
 * must never turn into a failed profile load.
 *
 * @param {object} [io] Socket.io instance for realtime notification delivery
 */
async function recordProfileView(viewerId, targetId, now = new Date(), io = null) {
  const viewerOid = toObjectId(viewerId);
  const targetOid = toObjectId(targetId);
  if (!viewerOid || !targetOid || String(viewerOid) === String(targetOid)) return false;

  try {
    await ProfileView.updateOne(
      { viewerId: viewerOid, targetId: targetOid },
      {
        $inc: { viewCount: 1 },
        $set: { lastViewedAt: now },
        $setOnInsert: { firstViewedAt: now },
      },
      { upsert: true },
    );

    // Fire-and-forget notify — never block the profile response
    if (io) {
      void notifyProfileViewed(io, viewerId, targetId);
    }

    return true;
  } catch (err) {
    // Racing upserts on the unique index surface as duplicate keys; the pair
    // already exists, which is all we cared about.
    if (err?.code !== 11000) {
      console.warn('[profileViews] record failed:', err?.message || err);
    } else if (io) {
      // Still try to notify on race — dedupeKey prevents duplicates
      void notifyProfileViewed(io, viewerId, targetId);
    }
    return false;
  }
}

/** How many distinct people opened this user's profile since `since`. */
async function countViewersSince(targetId, since) {
  const targetOid = toObjectId(targetId);
  if (!targetOid) return 0;
  return ProfileView.countDocuments({ targetId: targetOid, lastViewedAt: { $gte: since } });
}

/**
 * Viewer counts for many users at once — the digest job runs over thousands of
 * accounts, so it must never issue one query per user.
 *
 * @returns {Map<string, number>} userId → distinct viewers since `since`
 */
async function countViewersSinceBulk(targetIds, since) {
  const oids = [...new Set([...targetIds].map(String))].map(toObjectId).filter(Boolean);
  const map = new Map();
  if (!oids.length) return map;

  const rows = await ProfileView.aggregate([
    { $match: { targetId: { $in: oids }, lastViewedAt: { $gte: since } } },
    { $group: { _id: '$targetId', count: { $sum: 1 } } },
  ]);
  for (const row of rows) map.set(String(row._id), row.count);
  return map;
}

/** Profiles this user recently opened, most recent first. */
async function recentlyViewedByBulk(viewerIds, since, perViewer = 3) {
  const oids = [...new Set([...viewerIds].map(String))].map(toObjectId).filter(Boolean);
  const map = new Map();
  if (!oids.length) return map;

  const rows = await ProfileView.aggregate([
    { $match: { viewerId: { $in: oids }, lastViewedAt: { $gte: since } } },
    { $sort: { lastViewedAt: -1 } },
    { $group: { _id: '$viewerId', targets: { $push: '$targetId' } } },
    { $project: { targets: { $slice: ['$targets', perViewer] } } },
  ]);
  for (const row of rows) {
    map.set(String(row._id), row.targets.map(String));
  }
  return map;
}

module.exports = {
  recordProfileView,
  notifyProfileViewed,
  countViewersSince,
  countViewersSinceBulk,
  recentlyViewedByBulk,
};
