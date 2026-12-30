const test = require('node:test');
const assert = require('node:assert/strict');

process.env.MONGODB_URI ||= 'mongodb://127.0.0.1:1/unused';
process.env.ADMIN_JWT_SECRET ||= 'x'.repeat(48);
process.env.MAIN_API_URL ||= 'http://127.0.0.1:1';
process.env.MAIN_ADMIN_API_KEY ||= 'test-key';

const { summarizeUserTransactions, extractLiveLocation, isRealCoords } = require('../lib/spending');
const { shapeOrder } = require('../lib/razorpay');
const { summarizeOrders } = require('../lib/revenue');
const { can, permissionsFor, PERMISSIONS } = require('../lib/permissions');
const { DEFAULT_RULES, sanitizeRuleConfig } = require('../lib/automations');

test('summarizeUserTransactions breaks down coins, subscriptions, discover plus, chat pass and GST', () => {
  const txs = [
    {
      _id: 't1',
      invoiceNumber: 'LUV-202612-100001',
      type: 'token_pack',
      title: '100 Tokens Pack',
      packId: '100',
      tokensCredited: 100,
      amountInr: 49,
      taxableAmountInr: 41.53,
      gstTotalInr: 7.47,
      status: 'paid',
      paidAt: '2026-12-01T10:00:00.000Z',
    },
    {
      _id: 't2',
      invoiceNumber: 'LUV-202612-100002',
      type: 'subscription',
      title: 'Gold — 1 Month',
      planId: 'gold',
      amountInr: 349,
      taxableAmountInr: 295.76,
      gstTotalInr: 53.24,
      status: 'paid',
      paidAt: '2026-12-05T10:00:00.000Z',
    },
    {
      _id: 't3',
      invoiceNumber: 'LUV-202612-100003',
      type: 'discover_premium',
      title: 'Discover Plus — 7 Days',
      amountInr: 49,
      taxableAmountInr: 41.53,
      gstTotalInr: 7.47,
      status: 'paid',
      paidAt: '2026-12-10T10:00:00.000Z',
    },
    {
      _id: 't4',
      invoiceNumber: 'LUV-202612-100004',
      type: 'chat_pass',
      title: '24-Hour Unlimited Chat Pass',
      amountInr: 10,
      taxableAmountInr: 8.47,
      gstTotalInr: 1.53,
      status: 'paid',
      paidAt: '2026-12-11T10:00:00.000Z',
    },
    {
      _id: 't5',
      type: 'token_pack',
      amountInr: 99,
      status: 'refunded',
      paidAt: '2026-12-12T10:00:00.000Z',
    },
    {
      _id: 't6',
      type: 'subscription',
      amountInr: 499,
      status: 'failed',
      paidAt: '2026-12-13T10:00:00.000Z',
    },
  ];

  const s = summarizeUserTransactions(txs);
  assert.equal(s.totalInr, 457);
  assert.equal(s.orderCount, 4);
  assert.equal(s.refundedCount, 1);
  assert.equal(s.failedCount, 1);
  assert.deepEqual(s.coins, { amountInr: 49, count: 1, tokensBought: 100 });
  assert.equal(s.subscriptions.amountInr, 349);
  assert.equal(s.subscriptions.count, 1);
  assert.deepEqual(s.subscriptions.plans.gold, { amountInr: 349, count: 1 });
  assert.deepEqual(s.discoverPremium, { amountInr: 49, count: 1 });
  assert.deepEqual(s.chatPass, { amountInr: 10, count: 1 });
  assert.equal(s.gstTotalInr, 69.71);
  assert.equal(s.firstPurchaseAt, '2026-12-01T10:00:00.000Z');
  assert.equal(s.lastPurchaseAt, '2026-12-11T10:00:00.000Z');
  assert.equal(s.transactions.length, 6);

  const empty = summarizeUserTransactions([]);
  assert.equal(empty.totalInr, 0);
  assert.equal(empty.orderCount, 0);
  assert.equal(empty.transactions.length, 0);
});

