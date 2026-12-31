/**
 * Unit tests for dynamic remote server config parser and validator.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

async function loadParser() {
  const file = path.resolve(
    __dirname,
    '../../frontend/utils/remoteServerConfigParser.ts',
  );
  return import(pathToFileURL(file).href);
}

test('parses valid HTTPS Railway/Render/Oracle config and strips trailing slash/path', async () => {
  const { parseRemoteServerConfig } = await loadParser();
  const parsed = parseRemoteServerConfig({
    apiUrl: 'https://luvstor.up.railway.app/api/v1/',
    mediaUrl: 'https://media.example.com/files/',
    shareUrl: 'https://luvstor.app/',
    fallbackUrls: [
      'https://luvstor-api.onrender.com/',
      'https://oracle.example.com:8443/health',
    ],
    version: 3,
    updatedAt: ' 2026-12-31T18:00:00Z ',
  });

  assert.deepEqual(parsed, {
    apiUrl: 'https://luvstor.up.railway.app',
    mediaUrl: 'https://media.example.com',
    shareUrl: 'https://luvstor.app',
    fallbackUrls: [
      'https://luvstor-api.onrender.com',
      'https://oracle.example.com:8443',
    ],
    version: 3,
    updatedAt: '2026-12-31T18:00:00Z',
  });
});

test('defaults mediaUrl and shareUrl to apiUrl when omitted or invalid', async () => {
  const { parseRemoteServerConfig } = await loadParser();
  const parsed = parseRemoteServerConfig({
    apiUrl: 'https://luvstor-api.up.railway.app',
    mediaUrl: 'http://insecure.example.com',
    shareUrl: 'not-a-url',
  });

  assert.deepEqual(parsed, {
    apiUrl: 'https://luvstor-api.up.railway.app',
    mediaUrl: 'https://luvstor-api.up.railway.app',
    shareUrl: 'https://luvstor-api.up.railway.app',
    fallbackUrls: [],
  });
});

test('deduplicates fallbackUrls, removes apiUrl duplicate and invalids, and caps to 5', async () => {
  const { parseRemoteServerConfig } = await loadParser();
  const parsed = parseRemoteServerConfig({
    apiUrl: 'https://primary.example.com',
    fallbackUrls: [
      'https://primary.example.com/',
      'http://bad.example.com',
      'https://fb1.example.com',
      'https://fb1.example.com/extra',
      'https://fb2.example.com',
      'https://fb3.example.com',
      'https://fb4.example.com',
      'https://fb5.example.com',
      'https://fb6.example.com',
      'javascript:alert(1)',
    ],
  });

  assert.deepEqual(parsed.fallbackUrls, [
    'https://fb1.example.com',
    'https://fb2.example.com',
    'https://fb3.example.com',
    'https://fb4.example.com',
    'https://fb5.example.com',
  ]);
});

test('rejects insecure, credentialed, localhost, missing apiUrl, and malformed payloads', async () => {
  const { parseRemoteServerConfig, normalizeHttpsOrigin } = await loadParser();

  assert.equal(normalizeHttpsOrigin('http://example.com'), null);
  assert.equal(normalizeHttpsOrigin('javascript:alert(1)'), null);
  assert.equal(normalizeHttpsOrigin('https://user:pass@example.com'), null);
  assert.equal(normalizeHttpsOrigin('https://localhost:5001'), null);
  assert.equal(normalizeHttpsOrigin('https://127.0.0.1:5001'), null);
  assert.equal(normalizeHttpsOrigin('https://0.0.0.0'), null);
  assert.equal(normalizeHttpsOrigin('https://[::1]'), null);
  assert.equal(normalizeHttpsOrigin('https://my-mac.local'), null);
  assert.equal(normalizeHttpsOrigin(''), null);
  assert.equal(normalizeHttpsOrigin(null), null);

  assert.equal(parseRemoteServerConfig(null), null);
  assert.equal(parseRemoteServerConfig([]), null);
  assert.equal(parseRemoteServerConfig(''), null);
  assert.equal(parseRemoteServerConfig('{not json'), null);
  assert.equal(parseRemoteServerConfig({ mediaUrl: 'https://a.com' }), null);
  assert.equal(
    parseRemoteServerConfig({ apiUrl: 'http://insecure.example.com' }),
    null,
  );
  assert.equal(
    parseRemoteServerConfig({ apiUrl: 'https://admin:secret@example.com' }),
    null,
  );
});

test('accepts raw JSON string payloads', async () => {
  const { parseRemoteServerConfig } = await loadParser();
  const parsed = parseRemoteServerConfig(
    JSON.stringify({
      apiUrl: 'https://luvstor-oracle.example.com',
      version: 2,
    }),
  );

  assert.equal(parsed.apiUrl, 'https://luvstor-oracle.example.com');
  assert.equal(parsed.mediaUrl, 'https://luvstor-oracle.example.com');
  assert.equal(parsed.shareUrl, 'https://luvstor-oracle.example.com');
  assert.equal(parsed.version, 2);
});

test('isValidRemoteConfigUrl accepts GitHub Gist raw HTTPS URL and rejects unsafe URLs', async () => {
  const { isValidRemoteConfigUrl } = await loadParser();

  assert.equal(
    isValidRemoteConfigUrl(
      'https://gist.githubusercontent.com/user/1234567890abcdef/raw/luvstor-server.json',
    ),
    true,
  );
  assert.equal(
    isValidRemoteConfigUrl('http://gist.githubusercontent.com/user/id/raw'),
    false,
  );
  assert.equal(isValidRemoteConfigUrl('https://localhost/config.json'), false);
  assert.equal(
    isValidRemoteConfigUrl('https://user:pass@example.com/config.json'),
    false,
  );
  assert.equal(isValidRemoteConfigUrl('not-a-url'), false);
});

test('buildCacheBustedConfigUrl appends _t bucket cleanly with and without existing query params', async () => {
  const { buildCacheBustedConfigUrl } = await loadParser();

  const plain = buildCacheBustedConfigUrl(
    'https://gist.githubusercontent.com/u/id/raw/luvstor-server.json',
    90_500,
    30_000,
  );
  assert.equal(
    plain,
    'https://gist.githubusercontent.com/u/id/raw/luvstor-server.json?_t=3',
  );

  const withQuery = buildCacheBustedConfigUrl(
    'https://example.com/config.json?alt=media&token=abc',
    120_000,
    30_000,
  );
  const parsed = new URL(withQuery);
  assert.equal(parsed.searchParams.get('alt'), 'media');
  assert.equal(parsed.searchParams.get('token'), 'abc');
  assert.equal(parsed.searchParams.get('_t'), '4');
});
