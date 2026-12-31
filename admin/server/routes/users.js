const express = require('express');
const {
  User,
  Report,
  SupportTicket,
  Call,
  Referral,
  Friendship,
  Message,
  DeviceToken,
  ProfileView,
  ConversationState,
} = require('../models/app');
const {
  asyncHandler,
  HttpError,
  toObjectId,
  escapeRegex,
  pageParams,
  cleanText,
  oneOf,
  daysAgo,
  startOfUtcDay,
} = require('../lib/http');
const { audit } = require('../lib/audit');
const { cached, invalidate } = require('../lib/cache');
const { mainApi } = require('../lib/mainApi');
const { LIST_FIELDS, listUser, loadUserRefs, accountStatus, PAID_PLANS } = require('../lib/users');
const { requirePermission } = require('../middleware/auth');
const { revokeAppSessions } = require('../lib/sessions');
const { appInfoForUsers } = require('../lib/appVersions');
const { extractLiveLocation, loadUserSpending, loadSpendMapForUsers } = require('../lib/spending');

const APP_VERSION_FIELDS = 'appVersion appBuild appPlatform appVersionSeenAt';

const router = express.Router();
const MAX_MS = 15_000;
const MAX_TOKEN_ADJUST = 10_000;
const DAY_MS = 86_400_000;
const FREE_DAILY_LIKE_LIMIT = 10;
const FREE_DAILY_CHAT_LIMIT = 3;

function buildSearchFilter(q) {
  const text = String(q || '').trim();
  if (!text) return {};
  if (/^[a-f0-9]{24}$/i.test(text)) return { _id: toObjectId(text) };
  if (/^[A-Za-z]{4}\d{4}$/.test(text)) return { publicId: text.toUpperCase() };
  const safe = escapeRegex(text.slice(0, 100));
  if (text.includes('@')) return { email: { $regex: `^${safe.toLowerCase()}` } };
  return { $or: [{ name: { $regex: safe, $options: 'i' } }, { email: { $regex: `^${safe.toLowerCase()}` } }] };
}

function statusFilter(status) {
  switch (status) {
    case 'active':
      return { isDeactivated: { $ne: true }, deletionScheduledAt: null };
    case 'banned':
      return {
        $or: [{ isBanned: true }, { isDeactivated: true, deletionReason: { $regex: '^moderation:' } }],
      };
    case 'deleting':
      return { deletionScheduledAt: { $ne: null } };
    case 'deactivated':
      return { isDeactivated: true };
    default:
      return {};
  }
}

function realLocationFilter() {
  return {
    'location.coordinates.0': { $exists: true },
    'location.coordinates.1': { $exists: true },
    $or: [
      { 'location.coordinates.0': { $gt: 0.0001 } },
      { 'location.coordinates.0': { $lt: -0.0001 } },
      { 'location.coordinates.1': { $gt: 0.0001 } },
      { 'location.coordinates.1': { $lt: -0.0001 } },
    ],
  };
}

function buildQuotas(user) {
  const now = Date.now();
  const likeStart = user.dailyLikesWindowStart ? new Date(user.dailyLikesWindowStart).getTime() : 0;
  const likeActive = likeStart > 0 && now - likeStart < DAY_MS;
  const chatStart = user.dailyChatWindowStart ? new Date(user.dailyChatWindowStart).getTime() : 0;
  const chatActive = chatStart > 0 && now - chatStart < DAY_MS;
  const chatPassExp = user.dailyChatPassExpiresAt ? new Date(user.dailyChatPassExpiresAt) : null;
  const hasActivePass = Boolean(chatPassExp && chatPassExp.getTime() > now);
  return {
    dailyLikes: {
      used: likeActive ? Number(user.dailyLikesCount) || 0 : 0,
      limit: FREE_DAILY_LIKE_LIMIT,
      windowStart: likeActive ? new Date(likeStart).toISOString() : null,
      resetAt: likeActive ? new Date(likeStart + DAY_MS).toISOString() : null,
    },
    dailyChats: {
      used: chatActive && Array.isArray(user.dailyChatPersonIds) ? user.dailyChatPersonIds.length : 0,
      limit: FREE_DAILY_CHAT_LIMIT,
      windowStart: chatActive ? new Date(chatStart).toISOString() : null,
      resetAt: chatActive ? new Date(chatStart + DAY_MS).toISOString() : null,
      hasActivePass,
      passExpiresAt: hasActivePass ? chatPassExp.toISOString() : null,
    },
  };
}

