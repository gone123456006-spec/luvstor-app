/**
 * Per-user and platform-wide ₹ spending analytics + live location helpers.
 * Reads directly from MongoDB `paymenttransactions` so the admin console is
 * completely independent of Razorpay API availability.
 */
const { PaymentTransaction } = require('../models/app');
const { startOfUtcDay } = require('./http');

const DAY = 86_400_000;

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function summarizeUserTransactions(txs = []) {
  const rows = Array.isArray(txs) ? txs : [];
  let totalInr = 0;
  let orderCount = 0;
  let refundedCount = 0;
  let failedCount = 0;
  let gstTotalInr = 0;
  let firstPurchaseAt = null;
  let lastPurchaseAt = null;

  const coins = { amountInr: 0, count: 0, tokensBought: 0 };
  const subscriptions = { amountInr: 0, count: 0, plans: {} };
  const discoverPremium = { amountInr: 0, count: 0 };
  const chatPass = { amountInr: 0, count: 0 };

  const normalized = rows.map((tx) => {
    const amountInr = round2(tx.amountInr || (Number(tx.amountPaise) || 0) / 100);
    const gst = round2(tx.gstTotalInr ?? ((Number(tx.cgstInr) || 0) + (Number(tx.sgstInr) || 0)));
    const status = String(tx.status || 'paid');
    const paidAt = tx.paidAt ? new Date(tx.paidAt).toISOString() : tx.createdAt ? new Date(tx.createdAt).toISOString() : null;

    if (status === 'paid') {
      totalInr += amountInr;
      orderCount += 1;
      gstTotalInr += gst;
      if (paidAt) {
        if (!firstPurchaseAt || paidAt < firstPurchaseAt) firstPurchaseAt = paidAt;
        if (!lastPurchaseAt || paidAt > lastPurchaseAt) lastPurchaseAt = paidAt;
      }
      if (tx.type === 'token_pack') {
        coins.amountInr += amountInr;
        coins.count += 1;
        coins.tokensBought += Number(tx.tokensCredited) || 0;
      } else if (tx.type === 'subscription') {
        subscriptions.amountInr += amountInr;
        subscriptions.count += 1;
        const planKey = String(tx.planId || 'unknown');
        const p = subscriptions.plans[planKey] || (subscriptions.plans[planKey] = { amountInr: 0, count: 0 });
        p.amountInr = round2(p.amountInr + amountInr);
        p.count += 1;
      } else if (tx.type === 'discover_premium') {
        discoverPremium.amountInr += amountInr;
        discoverPremium.count += 1;
      } else if (tx.type === 'chat_pass') {
        chatPass.amountInr += amountInr;
        chatPass.count += 1;
      }
    } else if (status === 'refunded') {
      refundedCount += 1;
    } else if (status === 'failed') {
      failedCount += 1;
    }

    return {
      id: String(tx._id || tx.id || ''),
      invoiceNumber: tx.invoiceNumber || '',
      type: tx.type || 'other',
      title: tx.title || 'Luvstor Purchase',
      planId: tx.planId || null,
      periodId: tx.periodId || null,
      packId: tx.packId || null,
      tokensCredited: Number(tx.tokensCredited) || 0,
      durationDays: Number(tx.durationDays) || 0,
      amountInr,
      taxableAmountInr: round2(tx.taxableAmountInr ?? amountInr - gst),
      gstTotalInr: gst,
      razorpayOrderId: tx.razorpayOrderId || '',
      razorpayPaymentId: tx.razorpayPaymentId || '',
      paymentMethod: tx.paymentMethod || 'UPI / Card (Razorpay)',
      status,
      paidAt,
    };
  });

  coins.amountInr = round2(coins.amountInr);
  subscriptions.amountInr = round2(subscriptions.amountInr);
  discoverPremium.amountInr = round2(discoverPremium.amountInr);
  chatPass.amountInr = round2(chatPass.amountInr);

  return {
    currency: 'INR',
    totalInr: round2(totalInr),
    orderCount,
    refundedCount,
    failedCount,
    gstTotalInr: round2(gstTotalInr),
    firstPurchaseAt,
    lastPurchaseAt,
    coins,
    subscriptions,
    discoverPremium,
    chatPass,
    transactions: normalized,
  };
}

