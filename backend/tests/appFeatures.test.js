const test = require('node:test');
const assert = require('node:assert/strict');
const configRouter = require('../routes/config');

test('normalizeFeatures defaults instaFeedUnlocked to false for missing/empty docs', () => {
  assert.deepEqual(configRouter.normalizeFeatures(null), {
    instaFeedUnlocked: false,
    updatedAt: null,
  });
  assert.deepEqual(configRouter.normalizeFeatures(undefined), {
    instaFeedUnlocked: false,
    updatedAt: null,
  });
  assert.deepEqual(configRouter.normalizeFeatures({ key: 'app_features' }), {
    instaFeedUnlocked: false,
    updatedAt: null,
  });
});

test('normalizeFeatures returns true and ISO updatedAt when unlocked', () => {
  const ts = new Date('2026-12-31T15:30:00.000Z');
  assert.deepEqual(
    configRouter.normalizeFeatures({
      value: { instaFeedUnlocked: true },
      updatedAt: ts,
    }),
    {
      instaFeedUnlocked: true,
      updatedAt: '2026-12-31T15:30:00.000Z',
    },
  );
});

test('normalizeFeatures strictly coerces non-boolean values to false', () => {
  assert.equal(
    configRouter.normalizeFeatures({ value: { instaFeedUnlocked: 'true' } })
      .instaFeedUnlocked,
    false,
  );
  assert.equal(
    configRouter.normalizeFeatures({ value: { instaFeedUnlocked: 'false' } })
      .instaFeedUnlocked,
    false,
  );
  assert.equal(
    configRouter.normalizeFeatures({ value: { instaFeedUnlocked: 1 } })
      .instaFeedUnlocked,
    false,
  );
  assert.equal(
    configRouter.normalizeFeatures({ value: { instaFeedUnlocked: false } })
      .instaFeedUnlocked,
    false,
  );
});