router.get(
  '/',
  requirePermission('users.view'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = pageParams(req.query);
    const parts = [
      buildSearchFilter(req.query.q),
      statusFilter(oneOf(req.query.status, ['active', 'banned', 'deleting', 'deactivated'], 'all')),
    ].filter((p) => Object.keys(p).length);
    if (req.query.throttled === '1') parts.push({ shadowThrottled: true });
    if (req.query.online === '1') parts.push({ isOnline: true, lastSeen: { $gte: daysAgo(1 / 24) } });
    if (req.query.hasLocation === '1') parts.push(realLocationFilter());

    // Search, status, and location can each use $or, so combine them with $and
    const filter = parts.length > 1 ? { $and: parts } : { ...(parts[0] || {}) };
    const provider = oneOf(req.query.provider, ['google', 'email'], '');
    if (provider) filter.authProvider = provider;
    const verification = oneOf(req.query.verification, ['none', 'pending', 'approved', 'rejected'], '');
    if (verification) filter['photoVerification.status'] = verification;
    const plan = oneOf(req.query.plan, ['paid', ...PAID_PLANS], '');
    if (plan) {
      filter.subscriptionPlan = plan === 'paid' ? { $in: PAID_PLANS } : plan;
      filter.subscriptionExpiresAt = { $gt: new Date() };
    }
    const sort = oneOf(req.query.sort, ['newest', 'oldest', 'lastSeen', 'tokens', 'spam'], 'newest');
    const sortSpec = {
      newest: { createdAt: -1 },
      oldest: { createdAt: 1 },
      lastSeen: { lastSeen: -1 },
      tokens: { tokenBalance: -1 },
      spam: { spamScore: -1, lastSeen: -1 },
    }[sort];

    const [rows, total] = await Promise.all([
      User.find(filter)
        .select(`${LIST_FIELDS} ${APP_VERSION_FIELDS}`)
        .sort(sortSpec)
        .skip(skip)
        .limit(limit)
        .lean()
        .maxTimeMS(MAX_MS),
      User.countDocuments(filter).maxTimeMS(MAX_MS),
    ]);
    const userIds = rows.map((u) => u._id);
    const [appInfo, spendMap] = await Promise.all([
      appInfoForUsers(rows).catch(() => new Map()),
      loadSpendMapForUsers(userIds),
    ]);
    res.json({
      users: rows.map((u) => ({
        ...listUser(u),
        app: appInfo.get(String(u._id)) || null,
        spend: spendMap.get(String(u._id)) || { totalInr: 0, coinsInr: 0, subscriptionInr: 0, orderCount: 0 },
      })),
      page,
      limit,
      total,
    });
  }),
);

router.get(
  '/summary',
  requirePermission('users.view'),
  asyncHandler(async (_req, res) => {
    const data = await cached('users:summary', 30_000, async () => {
      const notGone = { deletionScheduledAt: null, isDeactivated: { $ne: true } };
      const [total, onlineNow, active24h, active7d, active30d, newToday, banned, completed, shadowThrottled, withLocation] =
        await Promise.all([
          User.estimatedDocumentCount(),
          User.countDocuments({ isOnline: true, lastSeen: { $gte: daysAgo(1 / 24) } }).maxTimeMS(MAX_MS),
          User.countDocuments({ ...notGone, lastSeen: { $gte: daysAgo(1) } }).maxTimeMS(MAX_MS),
          User.countDocuments({ ...notGone, lastSeen: { $gte: daysAgo(7) } }).maxTimeMS(MAX_MS),
          User.countDocuments({ ...notGone, lastSeen: { $gte: daysAgo(30) } }).maxTimeMS(MAX_MS),
          User.countDocuments({ createdAt: { $gte: startOfUtcDay() } }).maxTimeMS(MAX_MS),
          User.countDocuments(statusFilter('banned')).maxTimeMS(MAX_MS),
          User.countDocuments({ profileCompleted: true }).maxTimeMS(MAX_MS),
          User.countDocuments({ shadowThrottled: true }).maxTimeMS(MAX_MS),
          User.countDocuments(realLocationFilter()).maxTimeMS(MAX_MS),
        ]);
      return {
        total,
        onlineNow,
        active24h,
        active7d,
        active30d,
        newToday,
        banned,
        profileCompleted: completed,
        shadowThrottled,
        withLocation,
      };
    });
    res.json(data);
  }),
);

