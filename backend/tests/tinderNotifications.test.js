const test = require('node:test');
const assert = require('node:assert/strict');

const {
  firstName,
  shouldPushIncomingLike,
  buildMatchCopy,
  buildLikeCopy,
  buildProfileViewCopy,
  buildIcebreakerCopy,
  buildSmartRetentionCopy,
  THREE_HOURS_MS,
} = require('../services/tinderNotificationCopy');
const {
  resolveDeepLink,
  redactProfileViewPayload,
} = require('../services/notifications');

test('firstName extracts clean first name or fallback', () => {
  assert.equal(firstName('Priya Sharma'), 'Priya');
  assert.equal(firstName('  Aarav  '), 'Aarav');
  assert.equal(firstName(''), 'Someone');
  assert.equal(firstName(null, 'your match'), 'your match');
});

test('shouldPushIncomingLike applies Tinder-style anti-flood coalescing', () => {
  assert.equal(shouldPushIncomingLike(1, 0), true);
  assert.equal(shouldPushIncomingLike(2, 1000), true);
  assert.equal(shouldPushIncomingLike(3, 1000), true);
  assert.equal(shouldPushIncomingLike(4, 1000), false);
  assert.equal(shouldPushIncomingLike(5, 1000), true);
  assert.equal(shouldPushIncomingLike(6, 1000), false);
  assert.equal(shouldPushIncomingLike(10, 1000), true);
  assert.equal(shouldPushIncomingLike(11, 1000), false);
  assert.equal(shouldPushIncomingLike(20, 1000), true);
  // Gap >= 3h re-enables push even on non-milestone count
  assert.equal(shouldPushIncomingLike(4, THREE_HOURS_MS), true);
  assert.equal(shouldPushIncomingLike(7, THREE_HOURS_MS + 1000), true);
});

test('buildMatchCopy rotates clean Tinder-style copy using first name', () => {
  const c0 = buildMatchCopy('Priya Sharma', 0);
  const c1 = buildMatchCopy('Priya Sharma', 1);
  const c2 = buildMatchCopy('Priya Sharma', 2);
  assert.equal(c0.title, "It's a Match! 🔥");
  assert.match(c0.body, /Priya/);
  assert.equal(c1.title, 'New Match with Priya! ✨');
  assert.equal(c2.title, 'You matched with Priya 💜');
  for (const c of [c0, c1, c2]) {
    assert.ok(c.title.length <= 60);
    assert.ok(c.body.length > 0);
  }
});

test('buildLikeCopy shows personal copy on #1 and stacked copy on #2+', () => {
  const single = buildLikeCopy({ actorName: 'Riya Verma', todayCount: 1 });
  assert.equal(single.title, 'Riya liked you 💜');
  assert.match(single.body, /Requests/);

  const two = buildLikeCopy({ actorName: 'Riya Verma', todayCount: 2 });
  assert.equal(two.title, '2 people liked you today 🔥');
  assert.match(two.body, /Riya and 1 other is waiting in Requests/);

  const five = buildLikeCopy({ actorName: 'Riya Verma', todayCount: 5 });
  assert.equal(five.title, '5 people liked you today 🔥');
  assert.match(five.body, /Riya and 4 others are waiting in Requests/);
});

test('buildProfileViewCopy supports locked curiosity hook and unlocked copy', () => {
  const lockedOne = buildProfileViewCopy({ actorName: 'Ananya', viewsToday: 1, locked: true });
  assert.equal(lockedOne.title, 'Someone just checked out your profile 👀');
  assert.doesNotMatch(lockedOne.title, /Ananya/);
  assert.doesNotMatch(lockedOne.body, /Ananya/);

  const lockedMany = buildProfileViewCopy({ actorName: 'Ananya', viewsToday: 4, locked: true });
  assert.equal(lockedMany.title, '4 people checked out your profile today 👀');

  const unlocked = buildProfileViewCopy({ actorName: 'Ananya Singh', viewsToday: 1, locked: false });
  assert.equal(unlocked.title, 'Ananya viewed your profile 👀');
});

test('buildIcebreakerCopy differentiates early (<18h) and later (>=18h) nudges', () => {
  const early0 = buildIcebreakerCopy({ actorName: 'Neha Kapoor', hoursSinceMatch: 6, seed: 0 });
  const early1 = buildIcebreakerCopy({ actorName: 'Neha Kapoor', hoursSinceMatch: 12, seed: 1 });
  const late = buildIcebreakerCopy({ actorName: 'Neha Kapoor', hoursSinceMatch: 24, seed: 0 });

  assert.equal(early0.title, "Don't keep Neha waiting ✨");
  assert.equal(early1.title, 'Say hi to Neha 💬');
  assert.equal(late.title, 'Neha is still waiting for your hello 👋');
});

