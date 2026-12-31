/**
 * Chat access & token session service.
 * - Free & Explore Plus:
 *   1) Original 10 tokens → 2h per-conversation session (initiator AND replier each pay 10).
 *   2) Rolling 24h cap: chat with up to 3 distinct people per 24h.
 *      Trying to message a 4th person requires the ₹10 24-Hour Chat Pass (auto-resets after 24h).
 *      Standard 10-token sessions continue to apply as usual.
 * - Gold: 12h global token sessions (not capped at 3 people).
 * - Platinum & Black: unlimited chat (0 tokens, no timers).
 * - Anti-spam rule: max 10 consecutive messages without reply, per conversation.
 * Server-time only.
 */
const mongoose = require('mongoose');
const User = require('../models/User');
const ConversationState = require('../models/ConversationState');
const {
  getSessionDurationMs,
  hasUnlimitedChat,
  getPlanEntitlements,
  getEffectivePlan,
} = require('./subscriptions');

const CHAT_TOKEN_COST = 10;
const CHAT_SESSION_MS = 2 * 60 * 60 * 1000; // legacy default
const MAX_CONSECUTIVE_MESSAGES = 10;
const FREE_DAILY_CHAT_PEOPLE_LIMIT = 3;
const DAILY_CHAT_WINDOW_MS = 24 * 60 * 60 * 1000;
const DAILY_CHAT_PASS_PRICE_INR = 10;
const DAILY_CHAT_PASS_PRICE_PAISE = DAILY_CHAT_PASS_PRICE_INR * 100;
const DAILY_CHAT_PASS_HOURS = 24;
const DAILY_CHAT_PASS_MS = DAILY_CHAT_PASS_HOURS * 60 * 60 * 1000;
/** One-time 10-token welcome bonus granted to brand-new users on signup/login. */
const WELCOME_PROFILE_TOKENS = 10;
/** One-time tokens when photo verification is approved (once ever). */
const PHOTO_VERIFICATION_TOKENS = 30;
/** Disabled: no free tokens for uploading post/gallery photos. */
const GALLERY_POST_TOKENS_PER_IMAGE = 0;

const USER_ACCESS_FIELDS =
  'tokenBalance chatSessionStartedAt chatSessionExpiresAt subscriptionPlan subscriptionExpiresAt ' +
  'dailyChatWindowStart dailyChatPersonIds dailyChatPassExpiresAt lastDailyChatPassPaymentId';

function isDailyChatQuotaPlan(plan) {
  return plan === 'free' || plan === 'explore';
}

function hasActiveDailyChatPass(user, now = new Date()) {
  if (!user?.dailyChatPassExpiresAt) return false;
  const exp = new Date(user.dailyChatPassExpiresAt);
  return Number.isFinite(exp.getTime()) && exp.getTime() > now.getTime();
}

function getDailyChatQuotaState(user, otherUserId = null, now = new Date()) {
  const passExp = user?.dailyChatPassExpiresAt
    ? new Date(user.dailyChatPassExpiresAt)
    : null;
  const hasActivePass = Boolean(
    passExp && Number.isFinite(passExp.getTime()) && passExp.getTime() > now.getTime(),
  );
  const passRemainingMs = hasActivePass
    ? Math.max(0, passExp.getTime() - now.getTime())
    : 0;

  const rawStart = user?.dailyChatWindowStart
    ? new Date(user.dailyChatWindowStart)
    : null;
  const isWindowActive = Boolean(
    rawStart &&
      Number.isFinite(rawStart.getTime()) &&
      now.getTime() - rawStart.getTime() < DAILY_CHAT_WINDOW_MS,
  );
  const windowStart = isWindowActive ? rawStart : null;
  const resetAt = isWindowActive
    ? new Date(rawStart.getTime() + DAILY_CHAT_WINDOW_MS)
    : null;
  const remainingResetMs = resetAt
    ? Math.max(0, resetAt.getTime() - now.getTime())
    : 0;

  const personIds =
    isWindowActive && Array.isArray(user?.dailyChatPersonIds)
      ? user.dailyChatPersonIds.map((id) => String(id).trim()).filter(Boolean)
      : [];
  const used = personIds.length;
  const remaining = Math.max(0, FREE_DAILY_CHAT_PEOPLE_LIMIT - used);
  const targetStr = otherUserId ? String(otherUserId).trim() : '';
  const alreadyUnlockedPerson = Boolean(
    targetStr && personIds.includes(targetStr),
  );

  return {
    isWindowActive,
    windowStart,
    resetAt,
    remainingResetMs,
    personIds,
    used,
    limit: FREE_DAILY_CHAT_PEOPLE_LIMIT,
    remaining,
    alreadyUnlockedPerson,
    hasActivePass,
    passExpiresAt: hasActivePass ? passExp : null,
    passRemainingMs,
  };
}

