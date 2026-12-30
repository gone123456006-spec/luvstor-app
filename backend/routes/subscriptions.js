const { publicErrorMessage } = require('../utils/publicError');
const express = require('express');
const router = express.Router();
const Razorpay = require('razorpay');
const crypto = require('crypto');
const auth = require('../middleware/auth');
const {
  PLANS,
  listPlansForClient,
  listBillingPeriods,
  getPlanPrice,
  serializeSubscription,
  activateSubscription,
  syncExpiredSubscription,
  getEffectivePlan,
  includesDiscoverPremium,
} = require('../services/subscriptions');
const { recordPaymentTransaction } = require('../services/paymentReceipts');
const { createNotification } = require('../services/notifications');
const {
  DISCOVER_PREMIUM_PRICE_INR,
  DISCOVER_PREMIUM_PRICE_PAISE,
  DISCOVER_PREMIUM_DAYS,
  hasDiscoverPremium,
  activateDiscoverPremium,
} = require('../services/discoverPremium');
const User = require('../models/User');

function razorpayConfigured() {
  return Boolean(
    process.env.RAZORPAY_KEY_ID?.trim() &&
      process.env.RAZORPAY_KEY_SECRET?.trim(),
  );
}

function getRazorpay() {
  if (!razorpayConfigured()) {
    const err = new Error(
      'Payments are not configured. Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET.',
    );
    err.status = 503;
    err.code = 'PAYMENTS_DISABLED';
    throw err;
  }
  return new Razorpay({
    key_id: process.env.RAZORPAY_KEY_ID,
    key_secret: process.env.RAZORPAY_KEY_SECRET,
  });
}

function verifyCheckoutSignature(orderId, paymentId, signature) {
  const expected = crypto
    .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');
  return expected === signature;
}

async function assertPaidSubscriptionOrder(razorpay, orderId, paymentId) {
  const order = await razorpay.orders.fetch(orderId);
  const notes = order?.notes || {};

  if (String(notes.type || '') !== 'subscription') {
    const err = new Error('Not a subscription payment');
    err.status = 400;
    throw err;
  }

  const planId = String(notes.planId || '');
  const periodId = String(notes.periodId || 'monthly');
  const plan = PLANS[planId];
  const priceInfo = getPlanPrice(planId, periodId);

  if (!plan || planId === 'free' || !priceInfo) {
    const err = new Error('Invalid subscription plan on order');
    err.status = 400;
    throw err;
  }

  if (Number(order.amount) !== Number(priceInfo.pricePaise)) {
    const err = new Error('Payment amount does not match plan price');
    err.status = 400;
    err.code = 'AMOUNT_MISMATCH';
    throw err;
  }

  // Confirm the payment itself is captured (not just signatured)
  if (paymentId) {
    const payment = await razorpay.payments.fetch(paymentId);
    const status = String(payment?.status || '');
    if (!['captured', 'authorized'].includes(status)) {
      const err = new Error(`Payment not complete (status: ${status || 'unknown'})`);
      err.status = 400;
      err.code = 'PAYMENT_INCOMPLETE';
      throw err;
    }
    if (String(payment.order_id || '') !== String(orderId)) {
      const err = new Error('Payment does not belong to this order');
      err.status = 400;
      throw err;
    }
    if (Number(payment.amount) !== Number(priceInfo.pricePaise)) {
      const err = new Error('Payment amount does not match plan price');
      err.status = 400;
      err.code = 'AMOUNT_MISMATCH';
      throw err;
    }
  }

  return { order, notes, planId, periodId, plan, priceInfo };
}

async function notifyActivated(io, userId, plan, priceInfo, paymentId, tokensCredited) {
  const tokenMsg =
    tokensCredited > 0
      ? ` ${tokensCredited} tokens added to your wallet.`
      : '';
  await createNotification(io, {
    userId,
    type: 'subscription',
    title: `${plan.name} activated`,
    body: `Your ${plan.name} plan is active for ${priceInfo.periodLabel.toLowerCase()} (${priceInfo.durationDays} days).${tokenMsg}`,
    data: {
      screen: 'subscription',
      planId: plan.id,
      periodId: priceInfo.periodId,
      paymentId: paymentId || '',
      tokensCredited: tokensCredited || 0,
    },
  });
}

