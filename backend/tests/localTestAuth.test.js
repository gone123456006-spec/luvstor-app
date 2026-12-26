const test = require('node:test');
const assert = require('node:assert/strict');

const {
  isLocalTestAuthEnabled,
  getLocalTestAccounts,
  isLocalTestEmail,
  isLocalTestCredential,
} = require('../utils/localTestAuth');

const ENV_KEYS = [
  'NODE_ENV',
  'RENDER',
  'RENDER_EXTERNAL_URL',
  'RENDER_SERVICE_ID',
  'LOCAL_TEST_AUTH_ENABLED',
  'LOCAL_TEST_ACCOUNTS',
];

const TEST_ACCOUNTS =
  'luvstor.local.a@gmail.com:111111,luvstor.local.b@gmail.com:222222,luvstor.local.c@gmail.com:333333';

function snapshotEnv() {
  const saved = {};
  for (const k of ENV_KEYS) saved[k] = process.env[k];
  return saved;
}

function restoreEnv(saved) {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
}

function clearRenderEnv() {
  delete process.env.RENDER;
  delete process.env.RENDER_EXTERNAL_URL;
  delete process.env.RENDER_SERVICE_ID;
}

test('disabled when NODE_ENV=production even with flag and accounts set', (t) => {
  const saved = snapshotEnv();
  t.after(() => restoreEnv(saved));

  clearRenderEnv();
  process.env.NODE_ENV = 'production';
  process.env.LOCAL_TEST_AUTH_ENABLED = 'true';
  process.env.LOCAL_TEST_ACCOUNTS = TEST_ACCOUNTS;

  assert.equal(isLocalTestAuthEnabled(), false);
  assert.equal(getLocalTestAccounts().size, 0);
  assert.equal(isLocalTestEmail('luvstor.local.a@gmail.com'), false);
  assert.equal(isLocalTestCredential('luvstor.local.a@gmail.com', '111111'), false);
});

test('disabled on Render host even when NODE_ENV=development', (t) => {
  const saved = snapshotEnv();
  t.after(() => restoreEnv(saved));

  clearRenderEnv();
  process.env.NODE_ENV = 'development';
  process.env.LOCAL_TEST_AUTH_ENABLED = 'true';
  process.env.LOCAL_TEST_ACCOUNTS = TEST_ACCOUNTS;

  process.env.RENDER = 'true';
  assert.equal(isLocalTestAuthEnabled(), false);
  assert.equal(isLocalTestCredential('luvstor.local.a@gmail.com', '111111'), false);

  clearRenderEnv();
  process.env.RENDER_SERVICE_ID = 'srv-123';
  assert.equal(isLocalTestAuthEnabled(), false);
  assert.equal(isLocalTestEmail('luvstor.local.b@gmail.com'), false);
});

test('disabled when LOCAL_TEST_AUTH_ENABLED is unset or false', (t) => {
  const saved = snapshotEnv();
  t.after(() => restoreEnv(saved));

  clearRenderEnv();
  process.env.NODE_ENV = 'development';
  process.env.LOCAL_TEST_ACCOUNTS = TEST_ACCOUNTS;

  delete process.env.LOCAL_TEST_AUTH_ENABLED;
  assert.equal(isLocalTestAuthEnabled(), false);
  assert.equal(isLocalTestCredential('luvstor.local.a@gmail.com', '111111'), false);

  process.env.LOCAL_TEST_AUTH_ENABLED = 'false';
  assert.equal(isLocalTestAuthEnabled(), false);
  assert.equal(isLocalTestEmail('luvstor.local.a@gmail.com'), false);
});

test('accepts configured local test accounts and rejects wrong OTPs or unlisted emails', (t) => {
  const saved = snapshotEnv();
  t.after(() => restoreEnv(saved));

  clearRenderEnv();
  process.env.NODE_ENV = 'development';
  process.env.LOCAL_TEST_AUTH_ENABLED = 'true';
  process.env.LOCAL_TEST_ACCOUNTS = TEST_ACCOUNTS;

  assert.equal(isLocalTestAuthEnabled(), true);
  assert.equal(isLocalTestEmail('Luvstor.Local.A@gmail.com'), true);
  assert.equal(isLocalTestCredential('luvstor.local.a@gmail.com', '111111'), true);
  assert.equal(isLocalTestCredential('luvstor.local.b@gmail.com', '222222'), true);
  assert.equal(isLocalTestCredential('luvstor.local.c@gmail.com', '333333'), true);

  // Wrong OTP or cross-account OTP rejected
  assert.equal(isLocalTestCredential('luvstor.local.a@gmail.com', '999999'), false);
  assert.equal(isLocalTestCredential('luvstor.local.a@gmail.com', '222222'), false);

  // Unlisted email rejected
  assert.equal(isLocalTestEmail('someone.else@gmail.com'), false);
  assert.equal(isLocalTestCredential('someone.else@gmail.com', '111111'), false);
});
