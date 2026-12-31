/**
 * Automated guardrails for Google Play Console compliance (legal pages, HTTPS, CSAE).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../..');

test('AndroidManifest blocks cleartext HTTP in release', () => {
  const xml = fs.readFileSync(
    path.join(ROOT, 'frontend/android/app/src/main/AndroidManifest.xml'),
    'utf8',
  );
  assert.match(xml, /android:usesCleartextTraffic="false"/);
});

test('Public legal & account deletion web files exist without inline script in delete-account.html', () => {
  const pubDir = path.join(ROOT, 'backend/public');
  for (const file of [
    'child-safety.html',
    'privacy-policy.html',
    'delete-account.html',
    'delete-account.js',
    'terms.html',
  ]) {
    assert.equal(
      fs.existsSync(path.join(pubDir, file)),
      true,
      `missing backend/public/${file}`,
    );
  }
  const delHtml = fs.readFileSync(path.join(pubDir, 'delete-account.html'), 'utf8');
  assert.match(delHtml, /<script src="\/delete-account\.js" defer><\/script>/);
  assert.doesNotMatch(delHtml, /<script(?![^>]*src=)/i);
});

test('Report schema includes both underage and explicit child_safety reasons', () => {
  const Report = require('../models/Report');
  const reasons = Report.schema.path('reason').enumValues;
  assert.equal(reasons.includes('underage'), true);
  assert.equal(reasons.includes('child_safety'), true);
});

const BLOCKED_MEDIA_PERMS = [
  'android.permission.READ_MEDIA_IMAGES',
  'android.permission.READ_MEDIA_VIDEO',
  'android.permission.READ_MEDIA_AUDIO',
  'android.permission.READ_MEDIA_VISUAL_USER_SELECTED',
  'android.permission.READ_EXTERNAL_STORAGE',
];

test('app.json does not request broad media permissions and blocks them', () => {
  const appJson = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'frontend/app.json'), 'utf8'),
  );
  const perms = appJson.expo?.android?.permissions || [];
  const blocked = appJson.expo?.android?.blockedPermissions || [];
  for (const p of BLOCKED_MEDIA_PERMS) {
    assert.equal(perms.includes(p), false, `app.json permissions must not include ${p}`);
    assert.equal(blocked.includes(p), true, `app.json blockedPermissions must include ${p}`);
  }
});

test('AndroidManifest removes broad media permissions and caps WRITE_EXTERNAL_STORAGE at API 28', () => {
  const xml = fs.readFileSync(
    path.join(ROOT, 'frontend/android/app/src/main/AndroidManifest.xml'),
    'utf8',
  );
  for (const p of BLOCKED_MEDIA_PERMS) {
    assert.match(
      xml,
      new RegExp(`<uses-permission[^>]*android:name="${p.replace(/\./g, '\\.')}"[^>]*tools:node="remove"`),
      `AndroidManifest.xml must remove ${p}`,
    );
  }
  assert.match(
    xml,
    /<uses-permission[^>]*android:name="android\.permission\.WRITE_EXTERNAL_STORAGE"[^>]*android:maxSdkVersion="28"[^>]*tools:replace="android:maxSdkVersion"/,
  );
});

test('appPermissions.ts and profile.tsx contain no broad media permission requests', () => {
  for (const rel of [
    'frontend/utils/appPermissions.ts',
    'frontend/app/(tabs)/profile.tsx',
  ]) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    for (const shortName of [
      'READ_MEDIA_IMAGES',
      'READ_MEDIA_VIDEO',
      'READ_MEDIA_AUDIO',
      'READ_EXTERNAL_STORAGE',
    ]) {
      assert.equal(src.includes(shortName), false, `${rel} must not reference ${shortName}`);
    }
  }
});

test('Final merged release AndroidManifest.xml excludes all broad media permissions', () => {
  const mergedPath = path.join(
    ROOT,
    'frontend/android/app/build/intermediates/merged_manifest/release/processReleaseMainManifest/AndroidManifest.xml',
  );
  if (!fs.existsSync(mergedPath)) return;
  const xml = fs.readFileSync(mergedPath, 'utf8');
  for (const p of BLOCKED_MEDIA_PERMS) {
    assert.equal(xml.includes(p), false, `merged release manifest must not contain ${p}`);
  }
});
