const crypto = require('crypto');
const mongoose = require('mongoose');
const {
  getEffectivePlan,
  hasUnlimitedLikes,
  FREE_DAILY_LIKE_LIMIT,
} = require('./subscriptions');
const { hasDiscoverPremium } = require('./discoverPremium');

const LIKE_BURST_WINDOW_MS = 60 * 1000;
const LIKE_BURST_THRESHOLD = 12;
const ROLLING_24H_MS = 24 * 60 * 60 * 1000;
const SHADOW_THROTTLE_THRESHOLD = 55;
const TZ_OFFSET_MINUTES =
  parseInt(process.env.NOTIFICATION_TZ_OFFSET_MINUTES, 10) || 330;

/** Common stock photo agencies / watermarks in filenames */
const STOCK_FILENAME_RE =
  /(shutterstock|gettyimages|getty|istockphoto|istock|dreamstime|123rf|alamy|depositphotos|vecteezy|pexels|unsplash|freepik|stock[-_]?photo|watermark)/i;

/** Known uncropped stock preview dimensions (w x h, symmetric) */
const STOCK_DIMENSION_SET = new Set([
  '612x408',
  '408x612',
  '612x612',
  '626x417',
  '417x626',
  '1000x667',
  '667x1000',
  '1024x683',
  '683x1024',
  '800x533',
  '533x800',
]);

const SPAM_URL_RE =
  /(https?:\/\/|www\.|t\.me\/|wa\.me\/|bit\.ly\/|tinyurl\.com\/|onlyfans\.com)/i;
const SPAM_PHONE_RE = /(?:\+?\d[\s\-().]*){10,13}/;
const SPAM_PHRASE_RE =
  /\b(telegram|whatsapp\s*me|call\s*girl|escort|paid\s*call|video\s*call\s*rate|crypto\s*signal|forex\s*profit|guaranteed\s*return|dm\s*for\s*price|upi\s*me\s*first|sugar\s*daddy\s*cash)\b/i;

function localDayKey(now = new Date(), tzOffsetMinutes = TZ_OFFSET_MINUTES) {
  const shifted = new Date(now.getTime() + tzOffsetMinutes * 60_000);
  return shifted.toISOString().slice(0, 10);
}

function nextLocalMidnight(now = new Date(), tzOffsetMinutes = TZ_OFFSET_MINUTES) {
  const shifted = new Date(now.getTime() + tzOffsetMinutes * 60_000);
  shifted.setUTCHours(24, 0, 0, 0);
  return new Date(shifted.getTime() - tzOffsetMinutes * 60_000);
}