function serializeAccess(
  user,
  now = new Date(),
  convSession = null,
  otherUserId = null,
) {
  const ent = getPlanEntitlements(user, now);

  if (ent.unlimitedChat) {
    const subExp = user.subscriptionExpiresAt
      ? new Date(user.subscriptionExpiresAt)
      : null;
    const remainingMs = subExp
      ? Math.max(0, subExp.getTime() - now.getTime())
      : 0;
    return {
      tokenBalance: user.tokenBalance ?? 0,
      hasActiveSession: true,
      sessionStartedAt: user.chatSessionStartedAt || now,
      sessionExpiresAt: subExp,
      remainingMs,
      canChat: true,
      tokenCost: 0,
      sessionDurationMs: 0,
      unlimitedChat: true,
      hasDailyChatPass: false,
      subscription: ent,
      serverNow: now.toISOString(),
    };
  }

  const plan = getEffectivePlan(user, now);

  // Free & Explore Plus: preserve original 10-token / 2h per-conversation session
  // AND enforce the 3-person / 24h cap → ₹10 24h Chat Pass.
  if (isDailyChatQuotaPlan(plan)) {
    const quota = getDailyChatQuotaState(user, otherUserId, now);
    const useConvSession = Boolean(otherUserId && convSession);
    let expiresAt = null;
    let startedAt = null;
    if (useConvSession) {
      expiresAt = convSession.chatSessionExpiresAt
        ? new Date(convSession.chatSessionExpiresAt)
        : null;
      startedAt = convSession.chatSessionStartedAt
        ? new Date(convSession.chatSessionStartedAt)
        : null;
    } else if (!otherUserId) {
      expiresAt = user.chatSessionExpiresAt
        ? new Date(user.chatSessionExpiresAt)
        : null;
      if (expiresAt && expiresAt.getTime() > now.getTime() + CHAT_SESSION_MS) {
        expiresAt = new Date(now.getTime() + CHAT_SESSION_MS);
      }
      startedAt = hasActiveSessionDate(expiresAt, now)
        ? user.chatSessionStartedAt
        : null;
    }
    const hasActiveSession = !!(expiresAt && expiresAt.getTime() > now.getTime());
    const remainingMs = hasActiveSession
      ? Math.max(0, expiresAt.getTime() - now.getTime())
      : 0;
    const blockedByDailyLimit = Boolean(
      otherUserId &&
        !quota.hasActivePass &&
        !quota.alreadyUnlockedPerson &&
        quota.remaining <= 0,
    );

    const quotaMeta = {
      hasDailyChatPass: quota.hasActivePass,
      dailyChatPassExpiresAt: quota.passExpiresAt
        ? quota.passExpiresAt.toISOString()
        : null,
      freePeopleLimit: quota.limit,
      freePeopleUsed: quota.used,
      freePeopleRemaining: quota.remaining,
      dailyChatResetAt: quota.resetAt ? quota.resetAt.toISOString() : null,
      resetAt: quota.resetAt ? quota.resetAt.toISOString() : null,
      remainingResetMs: quota.remainingResetMs,
      unlockPriceInr: DAILY_CHAT_PASS_PRICE_INR,
      unlockDurationHours: DAILY_CHAT_PASS_HOURS,
    };

    if (blockedByDailyLimit) {
      return {
        tokenBalance: user.tokenBalance ?? 0,
        hasActiveSession: false,
        sessionStartedAt: null,
        sessionExpiresAt: null,
        remainingMs: 0,
        canChat: false,
        tokenCost: CHAT_TOKEN_COST,
        sessionDurationMs: CHAT_SESSION_MS,
        unlimitedChat: false,
        code: 'DAILY_CHAT_LIMIT',
        message:
          "You've chatted with 3 people today. Pay ₹10 to unlock chatting with more people for 24 hours, or wait for your 3 free chats to reset.",
        ...quotaMeta,
        subscription: ent,
        serverNow: now.toISOString(),
      };
    }

    return {
      tokenBalance: user.tokenBalance ?? 0,
      hasActiveSession,
      sessionStartedAt: hasActiveSession ? startedAt : null,
      sessionExpiresAt: hasActiveSession ? expiresAt : null,
      remainingMs,
      canChat: hasActiveSession || (user.tokenBalance ?? 0) >= CHAT_TOKEN_COST,
      tokenCost: CHAT_TOKEN_COST,
      sessionDurationMs: CHAT_SESSION_MS,
      unlimitedChat: false,
      ...quotaMeta,
      subscription: ent,
      serverNow: now.toISOString(),
    };
  }

  // Gold: 12h global token sessions
  const useConvSession = plan === 'free' && convSession;

  let expiresAt = null;
  let startedAt = null;
  if (useConvSession) {
    expiresAt = convSession.chatSessionExpiresAt
      ? new Date(convSession.chatSessionExpiresAt)
      : null;
    startedAt = convSession.chatSessionStartedAt
      ? new Date(convSession.chatSessionStartedAt)
      : null;
  } else {
    const sessionDurationMs = getSessionDurationMs(user, now);
    expiresAt = user.chatSessionExpiresAt
      ? new Date(user.chatSessionExpiresAt)
      : null;
    if (
      expiresAt &&
      sessionDurationMs &&
      expiresAt.getTime() > now.getTime() + sessionDurationMs
    ) {
      expiresAt = new Date(now.getTime() + sessionDurationMs);
    }
    startedAt = hasActiveSessionDate(expiresAt, now)
      ? user.chatSessionStartedAt
      : null;
  }

  const hasActiveSession = !!(expiresAt && expiresAt.getTime() > now.getTime());
  const remainingMs = hasActiveSession
    ? Math.max(0, expiresAt.getTime() - now.getTime())
    : 0;
  const sessionDurationMs = getSessionDurationMs(user, now);

  return {
    tokenBalance: user.tokenBalance ?? 0,
    hasActiveSession,
    sessionStartedAt: hasActiveSession ? startedAt : null,
    sessionExpiresAt: hasActiveSession ? expiresAt : null,
    remainingMs,
    canChat: hasActiveSession || (user.tokenBalance ?? 0) >= CHAT_TOKEN_COST,
    tokenCost: ent.chatTokenCost,
    sessionDurationMs,
    unlimitedChat: false,
    subscription: ent,
    serverNow: now.toISOString(),
  };
}

