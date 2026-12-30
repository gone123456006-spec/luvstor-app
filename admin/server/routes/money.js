const express = require('express');
const { User, Referral, PaymentTransaction } = require('../models/app');
const { asyncHandler, oneOf, daysAgo, startOfUtcDay, fillDaySeries } = require('../lib/http');
const { cached } = require('../lib/cache');
const razorpay = require('../lib/razorpay');
const { loadUserRefs } = require('../lib/users');
const { summarizeOrders } = require('../lib/revenue');
const { loadPlatformLedgerSummary } = require('../lib/spending');
const { requirePermission } = require('../middleware/auth');

const router = express.Router();
router.use(requirePermission('money.view'));
const MAX_MS = 20_000;

// Keep in sync with backend/services/chatTokens.js (display only)
const WELCOME_PROFILE_TOKENS = 10;
const PHOTO_VERIFICATION_TOKENS = 30;
const GALLERY_POST_TOKENS_PER_IMAGE = 5;

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

async function loadSummary() {
  const now = new Date();
  const [subsByPlan, expiringSoon, economy, referralTokens] = await Promise.all([
    User.aggregate([
      { $match: { subscriptionPlan: { $nin: [null, 'free'] }, subscriptionExpiresAt: { $gt: now } } },
      { $group: { _id: '$subscriptionPlan', n: { $sum: 1 } } },
    ]).option({ maxTimeMS: MAX_MS }),
    User.countDocuments({
      subscriptionPlan: { $nin: [null, 'free'] },
      subscriptionExpiresAt: { $gt: now, $lte: new Date(now.getTime() + 7 * 86_400_000) },
    }).maxTimeMS(MAX_MS),
    User.aggregate([
      {
        $group: {
          _id: null,
          circulating: { $sum: { $ifNull: ['$tokenBalance', 0] } },
          packPurchases: { $sum: { $ifNull: ['$tokenPack10PurchaseCount', 0] } },
          welcomeGrants: { $sum: { $cond: [{ $ifNull: ['$welcomeTokensGrantedAt', false] }, 1, 0] } },
          verificationGrants: { $sum: { $cond: [{ $ifNull: ['$photoVerificationTokensGrantedAt', false] }, 1, 0] } },
          galleryRewardSlots: { $sum: { $ifNull: ['$galleryPostRewardCount', 0] } },
          holders: { $sum: { $cond: [{ $gt: [{ $ifNull: ['$tokenBalance', 0] }, 0] }, 1, 0] } },
        },
      },
    ]).option({ maxTimeMS: MAX_MS }),
    Referral.aggregate([
      { $match: { status: 'rewarded' } },
      { $group: { _id: null, tokens: { $sum: '$tokensAwarded' }, n: { $sum: 1 } } },
    ]).option({ maxTimeMS: MAX_MS }),
  ]);

  const e = economy[0] || {};
  const r = referralTokens[0] || { tokens: 0, n: 0 };
  const granted = {
    welcome: (e.welcomeGrants || 0) * WELCOME_PROFILE_TOKENS,
    photoVerification: (e.verificationGrants || 0) * PHOTO_VERIFICATION_TOKENS,
    galleryPosts: (e.galleryRewardSlots || 0) * GALLERY_POST_TOKENS_PER_IMAGE,
    referrals: r.tokens || 0,
  };
  const plans = Object.fromEntries(subsByPlan.map((x) => [x._id, x.n]));
  return {
    subscriptions: {
      active: Object.values(plans).reduce((a, b) => a + b, 0),
      byPlan: plans,
      expiringIn7Days: expiringSoon,
    },
    tokens: {
      circulating: e.circulating || 0,
      holders: e.holders || 0,
      packPurchases: e.packPurchases || 0,
      freeGranted: granted,
      freeGrantedTotal: Object.values(granted).reduce((a, b) => a + b, 0),
      referralsRewarded: r.n || 0,
    },
  };
}

router.get(
  '/summary',
  asyncHandler(async (_req, res) => {
    res.json(await cached('money:summary', 120_000, loadSummary));
  }),
);

const REVENUE_RANGES = { today: 1, '7': 7, '30': 30, '90': 90, '365': 365, all: null };

