const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const {
  PLANS,
  FREE_DAILY_LIKE_LIMIT,
  getPlanEntitlements,
  hasUnlimitedLikes,
  includesDiscoverPremium,
  listPlansForClient,
} = require('../services/subscriptions');
const {
  hasDiscoverPremium,
  checkDiscoverPremiumAccess,
} = require('../services/discoverPremium');
const {
  calculateGstBreakdown,
  generateInvoiceNumber,
  serializeReceipt,
  DEFAULT_SAC_CODE,
} = require('../services/paymentReceipts');
const {
  FREE_DAILY_CHAT_PEOPLE_LIMIT,
  DAILY_CHAT_PASS_PRICE_INR,
  DAILY_CHAT_PASS_HOURS,
  getChatAccessStatus,
  ensureChatSession,
  activateDailyChatPass,
  invalidateChatSessionCache,
} = require('../services/chatTokens');
const {
  computeBioHash,
  detectSpamBioPatterns,
  parseImageDimensions,
  analyzeImageSuspicion,
  computeSpamScore,
  isPayingViewer,
  localDayKey,
  getDailyLikeQuota,
  checkAndConsumeDailyLike,
} = require('../services/antiSpam');
const User = require('../models/User');
const Friendship = require('../models/Friendship');
const Message = require('../models/Message');
const ConversationState = require('../models/ConversationState');

const future = new Date(Date.now() + 7 * 86_400_000);
const past = new Date(Date.now() - 60_000);

function makeUser(plan, expiresAt = future, extra = {}) {
  return {
    subscriptionPlan: plan,
    subscriptionExpiresAt: expiresAt,
    subscriptionSpinsUsedToday: 0,
    subscriptionSpinsDate: null,
    spinWindowStartedAt: null,
    spinTokensWonToday: 0,
    ...extra,
  };
}

function makeChain(value) {
  return {
    select() { return this; },
    lean: async () => value,
    then(resolve, reject) {
      return Promise.resolve(value).then(resolve, reject);
    },
  };
}

test('pricing tiers: Gold=12h, Platinum & Black=unlimited chat, Gold+ include likes & Discover extra', () => {
  assert.equal(PLANS.gold.chatSessionHours, 12);
  assert.equal(PLANS.gold.unlimitedChat, false);
  assert.equal(PLANS.platinum.unlimitedChat, true);
  assert.equal(PLANS.black.unlimitedChat, true);

  const gold = getPlanEntitlements(makeUser('gold', future));
  assert.equal(gold.chatSessionHours, 12);
  assert.equal(gold.unlimitedChat, false);
  assert.equal(gold.unlimitedLikes, true);
  assert.equal(gold.dailyLikeLimit, null);
  assert.equal(gold.discoverExtraProfiles, true);

  const plat = getPlanEntitlements(makeUser('platinum', future));
  assert.equal(plat.unlimitedChat, true);
  assert.equal(plat.chatTokenCost, 0);
  assert.equal(plat.unlimitedLikes, true);
  assert.equal(plat.discoverExtraProfiles, true);

  const black = getPlanEntitlements(makeUser('black', future));
  assert.equal(black.unlimitedChat, true);
  assert.equal(black.chatTokenCost, 0);
  assert.equal(black.unlimitedLikes, true);
  assert.equal(black.discoverExtraProfiles, true);

  const free = getPlanEntitlements(makeUser('free', null));
  assert.equal(free.unlimitedLikes, false);
  assert.equal(free.dailyLikeLimit, FREE_DAILY_LIKE_LIMIT);
  assert.equal(free.discoverExtraProfiles, false);

  const explore = getPlanEntitlements(makeUser('explore', future));
  assert.equal(explore.unlimitedLikes, false);
  assert.equal(explore.dailyLikeLimit, 10);
  assert.equal(explore.discoverExtraProfiles, false);

  assert.equal(hasUnlimitedLikes(makeUser('gold', past)), false);
  assert.equal(includesDiscoverPremium(makeUser('gold', past)), false);

  const listed = listPlansForClient();
  const listedFree = listed.find((p) => p.id === 'free');
  const listedGold = listed.find((p) => p.id === 'gold');
  const listedPlat = listed.find((p) => p.id === 'platinum');
  assert.equal(listedFree.features.dailyLikes, '10 likes per day');
  assert.equal(listedGold.features.chatSession, '12h token session');
  assert.equal(listedGold.features.dailyLikes, 'Unlimited daily likes');
  assert.equal(listedGold.features.discoverExtra, '50 extra Discover profiles included');
  assert.equal(listedPlat.features.chatSession, 'Unlimited chat (no tokens)');
});