/** Live Location Radar — must be registered before /:id */
router.get(
  '/live-map',
  requirePermission('users.view'),
  asyncHandler(async (req, res) => {
    const windowKey = oneOf(req.query.window, ['online', '24h', '7d', 'all'], '24h');
    const parts = [realLocationFilter()];
    if (windowKey === 'online') parts.push({ isOnline: true, lastSeen: { $gte: daysAgo(1 / 24) } });
    else if (windowKey === '24h') parts.push({ lastSeen: { $gte: daysAgo(1) } });
    else if (windowKey === '7d') parts.push({ lastSeen: { $gte: daysAgo(7) } });

    const rows = await User.find(parts.length > 1 ? { $and: parts } : parts[0])
      .select(`${LIST_FIELDS} distance locationSetupCompletedAt`)
      .sort({ isOnline: -1, lastSeen: -1 })
      .limit(100)
      .lean()
      .maxTimeMS(MAX_MS);

    res.json({
      window: windowKey,
      total: rows.length,
      users: rows
        .map((u) => {
          const location = extractLiveLocation(u);
          if (!location.hasLocation) return null;
          return {
            ...listUser(u),
            location,
          };
        })
        .filter(Boolean),
    });
  }),
);

router.get(
  '/:id',
  requirePermission('users.view'),
  asyncHandler(async (req, res) => {
    const id = toObjectId(req.params.id);
    const user = await User.findById(id).select('-engagementNudges').lean();
    if (!user) throw new HttpError(404, 'User not found');

    const [
      reportsReceived,
      reportsMade,
      recentReports,
      friends,
      matches,
      likesSent,
      likesReceived,
      blockedBy,
      calls,
      recentCalls,
      messagesSent,
      messagesReceived,
      conversations,
      profileViewsReceived,
      profileViewsMade,
      devices,
      tickets,
      referralsMade,
      referredByRef,
      spending,
    ] = await Promise.all([
      Report.countDocuments({ reportedUserId: id }),
      Report.countDocuments({ reporterId: id }),
      Report.find({ $or: [{ reportedUserId: id }, { reporterId: id }] }).sort({ createdAt: -1 }).limit(15).lean(),
      Friendship.countDocuments({ $or: [{ userA: id }, { userB: id }], status: 'friends' }),
      Friendship.countDocuments({ $or: [{ userA: id }, { userB: id }], status: 'mutual_match' }),
      Friendship.countDocuments({ initiatedBy: id, status: 'pending' }),
      Friendship.countDocuments({ $or: [{ userA: id }, { userB: id }], status: 'pending', initiatedBy: { $ne: id } }),
      Friendship.countDocuments({ $or: [{ userA: id }, { userB: id }], status: 'blocked', blockedBy: { $ne: id } }),
      Call.countDocuments({ $or: [{ callerId: id }, { calleeId: id }] }),
      Call.find({ $or: [{ callerId: id }, { calleeId: id }] }).sort({ startedAt: -1 }).limit(15).lean(),
      Message.countDocuments({ senderId: id }).maxTimeMS(MAX_MS),
      Message.countDocuments({ receiverId: id }).maxTimeMS(MAX_MS),
      ConversationState.countDocuments({ userId: id }).maxTimeMS(MAX_MS),
      ProfileView.countDocuments({ targetId: id }).maxTimeMS(MAX_MS),
      ProfileView.countDocuments({ viewerId: id }).maxTimeMS(MAX_MS),
      DeviceToken.find({ userId: id }).sort({ lastUsedAt: -1 }).limit(10).select('-token').lean(),
      SupportTicket.find({ userId: id }).sort({ createdAt: -1 }).limit(10).lean(),
      Referral.countDocuments({ referrerId: id, status: 'rewarded' }),
      user.referredBy ? loadUserRefs(User, [user.referredBy]) : Promise.resolve(new Map()),
      loadUserSpending(id),
    ]);

    const refs = await loadUserRefs(User, [
      ...recentReports.flatMap((r) => [r.reporterId, r.reportedUserId]),
      ...recentCalls.flatMap((c) => [c.callerId, c.calleeId]),
    ]);

    const appInfo = await appInfoForUsers([user]).catch(() => new Map());
    const location = extractLiveLocation(user);
    const quotas = buildQuotas(user);

    await audit(req, 'users.view', { targetType: 'user', targetId: id });

    res.json({
      app: appInfo.get(String(user._id)) || null,
      location,
      spending,
      quotas,
      antiSpam: {
        spamScore: Number(user.spamScore) || 0,
        accountQualityScore: user.accountQualityScore ?? 60,
        shadowThrottled: !!user.shadowThrottled,
        shadowThrottleReasons: Array.isArray(user.shadowThrottleReasons) ? user.shadowThrottleReasons : [],
        spamUpdatedAt: user.spamUpdatedAt || null,
        signals: user.spamSignals || {},
      },
      user: {
        ...listUser(user),
        bio: user.bio || '',
        interests: user.interests || [],
        relationshipGoal: user.relationshipGoal || '',
        height: user.height ?? null,
        distance: user.distance ?? null,
        coverPhoto: user.coverPhoto || '',
        photos: user.photos || [],
        showMe: user.showMe || '',
        isVerified: !!user.isVerified,
        photoVerificationDetail: user.photoVerification || {},
        profileCompletedAt: user.profileCompletedAt || null,
        openStreakDays: user.openStreakDays || 0,
        lastOpenDate: user.lastOpenDate || null,
        spinCycleDay: user.spinCycleDay || 0,
        lastSpinDate: user.lastSpinDate || null,
        discoveryExposureCount: user.discoveryExposureCount || 0,
        discoveryPrefs: user.discoveryPrefs || {},
        explorePrefs: user.explorePrefs || {},
        notificationPrefs: user.notificationPrefs || {},
        activeDeviceId: user.activeDeviceId ? `…${String(user.activeDeviceId).slice(-6)}` : null,
        activeDeviceBoundAt: user.activeDeviceBoundAt || null,
        subscriptionPlanRaw: user.subscriptionPlan || 'free',
        subscriptionExpiresAt: user.subscriptionExpiresAt || null,
        discoverPremiumExpiresAt: user.discoverPremiumExpiresAt || null,
        dailyChatPassExpiresAt: user.dailyChatPassExpiresAt || null,
        chatSessionExpiresAt: user.chatSessionExpiresAt || null,
        tokenPack10PurchaseCount: user.tokenPack10PurchaseCount || 0,
        welcomeTokensGrantedAt: user.welcomeTokensGrantedAt || null,
        photoVerificationTokensGrantedAt: user.photoVerificationTokensGrantedAt || null,
        referralCode: user.referralCode || '',
        referredBy: user.referredBy ? referredByRef.get(String(user.referredBy)) || null : null,
        deletionScheduledAt: user.deletionScheduledAt || null,
        deletionReason: user.deletionReason || '',
        isBanned: user.isBanned === true,
        bannedAt: user.bannedAt || null,
        banReason: user.banReason || '',
        updatedAt: user.updatedAt || null,
      },
      stats: {
        reportsReceived,
        reportsMade,
        friends,
        matches,
        likesSent,
        likesReceived,
        blockedBy,
        calls,
        messagesSent,
        messagesReceived,
        conversations,
        profileViewsReceived,
        profileViewsMade,
        referralsMade,
      },
      reports: recentReports.map((r) => ({
        id: String(r._id),
        reason: r.reason,
        details: r.details || '',
        status: r.status,
        actionTaken: r.actionTaken,
        createdAt: r.createdAt,
        reporter: refs.get(String(r.reporterId)) || null,
        reported: refs.get(String(r.reportedUserId)) || null,
      })),
      calls: recentCalls.map((c) => ({
        id: c.callId,
        type: c.callType,
        status: c.status,
        endReason: c.endReason || '',
        durationSec: c.durationSec || 0,
        startedAt: c.startedAt,
        direction: String(c.callerId) === String(id) ? 'outgoing' : 'incoming',
        other: refs.get(String(String(c.callerId) === String(id) ? c.calleeId : c.callerId)) || null,
      })),
      devices: devices.map((d) => ({
        id: String(d._id),
        platform: d.platform,
        deviceName: d.deviceName || '',
        appVersion: d.appVersion || '',
        active: !!d.active,
        lastUsedAt: d.lastUsedAt,
      })),
      tickets: tickets.map((t) => ({
        id: String(t._id),
        ticketNumber: t.ticketNumber,
        subject: t.subject,
        category: t.category,
        status: t.status,
        createdAt: t.createdAt,
      })),
    });
  }),
);