router.get(
  '/revenue',
  asyncHandler(async (req, res) => {
    const range = Object.hasOwn(REVENUE_RANGES, String(req.query.range)) ? String(req.query.range) : '30';
    const days = REVENUE_RANGES[range];
    const requestedSource = oneOf(req.query.source, ['auto', 'ledger', 'razorpay'], 'auto');

    if (requestedSource === 'razorpay') {
      if (!razorpay.isConfigured()) return res.json({ configured: false, source: 'razorpay' });
      const { orders, truncated } = await razorpay.paidOrders(days);
      return res.json({ configured: true, source: 'razorpay', range, currency: 'INR', truncated, ...summarizeOrders(orders, days) });
    }

    const ledger = await loadPlatformLedgerSummary(days).catch(() => null);
    if (ledger && (ledger.orders > 0 || requestedSource === 'ledger' || !razorpay.isConfigured())) {
      return res.json({ configured: true, source: 'ledger', range, currency: 'INR', ...ledger });
    }

    if (razorpay.isConfigured()) {
      const { orders, truncated } = await razorpay.paidOrders(days);
      return res.json({ configured: true, source: 'razorpay', range, currency: 'INR', truncated, ...summarizeOrders(orders, days) });
    }

    return res.json({
      configured: true,
      source: 'ledger',
      range,
      currency: 'INR',
      ...(ledger || summarizeOrders([], days)),
    });
  }),
);

/** Top spenders across coins, subscriptions, Discover Plus, and Chat Pass */
router.get(
  '/top-spenders',
  asyncHandler(async (_req, res) => {
    const data = await cached('money:top-spenders', 60_000, async () => {
      const rows = await PaymentTransaction.aggregate([
        { $match: { status: 'paid' } },
        {
          $group: {
            _id: '$userId',
            totalInr: { $sum: { $ifNull: ['$amountInr', 0] } },
            coinsInr: { $sum: { $cond: [{ $eq: ['$type', 'token_pack'] }, { $ifNull: ['$amountInr', 0] }, 0] } },
            subscriptionInr: { $sum: { $cond: [{ $eq: ['$type', 'subscription'] }, { $ifNull: ['$amountInr', 0] }, 0] } },
            discoverPremiumInr: { $sum: { $cond: [{ $eq: ['$type', 'discover_premium'] }, { $ifNull: ['$amountInr', 0] }, 0] } },
            chatPassInr: { $sum: { $cond: [{ $eq: ['$type', 'chat_pass'] }, { $ifNull: ['$amountInr', 0] }, 0] } },
            orderCount: { $sum: 1 },
            lastPaidAt: { $max: '$paidAt' },
          },
        },
        { $sort: { totalInr: -1 } },
        { $limit: 50 },
      ]).option({ maxTimeMS: MAX_MS });
      const refs = await loadUserRefs(User, rows.map((r) => r._id));
      return {
        spenders: rows.map((r) => ({
          user: refs.get(String(r._id)) || { id: String(r._id), name: '(deleted)' },
          totalInr: round2(r.totalInr),
          coinsInr: round2(r.coinsInr),
          subscriptionInr: round2(r.subscriptionInr),
          discoverPremiumInr: round2(r.discoverPremiumInr),
          chatPassInr: round2(r.chatPassInr),
          orderCount: r.orderCount,
          lastPaidAt: r.lastPaidAt || null,
        })),
      };
    }).catch(() => ({ spenders: [] }));
    res.json(data);
  }),
);

/** Payment attempts (success/failure/method) over the last N days. */
router.get(
  '/payment-stats',
  asyncHandler(async (req, res) => {
    if (!razorpay.isConfigured()) return res.json({ configured: false });
    const days = Math.min(Math.max(Number(req.query.days) || 30, 1), 90);
    const payments = await razorpay.recentPayments(days);
    const byDay = new Map();
    const byMethod = {};
    let captured = 0;
    let failed = 0;
    let revenue = 0;
    let refunded = 0;
    for (const p of payments) {
      const day = p.createdAt.slice(0, 10);
      if (p.status === 'captured') {
        captured += 1;
        revenue += p.amount;
        byDay.set(day, (byDay.get(day) || 0) + p.amount);
        byMethod[p.method || 'other'] = (byMethod[p.method || 'other'] || 0) + p.amount;
      } else if (p.status === 'failed') {
        failed += 1;
      } else if (p.status === 'refunded') {
        refunded += 1;
      }
    }
    const series = fillDaySeries(
      [...byDay.entries()].map(([k, v]) => ({ _id: k, count: v })),
      days,
    );
    res.json({
      configured: true,
      days,
      currency: 'INR',
      revenue,
      captured,
      failed,
      refunded,
      successRate: captured + failed ? captured / (captured + failed) : null,
      byMethod,
      series,
      truncated: payments.length >= 3000,
    });
  }),
);

