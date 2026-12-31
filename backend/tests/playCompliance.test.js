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