function isRealCoords(coords) {
  if (!Array.isArray(coords) || coords.length !== 2) return false;
  const lng = Number(coords[0]);
  const lat = Number(coords[1]);
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return false;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return false;
  return Math.abs(lat) > 0.0001 || Math.abs(lng) > 0.0001;
}

function extractLiveLocation(user) {
  const coords = user?.location?.coordinates;
  if (!isRealCoords(coords)) {
    return {
      hasLocation: false,
      lat: null,
      lng: null,
      googleMapsUrl: null,
      osmUrl: null,
      osmEmbedUrl: null,
      radiusKm: user?.distance ?? null,
      setupCompletedAt: user?.locationSetupCompletedAt || null,
      lastSeen: user?.lastSeen || null,
      isOnline: Boolean(user?.isOnline),
    };
  }
  const lng = Number(coords[0]);
  const lat = Number(coords[1]);
  const pad = 0.015;
  const west = Math.max(-180, lng - pad).toFixed(5);
  const south = Math.max(-90, lat - pad).toFixed(5);
  const east = Math.min(180, lng + pad).toFixed(5);
  const north = Math.min(90, lat + pad).toFixed(5);
  const latF = lat.toFixed(6);
  const lngF = lng.toFixed(6);

  return {
    hasLocation: true,
    lat: Number(latF),
    lng: Number(lngF),
    googleMapsUrl: `https://www.google.com/maps?q=${latF},${lngF}`,
    osmUrl: `https://www.openstreetmap.org/?mlat=${latF}&mlon=${lngF}#map=15/${latF}/${lngF}`,
    osmEmbedUrl: `https://www.openstreetmap.org/export/embed.html?bbox=${west}%2C${south}%2C${east}%2C${north}&layer=mapnik&marker=${latF}%2C${lngF}`,
    radiusKm: user?.distance ?? null,
    setupCompletedAt: user?.locationSetupCompletedAt || null,
    lastSeen: user?.lastSeen || null,
    isOnline: Boolean(user?.isOnline),
  };
}

async function loadUserSpending(userId) {
  try {
    const txs = await PaymentTransaction.find({ userId })
      .sort({ paidAt: -1 })
      .limit(200)
      .lean();
    return summarizeUserTransactions(txs);
  } catch {
    return summarizeUserTransactions([]);
  }
}

async function loadSpendMapForUsers(userIds) {
  const map = new Map();
  if (!Array.isArray(userIds) || !userIds.length) return map;
  try {
    const rows = await PaymentTransaction.aggregate([
      { $match: { userId: { $in: userIds }, status: 'paid' } },
      {
        $group: {
          _id: '$userId',
          totalInr: { $sum: { $ifNull: ['$amountInr', 0] } },
          coinsInr: {
            $sum: { $cond: [{ $eq: ['$type', 'token_pack'] }, { $ifNull: ['$amountInr', 0] }, 0] },
          },
          subscriptionInr: {
            $sum: {
              $cond: [
                { $in: ['$type', ['subscription', 'discover_premium', 'chat_pass']] },
                { $ifNull: ['$amountInr', 0] },
                0,
              ],
            },
          },
          orderCount: { $sum: 1 },
        },
      },
    ]);
    for (const r of rows) {
      map.set(String(r._id), {
        totalInr: round2(r.totalInr),
        coinsInr: round2(r.coinsInr),
        subscriptionInr: round2(r.subscriptionInr),
        orderCount: r.orderCount,
      });
    }
  } catch {
    /* non-fatal when ledger collection does not exist yet */
  }
  return map;
}

