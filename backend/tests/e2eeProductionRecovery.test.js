/**
 * Regression tests for production E2EE bugs that caused
 * "New message" / "Waiting for this message" in released Android builds.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const express = require('express');
const jwt = require('jsonwebtoken');

const {
  buildAAD,
  generateDeviceKeys,
  exportPublicBundle,
  x3dhInitiator,
  x3dhResponder,
  initRatchetSender,
  initRatchetReceiver,
  ratchetEncrypt,
  ratchetDecrypt,
} = require('../services/e2eeProtocol');

const ROOT = path.resolve(__dirname, '../..');
const USER_A = '64a000000000000000000011';
const USER_B = '64b000000000000000000022';
const ROOM_AB = [USER_A, USER_B].sort().join('_');

function makeToken(userId, deviceId) {
  return jwt.sign({ userId, deviceId }, process.env.JWT_SECRET, {
    algorithm: 'HS256',
    expiresIn: '1h',
  });
}

test('Re-registering same Android deviceId after reinstall replaces dead old OPKs', async () => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-e2ee-recovery-32chars';

  const DeviceKeyBundle = require('../models/DeviceKeyBundle');
  const User = require('../models/User');
  const deviceSessionCache = require('../utils/deviceSessionCache');
  const e2eeRouter = require('../routes/e2ee');

  const store = [];
  const origFindOne = DeviceKeyBundle.findOne;
  const origFindOneAndUpdate = DeviceKeyBundle.findOneAndUpdate;
  const origUserFindById = User.findById;
  const origGetCached = deviceSessionCache.getCachedActiveDevice;

  const findDoc = (filter) =>
    store.find(
      (d) =>
        (!filter._id || String(d._id) === String(filter._id)) &&
        (!filter.userId || String(d.userId) === String(filter.userId)) &&
        (!filter.deviceId || d.deviceId === filter.deviceId) &&
        (filter.active === undefined || d.active === filter.active),
    ) || null;

  DeviceKeyBundle.findOne = (filter) => {
    const doc = findDoc(filter);
    return {
      select() {
        return this;
      },
      lean: async () => (doc ? JSON.parse(JSON.stringify(doc)) : null),
      then: (res, rej) => Promise.resolve(doc).then(res, rej),
    };
  };

  DeviceKeyBundle.findOneAndUpdate = (filter, update, opts) => {
    let doc = findDoc(filter);
    if (!doc && opts?.upsert) {
      doc = {
        _id: `b_${store.length + 1}`,
        userId: String(filter.userId),
        deviceId: filter.deviceId,
        oneTimePreKeys: [],
        save: async () => doc,
      };
      store.push(doc);
    }
    const snapshot = doc ? JSON.parse(JSON.stringify(doc)) : null;
    if (snapshot && opts?.projection?.oneTimePreKeys?.$slice === -1 && Array.isArray(snapshot.oneTimePreKeys)) {
      snapshot.oneTimePreKeys = snapshot.oneTimePreKeys.slice(-1);
    }
    if (doc && update?.$set) {
      Object.assign(doc, update.$set);
    }
    if (doc && update?.$pop?.oneTimePreKeys === 1 && Array.isArray(doc.oneTimePreKeys)) {
      doc.oneTimePreKeys.pop();
    }
    const ret = opts?.new === false ? snapshot : doc;
    return {
      lean: async () => (ret ? JSON.parse(JSON.stringify(ret)) : null),
      then: (res, rej) => Promise.resolve(ret).then(res, rej),
    };
  };

  DeviceKeyBundle.find = (filter) => {
    const matched = store.filter(
      (d) =>
        (!filter.userId || String(d.userId) === String(filter.userId)) &&
        (filter.active === undefined || d.active === filter.active),
    );
    return {
      sort() {
        return this;
      },
      limit() {
        return this;
      },
      select() {
        return this;
      },
      lean: async () => matched.map((d) => JSON.parse(JSON.stringify(d))),
    };
  };

  User.findById = (id) => ({
    select() {
      return this;
    },
    lean: async () => ({
      _id: String(id),
      activeDeviceId: 'a:same-android-hw-id',
      isBanned: false,
    }),
  });

  deviceSessionCache.getCachedActiveDevice = () => 'a:same-android-hw-id';

  const app = express();
  app.use(express.json());
  app.use('/api/e2ee', e2eeRouter);
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const tokB = makeToken(USER_B, 'a:same-android-hw-id');
    const tokA = makeToken(USER_A, 'a:same-android-hw-id');

    // Install #1 for User B (keyIds 1..3)
    const bobV1 = generateDeviceKeys({ oneTimePreKeyCount: 3 });
    const pubV1 = exportPublicBundle(bobV1, 'a:same-android-hw-id');
    const res1 = await fetch(`${base}/api/e2ee/keys/register`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokB}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        deviceId: 'a:same-android-hw-id',
        registrationId: 1111,
        identityKeyPub: pubV1.identityKeyPub,
        identitySignPub: pubV1.identitySignPub,
        signedPreKey: pubV1.signedPreKey,
        oneTimePreKeys: pubV1.oneTimePreKeys,
      }),
    });
    assert.equal(res1.status, 200);

    // Install #2 for User B on the EXACT same hardware deviceId with overlapping keyIds 1..3
    const bobV2 = generateDeviceKeys({ oneTimePreKeyCount: 3 });
    const pubV2 = exportPublicBundle(bobV2, 'a:same-android-hw-id');
    const res2 = await fetch(`${base}/api/e2ee/keys/register`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokB}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        deviceId: 'a:same-android-hw-id',
        registrationId: 2222,
        identityKeyPub: pubV2.identityKeyPub,
        identitySignPub: pubV2.identitySignPub,
        signedPreKey: pubV2.signedPreKey,
        oneTimePreKeys: pubV2.oneTimePreKeys,
      }),
    });
    assert.equal(res2.status, 200);

    // Stored OPKs must match bobV2 (NOT stale bobV1!)
    const saved = findDoc({ userId: USER_B, deviceId: 'a:same-android-hw-id' });
    assert.equal(saved.registrationId, 2222);
    assert.equal(saved.oneTimePreKeys.length, 3);
    assert.equal(saved.oneTimePreKeys[0].publicKey, pubV2.oneTimePreKeys[0].publicKey);

    // User A encrypts using Bob's v2 bundle -> Bob v2 decrypts cleanly
    const alice = generateDeviceKeys({ oneTimePreKeyCount: 3 });
    const bundleRes = await fetch(`${base}/api/e2ee/keys/bundle/${USER_B}`, {
      headers: { Authorization: `Bearer ${tokA}` },
    });
    assert.equal(bundleRes.status, 200);
    const { bundles } = await bundleRes.json();
    assert.equal(bundles.length, 1);
    assert.equal(bundles[0].identityKeyPub, pubV2.identityKeyPub);
    assert.equal(
      pubV2.oneTimePreKeys.some((k) => k.publicKey === bundles[0].oneTimePreKey.publicKey),
      true,
    );

    const init = x3dhInitiator(alice, bundles[0]);
    const aSession = initRatchetSender(init.sharedSecret, bundles[0].signedPreKey.publicKey);
    const aad = buildAAD({
      senderId: USER_A,
      receiverId: USER_B,
      roomId: ROOM_AB,
      senderDeviceId: 'a:same-android-hw-id',
      recipientDeviceId: 'a:same-android-hw-id',
    });
    const env = ratchetEncrypt(aSession, 'Hello after reinstall!', aad);
    const bSecret = x3dhResponder(bobV2, init.x3dhHeader);
    const bSession = initRatchetReceiver(bSecret, bobV2.signedPreKey);
    assert.equal(ratchetDecrypt(bSession, env, aad), 'Hello after reinstall!');
  } finally {
    DeviceKeyBundle.findOne = origFindOne;
    DeviceKeyBundle.findOneAndUpdate = origFindOneAndUpdate;
    User.findById = origUserFindById;
    deviceSessionCache.getCachedActiveDevice = origGetCached;
    await new Promise((r) => server.close(r));
  }
});

test('Self-copy AAD matches target.recipientUserId and decrypts cleanly', () => {
  const alice = generateDeviceKeys({ oneTimePreKeyCount: 2 });
  const aliceBundle = exportPublicBundle(alice, 'alice-dev-1');
  aliceBundle.oneTimePreKey = aliceBundle.oneTimePreKeys[0];

  const init = x3dhInitiator(alice, aliceBundle);
  const outSess = initRatchetSender(init.sharedSecret, aliceBundle.signedPreKey.publicKey);
  const aadSelf = buildAAD({
    senderId: USER_A,
    receiverId: USER_A, // target.recipientUserId for self-copy
    roomId: ROOM_AB,
    senderDeviceId: 'alice-dev-1',
    recipientDeviceId: 'alice-dev-1',
  });
  const env = ratchetEncrypt(outSess, '{"text":"My sent msg"}', aadSelf);

  // Confirm wrong AAD (msg.receiverId = USER_B) fails as expected
  const wrongAad = buildAAD({
    senderId: USER_A,
    receiverId: USER_B,
    roomId: ROOM_AB,
    senderDeviceId: 'alice-dev-1',
    recipientDeviceId: 'alice-dev-1',
  });
  const inSessBad = initRatchetReceiver(
    x3dhResponder(alice, init.x3dhHeader),
    alice.signedPreKey,
  );
  assert.throws(() => ratchetDecrypt(inSessBad, env, wrongAad));

  // Confirm target.recipientUserId AAD succeeds
  const inSessOk = initRatchetReceiver(
    x3dhResponder(alice, init.x3dhHeader),
    alice.signedPreKey,
  );
  assert.equal(ratchetDecrypt(inSessOk, env, aadSelf), '{"text":"My sent msg"}');
});

test('Frontend E2EE production hardening invariants and zero "Waiting for this message" strings', () => {
  const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

  const sessionMgr = read('frontend/utils/e2ee/sessionManager.ts');
  assert.match(sessionMgr, /withSessionLock/);
  assert.match(sessionMgr, /peekJwtDeviceId/);
  assert.match(sessionMgr, /primaryReceiverId = target\.recipientUserId \|\| receiverId/);
  assert.match(sessionMgr, /peerIdentityKeyPub/);
  assert.match(sessionMgr, /resetPeerRatchetSession/);

  const keyStore = read('frontend/utils/e2ee/keyStore.ts');
  assert.match(keyStore, /wrapKeyPromise/);
  assert.match(keyStore, /deletePeerRatchetSessions/);

  const x3dh = read('frontend/utils/e2ee/x3dh.ts');
  assert.match(x3dh, /keyId:\s*registrationId/);
  assert.match(x3dh, /registrationId \* 1000 \+ 1/);

  const socketCtx = read('frontend/contexts/SocketContext.tsx');
  assert.match(socketCtx, /e2ee:session-reset/);
  assert.match(socketCtx, /resetPeerRatchetSession/);

  const backendSocket = read('backend/socket/index.js');
  assert.match(backendSocket, /socket\.on\('e2ee:session-reset'/);

  for (const rel of [
    'frontend/app/messages/[id].tsx',
    'frontend/app/groups/[id].tsx',
    'frontend/contexts/SocketContext.tsx',
  ]) {
    const src = read(rel);
    // Must never assign or return "Waiting for this message" as a fallback display string
    assert.equal(
      /:\s*["']Waiting for this message["']|\?\?\s*["']Waiting for this message["']/.test(src),
      false,
      `${rel} must not render "Waiting for this message" as a fallback`,
    );
  }
});