test('discoverPremium: active Gold/Platinum/Black unlock extra 50 profiles automatically; expired falls back', async (t) => {
  assert.equal(hasDiscoverPremium(makeUser('gold', future)), true);
  assert.equal(hasDiscoverPremium(makeUser('platinum', future)), true);
  assert.equal(hasDiscoverPremium(makeUser('black', future)), true);
  assert.equal(hasDiscoverPremium(makeUser('explore', future)), false);
  assert.equal(hasDiscoverPremium(makeUser('gold', past)), false);

  const origFindById = User.findById;
  const origFriendFindOne = Friendship.findOne;
  const origMsgExists = Message.exists;

  let viewerDoc = makeUser('gold', future, {
    _id: 'aaaaaaaaaaaaaaaaaaaaaaaa',
    discoverPremiumExpiresAt: null,
    discoverPremiumLockedIds: ['bbbbbbbbbbbbbbbbbbbbbbbb'],
  });
  User.findById = () => makeChain(viewerDoc);
  Friendship.findOne = () => makeChain(null);
  Message.exists = async () => null;
  t.after(() => {
    User.findById = origFindById;
    Friendship.findOne = origFriendFindOne;
    Message.exists = origMsgExists;
  });

  const unlocked = await checkDiscoverPremiumAccess(
    'aaaaaaaaaaaaaaaaaaaaaaaa',
    'bbbbbbbbbbbbbbbbbbbbbbbb',
  );
  assert.equal(unlocked.allowed, true);

  viewerDoc = makeUser('gold', past, {
    _id: 'aaaaaaaaaaaaaaaaaaaaaaaa',
    discoverPremiumExpiresAt: null,
    discoverPremiumLockedIds: ['bbbbbbbbbbbbbbbbbbbbbbbb'],
  });
  const locked = await checkDiscoverPremiumAccess(
    'aaaaaaaaaaaaaaaaaaaaaaaa',
    'bbbbbbbbbbbbbbbbbbbbbbbb',
  );
  assert.equal(locked.allowed, false);
  assert.equal(locked.code, 'DISCOVER_PREMIUM_REQUIRED');
});

test('paymentReceipts: GST breakdown sums exactly with no penny drift and invoice format is valid', () => {
  for (const amount of [10, 49, 99, 349, 699, 899, 1499, 1999, 8999]) {
    const gst = calculateGstBreakdown(amount, 18);
    assert.equal(
      Math.round((gst.taxableAmountInr + gst.cgstInr + gst.sgstInr) * 100),
      Math.round(amount * 100),
      `GST mismatch for ₹${amount}`,
    );
    assert.equal(
      Math.round((gst.cgstInr + gst.sgstInr) * 100),
      Math.round(gst.gstTotalInr * 100),
    );
  }

  const inv = generateInvoiceNumber(new Date('2026-12-30T08:00:00Z'));
  assert.match(inv, /^LUV-202612-\d{6}$/);

  const serialized = serializeReceipt({
    _id: '12345',
    invoiceNumber: inv,
    type: 'subscription',
    title: 'Gold — Monthly',
    amountInr: 349,
    amountPaise: 34900,
    razorpayOrderId: 'order_abc',
    razorpayPaymentId: 'pay_xyz',
    status: 'paid',
    paidAt: new Date('2026-12-30T08:00:00Z'),
  });
  assert.equal(serialized.sacCode, DEFAULT_SAC_CODE);
  assert.equal(serialized.razorpayOrderId, 'order_abc');
  assert.equal(serialized.razorpayPaymentId, 'pay_xyz');
  assert.equal(serialized.amountInr, 349);
  assert.equal(
    Math.round((serialized.taxableAmountInr + serialized.cgstInr + serialized.sgstInr) * 100),
    34900,
  );
});