function buildLedgerSeries(txs, days) {
  if (days && days <= 90) {
    const today = startOfUtcDay().getTime();
    const buckets = new Map();
    for (let i = days - 1; i >= 0; i -= 1) {
      buckets.set(new Date(today - i * DAY).toISOString().slice(0, 10), 0);
    }
    for (const tx of txs) {
      const key = new Date(tx.paidAt || tx.createdAt).toISOString().slice(0, 10);
      if (buckets.has(key)) buckets.set(key, buckets.get(key) + (Number(tx.amountInr) || 0));
    }
    return {
      unit: 'day',
      points: [...buckets].map(([date, value]) => ({ date, value: round2(value) })),
    };
  }
  const now = new Date();
  const oldest = txs.length
    ? new Date(txs[txs.length - 1].paidAt || txs[txs.length - 1].createdAt)
    : now;
  const cursor = new Date(Date.UTC(oldest.getUTCFullYear(), oldest.getUTCMonth(), 1));
  if (days) {
    const start = new Date(now.getTime() - (days - 1) * DAY);
    cursor.setTime(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1));
  }
  const buckets = new Map();
  while (cursor <= now && buckets.size < 120) {
    buckets.set(cursor.toISOString().slice(0, 7), 0);
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }
  for (const tx of txs) {
    const key = new Date(tx.paidAt || tx.createdAt).toISOString().slice(0, 7);
    if (buckets.has(key)) buckets.set(key, buckets.get(key) + (Number(tx.amountInr) || 0));
  }
  return {
    unit: 'month',
    points: [...buckets].map(([date, value]) => ({ date, value: round2(value) })),
  };
}

async function loadPlatformLedgerSummary(days) {
  const match = { status: 'paid' };
  if (days) {
    match.paidAt = { $gte: new Date(startOfUtcDay().getTime() - (days - 1) * DAY) };
  }
  const txs = await PaymentTransaction.find(match).sort({ paidAt: -1 }).limit(10_000).lean();
  let total = 0;
  const subscriptions = { amount: 0, count: 0 };
  const tokens = { amount: 0, count: 0 };
  const discoverPremium = { amount: 0, count: 0 };
  const chatPass = { amount: 0, count: 0 };
  const other = { amount: 0, count: 0 };
  const byPlan = {};
  const byPack = {};
  const payers = new Set();

  for (const tx of txs) {
    const amt = Number(tx.amountInr) || 0;
    total += amt;
    if (tx.userId) payers.add(String(tx.userId));
    if (tx.type === 'subscription') {
      subscriptions.amount += amt;
      subscriptions.count += 1;
      const pKey = String(tx.planId || 'unknown');
      const row = byPlan[pKey] || (byPlan[pKey] = { amount: 0, count: 0 });
      row.amount = round2(row.amount + amt);
      row.count += 1;
    } else if (tx.type === 'token_pack') {
      tokens.amount += amt;
      tokens.count += 1;
      const kKey = String(tx.packId || tx.tokensCredited || 'unknown');
      const row = byPack[kKey] || (byPack[kKey] = { amount: 0, count: 0 });
      row.amount = round2(row.amount + amt);
      row.count += 1;
    } else if (tx.type === 'discover_premium') {
      discoverPremium.amount += amt;
      discoverPremium.count += 1;
    } else if (tx.type === 'chat_pass') {
      chatPass.amount += amt;
      chatPass.count += 1;
    } else {
      other.amount += amt;
      other.count += 1;
    }
  }

  return {
    total: round2(total),
    orders: txs.length,
    payers: payers.size,
    averageOrder: txs.length ? round2(total / txs.length) : 0,
    subscriptions: { amount: round2(subscriptions.amount), count: subscriptions.count },
    tokens: { amount: round2(tokens.amount), count: tokens.count },
    discoverPremium: { amount: round2(discoverPremium.amount), count: discoverPremium.count },
    chatPass: { amount: round2(chatPass.amount), count: chatPass.count },
    other: { amount: round2(other.amount), count: other.count },
    byPlan,
    byPack,
    series: buildLedgerSeries(txs, days),
    truncated: txs.length >= 10_000,
  };
}

module.exports = {
  isRealCoords,
  extractLiveLocation,
  summarizeUserTransactions,
  loadUserSpending,
  loadSpendMapForUsers,
  loadPlatformLedgerSummary,
};