test('buildSmartRetentionCopy enforces Luvstor priority waterfall', () => {
  const now = new Date('2026-12-30T14:00:00Z');

  // 1. Pending likes win over everything else
  const likes = buildSmartRetentionCopy(
    {
      pendingLikes: 3,
      luckySpinReady: true,
      tokenBalance: 0,
      needsPhotoVerify: true,
      explorePeak: true,
      inactiveDays: 14,
    },
    now,
  );
  assert.equal(likes.code, 'LIKES_WAITING');
  assert.equal(likes.title, '3 people liked you 🔥');
  assert.equal(likes.deepLink, '/(tabs)/chat?filter=Request');

  // 2. Lucky Spin wins when no likes and balance < 30
  const spin = buildSmartRetentionCopy(
    {
      pendingLikes: 0,
      luckySpinReady: true,
      tokenBalance: 10,
      needsPhotoVerify: true,
      explorePeak: true,
      inactiveDays: 14,
    },
    now,
  );
  assert.equal(spin.code, 'SPIN_READY');
  assert.equal(spin.deepLink, '/(tabs)/token');

  // High token balance skips Lucky Spin nudge → falls through to Verify
  const verify = buildSmartRetentionCopy(
    {
      pendingLikes: 0,
      luckySpinReady: true,
      tokenBalance: 50,
      needsPhotoVerify: true,
      explorePeak: true,
      inactiveDays: 14,
    },
    now,
  );
  assert.equal(verify.code, 'VERIFY_NUDGE');
  assert.equal(verify.deepLink, '/photo-verify');

  // 4. Explore peak
  const explore = buildSmartRetentionCopy(
    {
      pendingLikes: 0,
      luckySpinReady: false,
      needsPhotoVerify: false,
      explorePeak: true,
      inactiveDays: 4,
    },
    now,
  );
  assert.equal(explore.code, 'EXPLORE_PEAK');
  assert.equal(explore.deepLink, '/(tabs)/explore');

  // 5. Win-back ladder (3d, 7d, 14d)
  const w3 = buildSmartRetentionCopy({ inactiveDays: 4 }, now);
  const w7 = buildSmartRetentionCopy({ inactiveDays: 9 }, now);
  const w14 = buildSmartRetentionCopy({ inactiveDays: 20 }, now);
  assert.equal(w3.code, 'WINBACK_3D');
  assert.equal(w7.code, 'WINBACK_7D');
  assert.equal(w14.code, 'WINBACK_14D');

  // 6. Freshly active or dormant (>30d) gets null
  assert.equal(buildSmartRetentionCopy({ inactiveDays: 0 }, now), null);
  assert.equal(buildSmartRetentionCopy({ inactiveDays: 45 }, now), null);
});

test('resolveDeepLink routes likes to Requests and profile views by lock state', () => {
  assert.equal(resolveDeepLink('friend_request', {}, 'u1'), '/(tabs)/chat?filter=Request');
  assert.equal(resolveDeepLink('like', {}, 'u1'), '/(tabs)/chat?filter=Request');
  assert.equal(
    resolveDeepLink('profile_view', { locked: true }, 'u1'),
    '/notifications?filter=Profile%20View',
  );
  assert.equal(
    resolveDeepLink('profile_view', { actorPublicId: 'abcd1234' }, 'u1'),
    '/u/ABCD1234',
  );
  assert.equal(resolveDeepLink('profile_view', {}, 'u1'), '/profile/u1');
});

test('redactProfileViewPayload hides identity and routes free users to Profile View tab', () => {
  const redacted = redactProfileViewPayload({
    type: 'profile_view',
    title: 'Priya viewed your profile 👀',
    body: 'Tap to view their profile or say hi.',
    actorId: 'abc123',
    actorName: 'Priya',
    actorPhoto: 'https://cdn.example.com/p.jpg',
    actorGender: 'Woman',
    data: { viewsToday: '3' },
  });
  assert.equal(redacted.locked, true);
  assert.equal(redacted.actorId, null);
  assert.equal(redacted.actorName, '');
  assert.equal(redacted.actorPhoto, 'https://cdn.example.com/p.jpg');
  assert.equal(redacted.title, '3 people checked out your profile today 👀');
  assert.equal(redacted.deepLink, '/notifications?filter=Profile%20View');
});