// ─────────────────────────────────────────────
// GET /api/subscriptions/plans
// ─────────────────────────────────────────────
router.get('/plans', (req, res) => {
  res.json({
    plans: listPlansForClient(),
    billingPeriods: listBillingPeriods(),
    defaultPeriodId: 'monthly',
    paymentsEnabled: razorpayConfigured(),
  });
});

// ─────────────────────────────────────────────
// GET /api/subscriptions/status
// ─────────────────────────────────────────────
router.get('/status', auth, async (req, res) => {
  try {
    await syncExpiredSubscription(req.userId);
    const user = await User.findById(req.userId).select(
      'subscriptionPlan subscriptionExpiresAt discoverPremiumExpiresAt subscriptionSpinsUsedToday subscriptionSpinsDate spinTokensWonToday spinWindowStartedAt discoverTopSpotUntil discoverTopSpotDate',
    );
    if (!user) return res.status(404).json({ error: 'User not found' });
    res.json({
      ...serializeSubscription(user),
      discoverPremiumActive: hasDiscoverPremium(user),
      discoverPremiumExpiresAt: user.discoverPremiumExpiresAt
        ? new Date(user.discoverPremiumExpiresAt).toISOString()
        : null,
      paymentsEnabled: razorpayConfigured(),
    });
  } catch (err) {
    console.error('subscriptions/status error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ─────────────────────────────────────────────
// POST /api/subscriptions/create-order
// ─────────────────────────────────────────────
router.post('/create-order', auth, async (req, res) => {
  try {
    const razorpay = getRazorpay();
    const planId = String(req.body.planId || '');
    const periodId = String(req.body.periodId || 'monthly');
    const plan = PLANS[planId];
    const priceInfo = getPlanPrice(planId, periodId);

    if (!plan || planId === 'free' || !priceInfo) {
      return res.status(400).json({
        error: 'Invalid subscription plan or period',
        code: 'INVALID_PLAN',
      });
    }

    // Soft check: warn client before charging if this would be a blocked downgrade
    await syncExpiredSubscription(req.userId);
    const user = await User.findById(req.userId).select(
      'subscriptionPlan subscriptionExpiresAt',
    );
    if (!user) return res.status(404).json({ error: 'User not found' });
    const current = getEffectivePlan(user);
    const {
      PLAN_RANK,
      getPlanConfig,
    } = require('../services/subscriptions');
    if (
      current !== 'free' &&
      (PLAN_RANK[planId] || 0) < (PLAN_RANK[current] || 0)
    ) {
      return res.status(409).json({
        error: `You already have ${getPlanConfig(current).name} active. Manage it from Subscriptions.`,
        code: 'DOWNGRADE_BLOCKED',
        currentPlan: current,
      });
    }

    const order = await razorpay.orders.create({
      amount: priceInfo.pricePaise,
      currency: 'INR',
      receipt: `sub_${String(req.userId).slice(-8)}_${planId}_${Date.now()}`.slice(
        0,
        40,
      ),
      notes: {
        userId: String(req.userId),
        planId,
        periodId: priceInfo.periodId,
        durationDays: String(priceInfo.durationDays),
        type: 'subscription',
      },
    });

    res.json({
      success: true,
      orderId: order.id,
      amount: order.amount,
      currency: order.currency,
      keyId: process.env.RAZORPAY_KEY_ID,
      planId,
      planName: plan.name,
      periodId: priceInfo.periodId,
      periodLabel: priceInfo.periodLabel,
      priceInr: priceInfo.priceInr,
      durationDays: priceInfo.durationDays,
    });
  } catch (err) {
    console.error('subscriptions/create-order error:', err);
    res.status(err.status || 500).json({
      error: publicErrorMessage(err, 'Failed to create subscription order'),
      code: (typeof err.code === 'string' && err.code) || 'CREATE_ORDER_FAILED',
    });
  }
});

// ─────────────────────────────────────────────
// POST /api/subscriptions/verify
// Activates the plan from Razorpay order notes (not client body)
// ─────────────────────────────────────────────
router.post('/verify', auth, async (req, res) => {
  try {
    const razorpay = getRazorpay();
    const {
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
    } = req.body;

    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return res.status(400).json({ error: 'Missing payment verification fields' });
    }

    if (
      !verifyCheckoutSignature(
        razorpay_order_id,
        razorpay_payment_id,
        razorpay_signature,
      )
    ) {
      return res.status(400).json({
        error: 'Payment verification failed',
        code: 'INVALID_SIGNATURE',
      });
    }

    const { notes, planId, plan, priceInfo } = await assertPaidSubscriptionOrder(
      razorpay,
      razorpay_order_id,
      razorpay_payment_id,
    );

    const noteUserId = String(notes.userId || '');
    if (noteUserId && noteUserId !== String(req.userId)) {
      return res.status(403).json({ error: 'Payment does not belong to this account' });
    }

    const subscription = await activateSubscription(
      req.userId,
      planId,
      priceInfo.durationDays,
      { paymentId: razorpay_payment_id },
    );

    if (!subscription.alreadyActivated) {
      await recordPaymentTransaction({
        userId: req.userId,
        type: 'subscription',
        title: `${plan.name} — ${priceInfo.periodLabel}`,
        planId,
        periodId: priceInfo.periodId,
        durationDays: priceInfo.durationDays,
        tokensCredited: subscription.tokensCredited || 0,
        amountInr: priceInfo.priceInr,
        amountPaise: priceInfo.pricePaise,
        currency: 'INR',
        razorpayOrderId: razorpay_order_id,
        razorpayPaymentId: razorpay_payment_id,
      });
      await notifyActivated(
        req.app.get('io'),
        req.userId,
        plan,
        priceInfo,
        razorpay_payment_id,
        subscription.tokensCredited,
      );
    }

    res.json({
      success: true,
      verified: true,
      paymentId: razorpay_payment_id,
      orderId: razorpay_order_id,
      periodId: priceInfo.periodId,
      periodLabel: priceInfo.periodLabel,
      durationDays: priceInfo.durationDays,
      ...subscription,
    });
  } catch (err) {
    console.error('subscriptions/verify error:', err);
    res.status(err.status || 500).json({
      error: publicErrorMessage(err, 'Subscription verification failed'),
      code: (typeof err.code === 'string' && err.code) || 'VERIFY_FAILED',
    });
  }
});

/**
 * Recover a paid order if the app closed after Razorpay success but before verify.
 * Looks up payments on the order and activates if any are captured.
 */
router.post('/recover', auth, async (req, res) => {
  try {
    const razorpay = getRazorpay();
    const orderId = String(req.body.orderId || req.body.razorpay_order_id || '');
    if (!orderId) {
      return res.status(400).json({ error: 'orderId is required' });
    }

    const payments = await razorpay.orders.fetchPayments(orderId);
    const items = payments?.items || [];
    const paid = items.find((p) =>
      ['captured', 'authorized'].includes(String(p.status || '')),
    );
    if (!paid) {
      return res.status(404).json({
        error: 'No completed payment found for this order',
        code: 'NO_PAYMENT',
      });
    }

    const { notes, planId, plan, priceInfo } = await assertPaidSubscriptionOrder(
      razorpay,
      orderId,
      paid.id,
    );

    const noteUserId = String(notes.userId || '');
    if (noteUserId && noteUserId !== String(req.userId)) {
      return res.status(403).json({ error: 'Payment does not belong to this account' });
    }

    const subscription = await activateSubscription(
      req.userId,
      planId,
      priceInfo.durationDays,
      { paymentId: paid.id },
    );

    if (!subscription.alreadyActivated) {
      await recordPaymentTransaction({
        userId: req.userId,
        type: 'subscription',
        title: `${plan.name} — ${priceInfo.periodLabel}`,
        planId,
        periodId: priceInfo.periodId,
        durationDays: priceInfo.durationDays,
        tokensCredited: subscription.tokensCredited || 0,
        amountInr: priceInfo.priceInr,
        amountPaise: priceInfo.pricePaise,
        currency: 'INR',
        razorpayOrderId: orderId,
        razorpayPaymentId: paid.id,
      });
      await notifyActivated(
        req.app.get('io'),
        req.userId,
        plan,
        priceInfo,
        paid.id,
        subscription.tokensCredited,
      );
    }

    res.json({
      success: true,
      verified: true,
      recovered: true,
      paymentId: paid.id,
      orderId,
      periodId: priceInfo.periodId,
      periodLabel: priceInfo.periodLabel,
      durationDays: priceInfo.durationDays,
      ...subscription,
    });
  } catch (err) {
    console.error('subscriptions/recover error:', err);
    res.status(err.status || 500).json({
      error: publicErrorMessage(err, 'Could not recover subscription'),
      code: (typeof err.code === 'string' && err.code) || 'RECOVER_FAILED',
    });
  }
});

// ─────────────────────────────────────────────
// Discover Plus (₹49 / Week) — unlocks 50 extra Discover profiles & chat
// ─────────────────────────────────────────────
async function assertPaidDiscoverPremiumOrder(razorpay, orderId, paymentId) {
  const order = await razorpay.orders.fetch(orderId);
  const notes = order?.notes || {};

  if (String(notes.type || '') !== 'discover_premium') {
    const err = new Error('Not a Discover Plus payment');
    err.status = 400;
    throw err;
  }

  if (Number(order.amount) !== Number(DISCOVER_PREMIUM_PRICE_PAISE)) {
    const err = new Error('Payment amount does not match ₹49 plan price');
    err.status = 400;
    err.code = 'AMOUNT_MISMATCH';
    throw err;
  }

  if (paymentId) {
    const payment = await razorpay.payments.fetch(paymentId);
    const status = String(payment?.status || '');
    if (!['captured', 'authorized'].includes(status)) {
      const err = new Error(`Payment not complete (status: ${status || 'unknown'})`);
      err.status = 400;
      err.code = 'PAYMENT_INCOMPLETE';
      throw err;
    }
    if (String(payment.order_id || '') !== String(orderId)) {
      const err = new Error('Payment does not belong to this order');
      err.status = 400;
      throw err;
    }
    if (Number(payment.amount) !== Number(DISCOVER_PREMIUM_PRICE_PAISE)) {
      const err = new Error('Payment amount does not match ₹49 plan price');
      err.status = 400;
      err.code = 'AMOUNT_MISMATCH';
      throw err;
    }
  }

  return { order, notes };
}

router.post('/discover-premium/create-order', auth, async (req, res) => {
  try {
    const razorpay = getRazorpay();
    await syncExpiredSubscription(req.userId);
    const user = await User.findById(req.userId)
      .select('subscriptionPlan subscriptionExpiresAt')
      .lean();
    if (user && includesDiscoverPremium(user)) {
      return res.status(409).json({
        error:
          'All 50 extra Discover profiles are already included in your active subscription.',
        code: 'ALREADY_INCLUDED',
      });
    }
    const targetUserId = String(req.body?.targetUserId || '').trim();
    const order = await razorpay.orders.create({
      amount: DISCOVER_PREMIUM_PRICE_PAISE,
      currency: 'INR',
      receipt: `disc_${String(req.userId).slice(-8)}_${Date.now()}`.slice(0, 40),
      notes: {
        userId: String(req.userId),
        type: 'discover_premium',
        priceInr: String(DISCOVER_PREMIUM_PRICE_INR),
        durationDays: String(DISCOVER_PREMIUM_DAYS),
        ...(targetUserId ? { targetUserId } : {}),
      },
    });

    res.json({
      success: true,
      orderId: order.id,
      amount: order.amount,
      currency: order.currency,
      keyId: process.env.RAZORPAY_KEY_ID,
      planName: 'Discover Plus',
      priceInr: DISCOVER_PREMIUM_PRICE_INR,
      durationDays: DISCOVER_PREMIUM_DAYS,
    });
  } catch (err) {
    console.error('discover-premium/create-order error:', err);
    res.status(err.status || 500).json({
      error: publicErrorMessage(err, 'Failed to create Discover Plus order'),
      code: (typeof err.code === 'string' && err.code) || 'CREATE_ORDER_FAILED',
    });
  }
});

router.post('/discover-premium/verify', auth, async (req, res) => {
  try {
    const razorpay = getRazorpay();
    const {
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
    } = req.body || {};

    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return res.status(400).json({ error: 'Missing payment verification fields' });
    }

    if (
      !verifyCheckoutSignature(
        razorpay_order_id,
        razorpay_payment_id,
        razorpay_signature,
      )
    ) {
      return res.status(400).json({
        error: 'Payment verification failed',
        code: 'INVALID_SIGNATURE',
      });
    }

    const { notes } = await assertPaidDiscoverPremiumOrder(
      razorpay,
      razorpay_order_id,
      razorpay_payment_id,
    );

    const noteUserId = String(notes.userId || '');
    if (noteUserId && noteUserId !== String(req.userId)) {
      return res.status(403).json({ error: 'Payment does not belong to this account' });
    }

    const result = await activateDiscoverPremium(req.userId, {
      paymentId: razorpay_payment_id,
    });

    if (!result.alreadyActivated) {
      await recordPaymentTransaction({
        userId: req.userId,
        type: 'discover_premium',
        title: 'Discover Plus — 7 Days',
        durationDays: DISCOVER_PREMIUM_DAYS,
        amountInr: DISCOVER_PREMIUM_PRICE_INR,
        amountPaise: DISCOVER_PREMIUM_PRICE_PAISE,
        currency: 'INR',
        razorpayOrderId: razorpay_order_id,
        razorpayPaymentId: razorpay_payment_id,
      });
      await createNotification(req.app.get('io'), {
        userId: req.userId,
        type: 'subscription',
        title: 'Discover Plus activated',
        body: 'All 50 additional Discover profiles and chat access are now unlocked for 7 days.',
        data: {
          screen: 'discover',
          paymentId: razorpay_payment_id,
          type: 'discover_premium',
        },
      }).catch(() => {});
    }

    res.json({
      success: true,
      verified: true,
      paymentId: razorpay_payment_id,
      orderId: razorpay_order_id,
      targetUserId: notes.targetUserId || null,
      ...result,
    });
  } catch (err) {
    console.error('discover-premium/verify error:', err);
    res.status(err.status || 500).json({
      error: publicErrorMessage(err, 'Discover Plus verification failed'),
      code: (typeof err.code === 'string' && err.code) || 'VERIFY_FAILED',
    });
  }
});

router.post('/discover-premium/recover', auth, async (req, res) => {
  try {
    const razorpay = getRazorpay();
    const orderId = String(req.body?.orderId || req.body?.razorpay_order_id || '');
    if (!orderId) {
      return res.status(400).json({ error: 'orderId is required' });
    }

    const payments = await razorpay.orders.fetchPayments(orderId);
    const items = payments?.items || [];
    const paid = items.find((p) =>
      ['captured', 'authorized'].includes(String(p.status || '')),
    );
    if (!paid) {
      return res.status(404).json({
        error: 'No completed payment found for this order',
        code: 'NO_PAYMENT',
      });
    }

    const { notes } = await assertPaidDiscoverPremiumOrder(
      razorpay,
      orderId,
      paid.id,
    );

    const noteUserId = String(notes.userId || '');
    if (noteUserId && noteUserId !== String(req.userId)) {
      return res.status(403).json({ error: 'Payment does not belong to this account' });
    }

    const result = await activateDiscoverPremium(req.userId, {
      paymentId: paid.id,
    });

    if (!result.alreadyActivated) {
      await recordPaymentTransaction({
        userId: req.userId,
        type: 'discover_premium',
        title: 'Discover Plus — 7 Days',
        durationDays: DISCOVER_PREMIUM_DAYS,
        amountInr: DISCOVER_PREMIUM_PRICE_INR,
        amountPaise: DISCOVER_PREMIUM_PRICE_PAISE,
        currency: 'INR',
        razorpayOrderId: orderId,
        razorpayPaymentId: paid.id,
      });
    }

    res.json({
      success: true,
      verified: true,
      recovered: true,
      paymentId: paid.id,
      orderId,
      targetUserId: notes.targetUserId || null,
      ...result,
    });
  } catch (err) {
    console.error('discover-premium/recover error:', err);
    res.status(err.status || 500).json({
      error: publicErrorMessage(err, 'Could not recover Discover Plus payment'),
      code: (typeof err.code === 'string' && err.code) || 'RECOVER_FAILED',
    });
  }
});

module.exports = router;
