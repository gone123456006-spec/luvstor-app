const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const auth = require('../middleware/auth');
const User = require('../models/User');
const {
  serializeAccess,
  DAILY_CHAT_PASS_PRICE_INR,
  DAILY_CHAT_PASS_PRICE_PAISE,
  DAILY_CHAT_PASS_HOURS,
  hasActiveDailyChatPass,
  activateDailyChatPass,
} = require('../services/chatTokens');
const { hasUnlimitedChat } = require('../services/subscriptions');
const { createNotification } = require('../services/notifications');
const {
  TOKEN_PACKS,
  PACK_10_ID,
  getPackPriceInr,
  serializePacksForUser,
} = require('../services/tokenPacks');
const { resolvePaidPackFromOrder } = require('../utils/paidPackFromOrder');
const { getRazorpay, paymentUnavailable } = require('../utils/razorpayClient');
const {
  applyTokenBonus,
  getTokenBonusPercent,
} = require('../services/subscriptions');
const mongoose = require('mongoose');
const PaymentTransaction = require('../models/PaymentTransaction');
const {
  recordPaymentTransaction,
  serializeReceipt,
} = require('../services/paymentReceipts');

// GET /api/payment/packs — personalized prices (pack 10 ladder)
router.get('/packs', auth, async (req, res) => {
  try {
    const user = await User.findById(req.userId).select('tokenPack10PurchaseCount');
    if (!user) return res.status(404).json({ error: 'User not found' });
    res.json({
      packs: serializePacksForUser(user),
      tokenPack10PurchaseCount: user.tokenPack10PurchaseCount || 0,
    });
  } catch (err) {
    console.error('Payment packs error:', err);
    res.status(500).json({ error: 'Failed to load packs' });
  }
});

// POST /api/payment/create-order
router.post('/create-order', auth, async (req, res) => {
  try {
    const razorpay = getRazorpay();
    const { packId } = req.body;
    const pack = TOKEN_PACKS[packId];
    if (!pack) {
      return res.status(400).json({ error: 'Invalid token pack' });
    }

    const user = await User.findById(req.userId).select('tokenPack10PurchaseCount');
    if (!user) return res.status(404).json({ error: 'User not found' });

    const priceInr = getPackPriceInr(packId, user);
    if (priceInr == null || priceInr < 1) {
      return res.status(400).json({ error: 'Invalid pack price' });
    }

    const options = {
      amount: priceInr * 100,
      currency: 'INR',
      receipt: `token_${req.userId}_${Date.now()}`.slice(0, 40),
      notes: {
        userId: String(req.userId),
        packId: String(packId),
        tokens: String(pack.tokens),
        priceInr: String(priceInr),
        pack10Count: String(user.tokenPack10PurchaseCount || 0),
      },
    };

    const order = await razorpay.orders.create(options);

    res.json({
      success: true,
      orderId: order.id,
      amount: order.amount,
      currency: order.currency,
      keyId: process.env.RAZORPAY_KEY_ID,
      packId,
      tokens: pack.tokens,
      priceInr,
      listPriceInr: pack.listPriceInr,
    });
  } catch (err) {
    if (paymentUnavailable(res, err)) return;
    console.error('Payment create-order error:', err);
    res.status(500).json({ error: 'Failed to create payment order' });
  }
});