test('antiSpam: bio hashing & spam pattern detection', () => {
  assert.equal(computeBioHash('Hi there'), null);
  const h1 = computeBioHash('Love coffee, travel, and weekend hikes!!');
  const h2 = computeBioHash('  love   coffee travel and weekend hikes  ');
  assert.ok(h1);
  assert.equal(h1, h2);

  assert.equal(detectSpamBioPatterns('Software dev who loves chai & mountains').flagged, false);
  assert.equal(detectSpamBioPatterns('DM me on https://t.me/spamlink').flagged, true);
  assert.equal(detectSpamBioPatterns('Call me 9876543210 for fun').flagged, true);
  assert.equal(detectSpamBioPatterns('Paid call available on telegram').flagged, true);
});

test('antiSpam: parses PNG, JPEG, and GIF image dimensions and flags stock uploads', () => {
  // Synthetic PNG header + IHDR (1080 x 1440)
  const png = Buffer.alloc(32);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png, 0);
  png.writeUInt32BE(13, 8);
  png.write('IHDR', 12);
  png.writeUInt32BE(1080, 16);
  png.writeUInt32BE(1440, 20);
  assert.deepEqual(parseImageDimensions(png), { width: 1080, height: 1440 });

  // Synthetic JPEG SOI + SOF0 (612 x 408)
  const jpg = Buffer.from([
    0xff, 0xd8,
    0xff, 0xc0, 0x00, 0x11,
    0x08,
    0x01, 0x98, // height 408
    0x02, 0x64, // width 612
    0x03, 0x01, 0x11, 0x00, 0x02, 0x11, 0x00, 0x03, 0x11, 0x00,
    0xff, 0xd9, 0x00, 0x00,
  ]);
  assert.deepEqual(parseImageDimensions(jpg), { width: 612, height: 408 });

  // Synthetic GIF89a (100 x 100)
  const gif = Buffer.alloc(24);
  gif.write('GIF89a', 0);
  gif.writeUInt16LE(100, 6);
  gif.writeUInt16LE(100, 8);
  assert.deepEqual(parseImageDimensions(gif), { width: 100, height: 100 });

  const normal = analyzeImageSuspicion({
    width: 1080,
    height: 1440,
    sizeBytes: 150_000,
    originalName: 'IMG_20261230.jpg',
  });
  assert.equal(normal.suspicious, false);

  const stockName = analyzeImageSuspicion({
    width: 1080,
    height: 1440,
    sizeBytes: 150_000,
    originalName: 'shutterstock_123456.jpg',
  });
  assert.equal(stockName.suspicious, true);
  assert.ok(stockName.reasons.includes('stock_filename'));

  const stockDims = analyzeImageSuspicion({
    width: 612,
    height: 408,
    sizeBytes: 40_000,
    originalName: 'photo.jpg',
  });
  assert.equal(stockDims.suspicious, true);
  assert.ok(stockDims.reasons.includes('stock_dimensions'));

  const tiny = analyzeImageSuspicion({
    width: 100,
    height: 100,
    sizeBytes: 3_000,
    originalName: 'a.gif',
  });
  assert.equal(tiny.suspicious, true);
  assert.ok(tiny.reasons.includes('tiny_dimensions'));
  assert.ok(tiny.reasons.includes('tiny_file_size'));
});

test('antiSpam: spam score & shadow-throttling protect real verified users and paying viewers', () => {
  const clean = computeSpamScore({});
  assert.equal(clean.spamScore, 0);
  assert.equal(clean.shadowThrottled, false);

  const spammer = computeSpamScore({
    copiedBioMatches: 3,
    reports24h: 2,
  });
  assert.ok(spammer.spamScore >= 55);
  assert.equal(spammer.shadowThrottled, true);

  // Photo-verified user protected from single minor non-report false positive
  const verifiedMinor = computeSpamScore({
    stockImageHits: 1,
    copiedBioMatches: 2,
    photoVerified: true,
  });
  assert.equal(verifiedMinor.shadowThrottled, false);

  // Photo-verified user still throttled if rapid reports prove abuse
  const verifiedAbusive = computeSpamScore({
    reports24h: 3,
    photoVerified: true,
  });
  assert.equal(verifiedAbusive.shadowThrottled, true);

  assert.equal(isPayingViewer(makeUser('free', null)), false);
  assert.equal(isPayingViewer(makeUser('gold', past)), false);
  assert.equal(isPayingViewer(makeUser('explore', future)), true);
  assert.equal(isPayingViewer(makeUser('gold', future)), true);
  assert.equal(isPayingViewer(makeUser('platinum', future)), true);
  assert.equal(isPayingViewer(makeUser('black', future)), true);
  assert.equal(
    isPayingViewer(makeUser('free', null, { discoverPremiumExpiresAt: future })),
    true,
  );
});

