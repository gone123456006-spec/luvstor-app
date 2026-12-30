/**
 * Independent admin automation engine.
 * Runs idempotent safety, revenue hygiene, operations, and retention jobs
 * directly from the admin service with atomic claiming across replicas.
 */
const { AutomationRule, AutomationRun, Campaign } = require('../models/admin');
const { User, Report, Call, Referral } = require('../models/app');
const { mainApi } = require('./mainApi');
const { segmentFilter, audienceQuery } = require('./segments');
const { invalidate } = require('./cache');

const STUCK_CLAIM_MS = 10 * 60_000;
const DAY_MS = 86_400_000;

const DEFAULT_RULES = [
  {
    key: 'auto_expire_entitlements',
    name: 'Auto-expire overdue plans & passes',
    description: 'Cleanly resets expired subscriptions to Free and clears stale Discover Plus locked ID lists.',
    category: 'revenue',
    enabled: true,
    intervalMinutes: 15,
    config: {},
  },
  {
    key: 'auto_throttle_spam',
    name: 'Auto shadow-throttle spam & high-report users',
    description: 'Flags accounts with rapid distinct reports in 24h or spam scores above threshold so paying users see real humans.',
    category: 'safety',
    enabled: true,
    intervalMinutes: 10,
    config: { minReports24h: 3, minSpamScore: 70 },
  },
  {
    key: 'auto_cleanup_stale_presence',
    name: 'Auto-cleanup ghost online users & stuck calls',
    description: 'Marks stale online flags offline and closes calls left stuck in ringing/connecting state.',
    category: 'operations',
    enabled: true,
    intervalMinutes: 15,
    config: { staleOnlineMinutes: 45, stuckCallMinutes: 120 },
  },
  {
    key: 'auto_flag_referral_abuse',
    name: 'Auto-flag referral burst abuse',
    description: 'Shadow-throttles users who generate unusually high rewarded referrals within 24 hours for manual review.',
    category: 'safety',
    enabled: false,
    intervalMinutes: 30,
    config: { maxReferrals24h: 10 },
  },
  {
    key: 'auto_reengage_inactive',
    name: 'Auto re-engage inactive users',
    description: 'Sends a gentle Tinder-style nudge to users inactive for 7+ days (max once per 24h).',
    category: 'retention',
    enabled: false,
    intervalMinutes: 1440,
    config: {
      title: 'New people joined near you',
      body: 'Open Luvstor to see who is active around you right now.',
      deepLink: '/(tabs)',
    },
  },
];

function sanitizeRuleConfig(key, raw = {}) {
  const input = raw && typeof raw === 'object' ? raw : {};
  const clamp = (v, min, max, fallback) => {
    const n = Math.trunc(Number(v));
    if (!Number.isFinite(n)) return fallback;
    return Math.min(Math.max(n, min), max);
  };
  switch (key) {
    case 'auto_throttle_spam':
      return {
        minReports24h: clamp(input.minReports24h, 2, 20, 3),
        minSpamScore: clamp(input.minSpamScore, 30, 100, 70),
      };
    case 'auto_cleanup_stale_presence':
      return {
        staleOnlineMinutes: clamp(input.staleOnlineMinutes, 10, 1440, 45),
        stuckCallMinutes: clamp(input.stuckCallMinutes, 15, 1440, 120),
      };
    case 'auto_flag_referral_abuse':
      return {
        maxReferrals24h: clamp(input.maxReferrals24h, 3, 100, 10),
      };
    case 'auto_reengage_inactive':
      return {
        title: String(input.title || 'New people joined near you').trim().slice(0, 120) || 'New people joined near you',
        body: String(input.body || 'Open Luvstor to see who is active around you right now.').trim().slice(0, 300),
        deepLink: String(input.deepLink || '/(tabs)').trim().slice(0, 120) || '/(tabs)',
      };
    default:
      return {};
  }
}

async function ensureDefaultRules() {
  const now = new Date();
  for (const def of DEFAULT_RULES) {
    await AutomationRule.updateOne(
      { key: def.key },
      {
        $setOnInsert: {
          ...def,
          nextRunAt: def.enabled ? new Date(now.getTime() + def.intervalMinutes * 60_000) : null,
          lastStatus: 'idle',
          lastSummary: 'Not run yet',
          lastAffectedCount: 0,
        },
      },
      { upsert: true },
    );
  }
}