test('extractLiveLocation validates GeoJSON coordinates and builds map URLs', () => {
  assert.equal(isRealCoords([0, 0]), false);
  assert.equal(isRealCoords(null), false);
  assert.equal(isRealCoords([77.209, 28.6139]), true);

  const invalid = extractLiveLocation({ location: { coordinates: [0, 0] }, distance: 25 });
  assert.equal(invalid.hasLocation, false);
  assert.equal(invalid.googleMapsUrl, null);
  assert.equal(invalid.osmEmbedUrl, null);
  assert.equal(invalid.radiusKm, 25);

  const valid = extractLiveLocation({
    location: { coordinates: [77.209, 28.6139] },
    distance: 15,
    isOnline: true,
  });
  assert.equal(valid.hasLocation, true);
  assert.equal(valid.lat, 28.6139);
  assert.equal(valid.lng, 77.209);
  assert.equal(valid.isOnline, true);
  assert.ok(valid.googleMapsUrl.includes('28.613900,77.209000'));
  assert.ok(valid.osmEmbedUrl.startsWith('https://www.openstreetmap.org/export/embed.html?'));
  assert.ok(valid.osmEmbedUrl.includes('marker=28.613900%2C77.209000'));
});

test('razorpay shapeOrder & summarizeOrders handle discover_premium and daily_chat_pass', () => {
  const dp = shapeOrder({
    id: 'order_dp',
    amount_paid: 4900,
    created_at: 1790000000,
    notes: { userId: 'u1', type: 'discover_premium' },
  });
  const cp = shapeOrder({
    id: 'order_cp',
    amount_paid: 1000,
    created_at: 1790000000,
    notes: { userId: 'u2', type: 'daily_chat_pass' },
  });
  assert.equal(dp.kind, 'discover_premium');
  assert.equal(dp.amount, 49);
  assert.equal(cp.kind, 'chat_pass');
  assert.equal(cp.amount, 10);

  const today = new Date().toISOString();
  const s = summarizeOrders(
    [
      { kind: 'subscription', planId: 'gold', amount: 349, userId: 'a', createdAt: today },
      { kind: 'tokens', packId: '10', amount: 4, userId: 'a', createdAt: today },
      { kind: 'discover_premium', amount: 49, userId: 'b', createdAt: today },
      { kind: 'chat_pass', amount: 10, userId: 'c', createdAt: today },
    ],
    7,
  );
  assert.equal(s.total, 412);
  assert.deepEqual(s.discoverPremium, { amount: 49, count: 1 });
  assert.deepEqual(s.chatPass, { amount: 10, count: 1 });
});

test('new permissions enforce least-privilege across roles', () => {
  assert.equal(can('owner', 'users.subscription'), true);
  assert.equal(can('admin', 'users.subscription'), true);
  assert.equal(can('moderator', 'users.subscription'), false);
  assert.equal(can('support', 'users.subscription'), false);
  assert.equal(can('analyst', 'users.subscription'), false);

  assert.equal(can('owner', 'automations.manage'), true);
  assert.equal(can('admin', 'automations.manage'), true);
  assert.equal(can('moderator', 'automations.manage'), false);
  assert.equal(can('moderator', 'automations.view'), true);
  assert.equal(can('analyst', 'automations.view'), true);
  assert.equal(can('support', 'automations.view'), false);

  assert.deepEqual(permissionsFor('owner').sort(), Object.keys(PERMISSIONS).sort());
});

test('automation default rules and config sanitization are bounded', () => {
  assert.equal(DEFAULT_RULES.length, 5);
  const keys = new Set(DEFAULT_RULES.map((r) => r.key));
  assert.equal(keys.size, 5);

  const spamCfg = sanitizeRuleConfig('auto_throttle_spam', { minReports24h: 999, minSpamScore: 5 });
  assert.equal(spamCfg.minReports24h, 20);
  assert.equal(spamCfg.minSpamScore, 30);

  const presCfg = sanitizeRuleConfig('auto_cleanup_stale_presence', { staleOnlineMinutes: 2, stuckCallMinutes: 99999 });
  assert.equal(presCfg.staleOnlineMinutes, 10);
  assert.equal(presCfg.stuckCallMinutes, 1440);
});