// POST /api/payment/verify
router.post('/verify', auth, async (req, res) => {
  try {
    if (!process.env.RAZORPAY_KEY_SECRET) {
      return res.status(503).json({
        error:
          'Razorpay is not configured. Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in backend/.env',
        code: 'RAZORPAY_NOT_CONFIGURED',
      });
    }

    const razorpay = getRazorpay();
    const {
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
      packId: clientPackId,
    } = req.body;

    const generatedSignature = crypto
      .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
      .update(`${razorpay_order_id}|${razorpay_payment_id}`)
      .digest('hex');

    if (generatedSignature !== razorpay_signature) {
      return res.status(400).json({
        error: 'Payment verification failed',
        code: 'INVALID_SIGNATURE',
      });
    }

    const existingUser = await User.findById(req.userId).select(
      'tokenBalance tokenPack10PurchaseCount lastTokenPaymentId chatSessionStartedAt chatSessionExpiresAt subscriptionPlan subscriptionExpiresAt',
    );
    if (!existingUser) {
      return res.status(404).json({ error: 'User not found' });
    }

    // Idempotency: same payment must not credit twice
    if (
      existingUser.lastTokenPaymentId &&
      existingUser.lastTokenPaymentId === razorpay_payment_id
    ) {
      return res.json({
        success: true,
        verified: true,
        credited: 0,
        alreadyCredited: true,
        tokenBalance: existingUser.tokenBalance ?? 0,
        paymentId: razorpay_payment_id,
        orderId: razorpay_order_id,
        packs: serializePacksForUser(existingUser),
        ...serializeAccess(existingUser),
      });
    }

    // Authoritative pack/amount come from the Razorpay order notes set at create-order.
    // Never credit from client-supplied packId (cheap-pay / large-credit attack).
    let order;
    try {
      order = await razorpay.orders.fetch(razorpay_order_id);
    } catch (e) {
      console.warn('order fetch failed', e?.message || e);
      return res.status(400).json({ error: 'Could not verify order' });
    }

    if (String(order.notes?.userId || '') !== String(req.userId)) {
      return res.status(403).json({ error: 'Order does not belong to this user' });
    }

    const resolved = resolvePaidPackFromOrder({
      order,
      clientPackId,
      TOKEN_PACKS,
      getPackPriceInr,
      user: existingUser,
    });
    if (!resolved.ok) {
      return res.status(resolved.status).json({
        error: resolved.error,
        ...(resolved.code ? { code: resolved.code } : {}),
      });
    }

    const { packId, credited: baseTokens } = resolved;
    // Gold / Platinum / Black get +10% / +25% / +40% only while the plan is live.
    // Free, Explore Plus, and expired plans get the pack size with no extra.
    const bonus = applyTokenBonus(baseTokens, existingUser);
    const credited = bonus.totalTokens;
    const inc = { tokenBalance: credited };
    if (String(packId) === PACK_10_ID) {
      inc.tokenPack10PurchaseCount = 1;
    }

    const user = await User.findOneAndUpdate(
      {
        _id: req.userId,
        $or: [
          { lastTokenPaymentId: null },
          { lastTokenPaymentId: { $ne: razorpay_payment_id } },
          { lastTokenPaymentId: { $exists: false } },
        ],
      },
      {
        $inc: inc,
        $set: { lastTokenPaymentId: razorpay_payment_id },
      },
      {
        returnDocument: 'after',
        select:
          'tokenBalance tokenPack10PurchaseCount lastSpinDate chatSessionStartedAt chatSessionExpiresAt subscriptionPlan subscriptionExpiresAt',
      },
    );

    if (!user) {
      const again = await User.findById(req.userId).select(
        'tokenBalance tokenPack10PurchaseCount chatSessionStartedAt chatSessionExpiresAt subscriptionPlan subscriptionExpiresAt',
      );
      return res.json({
        success: true,
        verified: true,
        credited: 0,
        alreadyCredited: true,
        tokenBalance: again?.tokenBalance ?? 0,
        paymentId: razorpay_payment_id,
        orderId: razorpay_order_id,
        packs: serializePacksForUser(again),
        ...serializeAccess(again),
      });
    }

    const io = req.app.get('io');
    const paidAmountPaise =
      Number(order.amount) ||
      Math.round((getPackPriceInr(packId, existingUser) || 0) * 100);
    await recordPaymentTransaction({
      userId: req.userId,
      type: 'token_pack',
      title: `${credited.toLocaleString()} Tokens Pack`,
      packId: String(packId),
      tokensCredited: credited,
      amountInr: paidAmountPaise / 100,
      amountPaise: paidAmountPaise,
      currency: order.currency || 'INR',
      razorpayOrderId: razorpay_order_id,
      razorpayPaymentId: razorpay_payment_id,
    });
    const bonusNote =
      bonus.bonusTokens > 0
        ? ` Includes +${bonus.bonusTokens} subscriber bonus.`
        : '';
    await createNotification(io, {
      userId: req.userId,
      type: 'token_purchase',
      title: 'Purchase successful',
      body: `${credited} tokens added to your wallet.${bonusNote}`,
      data: {
        screen: 'token',
        credited,
        baseTokens: bonus.baseTokens,
        bonusTokens: bonus.bonusTokens,
        packId,
        paymentId: razorpay_payment_id,
      },
    });

    res.json({
      success: true,
      verified: true,
      credited,
      baseTokens: bonus.baseTokens,
      bonusTokens: bonus.bonusTokens,
      tokenBonusPercent: getTokenBonusPercent(existingUser),
      tokenBalance: user.tokenBalance ?? 0,
      paymentId: razorpay_payment_id,
      orderId: razorpay_order_id,
      packs: serializePacksForUser(user),
      tokenPack10PurchaseCount: user.tokenPack10PurchaseCount || 0,
      ...serializeAccess(user),
    });
  } catch (err) {
    if (paymentUnavailable(res, err)) return;
    console.error('Payment verify error:', err);
    res.status(500).json({ error: 'Payment verification failed' });
  }
});