test('antiSpam: daily like limit enforces 10/24h rolling for free and unlimited for Gold+', async (t) => {
  const now = new Date('2026-12-30T10:00:00.000Z');
  const today = localDayKey(now);

  assert.equal(FREE_DAILY_LIKE_LIMIT, 10);
  assert.equal(
    getDailyLikeQuota(
      makeUser('free', null, {
        dailyLikesDate: today,
        dailyLikesWindowStart: now,
        dailyLikesCount: 7,
      }),
      now,
    ).remaining,
    3,
  );
  assert.equal(
    getDailyLikeQuota(
      makeUser('gold', future, { dailyLikesDate: today, dailyLikesCount: 99 }),
      now,
    ).unlimited,
    true,
  );

  const origReady = Object.getOwnPropertyDescriptor(mongoose.connection, 'readyState');
  const origFindById = User.findById;
  const origFindByIdAndUpdate = User.findByIdAndUpdate;
  Object.defineProperty(mongoose.connection, 'readyState', {
    configurable: true,
    get: () => 1,
  });

  const docs = new Map([
    [
      'free-user',
      makeUser('free', null, {
        _id: 'free-user',
        dailyLikesDate: today,
        dailyLikesWindowStart: now,
        dailyLikesCount: 9,
        likeBurstWindowStart: null,
        likeBurstCount: 0,
      }),
    ],
    [
      'gold-user',
      makeUser('gold', future, {
        _id: 'gold-user',
        dailyLikesDate: today,
        dailyLikesWindowStart: now,
        dailyLikesCount: 50,
        likeBurstWindowStart: null,
        likeBurstCount: 0,
      }),
    ],
  ]);

  User.findById = (id) => makeChain(docs.get(String(id)) || null);
  User.findByIdAndUpdate = async (id, update) => {
    const d = docs.get(String(id));
    if (!d) return null;
    if (update.$set) Object.assign(d, update.$set);
    if (update.$inc?.dailyLikesCount) d.dailyLikesCount += update.$inc.dailyLikesCount;
    return d;
  };

  t.after(() => {
    if (origReady) Object.defineProperty(mongoose.connection, 'readyState', origReady);
    User.findById = origFindById;
    User.findByIdAndUpdate = origFindByIdAndUpdate;
  });

  // Like #10 allowed
  const q10 = await checkAndConsumeDailyLike('free-user', now);
  assert.equal(q10.allowed, true);
  assert.equal(q10.used, 10);
  assert.equal(q10.remaining, 0);
  assert.ok(q10.resetAt);

  // Like #11 blocked inside the 24h window
  const q11 = await checkAndConsumeDailyLike('free-user', now);
  assert.equal(q11.allowed, false);
  assert.equal(q11.code, 'DAILY_LIKE_LIMIT');
  assert.equal(q11.limit, 10);
  assert.equal(q11.upgradeRequired, true);

  // After 24h rolling window elapses → auto-reset allows like #1 again
  const after24h = new Date(now.getTime() + 24 * 60 * 60 * 1000 + 1000);
  const qReset = await checkAndConsumeDailyLike('free-user', after24h);
  assert.equal(qReset.allowed, true);
  assert.equal(qReset.used, 1);
  assert.equal(qReset.remaining, 9);

  // Gold user allowed unconditionally
  const qGold = await checkAndConsumeDailyLike('gold-user', now);
  assert.equal(qGold.allowed, true);
  assert.equal(qGold.unlimited, true);
});