function normalizeBio(bio) {
  return String(bio || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * SHA-256 fingerprint of normalized bio. Returns null for short bios (< 18 chars)
 * so generic phrases like "Looking for friends" never trigger false positives.
 */
function computeBioHash(bio) {
  const norm = normalizeBio(bio);
  if (norm.length < 18) return null;
  return crypto.createHash('sha256').update(norm).digest('hex').slice(0, 24);
}

function detectSpamBioPatterns(bio) {
  const raw = String(bio || '');
  const reasons = [];
  if (SPAM_URL_RE.test(raw)) reasons.push('external_url_in_bio');
  if (SPAM_PHONE_RE.test(raw)) reasons.push('phone_number_in_bio');
  if (SPAM_PHRASE_RE.test(raw)) reasons.push('spam_phrase_in_bio');
  return { flagged: reasons.length > 0, reasons };
}

/**
 * Pure-JS image dimension reader (PNG, JPEG SOF0/1/2, GIF, WebP).
 * Returns { width, height } or null if format is unknown/truncated.
 */
function parseImageDimensions(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 24) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A + IHDR
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    const width = buffer.readUInt32BE(16);
    const height = buffer.readUInt32BE(20);
    if (width > 0 && height > 0) return { width, height };
  }

  // GIF: GIF87a / GIF89a
  if (buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46) {
    const width = buffer.readUInt16LE(6);
    const height = buffer.readUInt16LE(8);
    if (width > 0 && height > 0) return { width, height };
  }

  // WebP: RIFF....WEBP
  if (
    buffer.length >= 30 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  ) {
    const chunk = buffer.toString('ascii', 12, 16);
    if (chunk === 'VP8X' && buffer.length >= 30) {
      const width = 1 + buffer.readUIntLE(24, 3);
      const height = 1 + buffer.readUIntLE(27, 3);
      if (width > 0 && height > 0) return { width, height };
    }
    if (chunk === 'VP8 ' && buffer.length >= 30) {
      const width = buffer.readUInt16LE(26) & 0x3fff;
      const height = buffer.readUInt16LE(28) & 0x3fff;
      if (width > 0 && height > 0) return { width, height };
    }
    if (chunk === 'VP8L' && buffer.length >= 25) {
      const bits = buffer.readUInt32LE(21);
      const width = (bits & 0x3fff) + 1;
      const height = ((bits >> 14) & 0x3fff) + 1;
      if (width > 0 && height > 0) return { width, height };
    }
  }

  // JPEG: FF D8 ... scan markers for SOF0 (C0), SOF1 (C1), SOF2 (C2)
  if (buffer[0] === 0xff && buffer[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < buffer.length) {
      if (buffer[offset] !== 0xff) {
        offset += 1;
        continue;
      }
      const marker = buffer[offset + 1];
      if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) {
        offset += 2;
        continue;
      }
      if (offset + 4 > buffer.length) break;
      const segmentLen = buffer.readUInt16BE(offset + 2);
      if (segmentLen < 2) break;
      if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
        if (offset + 9 <= buffer.length) {
          const height = buffer.readUInt16BE(offset + 5);
          const width = buffer.readUInt16BE(offset + 7);
          if (width > 0 && height > 0) return { width, height };
        }
        break;
      }
      offset += 2 + segmentLen;
    }
  }

  return null;
}

function analyzeImageSuspicion({ width, height, sizeBytes, originalName = '' } = {}) {
  const reasons = [];
  if (originalName && STOCK_FILENAME_RE.test(String(originalName))) {
    reasons.push('stock_filename');
  }
  if (Number(sizeBytes) > 0 && Number(sizeBytes) < 6000) {
    reasons.push('tiny_file_size');
  }
  if (width > 0 && height > 0) {
    if (STOCK_DIMENSION_SET.has(`${width}x${height}`)) {
      reasons.push('stock_dimensions');
    }
    if (width < 160 || height < 160) {
      reasons.push('tiny_dimensions');
    }
    const ratio = width / height;
    if (ratio > 3.2 || ratio < 0.31) {
      reasons.push('extreme_aspect_ratio');
    }
  }
  return { suspicious: reasons.length > 0, reasons };
}

function computeSpamScore({
  copiedBioMatches = 0,
  spamBioPattern = false,
  stockImageHits = 0,
  rapidLikeBursts = 0,
  reports24h = 0,
  reports7d = 0,
  fakeOrSpamReports = 0,
  duplicatePhotoMatches = 0,
  photoVerified = false,
} = {}) {
  let nonReportScore = 0;
  let reportScore = 0;
  const reasons = [];

  if (copiedBioMatches >= 4) {
    nonReportScore += 45;
    reasons.push('copied_bio_high');
  } else if (copiedBioMatches >= 2) {
    nonReportScore += 30;
    reasons.push('copied_bio');
  }

  if (spamBioPattern) {
    nonReportScore += 30;
    reasons.push('spam_bio_pattern');
  }

  if (stockImageHits >= 2) {
    nonReportScore += 35;
    reasons.push('stock_images_repeat');
  } else if (stockImageHits >= 1) {
    nonReportScore += 20;
    reasons.push('stock_image');
  }

  if (duplicatePhotoMatches >= 2) {
    nonReportScore += 35;
    reasons.push('duplicate_photo');
  }

  if (rapidLikeBursts >= 3) {
    nonReportScore += 35;
    reasons.push('rapid_like_bursts_repeat');
  } else if (rapidLikeBursts >= 1) {
    nonReportScore += 20;
    reasons.push('rapid_like_burst');
  }

  if (reports24h >= 3) {
    reportScore += 65;
    reasons.push('rapid_reports_24h');
  } else if (reports24h >= 2) {
    reportScore += 35;
    reasons.push('reports_24h');
  }

  if (reports7d >= 3) {
    reportScore += 40;
    reasons.push('reports_7d');
  }

  if (fakeOrSpamReports >= 2) {
    reportScore += 30;
    reasons.push('fake_or_spam_reports');
  }

  // Photo-verified accounts get protection against accidental non-report hits,
  // unless report velocity proves abuse.
  if (photoVerified && reports24h < 3 && reports7d < 4) {
    nonReportScore = Math.max(0, nonReportScore - 25);
  }

  const spamScore = Math.min(100, Math.max(0, nonReportScore + reportScore));
  const accountQualityScore = Math.max(5, 100 - spamScore);
  const shadowThrottled = spamScore >= SHADOW_THROTTLE_THRESHOLD;

  return { spamScore, accountQualityScore, shadowThrottled, reasons };
}

