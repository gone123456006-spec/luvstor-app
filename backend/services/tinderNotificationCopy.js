/**
 * Tinder-style notification copy, anti-flood coalescing, and retention waterfall
 * tailored specifically to Luvstor's features:
 *   - Likes / Requests
 *   - Mutual matches (Friends)
 *   - Profile Views (locked free-plan curiosity hook vs unlocked Gold/Platinum/Black)
 *   - Silent-match icebreakers
 *   - Daily Lucky Spin / Tokens
 *   - Photo Verification (+30 free tokens)
 *   - Explore live voice/video calls
 *   - 3d / 7d / 14d win-back ladder
 */

const THREE_HOURS_MS = 3 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Extract a clean first name for notification copy (max 30 chars). */
function firstName(name, fallback = 'Someone') {
  const cleaned = String(name || '')
    .trim()
    .split(/\s+/)[0]
    .slice(0, 30);
  return cleaned || fallback;
}

/**
 * Tinder-style anti-flood logic for incoming likes.
 * Still saves every Notification row in the DB; only throttles phone buzzes.
 *
 * Pushes on: 1st, 2nd, 3rd, 5th, every 10th like today, OR after a >= 3h gap.
 */
function shouldPushIncomingLike(todayCount = 1, msSinceLastPush = Infinity) {
  const count = Math.max(1, Number(todayCount) || 1);
  if (count <= 3 || count === 5 || count % 10 === 0) return true;
  if (typeof msSinceLastPush === 'number' && msSinceLastPush >= THREE_HOURS_MS) {
    return true;
  }
  return false;
}

/** Rotating Tinder-style copy when two users mutually like / match. */
function buildMatchCopy(actorName, seed = 0) {
  const first = firstName(actorName);
  const idx = Math.abs(Number(seed) || 0) % 3;
  if (idx === 0) {
    return {
      title: "It's a Match! 🔥",
      body: `You and ${first} liked each other — break the ice now.`,
    };
  }
  if (idx === 1) {
    return {
      title: `New Match with ${first}! ✨`,
      body: 'You both liked each other. Send the first message!',
    };
  }
  return {
    title: `You matched with ${first} 💜`,
    body: "Don't keep them waiting — say hi now.",
  };
}

/** Incoming like copy: personal on #1, stacked summary on #2+. */
function buildLikeCopy({ actorName, todayCount = 1 } = {}) {
  const first = firstName(actorName);
  const count = Math.max(1, Number(todayCount) || 1);
  if (count <= 1) {
    return {
      title: `${first} liked you 💜`,
      body: 'Open Requests to like back and match!',
    };
  }
  const others = count - 1;
  return {
    title: `${count} people liked you today 🔥`,
    body: `${first} and ${others} ${others === 1 ? 'other is' : 'others are'} waiting in Requests.`,
  };
}

/** Profile view copy: Tinder Gold curiosity hook when locked, personal when unlocked. */
function buildProfileViewCopy({ actorName, viewsToday = 1, locked = false } = {}) {
  const count = Math.max(1, Number(viewsToday) || 1);
  if (locked) {
    if (count <= 1) {
      return {
        title: 'Someone just checked out your profile 👀',
        body: 'Upgrade to Gold, Platinum, or Black to see who.',
      };
    }
    return {
      title: `${count} people checked out your profile today 👀`,
      body: "Unlock Profile Views to see who's looking at you.",
    };
  }
  const first = firstName(actorName);
  return {
    title: `${first} viewed your profile 👀`,
    body: 'Tap to view their profile or say hi.',
  };
}

/** Silent-match icebreaker nudge (4h–48h after matching with zero messages). */
function buildIcebreakerCopy({ actorName, hoursSinceMatch = 6, seed = 0 } = {}) {
  const first = firstName(actorName, 'your match');
  const hrs = Number(hoursSinceMatch) || 0;
  if (hrs < 18) {
    const idx = Math.abs(Number(seed) || 0) % 2;
    if (idx === 0) {
      return {
        title: `Don't keep ${first} waiting ✨`,
        body: `You matched with ${first} — send the first message!`,
      };
    }
    return {
      title: `Say hi to ${first} 💬`,
      body: 'Break the ice while the spark is fresh.',
    };
  }
  return {
    title: `${first} is still waiting for your hello 👋`,
    body: `Start chatting with ${first} on Luvstor.`,
  };
}

function dayKeyFromDate(now = new Date(), tzOffsetMinutes = 0) {
  const shifted = new Date(now.getTime() + tzOffsetMinutes * 60 * 1000);
  return shifted.toISOString().slice(0, 10);
}

/**
 * Pure priority waterfall for Tinder-style smart retention notifications.
 * Returns at most one notification payload or `null` when nothing is worth sending.
 */
