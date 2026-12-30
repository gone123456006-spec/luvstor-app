/**
 * Unit tests for device-adaptive UI classification across Apple iOS,
 * Samsung One UI (flagship & budget), Google Pixel, and Android OEMs.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const GB = 1024 ** 3;

async function loadClassifier() {
  const file = path.resolve(__dirname, '../../frontend/utils/deviceUiClassifier.ts');
  return import(pathToFileURL(file).href);
}

test('Apple iPhone (iOS) gets Cupertino Liquid Glass + high tier + bounce overscroll', async () => {
  const { classifyDeviceProfile } = await loadClassifier();
  const p = classifyDeviceProfile({
    os: 'ios',
    brand: 'Apple',
    manufacturer: 'Apple',
    modelName: 'iPhone 15 Pro',
    deviceYearClass: 2024,
    totalMemoryBytes: 8 * GB,
  });
  assert.equal(p.platformFamily, 'ios');
  assert.equal(p.perfTier, 'high');
  assert.equal(p.isApple, true);
  assert.equal(p.isSamsung, false);
  assert.equal(p.isAndroid, false);
  assert.equal(p.useNativeBlur, true);
  assert.equal(p.enableGlassSheen, true);
  assert.equal(p.enableShadows, true);
  assert.equal(p.useBounceOverscroll, true);
  assert.equal(p.useRipple, false);
  assert.equal(p.lazyTabs, false);
  assert.equal(p.freezeInactiveTabs, false);
  assert.equal(p.cardRadius, 20);
  assert.equal(p.sheetRadius, 28);
});

test('Samsung Galaxy S24 (flagship) gets One UI radii, ripple, no blur, high tier', async () => {
  const { classifyDeviceProfile } = await loadClassifier();
  const p = classifyDeviceProfile({
    os: 'android',
    brand: 'samsung',
    manufacturer: 'Samsung',
    modelName: 'SM-S921B',
    deviceYearClass: 2024,
    totalMemoryBytes: 8 * GB,
  });
  assert.equal(p.platformFamily, 'samsung');
  assert.equal(p.perfTier, 'high');
  assert.equal(p.isSamsung, true);
  assert.equal(p.isApple, false);
  assert.equal(p.isAndroid, true);
  assert.equal(p.cardRadius, 24);
  assert.equal(p.sheetRadius, 28);
  assert.equal(p.useNativeBlur, false);
  assert.equal(p.useRipple, true);
  assert.equal(p.useBounceOverscroll, false);
  assert.equal(p.lazyTabs, false);
});

test('Samsung Galaxy A14 / Budget Android (<4.5GB RAM) gets lite tier with lazy tabs and zero shadows', async () => {
  const { classifyDeviceProfile } = await loadClassifier();
  const p = classifyDeviceProfile({
    os: 'android',
    brand: 'samsung',
    manufacturer: 'Samsung',
    modelName: 'SM-A145F',
    deviceYearClass: 2022,
    totalMemoryBytes: 3 * GB,
  });
  assert.equal(p.platformFamily, 'samsung');
  assert.equal(p.perfTier, 'lite');
  assert.equal(p.isLite, true);
  assert.equal(p.enableShadows, false);
  assert.equal(p.enableGlassSheen, false);
  assert.equal(p.lazyTabs, true);
  assert.equal(p.freezeInactiveTabs, true);
  assert.equal(p.imageTransitionMs, 0);
  assert.equal(p.navAnimationDuration, 160);
  assert.equal(p.listPresets.chat.windowSize, 5);
  assert.equal(p.listPresets.chat.maxToRenderPerBatch, 4);
});

test('Google Pixel and Xiaomi/Redmi mid-range (6GB RAM, 2021) get balanced tier', async () => {
  const { classifyDeviceProfile } = await loadClassifier();
  const pixel = classifyDeviceProfile({
    os: 'android',
    brand: 'google',
    manufacturer: 'Google',
    modelName: 'Pixel 5a',
    deviceYearClass: 2021,
    totalMemoryBytes: 6 * GB,
  });
  assert.equal(pixel.platformFamily, 'pixel');
  assert.equal(pixel.perfTier, 'balanced');
  assert.equal(pixel.useNativeBlur, false);
  assert.equal(pixel.cardRadius, 20);
  assert.equal(pixel.imageTransitionMs, 0);
  assert.equal(pixel.lazyTabs, false);

  const redmi = classifyDeviceProfile({
    os: 'android',
    brand: 'Redmi',
    manufacturer: 'Xiaomi',
    modelName: 'Redmi Note 10 Pro',
    deviceYearClass: 2021,
    totalMemoryBytes: 6 * GB,
  });
  assert.equal(redmi.platformFamily, 'android_oem');
  assert.equal(redmi.perfTier, 'balanced');
  assert.equal(redmi.useRipple, true);
});