/** True when the viewer pays for any plan (Explore/Gold/Platinum/Black or Discover Plus). */
function isPayingViewer(viewer, now = new Date()) {
  if (!viewer) return false;
  return getEffectivePlan(viewer, now) !== 'free' || hasDiscoverPremium(viewer, now);
}

function resolveLikeWindow(user, now = new Date()) {
  const day = localDayKey(now);
  if (user?.dailyLikesWindowStart) {
    const start = new Date(user.dailyLikesWindowStart);
    if (!Number.isNaN(start.getTime())) {
      const active = now.getTime() - start.getTime() < ROLLING_24H_MS;
      return {
        isWindowActive: active,
        windowStart: active ? start : null,
        used: active ? Number(user.dailyLikesCount) || 0 : 0,
        resetAt: active ? new Date(start.getTime() + ROLLING_24H_MS) : null,
      };
    }
  }
  // Legacy fallback for accounts that only recorded dailyLikesDate
  if (user?.dailyLikesDate === day && (Number(user.dailyLikesCount) || 0) > 0) {
    return {
      isWindowActive: true,
      windowStart: null,
      used: Number(user.dailyLikesCount) || 0,
      resetAt: nextLocalMidnight(now),
    };
  }
  return {
    isWindowActive: false,
    windowStart: null,
    used: 0,
    resetAt: null,
  };
}

function getDailyLikeQuota(user, now = new Date()) {
  if (!user) {
    return {
      unlimited: false,
      limit: FREE_DAILY_LIKE_LIMIT,
      used: 0,
      remaining: FREE_DAILY_LIKE_LIMIT,
      resetAt: null,
    };
  }
  if (hasUnlimitedLikes(user, now)) {
    return {
      unlimited: true,
      limit: null,
      used: null,
      remaining: null,
      resetAt: null,
    };
  }
  const win = resolveLikeWindow(user, now);
  return {
    unlimited: false,
    limit: FREE_DAILY_LIKE_LIMIT,
    used: win.used,
    remaining: Math.max(0, FREE_DAILY_LIKE_LIMIT - win.used),
    resetAt: win.resetAt ? win.resetAt.toISOString() : null,
  };
}

/**
 * Checks & consumes 1 outgoing like against the rolling 24h free limit (10/24h).
 * Gold / Platinum / Black have unlimited likes, though bot-like bursts (>12/min)
 * are still tracked silently.
 */