async function loadTarget(req) {
  const id = toObjectId(req.params.id);
  const user = await User.findById(id)
    .select(
      'email isBanned isDeactivated deletionReason deletionScheduledAt tokenBalance ' +
        'subscriptionPlan subscriptionExpiresAt discoverPremiumExpiresAt dailyChatPassExpiresAt shadowThrottled',
    )
    .lean();
  if (!user) throw new HttpError(404, 'User not found');
  return { id, user };
}

router.post(
  '/:id/ban',
  requirePermission('users.ban'),
  asyncHandler(async (req, res) => {
    const { id, user } = await loadTarget(req);
    const reason = cleanText(req.body?.reason, 300);
    if (!reason) throw new HttpError(400, 'A reason is required');
    if (user.isBanned === true) throw new HttpError(409, 'User is already blocked');
    let mode = 'main_api';
    try {
      await mainApi(`/api/admin/users/${id}/ban`, { method: 'POST', body: { reason } });
    } catch (err) {
      if (err?.code !== 'MAIN_API_DOWN') throw err;
      mode = 'direct';
      await User.updateOne(
        { _id: id },
        {
          $set: {
            isBanned: true,
            bannedAt: new Date(),
            banReason: reason,
            isDeactivated: true,
            deletionReason: 'moderation:banned',
            isOnline: false,
          },
        },
      );
      await revokeAppSessions(id);
    }
    invalidate('overview');
    invalidate('users:summary');
    await audit(req, 'users.ban', { targetType: 'user', targetId: id, details: { reason, email: user.email, mode } });
    res.json({ ok: true, status: 'banned', mode });
  }),
);