function hasActiveSessionDate(expiresAt, now) {
  return !!(expiresAt && expiresAt.getTime() > now.getTime());
}

async function getConversationSession(userId, otherUserId) {
  if (!otherUserId) return null;
  return ConversationState.findOne({
    userId,
    otherUserId,
  }).select('chatSessionStartedAt chatSessionExpiresAt');
}

async function getChatAccessStatus(userId, otherUserId = null) {
  const user = await User.findById(userId).select(USER_ACCESS_FIELDS);
  if (!user) {
    const err = new Error('User not found');
    err.status = 404;
    throw err;
  }
  const plan = getEffectivePlan(user);
  const conv =
    isDailyChatQuotaPlan(plan) && otherUserId
      ? await getConversationSession(userId, otherUserId)
      : null;
  return serializeAccess(user, new Date(), conv, otherUserId);
}

/**
 * Ensure an active chat session for messaging.
 * - Free + otherUserId: per-conversation 2h window (initiator and replier both pay 10).
 * - Paid: reuses global non-expired session (no double charge).
 * - If expired/missing and balance >= 10, atomically deducts and starts session.
 * - If insufficient tokens, returns ok:false with INSUFFICIENT_TOKENS.
 */
const sessionCache = new Map(); // cacheKey → { expiresAtMs, payload }

function cacheKey(userId, otherUserId) {
  return otherUserId ? `${userId}:${otherUserId}` : String(userId);
}

function cacheSession(userId, payload, otherUserId = null) {
  if (!payload.ok) return;
  const exp = payload.unlimitedChat
    ? payload.sessionExpiresAt
      ? new Date(payload.sessionExpiresAt).getTime()
      : Date.now() + 86400000
    : payload.sessionExpiresAt
      ? new Date(payload.sessionExpiresAt).getTime()
      : 0;
  if (exp > Date.now()) {
    sessionCache.set(cacheKey(userId, otherUserId), {
      expiresAtMs: exp,
      payload,
    });
  }
}