router.get(
  '/payments',
  asyncHandler(async (req, res) => {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = 50;
    const status = oneOf(req.query.status, ['captured', 'paid', 'failed', 'refunded', 'authorized', 'created'], '');
    const days = Math.min(Math.max(Number(req.query.days) || 30, 1), 90);
    const requestedSource = oneOf(req.query.source, ['auto', 'ledger', 'razorpay'], 'auto');

    if (requestedSource !== 'razorpay') {
      const ledgerFilter = {};
      if (status === 'captured' || status === 'paid') ledgerFilter.status = 'paid';
      else if (status === 'failed' || status === 'refunded') ledgerFilter.status = status;
      const total = await PaymentTransaction.countDocuments(ledgerFilter).catch(() => 0);
      if (total > 0 || requestedSource === 'ledger' || !razorpay.isConfigured()) {
        const rows = await PaymentTransaction.find(ledgerFilter)
          .sort({ paidAt: -1 })
          .skip((page - 1) * limit)
          .limit(limit)
          .lean()
          .catch(() => []);
        const refs = await loadUserRefs(User, rows.map((r) => r.userId));
        return res.json({
          configured: true,
          source: 'ledger',
          page,
          hasMore: page * limit < total,
          payments: rows.map((tx) => ({
            id: tx.razorpayPaymentId || tx.invoiceNumber || String(tx._id),
            invoiceNumber: tx.invoiceNumber || '',
            orderId: tx.razorpayOrderId || '',
            amount: round2(tx.amountInr || 0),
            status: tx.status === 'paid' ? 'captured' : tx.status,
            method: tx.paymentMethod || 'UPI / Card (Razorpay)',
            email: tx.customerEmail || '',
            description: tx.title || tx.type,
            type: tx.type,
            createdAt: tx.paidAt || tx.createdAt,
            user: refs.get(String(tx.userId)) || null,
          })),
        });
      }
    }

    if (!razorpay.isConfigured()) return res.json({ configured: false, source: 'razorpay', payments: [] });
    let payments;
    if (status) {
      const all = await razorpay.recentPayments(days);
      const normStatus = status === 'paid' ? 'captured' : status;
      const filtered = all.filter((p) => p.status === normStatus);
      payments = filtered.slice((page - 1) * limit, page * limit);
      return res.json({ configured: true, source: 'razorpay', payments, page, hasMore: filtered.length > page * limit });
    }
    const from = new Date(startOfUtcDay().getTime() - (days - 1) * 86_400_000);
    payments = await razorpay.listPayments({ from, count: limit, skip: (page - 1) * limit });
    return res.json({ configured: true, source: 'razorpay', payments, page, hasMore: payments.length === limit });
  }),
);

router.get(
  '/referrals',
  asyncHandler(async (_req, res) => {
    const data = await cached('money:referrals', 5 * 60_000, async () => {
      const [leaders, daily, bursts, revoked] = await Promise.all([
        Referral.aggregate([
          { $match: { status: 'rewarded' } },
          { $group: { _id: '$referrerId', n: { $sum: 1 }, tokens: { $sum: '$tokensAwarded' }, last: { $max: '$createdAt' } } },
          { $sort: { n: -1 } },
          { $limit: 25 },
        ]).option({ maxTimeMS: MAX_MS }),
        Referral.aggregate([
          { $match: { createdAt: { $gte: new Date(startOfUtcDay().getTime() - 29 * 86_400_000) } } },
          { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }, count: { $sum: 1 } } },
        ]).option({ maxTimeMS: MAX_MS }),
        Referral.aggregate([
          { $match: { createdAt: { $gte: daysAgo(1) } } },
          { $group: { _id: '$referrerId', n: { $sum: 1 } } },
          { $match: { n: { $gte: 10 } } },
          { $sort: { n: -1 } },
          { $limit: 25 },
        ]).option({ maxTimeMS: MAX_MS }),
        Referral.countDocuments({ status: 'revoked' }),
      ]);
      const refs = await loadUserRefs(User, [...leaders.map((l) => l._id), ...bursts.map((b) => b._id)]);
      const ref = (id) => refs.get(String(id)) || { id: String(id), name: '(deleted)' };
      return {
        leaders: leaders.map((l) => ({ user: ref(l._id), referrals: l.n, tokens: l.tokens, lastAt: l.last })),
        series: fillDaySeries(daily, 30),
        suspicious: bursts.map((b) => ({ user: ref(b._id), referrals24h: b.n })),
        revoked,
      };
    });
    res.json(data);
  }),
);

module.exports = router;