async function checkAndConsumeDailyLike(userId, now = new Date()) {
  if (mongoose.connection.readyState !== 1) {
    return {
      allowed: true,
      unlimited: false,
      limit: FREE_DAILY_LIKE_LIMIT,
      used: 0,
      remaining: FREE_DAILY_LIKE_LIMIT,
      resetAt: null,
    };
  }
  const User = require('../models/User');
  const user = await User.findById(userId).select(
    'subscriptionPlan subscriptionExpiresAt dailyLikesCount dailyLikesDate dailyLikesWindowStart likeBurstWindowStart likeBurstCount spamSignals',
  );
  if (!user) {
    return {
      allowed: false,
      code: 'USER_NOT_FOUND',
      error: 'User not found',
    };
  }

  const unlimited = hasUnlimitedLikes(user, now);
  const day = localDayKey(now);
  const win = resolveLikeWindow(user, now);
  const currentUsed = win.used;

  if (!unlimited && currentUsed >= FREE_DAILY_LIKE_LIMIT) {
    return {
      allowed: false,
      code: 'DAILY_LIKE_LIMIT',
      error: `You've reached your ${FREE_DAILY_LIKE_LIMIT} free likes for today. Upgrade to Gold for unlimited likes or try again after 24 hours!`,
      limit: FREE_DAILY_LIKE_LIMIT,
      used: currentUsed,
      remaining: 0,
      resetAt: win.resetAt
        ? win.resetAt.toISOString()
        : new Date(now.getTime() + ROLLING_24H_MS).toISOString(),
      upgradeRequired: true,
    };
  }

  // Rolling 60s burst velocity check
  const prevStart = user.likeBurstWindowStart
    ? new Date(user.likeBurstWindowStart).getTime()
    : 0;
  const inBurstWindow = prevStart && now.getTime() - prevStart < LIKE_BURST_WINDOW_MS;
  const nextBurstCount = inBurstWindow ? (Number(user.likeBurstCount) || 0) + 1 : 1;
  const burstWindowStart = inBurstWindow ? new Date(prevStart) : now;
  const triggeredBurst = nextBurstCount === LIKE_BURST_THRESHOLD;

  const update = {
    $set: {
      likeBurstWindowStart: burstWindowStart,
      likeBurstCount: nextBurstCount,
    },
  };
  if (triggeredBurst) {
    update.$inc = { 'spamSignals.rapidLikeBursts': 1 };
  }

  let nextUsed = null;
  let nextResetAt = null;
  if (!unlimited) {
    if (win.isWindowActive) {
      update.$inc = { ...(update.$inc || {}), dailyLikesCount: 1 };
      update.$set.dailyLikesDate = day;
      if (!win.windowStart) {
        update.$set.dailyLikesWindowStart = now;
        nextResetAt = new Date(now.getTime() + ROLLING_24H_MS);
      } else {
        nextResetAt = win.resetAt;
      }
      nextUsed = currentUsed + 1;
    } else {
      update.$set.dailyLikesDate = day;
      update.$set.dailyLikesWindowStart = now;
      update.$set.dailyLikesCount = 1;
      nextUsed = 1;
      nextResetAt = new Date(now.getTime() + ROLLING_24H_MS);
    }
  }

  await User.findByIdAndUpdate(userId, update);

  if (triggeredBurst) {
    void evaluateUserSpamSignals(userId).catch(() => {});
  }

  if (unlimited) {
    return {
      allowed: true,
      unlimited: true,
      limit: null,
      used: null,
      remaining: null,
      resetAt: null,
    };
  }

  return {
    allowed: true,
    unlimited: false,
    limit: FREE_DAILY_LIKE_LIMIT,
    used: nextUsed,
    remaining: Math.max(0, FREE_DAILY_LIKE_LIMIT - nextUsed),
    resetAt: nextResetAt ? nextResetAt.toISOString() : null,
  };
}

/**
 * Re-computes spamScore, accountQualityScore & shadowThrottled for one user.
 */