function getCachedSession(userId, otherUserId = null) {
  const hit = sessionCache.get(cacheKey(userId, otherUserId));
  if (!hit) return null;
  if (hit.expiresAtMs <= Date.now() + 30_000) {
    sessionCache.delete(cacheKey(userId, otherUserId));
    return null;
  }
  return hit.payload;
}

function roomId(a, b) {
  return [String(a), String(b)].sort().join('_');
}

function invalidateChatSessionCache(userId) {
  const prefix = `${String(userId)}:`;
  const exact = String(userId);
  for (const key of sessionCache.keys()) {
    if (key === exact || key.startsWith(prefix)) {
      sessionCache.delete(key);
    }
  }
}

function dailyChatLimitPayload(user, otherUserId, quota, now) {
  return {
    ok: false,
    code: 'DAILY_CHAT_LIMIT',
    message:
      "You've chatted with 3 people today. Pay ₹10 to unlock chatting with more people for 24 hours, or wait for your 3 free chats to reset.",
    ...serializeAccess(user, now, null, otherUserId),
    canChat: false,
    hasActiveSession: false,
    freePeopleLimit: quota.limit,
    freePeopleUsed: quota.used,
    freePeopleRemaining: 0,
    unlockPriceInr: DAILY_CHAT_PASS_PRICE_INR,
    unlockDurationHours: DAILY_CHAT_PASS_HOURS,
    resetAt: quota.resetAt ? quota.resetAt.toISOString() : null,
    dailyChatResetAt: quota.resetAt ? quota.resetAt.toISOString() : null,
    remainingResetMs: quota.remainingResetMs,
  };
}

/**
 * Combined Free & Explore Plus chat gate:
 * - Phase 1: Enforce 3-person / rolling 24h limit BEFORE deducting any tokens.
 * - Phase 2: Preserve original 10-token / 2h per-conversation session deduction.
 * - Phase 3: Record this person in the 24h window ONLY after a 2h session is active/opened.
 *   (So 0-token users never burn one of their 3 daily slots, and 4th+ person never loses tokens.)
 */