router.post(
  '/:id/unban',
  requirePermission('users.ban'),
  asyncHandler(async (req, res) => {
    const { id, user } = await loadTarget(req);
    const reason = cleanText(req.body?.reason, 300);
    if (accountStatus(user) !== 'banned') throw new HttpError(409, 'User is not blocked');
    let mode = 'main_api';
    try {
      await mainApi(`/api/admin/users/${id}/unban`, { method: 'POST', body: {} });
    } catch (err) {
      if (err?.code !== 'MAIN_API_DOWN') throw err;
      mode = 'direct';
      await User.updateOne(
        { _id: id },
        {
          $set: {
            isBanned: false,
            bannedAt: null,
            banReason: null,
            isDeactivated: false,
            deletionReason: null,
          },
        },
      );
    }
    invalidate('overview');
    invalidate('users:summary');
    await audit(req, 'users.unban', { targetType: 'user', targetId: id, details: { reason, email: user.email, mode } });
    res.json({ ok: true, status: 'active', mode });
  }),
);

router.post(
  '/:id/force-logout',
  requirePermission('users.logout'),
  asyncHandler(async (req, res) => {
    const { id, user } = await loadTarget(req);
    await revokeAppSessions(id);
    await audit(req, 'users.force_logout', {
      targetType: 'user',
      targetId: id,
      details: { reason: cleanText(req.body?.reason, 300), email: user.email },
    });
    res.json({ ok: true });
  }),
);