async function evaluateUserSpamSignals(userId) {
  try {
    if (mongoose.connection.readyState !== 1) return null;
    const User = require('../models/User');
    const Report = require('../models/Report');

    const user = await User.findById(userId)
      .select('bio photo photoVerification spamSignals')
      .lean();
    if (!user) return null;

    const bioHash = computeBioHash(user.bio);
    const bioPattern = detectSpamBioPatterns(user.bio);
    const now = Date.now();
    const since24h = new Date(now - 24 * 60 * 60 * 1000);
    const since7d = new Date(now - 7 * 24 * 60 * 60 * 1000);

    const [
      copiedBioMatches,
      duplicatePhotoMatches,
      reports24hIds,
      reports7dIds,
      fakeOrSpamIds,
    ] = await Promise.all([
      bioHash
        ? User.countDocuments({
            _id: { $ne: user._id },
            bioHash,
            isDeactivated: { $ne: true },
          })
        : Promise.resolve(0),
      user.photo && String(user.photo).startsWith('/api/media/')
        ? User.countDocuments({
            _id: { $ne: user._id },
            photo: user.photo,
            isDeactivated: { $ne: true },
          })
        : Promise.resolve(0),
      Report.distinct('reporterId', {
        reportedUserId: user._id,
        createdAt: { $gte: since24h },
        status: { $ne: 'dismissed' },
      }),
      Report.distinct('reporterId', {
        reportedUserId: user._id,
        createdAt: { $gte: since7d },
        status: { $ne: 'dismissed' },
      }),
      Report.distinct('reporterId', {
        reportedUserId: user._id,
        reason: { $in: ['spam', 'fake_profile'] },
        createdAt: { $gte: since7d },
        status: { $ne: 'dismissed' },
      }),
    ]);

    const signals = {
      copiedBioMatches: Number(copiedBioMatches) || 0,
      spamBioPattern: bioPattern.flagged,
      stockImageHits: Number(user.spamSignals?.stockImageHits) || 0,
      rapidLikeBursts: Number(user.spamSignals?.rapidLikeBursts) || 0,
      reports24h: reports24hIds.length,
      reports7d: reports7dIds.length,
      duplicatePhotoMatches: Number(duplicatePhotoMatches) || 0,
    };

    const scored = computeSpamScore({
      ...signals,
      fakeOrSpamReports: fakeOrSpamIds.length,
      photoVerified: user.photoVerification?.status === 'approved',
    });

    await User.findByIdAndUpdate(user._id, {
      $set: {
        bioHash,
        spamScore: scored.spamScore,
        accountQualityScore: scored.accountQualityScore,
        shadowThrottled: scored.shadowThrottled,
        shadowThrottleReasons: scored.reasons,
        spamSignals: signals,
        spamUpdatedAt: new Date(),
      },
    });

    return { ...scored, bioHash, signals };
  } catch (err) {
    console.warn('evaluateUserSpamSignals failed:', err?.message || err);
    return null;
  }
}

async function recordSuspiciousImageUpload(userId, { buffer, originalName } = {}) {
  try {
    if (mongoose.connection.readyState !== 1) return null;
    const dims = parseImageDimensions(buffer);
    const check = analyzeImageSuspicion({
      width: dims?.width || 0,
      height: dims?.height || 0,
      sizeBytes: buffer?.length || 0,
      originalName,
    });
    if (!check.suspicious) return { suspicious: false, reasons: [] };

    const User = require('../models/User');
    await User.findByIdAndUpdate(userId, {
      $inc: { 'spamSignals.stockImageHits': 1 },
    });
    void evaluateUserSpamSignals(userId).catch(() => {});
    return check;
  } catch (err) {
    console.warn('recordSuspiciousImageUpload failed:', err?.message || err);
    return null;
  }
}

module.exports = {
  FREE_DAILY_LIKE_LIMIT,
  LIKE_BURST_WINDOW_MS,
  LIKE_BURST_THRESHOLD,
  SHADOW_THROTTLE_THRESHOLD,
  STOCK_DIMENSION_SET,
  localDayKey,
  nextLocalMidnight,
  normalizeBio,
  computeBioHash,
  detectSpamBioPatterns,
  parseImageDimensions,
  analyzeImageSuspicion,
  computeSpamScore,
  isPayingViewer,
  getDailyLikeQuota,
  checkAndConsumeDailyLike,
  evaluateUserSpamSignals,
  recordSuspiciousImageUpload,
};