async function ensureFreeConversationSession(userId, otherUserId, now = new Date()) {
  const targetStr = String(otherUserId || '').trim();
  const expiresAt = new Date(now.getTime() + CHAT_SESSION_MS);
  const room = roomId(userId, targetStr);
  const claimId = new mongoose.Types.ObjectId();

  // Phase 1: 3-person / 24h gate (before any token deduction)
  const initialUser = await User.findById(userId).select(USER_ACCESS_FIELDS);
  if (!initialUser) {
    const err = new Error('User not found');
    err.status = 404;
    throw err;
  }
  const quota = getDailyChatQuotaState(initialUser, targetStr, now);
  if (
    targetStr &&
    !quota.hasActivePass &&
    !quota.alreadyUnlockedPerson &&
    quota.isWindowActive &&
    quota.used >= FREE_DAILY_CHAT_PEOPLE_LIMIT
  ) {
    return dailyChatLimitPayload(initialUser, targetStr, quota, now);
  }

  // Phase 2: Original 10-token / 2h per-conversation session
  let renewed = false;
  let latestUser = initialUser;
  let conv = await ConversationState.findOne({
    userId,
    otherUserId: targetStr,
    chatSessionExpiresAt: { $gt: now },
  });

  if (!conv) {
    const deducted = await User.findOneAndUpdate(
      {
        _id: userId,
        tokenBalance: { $gte: CHAT_TOKEN_COST },
      },
      {
        $inc: { tokenBalance: -CHAT_TOKEN_COST },
        $set: {
          chatSessionStartedAt: now,
          chatSessionExpiresAt: expiresAt,
        },
      },
      { returnDocument: 'after', select: USER_ACCESS_FIELDS },
    );

    if (!deducted) {
      // Race: another request may have just opened this conversation session
      conv = await ConversationState.findOne({
        userId,
        otherUserId: targetStr,
        chatSessionExpiresAt: { $gt: now },
      });
      const fresh = await User.findById(userId).select(USER_ACCESS_FIELDS);
      if (!fresh) {
        const err = new Error('User not found');
        err.status = 404;
        throw err;
      }
      if (!conv) {
        // Do NOT consume a daily person slot when balance is insufficient
        const status = serializeAccess(fresh, now, null, targetStr);
        return {
          ok: false,
          code: 'INSUFFICIENT_TOKENS',
          message:
            "You don't have enough tokens to reply or continue chatting. Please purchase more tokens to continue.",
          ...status,
        };
      }
      latestUser = fresh;
    } else {
      latestUser = deducted;
      conv = await ConversationState.findOneAndUpdate(
        {
          userId,
          otherUserId: targetStr,
          $or: [
            { chatSessionExpiresAt: { $lte: now } },
            { chatSessionExpiresAt: null },
            { chatSessionExpiresAt: { $exists: false } },
          ],
        },
        {
          $set: {
            chatSessionStartedAt: now,
            chatSessionExpiresAt: expiresAt,
            roomId: room,
            sessionClaimId: claimId,
          },
          $setOnInsert: {
            userId,
            otherUserId: targetStr,
            consecutiveMessages: 0,
            waitingForReply: false,
          },
        },
        { upsert: true, returnDocument: 'after' },
      );

      // Lost race: someone else created an active session — refund this charge
      if (
        !conv ||
        !conv.sessionClaimId ||
        String(conv.sessionClaimId) !== String(claimId)
      ) {
        await User.findByIdAndUpdate(userId, {
          $inc: { tokenBalance: CHAT_TOKEN_COST },
        });
        const active = await ConversationState.findOne({
          userId,
          otherUserId: targetStr,
          chatSessionExpiresAt: { $gt: now },
        });
        const fresh = await User.findById(userId).select(USER_ACCESS_FIELDS);
        if (active && fresh) {
          conv = active;
          latestUser = fresh;
        } else if (fresh) {
          latestUser = fresh;
        }
      } else {
        renewed = true;
      }
    }
  }

  // Phase 3: Record person in rolling 24h window ONLY after 2h session is active/opened
  if (targetStr && !quota.hasActivePass && !quota.alreadyUnlockedPerson) {
    if (!quota.isWindowActive) {
      const recorded = await User.findByIdAndUpdate(
        userId,
        {
          $set: {
            dailyChatWindowStart: now,
            dailyChatPersonIds: [targetStr],
          },
        },
        { returnDocument: 'after', select: USER_ACCESS_FIELDS },
      );
      if (recorded) latestUser = recorded;
    } else {
      const recorded = await User.findOneAndUpdate(
        {
          _id: userId,
          dailyChatWindowStart: initialUser.dailyChatWindowStart,
          'dailyChatPersonIds.2': { $exists: false },
        },
        {
          $addToSet: { dailyChatPersonIds: targetStr },
        },
        { returnDocument: 'after', select: USER_ACCESS_FIELDS },
      );
      if (recorded) {
        latestUser = recorded;
      } else {
        // Race: concurrent 4th person took the final slot while we deducted tokens
        const fresh = await User.findById(userId).select(USER_ACCESS_FIELDS);
        if (fresh) {
          const freshQuota = getDailyChatQuotaState(fresh, targetStr, now);
          if (!freshQuota.hasActivePass && !freshQuota.alreadyUnlockedPerson) {
            if (renewed) {
              await User.findByIdAndUpdate(userId, {
                $inc: { tokenBalance: CHAT_TOKEN_COST },
              });
              await ConversationState.findOneAndUpdate(
                { userId, otherUserId: targetStr, sessionClaimId: claimId },
                {
                  $set: {
                    chatSessionExpiresAt: now,
                    chatSessionStartedAt: null,
                  },
                },
              );
              const refunded = await User.findById(userId).select(USER_ACCESS_FIELDS);
              if (refunded) {
                return dailyChatLimitPayload(refunded, targetStr, freshQuota, now);
              }
            }
            return dailyChatLimitPayload(fresh, targetStr, freshQuota, now);
          }
          latestUser = fresh;
        }
      }
    }
  }

  const payload = {
    ok: true,
    renewed,
    ...serializeAccess(latestUser, now, conv, targetStr),
  };
  cacheSession(userId, payload, targetStr);
  return payload;
}

/**
 * Idempotently activates the ₹10 24-Hour Unlimited Chat Pass after verified Razorpay payment.
 */