router.post(
  '/:id/tokens',
  requirePermission('users.tokens'),
  asyncHandler(async (req, res) => {
    const { id, user } = await loadTarget(req);
    const amount = Math.trunc(Number(req.body?.amount));
    const reason = cleanText(req.body?.reason, 300);
    if (!Number.isFinite(amount) || amount === 0 || Math.abs(amount) > MAX_TOKEN_ADJUST) {
      throw new HttpError(400, `Amount must be a non-zero whole number up to ±${MAX_TOKEN_ADJUST}`);
    }
    if (!reason) throw new HttpError(400, 'A reason is required');
    const filter = amount < 0 ? { _id: id, tokenBalance: { $gte: -amount } } : { _id: id };
    const updated = await User.findOneAndUpdate(
      filter,
      { $inc: { tokenBalance: amount } },
      { returnDocument: 'after', projection: { tokenBalance: 1 } },
    ).lean();
    if (!updated) throw new HttpError(409, `Balance is only ${user.tokenBalance || 0} tokens`);
    await audit(req, 'users.tokens', {
      targetType: 'user',
      targetId: id,
      details: { amount, reason, before: user.tokenBalance || 0, after: updated.tokenBalance, email: user.email },
    });
    res.json({ ok: true, tokenBalance: updated.tokenBalance });
  }),
);

/** Independent subscription, Discover Plus, and 24h Chat Pass grant/revoke */
router.post(
  '/:id/subscription',
  requirePermission('users.subscription'),
  asyncHandler(async (req, res) => {
    const { id, user } = await loadTarget(req);
    const kind = oneOf(req.body?.kind, ['plan', 'discover_premium', 'chat_pass'], '');
    const reason = cleanText(req.body?.reason, 300);
    if (!kind) throw new HttpError(400, 'kind must be plan, discover_premium, or chat_pass');
    if (!reason) throw new HttpError(400, 'A reason is required');

    const now = Date.now();
    let update = {};
    let summary = {};

    if (kind === 'plan') {
      const plan = oneOf(req.body?.plan, ['free', ...PAID_PLANS], '');
      if (!plan) throw new HttpError(400, 'Invalid plan');
      if (plan === 'free') {
        update = { subscriptionPlan: 'free', subscriptionExpiresAt: null };
        summary = { kind, plan: 'free', expiresAt: null };
      } else {
        const days = Math.trunc(Number(req.body?.days));
        if (!Number.isFinite(days) || days < 1 || days > 365) {
          throw new HttpError(400, 'days must be between 1 and 365');
        }
        const expiresAt = new Date(now + days * DAY_MS);
        update = { subscriptionPlan: plan, subscriptionExpiresAt: expiresAt };
        summary = { kind, plan, days, expiresAt: expiresAt.toISOString() };
      }
    } else if (kind === 'discover_premium') {
      if (req.body?.revoke === true) {
        update = { discoverPremiumExpiresAt: null, discoverPremiumLockedIds: [] };
        summary = { kind, revoked: true };
      } else {
        const days = Math.trunc(Number(req.body?.days) || 7);
        if (!Number.isFinite(days) || days < 1 || days > 365) {
          throw new HttpError(400, 'days must be between 1 and 365');
        }
        const expiresAt = new Date(now + days * DAY_MS);
        update = { discoverPremiumExpiresAt: expiresAt, discoverPremiumLockedIds: [] };
        summary = { kind, days, expiresAt: expiresAt.toISOString() };
      }
    } else if (kind === 'chat_pass') {
      if (req.body?.revoke === true) {
        update = { dailyChatPassExpiresAt: null };
        summary = { kind, revoked: true };
      } else {
        const hours = Math.trunc(Number(req.body?.hours) || 24);
        if (!Number.isFinite(hours) || hours < 1 || hours > 168) {
          throw new HttpError(400, 'hours must be between 1 and 168');
        }
        const expiresAt = new Date(now + hours * 3_600_000);
        update = { dailyChatPassExpiresAt: expiresAt };
        summary = { kind, hours, expiresAt: expiresAt.toISOString() };
      }
    }

    await User.updateOne({ _id: id }, { $set: update });
    invalidate('overview');
    invalidate('money:summary');
    invalidate('subs:summary');
    await audit(req, 'users.subscription', {
      targetType: 'user',
      targetId: id,
      details: { ...summary, reason, email: user.email },
    });
    res.json({ ok: true, ...summary });
  }),
);