const HANDLERS = {
  async auto_expire_entitlements() {
    const now = new Date();
    const [subRes, discRes, passRes] = await Promise.all([
      User.updateMany(
        { subscriptionPlan: { $nin: [null, 'free'] }, subscriptionExpiresAt: { $lte: now } },
        { $set: { subscriptionPlan: 'free' } },
      ),
      User.updateMany(
        { discoverPremiumExpiresAt: { $ne: null, $lte: now } },
        { $set: { discoverPremiumExpiresAt: null, discoverPremiumLockedIds: [] } },
      ),
      User.updateMany(
        { dailyChatPassExpiresAt: { $ne: null, $lte: now } },
        { $set: { dailyChatPassExpiresAt: null } },
      ),
    ]);
    const subs = subRes.modifiedCount || 0;
    const disc = discRes.modifiedCount || 0;
    const passes = passRes.modifiedCount || 0;
    const total = subs + disc + passes;
    invalidate('overview');
    invalidate('money:summary');
    invalidate('subs:summary');
    return {
      affectedCount: total,
      summary: total
        ? `Expired ${subs} plans, ${disc} Discover Plus, ${passes} Chat Passes.`
        : 'All active plans and passes are valid.',
      details: { expiredPlans: subs, expiredDiscoverPlus: disc, expiredChatPasses: passes },
    };
  },

  async auto_throttle_spam(rule) {
    const cfg = sanitizeRuleConfig(rule.key, rule.config);
    const since24h = new Date(Date.now() - DAY_MS);
    const [reportBursts, highScoreUsers] = await Promise.all([
      Report.aggregate([
        { $match: { createdAt: { $gte: since24h }, status: { $in: ['open', 'reviewed'] } } },
        { $group: { _id: '$reportedUserId', reporters: { $addToSet: '$reporterId' } } },
        { $project: { distinct: { $size: '$reporters' } } },
        { $match: { distinct: { $gte: cfg.minReports24h } } },
        { $limit: 100 },
      ]),
      User.find({
        spamScore: { $gte: cfg.minSpamScore },
        shadowThrottled: { $ne: true },
        isBanned: { $ne: true },
      })
        .select('_id')
        .limit(100)
        .lean(),
    ]);

    const reasonMap = new Map();
    for (const r of reportBursts) {
      if (!r._id) continue;
      const key = String(r._id);
      if (!reasonMap.has(key)) reasonMap.set(key, { id: r._id, reasons: [] });
      reasonMap.get(key).reasons.push(`auto:reports_24h>=${cfg.minReports24h}`);
    }
    for (const u of highScoreUsers) {
      const key = String(u._id);
      if (!reasonMap.has(key)) reasonMap.set(key, { id: u._id, reasons: [] });
      reasonMap.get(key).reasons.push(`auto:spam_score>=${cfg.minSpamScore}`);
    }

    let throttled = 0;
    const now = new Date();
    for (const entry of reasonMap.values()) {
      const res = await User.updateOne(
        { _id: entry.id, shadowThrottled: { $ne: true }, isBanned: { $ne: true } },
        {
          $set: { shadowThrottled: true, spamUpdatedAt: now },
          $addToSet: { shadowThrottleReasons: { $each: entry.reasons } },
        },
      );
      if (res.modifiedCount) throttled += 1;
    }

    if (throttled) invalidate('overview');
    return {
      affectedCount: throttled,
      summary: throttled
        ? `Auto shadow-throttled ${throttled} high-risk account${throttled > 1 ? 's' : ''}.`
        : 'No new high-risk accounts exceeded thresholds.',
      details: {
        reportBurstCandidates: reportBursts.length,
        highScoreCandidates: highScoreUsers.length,
        newlyThrottled: throttled,
        thresholds: cfg,
      },
    };
  },

  async auto_cleanup_stale_presence(rule) {
    const cfg = sanitizeRuleConfig(rule.key, rule.config);
    const now = Date.now();
    const staleBefore = new Date(now - cfg.staleOnlineMinutes * 60_000);
    const callBefore = new Date(now - cfg.stuckCallMinutes * 60_000);

    const [presenceRes, callRes] = await Promise.all([
      User.updateMany(
        { isOnline: true, lastSeen: { $lt: staleBefore } },
        { $set: { isOnline: false } },
      ),
      Call.updateMany(
        { status: { $in: ['ringing', 'connecting', 'connected'] }, startedAt: { $lt: callBefore } },
        { $set: { status: 'ended', endReason: 'admin_auto_cleanup', endedAt: new Date(now) } },
      ),
    ]);

    const offlineCount = presenceRes.modifiedCount || 0;
    const callsClosed = callRes.modifiedCount || 0;
    if (offlineCount || callsClosed) {
      invalidate('overview');
      invalidate('users:summary');
    }
    return {
      affectedCount: offlineCount + callsClosed,
      summary:
        offlineCount || callsClosed
          ? `Set ${offlineCount} stale user${offlineCount === 1 ? '' : 's'} offline and closed ${callsClosed} stuck call${callsClosed === 1 ? '' : 's'}.`
          : 'Presence and active call records are clean.',
      details: { offlineCount, callsClosed, config: cfg },
    };
  },

  async auto_flag_referral_abuse(rule) {
    const cfg = sanitizeRuleConfig(rule.key, rule.config);
    const since24h = new Date(Date.now() - DAY_MS);
    const bursts = await Referral.aggregate([
      { $match: { createdAt: { $gte: since24h }, status: 'rewarded' } },
      { $group: { _id: '$referrerId', n: { $sum: 1 } } },
      { $match: { n: { $gte: cfg.maxReferrals24h } } },
      { $limit: 50 },
    ]);

    let flagged = 0;
    const now = new Date();
    for (const b of bursts) {
      const res = await User.updateOne(
        { _id: b._id, shadowThrottled: { $ne: true } },
        {
          $set: { shadowThrottled: true, spamUpdatedAt: now },
          $addToSet: { shadowThrottleReasons: `auto:referral_burst>=${cfg.maxReferrals24h}` },
        },
      );
      if (res.modifiedCount) flagged += 1;
    }

    return {
      affectedCount: flagged,
      summary: flagged
        ? `Flagged ${flagged} referral burst account${flagged > 1 ? 's' : ''} for review.`
        : 'No referral burst abuse detected.',
      details: { candidates: bursts.length, newlyFlagged: flagged, threshold: cfg.maxReferrals24h },
    };
  },

  async auto_reengage_inactive(rule) {
    const cfg = sanitizeRuleConfig(rule.key, rule.config);
    const filter = segmentFilter('inactive7d');
    const audience = await User.countDocuments(audienceQuery('inactive7d'));
    if (!audience) {
      return {
        affectedCount: 0,
        summary: 'No inactive users in the 7-day re-engagement segment.',
        details: { audience: 0 },
      };
    }

    try {
      await mainApi('/api/notifications/broadcast', {
        method: 'POST',
        body: {
          type: 'system',
          title: cfg.title,
          body: cfg.body,
          deepLink: cfg.deepLink,
          filter,
          data: { source: 'automation', ruleKey: rule.key },
        },
      });
      return {
        affectedCount: audience,
        summary: `Sent re-engagement push to ~${audience} inactive user${audience === 1 ? '' : 's'}.`,
        details: { audience, delivery: 'main_api' },
      };
    } catch (err) {
      // Fall back to queueing a campaign so nothing is lost when main API sleeps
      await Campaign.create({
        title: cfg.title,
        body: cfg.body,
        type: 'system',
        deepLink: cfg.deepLink,
        segment: 'inactive7d',
        sendAt: new Date(Date.now() + 5 * 60_000),
        status: 'scheduled',
        createdBy: rule.updatedBy || rule._id,
        createdByEmail: 'automation',
      });
      return {
        affectedCount: audience,
        summary: `Main API unavailable (${err.message}); queued campaign for ~${audience} inactive users.`,
        details: { audience, delivery: 'queued_campaign' },
      };
    }
  },
};