async function activateDailyChatPass(userId, { paymentId } = {}, now = new Date()) {
  const user = await User.findById(userId).select(
    'dailyChatPassExpiresAt lastDailyChatPassPaymentId',
  );
  if (!user) {
    const err = new Error('User not found');
    err.status = 404;
    throw err;
  }

  if (paymentId && user.lastDailyChatPassPaymentId === String(paymentId)) {
    const existingExp = user.dailyChatPassExpiresAt
      ? new Date(user.dailyChatPassExpiresAt)
      : now;
    return {
      alreadyActivated: true,
      hasDailyChatPass: existingExp.getTime() > now.getTime(),
      dailyChatPassExpiresAt: existingExp.toISOString(),
      priceInr: DAILY_CHAT_PASS_PRICE_INR,
      durationHours: DAILY_CHAT_PASS_HOURS,
    };
  }

  const existingExp = user.dailyChatPassExpiresAt
    ? new Date(user.dailyChatPassExpiresAt)
    : null;
  const base =
    existingExp && existingExp.getTime() > now.getTime() ? existingExp : now;
  const expiresAt = new Date(base.getTime() + DAILY_CHAT_PASS_MS);

  await User.findByIdAndUpdate(userId, {
    $set: {
      dailyChatPassExpiresAt: expiresAt,
      ...(paymentId ? { lastDailyChatPassPaymentId: String(paymentId) } : {}),
    },
  });

  invalidateChatSessionCache(userId);

  return {
    alreadyActivated: false,
    hasDailyChatPass: true,
    dailyChatPassExpiresAt: expiresAt.toISOString(),
    priceInr: DAILY_CHAT_PASS_PRICE_INR,
    durationHours: DAILY_CHAT_PASS_HOURS,
  };
}

async function ensureGlobalChatSession(userId) {
  const cached = getCachedSession(userId);
  if (cached) return cached;

  const now = new Date();
  let user = await User.findById(userId).select(USER_ACCESS_FIELDS);
  if (!user) {
    const err = new Error('User not found');
    err.status = 404;
    throw err;
  }

  if (hasUnlimitedChat(user, now)) {
    const subExp = user.subscriptionExpiresAt
      ? new Date(user.subscriptionExpiresAt)
      : new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
    if (
      !user.chatSessionExpiresAt ||
      new Date(user.chatSessionExpiresAt).getTime() < subExp.getTime()
    ) {
      user = await User.findByIdAndUpdate(
        userId,
        {
          $set: {
            chatSessionStartedAt: user.chatSessionStartedAt || now,
            chatSessionExpiresAt: subExp,
          },
        },
        { new: true, select: USER_ACCESS_FIELDS },
      );
    }
    const payload = {
      ok: true,
      renewed: false,
      ...serializeAccess(user, now),
    };
    cacheSession(userId, payload);
    return payload;
  }

  user = await User.findOne({
    _id: userId,
    chatSessionExpiresAt: { $gt: now },
  }).select(USER_ACCESS_FIELDS);

  if (user) {
    const sessionMs = getSessionDurationMs(user, now);
    const storedExp = user.chatSessionExpiresAt
      ? new Date(user.chatSessionExpiresAt)
      : null;
    const maxExp = sessionMs ? new Date(now.getTime() + sessionMs) : null;
    if (storedExp && maxExp && storedExp.getTime() > maxExp.getTime()) {
      user = await User.findByIdAndUpdate(
        userId,
        { $set: { chatSessionExpiresAt: maxExp } },
        { new: true, select: USER_ACCESS_FIELDS },
      );
    }
    const payload = {
      ok: true,
      renewed: false,
      ...serializeAccess(user, now),
    };
    cacheSession(userId, payload);
    return payload;
  }

  user = await User.findById(userId).select(USER_ACCESS_FIELDS);
  if (!user) {
    const err = new Error('User not found');
    err.status = 404;
    throw err;
  }

  const sessionMs = getSessionDurationMs(user, now);
  if (!sessionMs) {
    const err = new Error('Invalid chat session duration');
    err.status = 500;
    throw err;
  }
  const expiresAt = new Date(now.getTime() + sessionMs);
  user = await User.findOneAndUpdate(
    {
      _id: userId,
      tokenBalance: { $gte: CHAT_TOKEN_COST },
      $or: [
        { chatSessionExpiresAt: null },
        { chatSessionExpiresAt: { $exists: false } },
        { chatSessionExpiresAt: { $lte: now } },
      ],
    },
    {
      $inc: { tokenBalance: -CHAT_TOKEN_COST },
      $set: {
        chatSessionStartedAt: now,
        chatSessionExpiresAt: expiresAt,
      },
    },
    { new: true, select: USER_ACCESS_FIELDS },
  );

  if (user) {
    const payload = {
      ok: true,
      renewed: true,
      ...serializeAccess(user, now),
    };
    cacheSession(userId, payload);
    return payload;
  }

  user = await User.findById(userId).select(USER_ACCESS_FIELDS);
  if (!user) {
    const err = new Error('User not found');
    err.status = 404;
    throw err;
  }

  const status = serializeAccess(user, now);
  if (status.hasActiveSession) {
    const payload = { ok: true, renewed: false, ...status };
    cacheSession(userId, payload);
    return payload;
  }

  return {
    ok: false,
    code: 'INSUFFICIENT_TOKENS',
    message:
      "You don't have enough tokens to continue chatting. Please purchase more tokens to continue.",
    ...status,
  };
}

