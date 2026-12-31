/**
 * Discover Plus (₹49 / week) — unlocks the 50 additional Discover users'
 * complete profiles and enables chatting between both users.
 *
 * Existing Discover users (1–50), existing friends, and existing conversations
 * are completely unaffected.
 */
const User = require('../models/User');
const Friendship = require('../models/Friendship');
const Message = require('../models/Message');
const { includesDiscoverPremium } = require('./subscriptions');

const DISCOVER_PREMIUM_EXTRA_COUNT = 50;
const DISCOVER_PREMIUM_PRICE_INR = 49;
const DISCOVER_PREMIUM_PRICE_PAISE = DISCOVER_PREMIUM_PRICE_INR * 100;
const DISCOVER_PREMIUM_DAYS = 7;

function roomId(a, b) {
  return [String(a), String(b)].sort().join('_');
}

function hasDiscoverPremium(user, now = new Date()) {
  if (!user) return false;
  if (includesDiscoverPremium(user, now)) return true;
  if (!user.discoverPremiumExpiresAt) return false;
  const exp = new Date(user.discoverPremiumExpiresAt);
  return Number.isFinite(exp.getTime()) && exp.getTime() > now.getTime();
}

function isTargetLockedInList(viewer, targetUserId, now = new Date()) {
  if (!viewer || !targetUserId) return false;
  if (hasDiscoverPremium(viewer, now)) return false;
  const locked = viewer.discoverPremiumLockedIds;
  if (!Array.isArray(locked) || !locked.length) return false;
  const target = String(targetUserId).trim();
  return locked.some((id) => String(id).trim() === target);
}

/**
 * Authoritative server-side check before returning a full profile or allowing
 * chat messages with a Discover premium extra user.
 */
async function checkDiscoverPremiumAccess(viewerId, targetUserId, now = new Date()) {
  const viewer = await User.findById(viewerId)
    .select(
      'subscriptionPlan subscriptionExpiresAt discoverPremiumExpiresAt discoverPremiumLockedIds',
    )
    .lean();

  if (!viewer || !isTargetLockedInList(viewer, targetUserId, now)) {
    return { allowed: true };
  }

  // Existing friends or existing conversations remain accessible
  const { userA, userB } = Friendship.getSortedPair(viewerId, targetUserId);
  const [friendship, existingMsg] = await Promise.all([
    Friendship.findOne({
      userA,
      userB,
      status: { $in: ['friends', 'mutual_match'] },
    }).lean(),
    Message.exists({ roomId: roomId(viewerId, targetUserId) }),
  ]);

  if (friendship || existingMsg) {
    return { allowed: true };
  }

  return {
    allowed: false,
    code: 'DISCOVER_PREMIUM_REQUIRED',
    error: 'Subscribe to Discover Plus (₹49/week) to like or message this profile.',
    priceInr: DISCOVER_PREMIUM_PRICE_INR,
    durationDays: DISCOVER_PREMIUM_DAYS,
  };
}

/**
 * Idempotently activates Discover Plus (₹49 / 7 days) after verified Razorpay payment.
 */
async function activateDiscoverPremium(userId, { paymentId } = {}) {
  const user = await User.findById(userId).select(
    'discoverPremiumExpiresAt lastDiscoverPremiumPaymentId',
  );
  if (!user) {
    const err = new Error('User not found');
    err.status = 404;
    throw err;
  }

  const now = new Date();
  if (paymentId && user.lastDiscoverPremiumPaymentId === String(paymentId)) {
    const existingExp = user.discoverPremiumExpiresAt
      ? new Date(user.discoverPremiumExpiresAt)
      : now;
    return {
      alreadyActivated: true,
      discoverPremiumActive: existingExp.getTime() > now.getTime(),
      discoverPremiumExpiresAt: existingExp.toISOString(),
      priceInr: DISCOVER_PREMIUM_PRICE_INR,
      durationDays: DISCOVER_PREMIUM_DAYS,
    };
  }

  const existingExp = user.discoverPremiumExpiresAt
    ? new Date(user.discoverPremiumExpiresAt)
    : null;
  const base =
    existingExp && existingExp.getTime() > now.getTime() ? existingExp : now;
  const expiresAt = new Date(
    base.getTime() + DISCOVER_PREMIUM_DAYS * 24 * 60 * 60 * 1000,
  );

  user.discoverPremiumExpiresAt = expiresAt;
  if (paymentId) user.lastDiscoverPremiumPaymentId = String(paymentId);
  user.discoverPremiumLockedIds = [];
  await user.save();

  return {
    alreadyActivated: false,
    discoverPremiumActive: true,
    discoverPremiumExpiresAt: expiresAt.toISOString(),
    priceInr: DISCOVER_PREMIUM_PRICE_INR,
    durationDays: DISCOVER_PREMIUM_DAYS,
  };
}

module.exports = {
  DISCOVER_PREMIUM_EXTRA_COUNT,
  DISCOVER_PREMIUM_PRICE_INR,
  DISCOVER_PREMIUM_PRICE_PAISE,
  DISCOVER_PREMIUM_DAYS,
  hasDiscoverPremium,
  isTargetLockedInList,
  checkDiscoverPremiumAccess,
  activateDiscoverPremium,
};