function buildSmartRetentionCopy(candidate = {}, now = new Date()) {
  const {
    pendingLikes = 0,
    luckySpinReady = false,
    tokenBalance = 0,
    needsPhotoVerify = false,
    explorePeak = false,
    inactiveDays = 0,
    tzOffsetMinutes = 0,
  } = candidate;

  const dayKey = dayKeyFromDate(now, tzOffsetMinutes);
  const weekKey = Math.floor((now.getTime() + tzOffsetMinutes * 60 * 1000) / (7 * DAY_MS));

  // 1. Real incoming likes waiting in Requests
  if (pendingLikes > 0) {
    return {
      code: 'LIKES_WAITING',
      title:
        pendingLikes === 1
          ? 'Someone nearby likes you 🔥'
          : `${pendingLikes} people liked you 🔥`,
      body: 'Open Requests on Luvstor to like back and match.',
      deepLink: '/(tabs)/chat?filter=Request',
      data: {
        code: 'LIKES_WAITING',
        screen: 'chat',
        filter: 'Request',
        likes: String(pendingLikes),
      },
      dedupeKey: `smart:LIKES_WAITING:${dayKey}`,
      groupKey: 'smart:likes',
    };
  }

  // 2. Daily Lucky Spin ready (when token balance is below 30)
  if (luckySpinReady === true && Number(tokenBalance ?? 0) < 30) {
    return {
      code: 'SPIN_READY',
      title: 'Your free Lucky Spin is ready 🎡',
      body: 'Spin now to win up to 50 free tokens for chatting on Luvstor.',
      deepLink: '/(tabs)/token',
      data: {
        code: 'SPIN_READY',
        screen: 'token',
      },
      dedupeKey: `smart:SPIN_READY:${dayKey}`,
      groupKey: 'smart:spin',
    };
  }

  // 3. Unverified profile (>24h old, not pending review)
  if (needsPhotoVerify === true) {
    return {
      code: 'VERIFY_NUDGE',
      title: 'Get verified + earn 30 free tokens ✅',
      body: 'Verified profiles get more likes and matches on Luvstor.',
      deepLink: '/photo-verify',
      data: {
        code: 'VERIFY_NUDGE',
        screen: 'photo-verify',
      },
      dedupeKey: `smart:VERIFY_NUDGE:${weekKey}`,
      groupKey: 'smart:verify',
    };
  }

  // 4. Explore peak live voice/video call window (19:00–21:59 local, active last 7d)
  if (explorePeak === true) {
    return {
      code: 'EXPLORE_PEAK',
      title: 'People are live on Explore right now 🎙️',
      body: 'Jump into an instant voice or video call on Luvstor.',
      deepLink: '/(tabs)/explore',
      data: {
        code: 'EXPLORE_PEAK',
        screen: 'explore',
      },
      dedupeKey: `smart:EXPLORE_PEAK:${dayKey}`,
      groupKey: 'smart:explore',
    };
  }

  // 5. Win-back ladder (3d / 7d / 14d, stop after 30d)
  if (inactiveDays >= 3 && inactiveDays <= 30) {
    if (inactiveDays >= 14) {
      return {
        code: 'WINBACK_14D',
        title: 'Ready for a fresh match? ✨',
        body: 'New people joined near you on Luvstor — see who is around.',
        deepLink: '/(tabs)',
        data: {
          code: 'WINBACK_14D',
          screen: 'discover',
          inactiveDays: String(Math.floor(inactiveDays)),
        },
        dedupeKey: `smart:WINBACK_14D:${weekKey}`,
        groupKey: 'smart:winback',
      };
    }
    if (inactiveDays >= 7) {
      return {
        code: 'WINBACK_7D',
        title: "Don't miss out on Luvstor 💜",
        body: 'People near you are online right now. Come say hi!',
        deepLink: '/(tabs)',
        data: {
          code: 'WINBACK_7D',
          screen: 'discover',
          inactiveDays: String(Math.floor(inactiveDays)),
        },
        dedupeKey: `smart:WINBACK_7D:${weekKey}`,
        groupKey: 'smart:winback',
      };
    }
    return {
      code: 'WINBACK_3D',
      title: 'New faces are active nearby 🔥',
      body: 'Open Discover to see who joined near you.',
      deepLink: '/(tabs)',
      data: {
        code: 'WINBACK_3D',
        screen: 'discover',
        inactiveDays: String(Math.floor(inactiveDays)),
      },
      dedupeKey: `smart:WINBACK_3D:${dayKey}`,
      groupKey: 'smart:winback',
    };
  }

  return null;
}

module.exports = {
  firstName,
  shouldPushIncomingLike,
  buildMatchCopy,
  buildLikeCopy,
  buildProfileViewCopy,
  buildIcebreakerCopy,
  buildSmartRetentionCopy,
  THREE_HOURS_MS,
};