async function ensureChatSession(userId, otherUserId = null) {
  const cached = getCachedSession(userId, otherUserId);
  if (cached) return cached;

  const user = await User.findById(userId).select(USER_ACCESS_FIELDS);
  if (!user) {
    const err = new Error('User not found');
    err.status = 404;
    throw err;
  }

  const now = new Date();
  if (hasUnlimitedChat(user, now)) {
    return ensureGlobalChatSession(userId);
  }

  const plan = getEffectivePlan(user, now);
  // Free & Explore Plus: 3 free people per rolling 24h window → ₹10 24h Chat Pass
  if (isDailyChatQuotaPlan(plan) && otherUserId) {
    return ensureFreeConversationSession(userId, otherUserId, now);
  }

  return ensureGlobalChatSession(userId);
}

/**
 * Check if a user can send a message in a specific conversation.
 * Enforces the 10 consecutive message limit and cross-chat spam prevention.
 * 
 * @param {string} senderId - User ID of the sender
 * @param {string} receiverId - User ID of the receiver
 * @param {string} messageType - Type of message ('text', 'image', 'audio')
 * @returns {Promise<{ok: boolean, code?: string, message?: string, consecutiveCount?: number}>}
 */
async function canSendMessage(senderId, receiverId, messageType = 'text') {
  // Fast path for text messages: session is already enforced by ensureChatSession.
  // One lean ConversationState read replaces User.findById + 2x ConversationState reads + sync create.
  if (messageType === 'text') {
    const convState = await ConversationState.findOne({
      userId: senderId,
      otherUserId: receiverId,
    })
      .select('waitingForReply consecutiveMessages')
      .lean();

    if (!convState) {
      return { ok: true, consecutiveCount: 0 };
    }
    if (convState.waitingForReply) {
      return {
        ok: false,
        code: 'WAITING_FOR_REPLY',
        message: 'Please wait for the other user to reply before sending more messages.',
        consecutiveCount: convState.consecutiveMessages,
      };
    }
    return {
      ok: true,
      consecutiveCount: convState.consecutiveMessages || 0,
    };
  }

  const now = new Date();
  const [user, convState] = await Promise.all([
    User.findById(senderId)
      .select(
        'chatSessionExpiresAt subscriptionPlan subscriptionExpiresAt dailyChatWindowStart dailyChatPersonIds dailyChatPassExpiresAt',
      )
      .lean(),
    ConversationState.findOne({
      userId: senderId,
      otherUserId: receiverId,
    })
      .select('chatSessionExpiresAt waitingForReply consecutiveMessages')
      .lean(),
  ]);

  if (!user) {
    return {
      ok: false,
      code: 'USER_NOT_FOUND',
      message: 'User not found',
    };
  }

  const unlimited = hasUnlimitedChat(user, now);
  const plan = getEffectivePlan(user, now);
  let hasActiveSession = unlimited;

  if (!hasActiveSession && isDailyChatQuotaPlan(plan)) {
    hasActiveSession = !!(
      convState?.chatSessionExpiresAt &&
      new Date(convState.chatSessionExpiresAt).getTime() > now.getTime()
    );
  } else if (!hasActiveSession) {
    hasActiveSession = !!(
      user.chatSessionExpiresAt &&
      new Date(user.chatSessionExpiresAt).getTime() > now.getTime()
    );
  }

  // Image / voice unlock only after both users have sent a DM
  if (
    hasActiveSession &&
    !unlimited &&
    (messageType === 'image' || messageType === 'audio')
  ) {
    const { hasBidirectionalChat } = require('../utils/chatMediaAccess');
    const bothMessaged = await hasBidirectionalChat(senderId, receiverId);
    if (!bothMessaged) {
      return {
        ok: false,
        code: 'MEDIA_LOCKED',
        message: 'Photos and voice unlock when they reply to your message.',
      };
    }
  }

  if (convState?.waitingForReply) {
    return {
      ok: false,
      code: 'WAITING_FOR_REPLY',
      message: 'Please wait for the other user to reply before sending more messages.',
      consecutiveCount: convState.consecutiveMessages,
    };
  }

  // The 10-message wait applies only to this conversation — other chats stay open.
  return {
    ok: true,
    consecutiveCount: convState?.consecutiveMessages || 0,
  };
}

