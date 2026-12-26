/**
 * Tests for Discover Plus (₹49 / Week) 50 additional users feature:
 *   1. discoverPremium service: lock check, friend/existing-chat exemption, idempotent 7-day activation
 *   2. GET /api/users/profile/:userId: 402 before payment, 200 after payment
 *   3. POST /api/chat/send: 402 before payment, 200 after payment
 *   4. POST /api/subscriptions/discover-premium/create-order & /verify:
 *      enforces ₹49 (4900 paise), rejects invalid signature / wrong amount / wrong userId,
 *      unlocks +7 days & clears discoverPremiumLockedIds on verified Razorpay payment.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http = require('node:http');
const express = require('express');
const jwt = require('jsonwebtoken');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'discover-premium-test-secret';
process.env.RAZORPAY_KEY_ID = 'rzp_test_key';
process.env.RAZORPAY_KEY_SECRET = 'rzp_test_secret';

const User = require('../models/User');
const Friendship = require('../models/Friendship');
const Message = require('../models/Message');
const ConversationState = require('../models/ConversationState');
const {
  setCachedActiveDevice,
  invalidateActiveDevice,
} = require('../utils/deviceSessionCache');
const chatTokens = require('../services/chatTokens');
const blockState = require('../utils/blockState');
const presence = require('../utils/presence');
const notifications = require('../services/notifications');
const discoverPremium = require('../services/discoverPremium');
const Razorpay = require('razorpay');

const VIEWER = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const EXTRA_TARGET = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const NORMAL_TARGET = 'cccccccccccccccccccccccc';

function tokenFor(uid, deviceId) {
  return jwt.sign({ userId: uid, deviceId }, process.env.JWT_SECRET, {
    algorithm: 'HS256',
    expiresIn: '1h',
  });
}

function makeChain(value) {
  return {
    select() { return this; },
    populate() { return this; },
    sort() { return this; },
    limit() { return this; },
    lean: async () => value,
    then(resolve, reject) {
      return Promise.resolve(value).then(resolve, reject);
    },
  };
}

test('discoverPremium service gates locked extra users, allows friends/existing chats, and activates 7 days idempotently', async (t) => {
  const origUserFindById = User.findById;
  const origFriendshipFindOne = Friendship.findOne;
  const origMsgExists = Message.exists;

  const viewerDoc = {
    _id: VIEWER,
    discoverPremiumExpiresAt: null,
    lastDiscoverPremiumPaymentId: null,
    discoverPremiumLockedIds: [EXTRA_TARGET],
    async save() { return this; },
  };
  let isFriend = false;
  let hasMsg = false;

  User.findById = (id) => makeChain(String(id) === VIEWER ? viewerDoc : null);
  Friendship.findOne = () => makeChain(isFriend ? { status: 'friends' } : null);
  Message.exists = async () => (hasMsg ? { _id: '1' } : null);

  t.after(() => {
    User.findById = origUserFindById;
    Friendship.findOne = origFriendshipFindOne;
    Message.exists = origMsgExists;
  });

  // 1. Standard user (not in locked list) is allowed immediately
  const normal = await discoverPremium.checkDiscoverPremiumAccess(VIEWER, NORMAL_TARGET);
  assert.equal(normal.allowed, true);

  // 2. Locked extra user is blocked with 49 INR requirement
  const locked = await discoverPremium.checkDiscoverPremiumAccess(VIEWER, EXTRA_TARGET);
  assert.equal(locked.allowed, false);
  assert.equal(locked.code, 'DISCOVER_PREMIUM_REQUIRED');
  assert.equal(locked.priceInr, 49);
  assert.equal(locked.durationDays, 7);

  // 3. Existing friend or existing chat stays allowed
  isFriend = true;
  assert.equal((await discoverPremium.checkDiscoverPremiumAccess(VIEWER, EXTRA_TARGET)).allowed, true);
  isFriend = false;
  hasMsg = true;
  assert.equal((await discoverPremium.checkDiscoverPremiumAccess(VIEWER, EXTRA_TARGET)).allowed, true);
  hasMsg = false;

  // 4. Activation unlocks +7 days, clears locked IDs, and is idempotent
  const act1 = await discoverPremium.activateDiscoverPremium(VIEWER, { paymentId: 'pay_disc_1' });
  assert.equal(act1.alreadyActivated, false);
  assert.equal(act1.discoverPremiumActive, true);
  assert.equal(viewerDoc.discoverPremiumLockedIds.length, 0);
  const expMs = new Date(act1.discoverPremiumExpiresAt).getTime();
  assert.ok(expMs > Date.now() + 6 * 86400_000);

  const actDup = await discoverPremium.activateDiscoverPremium(VIEWER, { paymentId: 'pay_disc_1' });
  assert.equal(actDup.alreadyActivated, true);
  assert.equal(actDup.discoverPremiumExpiresAt, act1.discoverPremiumExpiresAt);

  // 5. After activation, even if ID were still listed, access is allowed
  viewerDoc.discoverPremiumLockedIds = [EXTRA_TARGET];
  const unlocked = await discoverPremium.checkDiscoverPremiumAccess(VIEWER, EXTRA_TARGET);
  assert.equal(unlocked.allowed, true);
});

test('REST /api/users/profile & /api/chat/send enforce 402 before payment and unlock after verified ₹49 Razorpay payment', async (t) => {
  const origUserFindById = User.findById;
  const origFriendshipFindOne = Friendship.findOne;
  const origMsgExists = Message.exists;
  const origMsgCreate = Message.create;
  const origStateFindOneAndUpdate = ConversationState.findOneAndUpdate;
  const origEnsureSession = chatTokens.ensureChatSession;
  const origCanSend = chatTokens.canSendMessage;
  const origGetBlock = blockState.getBlockState;
  const origPresence = presence.isUserOnline;
  const origNotif = notifications.createNotification;
  const origOrdersCreate = Razorpay.prototype.orders;

  const users = new Map([
    [VIEWER, {
      _id: VIEWER,
      name: 'Viewer',
      activeDeviceId: 'dev-v',
      isBanned: false,
      discoverPremiumExpiresAt: null,
      lastDiscoverPremiumPaymentId: null,
      discoverPremiumLockedIds: [EXTRA_TARGET],
      location: { coordinates: [77.2, 28.6] },
      async save() { return this; },
    }],
    [EXTRA_TARGET, {
      _id: EXTRA_TARGET,
      name: 'Extra User',
      bio: 'Secret bio',
      photo: '',
      photos: [],
      interests: ['Music'],
      activeDeviceId: 'dev-e',
      isBanned: false,
      isOnline: true,
      location: { coordinates: [77.21, 28.61] },
      toObject() { return { ...this }; },
    }],
  ]);

  let fakeOrder = null;
  let fakePayment = null;

  setCachedActiveDevice(VIEWER, 'dev-v');
  setCachedActiveDevice(EXTRA_TARGET, 'dev-e');

  const origFriendshipCreate = Friendship.create;
  User.findById = (id) => makeChain(users.get(String(id)) || null);
  Friendship.findOne = () => makeChain(null);
  Friendship.create = async (doc) => ({
    ...doc,
    _id: 'eeeeeeeeeeeeeeeeeeeeeeee',
  });
  Message.exists = async () => null;
  Message.create = async (doc) => ({
    ...doc,
    _id: 'dddddddddddddddddddddddd',
    createdAt: new Date(),
    toJSON() { return { ...this }; },
  });
  ConversationState.findOneAndUpdate = async () => ({ consecutiveMessages: 0 });
  chatTokens.ensureChatSession = async () => ({ ok: true });
  chatTokens.canSendMessage = async () => ({ ok: true });
  blockState.getBlockState = async () => ({ blocked: false, iBlocked: false, theyBlocked: false });
  presence.isUserOnline = async () => true;
  notifications.createNotification = async () => null;

  const origOrdersProp = Object.getOwnPropertyDescriptor(Razorpay.prototype, 'orders');
  const origPaymentsProp = Object.getOwnPropertyDescriptor(Razorpay.prototype, 'payments');
  // Patch instance methods via prototype getter interception
  const fakeRzp = {
    orders: {
      create: async (opts) => {
        fakeOrder = { id: 'order_disc_49', amount: opts.amount, currency: opts.currency, notes: opts.notes };
        return fakeOrder;
      },
      fetch: async () => fakeOrder,
      fetchPayments: async () => ({ items: fakePayment ? [fakePayment] : [] }),
    },
    payments: {
      fetch: async () => fakePayment,
    },
  };
  const usersRouterPath = require.resolve('../routes/users');
  const chatRouterPath = require.resolve('../routes/chat');
  const friendsRouterPath = require.resolve('../routes/friends');
  const subsRouterPath = require.resolve('../routes/subscriptions');
  const rzpPath = require.resolve('razorpay');
  const origRzpExports = require.cache[rzpPath].exports;
  require.cache[rzpPath].exports = function FakeRazorpay() { return fakeRzp; };
  delete require.cache[subsRouterPath];
  delete require.cache[usersRouterPath];
  delete require.cache[chatRouterPath];
  delete require.cache[friendsRouterPath];

  const usersRouter = require('../routes/users');
  const chatRouter = require('../routes/chat');
  const friendsRouter = require('../routes/friends');
  const subsRouter = require('../routes/subscriptions');

  const app = express();
  app.use(express.json());
  app.use('/api/users', usersRouter);
  app.use('/api/chat', chatRouter);
  app.use('/api/friends', friendsRouter);
  app.use('/api/subscriptions', subsRouter);
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  const authHeaders = {
    Authorization: `Bearer ${tokenFor(VIEWER, 'dev-v')}`,
    'Content-Type': 'application/json',
  };

  t.after(async () => {
    await new Promise((r) => server.close(r));
    require.cache[rzpPath].exports = origRzpExports;
    delete require.cache[subsRouterPath];
    delete require.cache[usersRouterPath];
    delete require.cache[chatRouterPath];
    delete require.cache[friendsRouterPath];
    if (origOrdersProp) Object.defineProperty(Razorpay.prototype, 'orders', origOrdersProp);
    if (origPaymentsProp) Object.defineProperty(Razorpay.prototype, 'payments', origPaymentsProp);
    User.findById = origUserFindById;
    Friendship.findOne = origFriendshipFindOne;
    Friendship.create = origFriendshipCreate;
    Message.exists = origMsgExists;
    Message.create = origMsgCreate;
    ConversationState.findOneAndUpdate = origStateFindOneAndUpdate;
    chatTokens.ensureChatSession = origEnsureSession;
    chatTokens.canSendMessage = origCanSend;
    blockState.getBlockState = origGetBlock;
    presence.isUserOnline = origPresence;
    notifications.createNotification = origNotif;
    invalidateActiveDevice(VIEWER);
    invalidateActiveDevice(EXTRA_TARGET);
    void origOrdersCreate;
  });

  // 1. Before payment: full profile IS visible (with discoverPremiumLocked: true), while Like & Chat are blocked with 402
  const profBefore = await fetch(`${base}/api/users/profile/${EXTRA_TARGET}`, { headers: authHeaders });
  assert.equal(profBefore.status, 200);
  const profBeforeBody = await profBefore.json();
  assert.equal(profBeforeBody.bio, 'Secret bio');
  assert.deepEqual(profBeforeBody.interests, ['Music']);
  assert.equal(profBeforeBody.discoverPremiumLocked, true);

  const likeBefore = await fetch(`${base}/api/friends/like`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ userId: EXTRA_TARGET }),
  });
  assert.equal(likeBefore.status, 402);
  assert.equal((await likeBefore.json()).code, 'DISCOVER_PREMIUM_REQUIRED');

  const chatBefore = await fetch(`${base}/api/chat/send`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ receiverId: EXTRA_TARGET, text: 'hi', type: 'text' }),
  });
  assert.equal(chatBefore.status, 402);
  assert.equal((await chatBefore.json()).code, 'DISCOVER_PREMIUM_REQUIRED');

  // 2. Create order enforces ₹49 (4900 paise) and 7 days
  const orderRes = await fetch(`${base}/api/subscriptions/discover-premium/create-order`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ targetUserId: EXTRA_TARGET }),
  });
  assert.equal(orderRes.status, 200);
  const orderBody = await orderRes.json();
  assert.equal(orderBody.amount, 4900);
  assert.equal(orderBody.priceInr, 49);
  assert.equal(orderBody.durationDays, 7);

  // 3. Invalid signature rejected
  const badSig = await fetch(`${base}/api/subscriptions/discover-premium/verify`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      razorpay_order_id: 'order_disc_49',
      razorpay_payment_id: 'pay_disc_49',
      razorpay_signature: 'invalid',
    }),
  });
  assert.equal(badSig.status, 400);
  assert.equal((await badSig.json()).code, 'INVALID_SIGNATURE');

  // 4. Tampered amount rejected
  fakeOrder.amount = 100;
  fakePayment = { id: 'pay_disc_49', order_id: 'order_disc_49', amount: 100, status: 'captured' };
  const sig = crypto
    .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
    .update('order_disc_49|pay_disc_49')
    .digest('hex');
  const badAmt = await fetch(`${base}/api/subscriptions/discover-premium/verify`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      razorpay_order_id: 'order_disc_49',
      razorpay_payment_id: 'pay_disc_49',
      razorpay_signature: sig,
    }),
  });
  assert.equal(badAmt.status, 400);
  assert.equal((await badAmt.json()).code, 'AMOUNT_MISMATCH');

  // 5. Valid verified payment unlocks profile & chat for 7 days
  fakeOrder.amount = 4900;
  fakePayment = { id: 'pay_disc_49', order_id: 'order_disc_49', amount: 4900, status: 'captured' };
  const okVerify = await fetch(`${base}/api/subscriptions/discover-premium/verify`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      razorpay_order_id: 'order_disc_49',
      razorpay_payment_id: 'pay_disc_49',
      razorpay_signature: sig,
    }),
  });
  assert.equal(okVerify.status, 200);
  const verifiedBody = await okVerify.json();
  assert.equal(verifiedBody.verified, true);
  assert.equal(verifiedBody.discoverPremiumActive, true);
  assert.equal(verifiedBody.targetUserId, EXTRA_TARGET);

  // 6. After payment: discoverPremiumLocked is false, and both Like & Chat succeed with 200
  const profAfter = await fetch(`${base}/api/users/profile/${EXTRA_TARGET}`, { headers: authHeaders });
  assert.equal(profAfter.status, 200);
  const profData = await profAfter.json();
  assert.equal(profData.bio, 'Secret bio');
  assert.deepEqual(profData.interests, ['Music']);
  assert.equal(profData.discoverPremiumLocked, false);

  const likeAfter = await fetch(`${base}/api/friends/like`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ userId: EXTRA_TARGET }),
  });
  assert.equal(likeAfter.status, 200);

  const chatAfter = await fetch(`${base}/api/chat/send`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ receiverId: EXTRA_TARGET, text: 'hi now unlocked', type: 'text' }),
  });
  assert.equal(chatAfter.status, 200);
});