/** Independent anti-spam / shadow-throttle controls */
router.post(
  '/:id/spam-control',
  requirePermission('moderation.act'),
  asyncHandler(async (req, res) => {
    const { id, user } = await loadTarget(req);
    const action = oneOf(req.body?.action, ['throttle', 'unthrottle', 'clear_signals'], '');
    const reason = cleanText(req.body?.reason, 300);
    if (!action) throw new HttpError(400, 'action must be throttle, unthrottle, or clear_signals');
    if (!reason) throw new HttpError(400, 'A reason is required');

    const now = new Date();
    if (action === 'throttle') {
      await User.updateOne(
        { _id: id },
        {
          $set: { shadowThrottled: true, spamUpdatedAt: now },
          $addToSet: { shadowThrottleReasons: `admin:${reason.slice(0, 80)}` },
        },
      );
    } else if (action === 'unthrottle') {
      await User.updateOne(
        { _id: id },
        { $set: { shadowThrottled: false, shadowThrottleReasons: [], spamUpdatedAt: now } },
      );
    } else {
      await User.updateOne(
        { _id: id },
        {
          $set: {
            shadowThrottled: false,
            shadowThrottleReasons: [],
            spamScore: 0,
            accountQualityScore: 70,
            spamUpdatedAt: now,
            spamSignals: {
              copiedBioMatches: 0,
              spamBioPattern: false,
              stockImageHits: 0,
              rapidLikeBursts: 0,
              reports24h: 0,
              reports7d: 0,
              duplicatePhotoMatches: 0,
            },
          },
        },
      );
    }

    invalidate('overview');
    invalidate('users:summary');
    await audit(req, `users.spam_${action}`, {
      targetType: 'user',
      targetId: id,
      details: { action, reason, email: user.email },
    });
    res.json({ ok: true, action });
  }),
);

/** Reset daily like (10/24h) and/or daily chat people (3/24h) quotas */
router.post(
  '/:id/reset-quotas',
  requirePermission('users.tokens'),
  asyncHandler(async (req, res) => {
    const { id, user } = await loadTarget(req);
    const target = oneOf(req.body?.target, ['likes', 'chats', 'both'], 'both');
    const reason = cleanText(req.body?.reason, 300) || 'Support quota reset';

    const update = {};
    if (target === 'likes' || target === 'both') {
      update.dailyLikesCount = 0;
      update.dailyLikesWindowStart = null;
      update.likeBurstCount = 0;
      update.likeBurstWindowStart = null;
    }
    if (target === 'chats' || target === 'both') {
      update.dailyChatPersonIds = [];
      update.dailyChatWindowStart = null;
    }

    await User.updateOne({ _id: id }, { $set: update });
    await audit(req, 'users.reset_quotas', {
      targetType: 'user',
      targetId: id,
      details: { target, reason, email: user.email },
    });
    res.json({ ok: true, target });
  }),
);

router.post(
  '/:id/reset-verification',
  requirePermission('users.verification'),
  asyncHandler(async (req, res) => {
    const { id, user } = await loadTarget(req);
    await User.updateOne(
      { _id: id },
      {
        $set: {
          'photoVerification.status': 'none',
          'photoVerification.reviewedAt': new Date(),
          'photoVerification.reviewNote': cleanText(req.body?.reason, 500) || 'Reset by admin',
          'photoVerification.verifiedMainPhoto': '',
          'photoVerification.matchScore': null,
        },
      },
    );
    await audit(req, 'users.reset_verification', { targetType: 'user', targetId: id, details: { email: user.email } });
    res.json({ ok: true });
  }),
);

router.post(
  '/:id/restore',
  requirePermission('users.restore'),
  asyncHandler(async (req, res) => {
    const { id, user } = await loadTarget(req);
    if (accountStatus(user) !== 'deleting') throw new HttpError(409, 'User is not scheduled for deletion');
    await User.updateOne(
      { _id: id },
      { $set: { isDeactivated: false, deletionScheduledAt: null, deletionReason: null, reminderSentAt: null } },
    );
    invalidate('overview');
    await audit(req, 'users.restore', { targetType: 'user', targetId: id, details: { email: user.email } });
    res.json({ ok: true, status: 'active' });
  }),
);

module.exports = router;
module.exports.buildSearchFilter = buildSearchFilter;
