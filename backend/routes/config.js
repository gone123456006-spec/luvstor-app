const express = require('express');
const AppSetting = require('../models/AppSetting');

const router = express.Router();

const FEATURES_KEY = 'app_features';
const FEATURES_CACHE_TTL_MS = 10_000;

let cache = {
  value: null,
  expiresAt: 0,
};

function clearFeaturesCache() {
  cache = { value: null, expiresAt: 0 };
}

function normalizeFeatures(doc) {
  const raw = doc && typeof doc === 'object' ? doc.value : null;
  const instaFeedUnlocked =
    Boolean(raw && typeof raw === 'object' && raw.instaFeedUnlocked === true);
  const updatedAt = doc?.updatedAt
    ? new Date(doc.updatedAt).toISOString()
    : null;
  return {
    instaFeedUnlocked,
    updatedAt,
  };
}

/**
 * GET /api/config/features
 * Public app feature flags controlled live from the Admin Panel.
 */
router.get('/features', async (_req, res) => {
  res.set('Cache-Control', 'no-store');
  const now = Date.now();
  if (cache.value && now < cache.expiresAt) {
    return res.json({ ok: true, ...cache.value });
  }
  try {
    const doc = await AppSetting.findOne({ key: FEATURES_KEY }).lean();
    const normalized = normalizeFeatures(doc);
    cache = { value: normalized, expiresAt: now + FEATURES_CACHE_TTL_MS };
    return res.json({ ok: true, ...normalized });
  } catch (err) {
    console.warn('[config/features] read failed:', err?.message || err);
    return res.json({
      ok: true,
      instaFeedUnlocked: false,
      updatedAt: null,
    });
  }
});

router.clearFeaturesCache = clearFeaturesCache;
router.normalizeFeatures = normalizeFeatures;

module.exports = router;