/**
 * Increment the consecutive message count for a conversation.
 * Called after a message is successfully sent.
 * 
 * @param {string} senderId - User ID of the sender
 * @param {string} receiverId - User ID of the receiver
 */
async function incrementMessageCount(senderId, receiverId) {
  const now = new Date();
  const room = roomId(senderId, receiverId);

  const convState = await ConversationState.findOneAndUpdate(
    {
      userId: senderId,
      otherUserId: receiverId,
    },
    {
      $inc: { consecutiveMessages: 1 },
      $set: { 
        lastMessageAt: now,
        roomId: room, // Ensure roomId is set
      },
    },
    { 
      upsert: true, 
      new: true,
      setDefaultsOnInsert: true,
    }
  );

  // If hit the limit, mark as waiting for reply
  if (convState.consecutiveMessages >= MAX_CONSECUTIVE_MESSAGES) {
    await ConversationState.findByIdAndUpdate(convState._id, {
      waitingForReply: true,
    });
  }

  return convState;
}

/**
 * Reset the consecutive message count when the other user replies.
 * Called when a message is received from the other party.
 * 
 * @param {string} senderId - User ID of the person who sent the new message
 * @param {string} receiverId - User ID of the person receiving (whose count should reset)
 */
async function resetMessageCount(senderId, receiverId) {
  const now = new Date();
  
  // Reset the receiver's state for this conversation
  // (receiverId had been sending messages, now senderId replied)
  await ConversationState.findOneAndUpdate(
    {
      userId: receiverId, // The one whose count we're resetting
      otherUserId: senderId, // The one who just replied
    },
    {
      $set: {
        consecutiveMessages: 0,
        waitingForReply: false,
        lastReplyReceivedAt: now,
      },
    },
    { upsert: false } // Don't create if doesn't exist
  );
}

/**
 * Get conversation restrictions for a user.
 * Returns which conversations are blocked and overall status.
 * 
 * @param {string} userId - User ID
 * @returns {Promise<Object>} Conversation restrictions info
 */
async function getConversationRestrictions(userId) {
  const blockedConversations = await ConversationState.find({
    userId,
    waitingForReply: true,
  }).select('otherUserId roomId consecutiveMessages lastMessageAt');

  const hasBlockedConversations = blockedConversations.length > 0;
  
  return {
    hasBlockedConversations,
    blockedConversations: blockedConversations.map(c => ({
      otherUserId: String(c.otherUserId),
      roomId: c.roomId,
      consecutiveMessages: c.consecutiveMessages,
      lastMessageAt: c.lastMessageAt,
    })),
    canStartNewConversations: true,
  };
}

module.exports = {
  CHAT_TOKEN_COST,
  CHAT_SESSION_MS,
  MAX_CONSECUTIVE_MESSAGES,
  FREE_DAILY_CHAT_PEOPLE_LIMIT,
  DAILY_CHAT_WINDOW_MS,
  DAILY_CHAT_PASS_PRICE_INR,
  DAILY_CHAT_PASS_PRICE_PAISE,
  DAILY_CHAT_PASS_HOURS,
  DAILY_CHAT_PASS_MS,
  WELCOME_PROFILE_TOKENS,
  PHOTO_VERIFICATION_TOKENS,
  GALLERY_POST_TOKENS_PER_IMAGE,
  hasActiveDailyChatPass,
  getDailyChatQuotaState,
  invalidateChatSessionCache,
  activateDailyChatPass,
  getChatAccessStatus,
  ensureChatSession,
  serializeAccess,
  canSendMessage,
  incrementMessageCount,
  resetMessageCount,
  getConversationRestrictions,
};