// ─────────────────────────────────────────────
// ₹10 24-Hour Unlimited Chat Pass
// ─────────────────────────────────────────────
async function assertPaidChatPassOrder(razorpay, orderId, paymentId) {
  const order = await razorpay.orders.fetch(orderId);
  const notes = order?.notes || {};
  if (String(notes.type || '') !== 'daily_chat_pass') {
    const err = new Error('Not a 24h chat pass payment');
    err.status = 400;
    throw err;
  }
  if (Number(order.amount) !== Number(DAILY_CHAT_PASS_PRICE_PAISE)) {
    const err = new Error('Payment amount does not match ₹10 chat pass price');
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
    if (Number(payment.amount) !== Number(DAILY_CHAT_PASS_PRICE_PAISE)) {
      const err = new Error('Payment amount does not match ₹10 chat pass price');
      err.status = 400;
      err.code = 'AMOUNT_MISMATCH';
      throw err;
    }
  }
  return { order, notes };
}

// POST /api/payment/chat-pass/create-order
router.post('/chat-pass/create-order', auth, async (req, res) => {
  try {
    const razorpay = getRazorpay();
    const user = await User.findById(req.userId)
      .select('subscriptionPlan subscriptionExpiresAt dailyChatPassExpiresAt')
      .lean();
    if (!user) return res.status(404).json({ error: 'User not found' });

    if (hasUnlimitedChat(user) || hasActiveDailyChatPass(user)) {
      return res.status(409).json({
        error: 'Unlimited chat is already active on your account.',
        code: 'ALREADY_ACTIVE',
      });
    }

    const order = await razorpay.orders.create({
      amount: DAILY_CHAT_PASS_PRICE_PAISE,
      currency: 'INR',
      receipt: `pass_${String(req.userId).slice(-8)}_${Date.now()}`.slice(0, 40),
      notes: {
        userId: String(req.userId),
        type: 'daily_chat_pass',
        priceInr: String(DAILY_CHAT_PASS_PRICE_INR),
        durationHours: String(DAILY_CHAT_PASS_HOURS),
      },
    });

    res.json({
      success: true,
      orderId: order.id,
      amount: order.amount,
      currency: order.currency,
      keyId: process.env.RAZORPAY_KEY_ID,
      planName: '24-Hour Unlimited Chat Pass',
      priceInr: DAILY_CHAT_PASS_PRICE_INR,
      durationHours: DAILY_CHAT_PASS_HOURS,
    });
  } catch (err) {
    if (paymentUnavailable(res, err)) return;
    console.error('chat-pass/create-order error:', err);
    res.status(err.status || 500).json({ error: 'Failed to create chat pass order' });
  }
});