test('chatTokens: preserves 10-token/2h deduction + enforces 3-person/24h cap -> ₹10 pass -> 24h auto-reset', async (t) => {
  const origFindById = User.findById;
  const origFindByIdAndUpdate = User.findByIdAndUpdate;
  const origFindOneAndUpdate = User.findOneAndUpdate;
  const origConvFindOne = ConversationState.findOne;
  const origConvFindOneAndUpdate = ConversationState.findOneAndUpdate;

  const docs = new Map([
    [
      'free-chat-user',
      makeUser('free', null, {
        _id: 'free-chat-user',
        tokenBalance: 30,
        dailyChatWindowStart: null,
        dailyChatPersonIds: [],
        dailyChatPassExpiresAt: null,
        lastDailyChatPassPaymentId: null,
      }),
    ],
    [
      'zero-token-user',
      makeUser('free', null, {
        _id: 'zero-token-user',
        tokenBalance: 0,
        dailyChatWindowStart: null,
        dailyChatPersonIds: [],
        dailyChatPassExpiresAt: null,
        lastDailyChatPassPaymentId: null,
      }),
    ],
    [
      'plat-chat-user',
      makeUser('platinum', new Date(Date.now() + 30 * 86_400_000), {
        _id: 'plat-chat-user',
        tokenBalance: 0,
        chatSessionStartedAt: null,
        chatSessionExpiresAt: null,
      }),
    ],
  ]);

  const convs = new Map();
  const convKey = (u, o) => `${u}:${o}`;

  User.findById = (id) => makeChain(docs.get(String(id)) || null);
  User.findByIdAndUpdate = async (id, update) => {
    const d = docs.get(String(id));
    if (!d) return null;
    if (update.$inc?.tokenBalance) d.tokenBalance += update.$inc.tokenBalance;
    if (update.$set) Object.assign(d, update.$set);
    return d;
  };
  User.findOneAndUpdate = async (query, update) => {
    const d = docs.get(String(query._id));
    if (!d) return null;
    if (query.tokenBalance?.$gte != null && d.tokenBalance < query.tokenBalance.$gte) {
      return null;
    }
    if (query['dailyChatPersonIds.2']?.$exists === false) {
      if ((d.dailyChatPersonIds || []).length >= 3) return null;
    }
    if (update.$inc?.tokenBalance) d.tokenBalance += update.$inc.tokenBalance;
    if (update.$addToSet?.dailyChatPersonIds) {
      const val = update.$addToSet.dailyChatPersonIds;
      d.dailyChatPersonIds = d.dailyChatPersonIds || [];
      if (!d.dailyChatPersonIds.includes(val)) d.dailyChatPersonIds.push(val);
    }
    if (update.$set) Object.assign(d, update.$set);
    return d;
  };
  ConversationState.findOne = (query) => {
    const c = convs.get(convKey(query.userId, query.otherUserId)) || null;
    if (
      c &&
      query.chatSessionExpiresAt?.$gt &&
      !(new Date(c.chatSessionExpiresAt).getTime() > query.chatSessionExpiresAt.$gt.getTime())
    ) {
      return makeChain(null);
    }
    return makeChain(c);
  };
  ConversationState.findOneAndUpdate = async (query, update) => {
    const k = convKey(query.userId, query.otherUserId);
    const existing = convs.get(k);
    if (existing && query.$or) {
      const expMs = existing.chatSessionExpiresAt
        ? new Date(existing.chatSessionExpiresAt).getTime()
        : 0;
      const gtRule = query.$or.find((r) => r.chatSessionExpiresAt?.$lte);
      if (gtRule && expMs > gtRule.chatSessionExpiresAt.$lte.getTime()) {
        return existing;
      }
    }
    const next = {
      ...(existing || update.$setOnInsert || {}),
      ...(update.$set || {}),
    };
    convs.set(k, next);
    return next;
  };

  t.after(() => {
    invalidateChatSessionCache('free-chat-user');
    invalidateChatSessionCache('zero-token-user');
    invalidateChatSessionCache('plat-chat-user');
    User.findById = origFindById;
    User.findByIdAndUpdate = origFindByIdAndUpdate;
    User.findOneAndUpdate = origFindOneAndUpdate;
    ConversationState.findOne = origConvFindOne;
    ConversationState.findOneAndUpdate = origConvFindOneAndUpdate;
  });

  // 0. Zero-token user fails with INSUFFICIENT_TOKENS and burns 0 daily person slots
  const zeroFail = await ensureChatSession('zero-token-user', 'personA');
  assert.equal(zeroFail.ok, false);
  assert.equal(zeroFail.code, 'INSUFFICIENT_TOKENS');
  assert.equal(docs.get('zero-token-user').dailyChatPersonIds.length, 0);

  // 1. Free user (30 tokens) messages A, B, C → deducts 10 tokens each + tracks 3 people
  const a1 = await ensureChatSession('free-chat-user', 'personA');
  assert.equal(a1.ok, true);
  assert.equal(a1.tokenCost, 10);
  assert.equal(a1.tokenBalance, 20);
  assert.equal(a1.freePeopleUsed, 1);
  assert.equal(a1.freePeopleRemaining, 2);

  // Repeat message to A within 2h reuses session — 0 extra tokens deducted
  const a2 = await ensureChatSession('free-chat-user', 'personA');
  assert.equal(a2.ok, true);
  assert.equal(a2.tokenBalance, 20);

  const b1 = await ensureChatSession('free-chat-user', 'personB');
  assert.equal(b1.ok, true);
  assert.equal(b1.tokenBalance, 10);
  assert.equal(b1.freePeopleUsed, 2);

  const c1 = await ensureChatSession('free-chat-user', 'personC');
  assert.equal(c1.ok, true);
  assert.equal(c1.tokenBalance, 0);
  assert.equal(c1.freePeopleUsed, 3);
  assert.equal(c1.freePeopleRemaining, 0);

  // 2. Top up 50 tokens — person D STILL blocked by DAILY_CHAT_LIMIT and 0 tokens deducted!
  docs.get('free-chat-user').tokenBalance = 50;
  const dReadOnly = await getChatAccessStatus('free-chat-user', 'personD');
  assert.equal(dReadOnly.canChat, false);
  assert.equal(dReadOnly.code, 'DAILY_CHAT_LIMIT');
  assert.equal(dReadOnly.tokenCost, 10);

  const dBlocked = await ensureChatSession('free-chat-user', 'personD');
  assert.equal(dBlocked.ok, false);
  assert.equal(dBlocked.code, 'DAILY_CHAT_LIMIT');
  assert.equal(dBlocked.freePeopleLimit, FREE_DAILY_CHAT_PEOPLE_LIMIT);
  assert.equal(dBlocked.unlockPriceInr, DAILY_CHAT_PASS_PRICE_INR);
  assert.equal(dBlocked.unlockDurationHours, DAILY_CHAT_PASS_HOURS);
  assert.equal(docs.get('free-chat-user').tokenBalance, 50);

  // 3. Activate ₹10 24h Chat Pass → person D now allowed AND deducts 10 tokens for 2h session!
  const pass1 = await activateDailyChatPass('free-chat-user', { paymentId: 'pay_pass_1' });
  assert.equal(pass1.alreadyActivated, false);
  assert.equal(pass1.hasDailyChatPass, true);
  const passDup = await activateDailyChatPass('free-chat-user', { paymentId: 'pay_pass_1' });
  assert.equal(passDup.alreadyActivated, true);

  const dUnlocked = await ensureChatSession('free-chat-user', 'personD');
  assert.equal(dUnlocked.ok, true);
  assert.equal(dUnlocked.hasDailyChatPass, true);
  assert.equal(dUnlocked.tokenBalance, 40);

  // 4. Simulate 24h+ later (window & pass expired) → auto-resets for 3 fresh people (with 10-token sessions)
  const freeDoc = docs.get('free-chat-user');
  freeDoc.dailyChatWindowStart = new Date(Date.now() - 25 * 60 * 60 * 1000);
  freeDoc.dailyChatPassExpiresAt = new Date(Date.now() - 60_000);
  invalidateChatSessionCache('free-chat-user');

  const fReset = await ensureChatSession('free-chat-user', 'personF');
  assert.equal(fReset.ok, true);
  assert.equal(fReset.freePeopleUsed, 1);
  assert.equal(fReset.freePeopleRemaining, 2);
  assert.equal(fReset.tokenBalance, 30);

  // 5. Platinum user bypasses BOTH token deduction and 3-person cap
  const plat = await ensureChatSession('plat-chat-user', 'personZ');
  assert.equal(plat.ok, true);
  assert.equal(plat.unlimitedChat, true);
  assert.equal(plat.tokenCost, 0);
});