async function executeRule(rule, { trigger = 'scheduled', triggeredByEmail = 'scheduler' } = {}) {
  const startedAt = new Date();
  const handler = HANDLERS[rule.key];
  let status = 'ok';
  let affectedCount = 0;
  let summary = '';
  let details = {};

  try {
    if (!handler) throw new Error(`No handler registered for automation "${rule.key}"`);
    const result = await handler(rule);
    affectedCount = Number(result?.affectedCount) || 0;
    summary = String(result?.summary || 'Completed');
    details = result?.details || {};
  } catch (err) {
    status = 'error';
    summary = String(err?.message || err).slice(0, 500);
    details = { error: summary };
  }

  const finishedAt = new Date();
  const durationMs = Math.max(0, finishedAt.getTime() - startedAt.getTime());
  const nextRunAt = rule.enabled
    ? new Date(finishedAt.getTime() + Math.max(5, Number(rule.intervalMinutes) || 15) * 60_000)
    : null;

  await AutomationRule.updateOne(
    { _id: rule._id },
    {
      $set: {
        lastRunAt: finishedAt,
        nextRunAt,
        lastStatus: status,
        lastSummary: summary,
        lastAffectedCount: affectedCount,
        claimedAt: null,
      },
    },
  );

  const run = await AutomationRun.create({
    ruleKey: rule.key,
    ruleName: rule.name,
    trigger,
    triggeredByEmail,
    status,
    affectedCount,
    summary,
    details,
    durationMs,
    startedAt,
    finishedAt,
  });

  return run.toObject ? run.toObject() : run;
}

async function runDueAutomations() {
  await ensureDefaultRules();
  const now = new Date();
  const staleClaim = new Date(now.getTime() - STUCK_CLAIM_MS);

  for (let i = 0; i < DEFAULT_RULES.length; i += 1) {
    const claimed = await AutomationRule.findOneAndUpdate(
      {
        enabled: true,
        $and: [
          { $or: [{ nextRunAt: null }, { nextRunAt: { $lte: now } }] },
          { $or: [{ claimedAt: null }, { claimedAt: { $lt: staleClaim } }] },
        ],
      },
      { $set: { claimedAt: now } },
      { sort: { nextRunAt: 1 }, returnDocument: 'after' },
    );
    if (!claimed) break;
    await executeRule(claimed, { trigger: 'scheduled', triggeredByEmail: 'scheduler' });
  }
}

module.exports = {
  DEFAULT_RULES,
  sanitizeRuleConfig,
  ensureDefaultRules,
  executeRule,
  runDueAutomations,
};