// POST /api/payment/chat-pass/verify
router.post('/chat-pass/verify', auth, async (req, res) => {
  try {
    if (!process.env.RAZORPAY_KEY_SECRET) {
      return res.status(503).json({
        error:
          'Razorpay is not configured. Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in backend/.env',
        code: 'RAZORPAY_NOT_CONFIGURED',
      });
    }
    const razorpay = getRazorpay();
    const {
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
    } = req.body || {};

    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return res.status(400).json({ error: 'Missing payment verification fields' });
    }

    const expected = crypto
      .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
      .update(`${razorpay_order_id}|${razorpay_payment_id}`)
      .digest('hex');

    if (expected !== razorpay_signature) {
      return res.status(400).json({
        error: 'Payment verification failed',
        code: 'INVALID_SIGNATURE',
      });
    }

    const { notes } = await assertPaidChatPassOrder(
      razorpay,
      razorpay_order_id,
      razorpay_payment_id,
    );
    if (String(notes.userId || '') !== String(req.userId)) {
      return res.status(403).json({ error: 'Payment does not belong to this account' });
    }

    const result = await activateDailyChatPass(req.userId, {
      paymentId: razorpay_payment_id,
    });

    if (!result.alreadyActivated) {
      await recordPaymentTransaction({
        userId: req.userId,
        type: 'chat_pass',
        title: '24-Hour Unlimited Chat Pass',
        durationDays: 1,
        amountInr: DAILY_CHAT_PASS_PRICE_INR,
        amountPaise: DAILY_CHAT_PASS_PRICE_PAISE,
        currency: 'INR',
        razorpayOrderId: razorpay_order_id,
        razorpayPaymentId: razorpay_payment_id,
      });
      await createNotification(req.app.get('io'), {
        userId: req.userId,
        type: 'subscription',
        title: '24-Hour Chat Pass activated',
        body: 'You can now chat with unlimited people for the next 24 hours.',
        data: {
          screen: 'chat',
          paymentId: razorpay_payment_id,
          type: 'chat_pass',
        },
      }).catch(() => {});
    }

    res.json({
      success: true,
      verified: true,
      paymentId: razorpay_payment_id,
      orderId: razorpay_order_id,
      ...result,
    });
  } catch (err) {
    if (paymentUnavailable(res, err)) return;
    console.error('chat-pass/verify error:', err);
    res.status(err.status || 500).json({ error: err.message || 'Chat pass verification failed' });
  }
});

// POST /api/payment/chat-pass/recover
router.post('/chat-pass/recover', auth, async (req, res) => {
  try {
    const razorpay = getRazorpay();
    const orderId = String(req.body?.orderId || req.body?.razorpay_order_id || '');
    if (!orderId) return res.status(400).json({ error: 'orderId is required' });

    const payments = await razorpay.orders.fetchPayments(orderId);
    const paid = (payments?.items || []).find((p) =>
      ['captured', 'authorized'].includes(String(p.status || '')),
    );
    if (!paid) {
      return res.status(404).json({
        error: 'No completed payment found for this order',
        code: 'NO_PAYMENT',
      });
    }

    const { notes } = await assertPaidChatPassOrder(razorpay, orderId, paid.id);
    if (String(notes.userId || '') !== String(req.userId)) {
      return res.status(403).json({ error: 'Payment does not belong to this account' });
    }

    const result = await activateDailyChatPass(req.userId, { paymentId: paid.id });
    if (!result.alreadyActivated) {
      await recordPaymentTransaction({
        userId: req.userId,
        type: 'chat_pass',
        title: '24-Hour Unlimited Chat Pass',
        durationDays: 1,
        amountInr: DAILY_CHAT_PASS_PRICE_INR,
        amountPaise: DAILY_CHAT_PASS_PRICE_PAISE,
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
      ...result,
    });
  } catch (err) {
    if (paymentUnavailable(res, err)) return;
    console.error('chat-pass/recover error:', err);
    res.status(err.status || 500).json({ error: err.message || 'Could not recover chat pass' });
  }
});

// GET /api/payment/history — authenticated user's verified billing history
router.get('/history', auth, async (req, res) => {
  try {
    const rows = await PaymentTransaction.find({ userId: req.userId })
      .sort({ paidAt: -1 })
      .limit(50)
      .lean();
    res.json({
      transactions: rows.map(serializeReceipt),
    });
  } catch (err) {
    console.error('Payment history error:', err);
    res.status(500).json({ error: 'Failed to load billing history' });
  }
});

// GET /api/payment/receipt/:id — single GST-ready receipt (owner only)
router.get('/receipt/:id', auth, async (req, res) => {
  try {
    const id = String(req.params.id || '').trim();
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(404).json({ error: 'Receipt not found' });
    }
    const tx = await PaymentTransaction.findOne({
      _id: id,
      userId: req.userId,
    }).lean();
    if (!tx) {
      return res.status(404).json({ error: 'Receipt not found' });
    }
    res.json({ receipt: serializeReceipt(tx) });
  } catch (err) {
    console.error('Payment receipt error:', err);
    res.status(500).json({ error: 'Failed to load receipt' });
  }
});

router.get('/razorpay-key', (req, res) => {
  const keyId = process.env.RAZORPAY_KEY_ID || null;
  if (!keyId) {
    return res.status(503).json({
      error: 'Razorpay is not configured',
      code: 'RAZORPAY_NOT_CONFIGURED',
    });
  }
  res.json({ keyId });
});

module.exports = router;
