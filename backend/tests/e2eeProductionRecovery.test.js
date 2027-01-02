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
  assert.match(sessionMgr, /hasValidX3dh/);
  assert.match(sessionMgr, /primaryReceiverId = String\(target\.recipientUserId \|\| ''\)\.trim\(\) \|\| receiverId/);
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

test('Mongoose Message schema omits empty x3dh subdocuments and real frontend sessionManager decrypts legacy empty x3dh', async () => {
  const mongoose = require('mongoose');
  const Message = require('../models/Message');
  const crypto = require('node:crypto');
  const Module = require('node:module');
  const ts = require(path.join(ROOT, 'frontend/node_modules/typescript'));

  // 1. Verify Mongoose does NOT materialize empty x3dh when omitted
  const followUp = new Message({
    roomId: ROOM_AB,
    senderId: new mongoose.Types.ObjectId(USER_A),
    receiverId: new mongoose.Types.ObjectId(USER_B),
    isEncrypted: true,
    encryptionVersion: 1,
    senderDeviceId: 'a:alice1',
    encryptedPayloads: [
      {
        recipientUserId: new mongoose.Types.ObjectId(USER_B),
        recipientDeviceId: 'a:bob1',
        protocolVersion: 1,
        header: { dh: 'abc', pn: 0, n: 1 },
        ciphertext: 'ct',
        nonce: 'nn',
      },
    ],
  });
  assert.equal(followUp.toObject().encryptedPayloads[0].x3dh, undefined);

  // Verify real x3dh IS preserved when provided
  const initial = new Message({
    roomId: ROOM_AB,
    senderId: new mongoose.Types.ObjectId(USER_A),
    receiverId: new mongoose.Types.ObjectId(USER_B),
    isEncrypted: true,
    encryptionVersion: 1,
    senderDeviceId: 'a:alice1',
    encryptedPayloads: [
      {
        recipientUserId: new mongoose.Types.ObjectId(USER_B),
        recipientDeviceId: 'a:bob1',
        protocolVersion: 1,
        header: { dh: 'abc', pn: 0, n: 0 },
        ciphertext: 'ct',
        nonce: 'nn',
        x3dh: {
          identityKeyPub: 'ik',
          ephemeralKeyPub: 'ek',
          signedPreKeyId: 123,
          oneTimePreKeyId: 123001,
        },
      },
    ],
  });
  assert.equal(initial.toObject().encryptedPayloads[0].x3dh.signedPreKeyId, 123);

  // 2. Load the REAL frontend sessionManager.ts + x3dh.ts + doubleRatchet.ts + cryptoPrimitives.ts
  //    with per-user mocked SecureStore/AsyncStorage and test full bidirectional + legacy empty x3dh!
  const feRoot = path.join(ROOT, 'frontend');
  const origResolve = Module._resolveFilename;
  const origTsExt = require.extensions['.ts'];
  const stores = new Map();
  let activeStore = null;
  let currentToken = null;
  let currentDevice = null;
  let bundleServer = {};

  const makeMockSessionManager = (label, userId, deviceId, token) => {
    if (!stores.has(label)) {
      stores.set(label, { kv: new Map(), secure: new Map() });
    }
    const st = stores.get(label);
    const cacheKeysToDelete = Object.keys(require.cache).filter((k) =>
      k.startsWith(path.join(feRoot, 'utils/e2ee/')),
    );
    for (const k of cacheKeysToDelete) delete require.cache[k];

    activeStore = st;
    currentToken = token;
    currentDevice = deviceId;

    require.cache['mock-expo-crypto'] = {
      id: 'mock-expo-crypto',
      filename: 'mock-expo-crypto',
      loaded: true,
      exports: { getRandomBytes: (n) => new Uint8Array(crypto.randomBytes(n)) },
    };
    require.cache['mock-async-storage'] = {
      id: 'mock-async-storage',
      filename: 'mock-async-storage',
      loaded: true,
      exports: {
        __esModule: true,
        default: {
          getItem: async (k) => (activeStore.kv.has(k) ? activeStore.kv.get(k) : null),
          setItem: async (k, v) => { activeStore.kv.set(k, v); },
          removeItem: async (k) => { activeStore.kv.delete(k); },
          getAllKeys: async () => Array.from(activeStore.kv.keys()),
          multiGet: async (ks) => ks.map((k) => [k, activeStore.kv.has(k) ? activeStore.kv.get(k) : null]),
          multiRemove: async (ks) => { ks.forEach((k) => activeStore.kv.delete(k)); },
        },
      },
    };
    require.cache['mock-secure-store'] = {
      id: 'mock-secure-store',
      filename: 'mock-secure-store',
      loaded: true,
      exports: {
        WHEN_UNLOCKED_THIS_DEVICE_ONLY: 0,
        getItemAsync: async (k) => (activeStore.secure.has(k) ? activeStore.secure.get(k) : null),
        setItemAsync: async (k, v) => { activeStore.secure.set(k, v); },
        deleteItemAsync: async (k) => { activeStore.secure.delete(k); },
      },
    };
    require.cache['mock-idle'] = {
      id: 'mock-idle',
      filename: 'mock-idle',
      loaded: true,
      exports: { runWhenIdle: (fn) => fn() },
    };
    require.cache['mock-auth'] = {
      id: 'mock-auth',
      filename: 'mock-auth',
      loaded: true,
      exports: { getAuthToken: async () => currentToken },
    };
    require.cache['mock-device'] = {
      id: 'mock-device',
      filename: 'mock-device',
      loaded: true,
      exports: {
        getOrCreateDeviceId: async () => currentDevice,
        peekJwtDeviceId: (tk) => {
          if (!tk) return null;
          const parts = String(tk).split('.');
          if (parts.length < 2) return null;
          return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')).deviceId || null;
        },
      },
    };
    require.cache['mock-api'] = {
      id: 'mock-api',
      filename: 'mock-api',
      loaded: true,
      exports: {
        apiRequest: async (url, _tk, opts) => {
          if (url === '/api/e2ee/keys/register') {
            const body = JSON.parse(opts.body);
            bundleServer[userId] = [{
              userId,
              deviceId: body.deviceId,
              registrationId: body.registrationId,
              identityKeyPub: body.identityKeyPub,
              identitySignPub: body.identitySignPub,
              signedPreKey: body.signedPreKey,
              oneTimePreKeys: body.oneTimePreKeys || [],
            }];
            return { ok: true, deviceId: body.deviceId };
          }
          if (url === '/api/e2ee/keys/status') {
            return { devices: (bundleServer[userId] || []).map((b) => ({ deviceId: b.deviceId, oneTimePreKeyCount: b.oneTimePreKeys.length })) };
          }
          if (url.startsWith('/api/e2ee/keys/bundle/')) {
            const target = url.split('/').pop();
            const list = (bundleServer[target] || []).map((b) => {
              const opk = b.oneTimePreKeys.length ? b.oneTimePreKeys.pop() : null;
              return {
                userId: b.userId,
                deviceId: b.deviceId,
                registrationId: b.registrationId,
                identityKeyPub: b.identityKeyPub,
                identitySignPub: b.identitySignPub,
                signedPreKey: b.signedPreKey,
                oneTimePreKey: opk,
              };
            });
            return { userId: target, bundles: list };
          }
          return { ok: true };
        },
      },
    };

    const smPath = path.join(feRoot, 'utils/e2ee/sessionManager.ts');
    return require(smPath);
  };

  process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-e2ee-recovery-32chars';
  const tokA = makeToken(USER_A, 'a:alice1');
  const tokB = makeToken(USER_B, 'a:bob1');

  Module._resolveFilename = function (req, parent, isMain, opts) {
    if (req === 'expo-crypto') return 'mock-expo-crypto';
    if (req === '@react-native-async-storage/async-storage') return 'mock-async-storage';
    if (req === 'expo-secure-store') return 'mock-secure-store';
    if (req === '../idle') return 'mock-idle';
    if (req === '../auth') return 'mock-auth';
    if (req === '../device') return 'mock-device';
    if (req === '../api') return 'mock-api';
    if (req.startsWith('@noble/')) {
      return origResolve.call(this, path.join(feRoot, 'node_modules', req), parent, isMain, opts);
    }
    return origResolve.call(this, req, parent, isMain, opts);
  };
  require.extensions['.ts'] = (mod, filename) => {
    const src = fs.readFileSync(filename, 'utf8');
    const out = ts.transpileModule(src, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
    }).outputText;
    mod._compile(out, filename);
  };

  try {
    const aliceSM = makeMockSessionManager('alice', USER_A, 'a:alice1', tokA);
    assert.equal(await aliceSM.ensureE2EEReady(USER_A, tokA), true);

    const bobSM = makeMockSessionManager('bob', USER_B, 'a:bob1', tokB);
    assert.equal(await bobSM.ensureE2EEReady(USER_B, tokB), true);

    // Helper: serialize through real Mongoose Message schema to catch any default subdoc bugs
    const throughMongoose = (doc) => new Message(doc).toObject();

    // Alice sends 3 messages (1..3)
    const aSent = [];
    for (let i = 1; i <= 3; i += 1) {
      const alice = makeMockSessionManager('alice', USER_A, 'a:alice1', tokA);
      const enc = await alice.encryptDirectMessage(USER_A, USER_B, JSON.stringify({ text: `A${i}` }), tokA);
      assert.ok(enc);
      const wire = throughMongoose({
        _id: new mongoose.Types.ObjectId(),
        roomId: ROOM_AB,
        senderId: new mongoose.Types.ObjectId(USER_A),
        receiverId: new mongoose.Types.ObjectId(USER_B),
        ...enc,
      });
      aSent.push(wire);
    }

    // Bob decrypts all 3 messages from Alice
    for (let i = 0; i < aSent.length; i += 1) {
      const bob = makeMockSessionManager('bob', USER_B, 'a:bob1', tokB);
      const pt = await bob.decryptDirectMessage(USER_B, aSent[i]);
      assert.equal(pt, JSON.stringify({ text: `A${i + 1}` }));
    }

    // Alice decrypts her own self-copies (verifying self-copy AAD fix!)
    for (let i = 0; i < aSent.length; i += 1) {
      const alice = makeMockSessionManager('alice', USER_A, 'a:alice1', tokA);
      const pt = await alice.decryptDirectMessage(USER_A, aSent[i]);
      assert.equal(pt, JSON.stringify({ text: `A${i + 1}` }));
    }

    // Bob replies 2 times (no x3dh) -> Alice decrypts both
    const bSent = [];
    for (let i = 1; i <= 2; i += 1) {
      const bob = makeMockSessionManager('bob', USER_B, 'a:bob1', tokB);
      const enc = await bob.encryptDirectMessage(USER_B, USER_A, JSON.stringify({ text: `B${i}` }), tokB);
      assert.ok(enc);
      bSent.push(
        throughMongoose({
          _id: new mongoose.Types.ObjectId(),
          roomId: ROOM_AB,
          senderId: new mongoose.Types.ObjectId(USER_B),
          receiverId: new mongoose.Types.ObjectId(USER_A),
          ...enc,
        }),
      );
    }
    for (let i = 0; i < bSent.length; i += 1) {
      const alice = makeMockSessionManager('alice', USER_A, 'a:alice1', tokA);
      const pt = await alice.decryptDirectMessage(USER_A, bSent[i]);
      assert.equal(pt, JSON.stringify({ text: `B${i + 1}` }));
    }

    // Alice sends follow-up message AFTER Bob's reply, injected with LEGACY EMPTY Mongoose x3dh!
    const alice2 = makeMockSessionManager('alice', USER_A, 'a:alice1', tokA);
    const encFollow = await alice2.encryptDirectMessage(USER_A, USER_B, JSON.stringify({ text: 'A-after-reply' }), tokA);
    assert.ok(encFollow);
    const legacyPoisonedMsg = {
      _id: String(new mongoose.Types.ObjectId()),
      roomId: ROOM_AB,
      senderId: USER_A,
      receiverId: USER_B,
      ...encFollow,
      encryptedPayloads: encFollow.encryptedPayloads.map((p) => ({
        ...p,
        x3dh: { identityKeyPub: '', ephemeralKeyPub: '', signedPreKeyId: null, oneTimePreKeyId: null },
      })),
    };
    const bob2 = makeMockSessionManager('bob', USER_B, 'a:bob1', tokB);
    const ptFollow = await bob2.decryptDirectMessage(USER_B, legacyPoisonedMsg);
    assert.equal(ptFollow, JSON.stringify({ text: 'A-after-reply' }));
  } finally {
    Module._resolveFilename = origResolve;
    if (origTsExt) require.extensions['.ts'] = origTsExt;
    else delete require.extensions['.ts'];
    for (const k of ['mock-expo-crypto', 'mock-async-storage', 'mock-secure-store', 'mock-idle', 'mock-auth', 'mock-device', 'mock-api']) {
      delete require.cache[k];
    }
    for (const k of Object.keys(require.cache)) {
      if (k.startsWith(path.join(feRoot, 'utils/e2ee/'))) delete require.cache[k];
    }
  }
});

test('KeyStore avoids SecureStore split-brain when identity record grows >= 1800 bytes after OPK replenishment', async () => {
  const crypto = require('node:crypto');
  const Module = require('node:module');
  const ts = require(path.join(ROOT, 'frontend/node_modules/typescript'));
  const feRoot = path.join(ROOT, 'frontend');
  const origResolve = Module._resolveFilename;
  const origTsExt = require.extensions['.ts'];

  const kv = new Map();
  const secure = new Map();

  require.cache['mock-ks-crypto'] = {
    id: 'mock-ks-crypto',
    filename: 'mock-ks-crypto',
    loaded: true,
    exports: { getRandomBytes: (n) => new Uint8Array(crypto.randomBytes(n)) },
  };
  require.cache['mock-ks-async'] = {
    id: 'mock-ks-async',
    filename: 'mock-ks-async',
    loaded: true,
    exports: {
      __esModule: true,
      default: {
        getItem: async (k) => (kv.has(k) ? kv.get(k) : null),
        setItem: async (k, v) => { kv.set(k, v); },
        removeItem: async (k) => { kv.delete(k); },
        getAllKeys: async () => Array.from(kv.keys()),
        multiGet: async (ks) => ks.map((k) => [k, kv.has(k) ? kv.get(k) : null]),
        multiRemove: async (ks) => { ks.forEach((k) => kv.delete(k)); },
      },
    },
  };
  require.cache['mock-ks-secure'] = {
    id: 'mock-ks-secure',
    filename: 'mock-ks-secure',
    loaded: true,
    exports: {
      WHEN_UNLOCKED_THIS_DEVICE_ONLY: 0,
      getItemAsync: async (k) => (secure.has(k) ? secure.get(k) : null),
      setItemAsync: async (k, v) => { secure.set(k, v); },
      deleteItemAsync: async (k) => { secure.delete(k); },
    },
  };
  require.cache['mock-ks-idle'] = {
    id: 'mock-ks-idle',
    filename: 'mock-ks-idle',
    loaded: true,
    exports: { runWhenIdle: (fn) => fn() },
  };

  Module._resolveFilename = function (req, parent, isMain, opts) {
    if (req === 'expo-crypto') return 'mock-ks-crypto';
    if (req === '@react-native-async-storage/async-storage') return 'mock-ks-async';
    if (req === 'expo-secure-store') return 'mock-ks-secure';
    if (req === '../idle') return 'mock-ks-idle';
    if (req.startsWith('@noble/')) {
      return origResolve.call(this, path.join(feRoot, 'node_modules', req), parent, isMain, opts);
    }
    return origResolve.call(this, req, parent, isMain, opts);
  };
  require.extensions['.ts'] = (mod, filename) => {
    const src = fs.readFileSync(filename, 'utf8');
    const out = ts.transpileModule(src, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
    }).outputText;
    mod._compile(out, filename);
  };

  try {
    const ksPath = path.join(feRoot, 'utils/e2ee/keyStore.ts');
    for (const k of Object.keys(require.cache)) {
      if (k.startsWith(path.join(feRoot, 'utils/e2ee/'))) delete require.cache[k];
    }
    const ks = require(ksPath);

    // Phase 1: small identity (< 1800 bytes) written to both AsyncStorage and SecureStore
    const small = { registrationId: 100, oneTimePreKeys: [{ keyId: 1, priv: 'p1', pub: 'b1' }] };
    assert.ok(JSON.stringify(small).length < 1800);
    await ks.saveDeviceIdentityRecord(USER_A, small);
    assert.equal(secure.has(`luvstor_e2ee_id_${USER_A}`), true);

    // Phase 2: replenished identity (>= 1800 bytes) MUST delete stale SecureStore copy
    const big = {
      registrationId: 100,
      oneTimePreKeys: Array.from({ length: 30 }, (_, i) => ({
        keyId: 1000 + i,
        priv: `priv_${i}_${'x'.repeat(40)}`,
        pub: `pub_${i}_${'y'.repeat(40)}`,
      })),
    };
    assert.ok(JSON.stringify(big).length >= 1800);
    await ks.saveDeviceIdentityRecord(USER_A, big);
    assert.equal(secure.has(`luvstor_e2ee_id_${USER_A}`), false, 'stale SecureStore snapshot must be deleted');

    const loaded = await ks.loadDeviceIdentityRecord(USER_A);
    assert.equal(loaded.oneTimePreKeys.length, 30);
    assert.equal(loaded.oneTimePreKeys[29].keyId, 1029);
  } finally {
    Module._resolveFilename = origResolve;
    if (origTsExt) require.extensions['.ts'] = origTsExt;
    else delete require.extensions['.ts'];
    for (const k of ['mock-ks-crypto', 'mock-ks-async', 'mock-ks-secure', 'mock-ks-idle']) {
      delete require.cache[k];
    }
    for (const k of Object.keys(require.cache)) {
      if (k.startsWith(path.join(feRoot, 'utils/e2ee/'))) delete require.cache[k];
    }
  }
});

test('POST /api/e2ee/keys/register prunes orphan server OPKs missing from client list', async () => {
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
        (!filter.userId || String(d.userId) === String(filter.userId)) &&
        (!filter.deviceId || d.deviceId === filter.deviceId),
    ) || null;

  DeviceKeyBundle.findOne = (filter) => {
    const doc = findDoc(filter);
    return {
      select() { return this; },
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
    if (doc && update?.$set) Object.assign(doc, update.$set);
    doc.save = async () => doc;
    return {
      lean: async () => (doc ? JSON.parse(JSON.stringify(doc)) : null),
      then: (res, rej) => Promise.resolve(doc).then(res, rej),
    };
  };
  const pruneDeviceId = 'a:same-android-hw-id';
  User.findById = (id) => ({
    select() { return this; },
    lean: async () => ({ _id: String(id), activeDeviceId: pruneDeviceId, isBanned: false }),
  });
  deviceSessionCache.getCachedActiveDevice = () => pruneDeviceId;

  const app = express();
  app.use(express.json());
  app.use('/api/e2ee', e2eeRouter);
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const tok = makeToken(USER_A, pruneDeviceId);
    const dev = generateDeviceKeys({ oneTimePreKeyCount: 4 });
    const pub = exportPublicBundle(dev, pruneDeviceId);

    // Initial register with all 4 OPKs
    const r1 = await fetch(`${base}/api/e2ee/keys/register`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        deviceId: pruneDeviceId,
        registrationId: 3333,
        identityKeyPub: pub.identityKeyPub,
        identitySignPub: pub.identitySignPub,
        signedPreKey: pub.signedPreKey,
        oneTimePreKeys: pub.oneTimePreKeys,
      }),
    });
    assert.equal(r1.status, 200);
    assert.equal(store[0].oneTimePreKeys.length, 4);

    // Client re-registers with same identity but only OPKs [0, 1] (OPKs [2, 3] are orphans)
    const r2 = await fetch(`${base}/api/e2ee/keys/register`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        deviceId: pruneDeviceId,
        registrationId: 3333,
        identityKeyPub: pub.identityKeyPub,
        identitySignPub: pub.identitySignPub,
        signedPreKey: pub.signedPreKey,
        oneTimePreKeys: pub.oneTimePreKeys.slice(0, 2),
      }),
    });
    assert.equal(r2.status, 200);
    assert.equal(store[0].oneTimePreKeys.length, 2, 'orphan server OPKs must be pruned');
    assert.deepEqual(
      store[0].oneTimePreKeys.map((k) => k.keyId),
      pub.oneTimePreKeys.slice(0, 2).map((k) => k.keyId),
    );
  } finally {
    DeviceKeyBundle.findOne = origFindOne;
    DeviceKeyBundle.findOneAndUpdate = origFindOneAndUpdate;
    User.findById = origUserFindById;
    deviceSessionCache.getCachedActiveDevice = origGetCached;
    await new Promise((r) => server.close(r));
  }
});

test('encryptDirectMessage creates self-copy even with empty server selfBundles and clientMsgId pre-cache resolves immediately', async () => {
  const crypto = require('node:crypto');
  const Module = require('node:module');
  const ts = require(path.join(ROOT, 'frontend/node_modules/typescript'));
  const feRoot = path.join(ROOT, 'frontend');
  const origResolve = Module._resolveFilename;
  const origTsExt = require.extensions['.ts'];

  const stores = new Map();
  let activeStore = null;
  let currentToken = null;
  let currentDevice = null;
  const bundleServer = {};

  const makeSM = (label, userId, deviceId, token) => {
    if (!stores.has(label)) stores.set(label, { kv: new Map(), secure: new Map() });
    activeStore = stores.get(label);
    currentToken = token;
    currentDevice = deviceId;
    for (const k of Object.keys(require.cache)) {
      if (k.startsWith(path.join(feRoot, 'utils/e2ee/'))) delete require.cache[k];
    }
    require.cache['mock-sc-crypto'] = {
      id: 'mock-sc-crypto',
      filename: 'mock-sc-crypto',
      loaded: true,
      exports: { getRandomBytes: (n) => new Uint8Array(crypto.randomBytes(n)) },
    };
    require.cache['mock-sc-async'] = {
      id: 'mock-sc-async',
      filename: 'mock-sc-async',
      loaded: true,
      exports: {
        __esModule: true,
        default: {
          getItem: async (k) => (activeStore.kv.has(k) ? activeStore.kv.get(k) : null),
          setItem: async (k, v) => { activeStore.kv.set(k, v); },
          removeItem: async (k) => { activeStore.kv.delete(k); },
          getAllKeys: async () => Array.from(activeStore.kv.keys()),
          multiGet: async (ks) => ks.map((k) => [k, activeStore.kv.has(k) ? activeStore.kv.get(k) : null]),
          multiRemove: async (ks) => { ks.forEach((k) => activeStore.kv.delete(k)); },
        },
      },
    };
    require.cache['mock-sc-secure'] = {
      id: 'mock-sc-secure',
      filename: 'mock-sc-secure',
      loaded: true,
      exports: {
        WHEN_UNLOCKED_THIS_DEVICE_ONLY: 0,
        getItemAsync: async (k) => (activeStore.secure.has(k) ? activeStore.secure.get(k) : null),
        setItemAsync: async (k, v) => { activeStore.secure.set(k, v); },
        deleteItemAsync: async (k) => { activeStore.secure.delete(k); },
      },
    };
    require.cache['mock-sc-idle'] = {
      id: 'mock-sc-idle',
      filename: 'mock-sc-idle',
      loaded: true,
      exports: { runWhenIdle: (fn) => fn() },
    };
    require.cache['mock-sc-auth'] = {
      id: 'mock-sc-auth',
      filename: 'mock-sc-auth',
      loaded: true,
      exports: { getAuthToken: async () => currentToken },
    };
    require.cache['mock-sc-device'] = {
      id: 'mock-sc-device',
      filename: 'mock-sc-device',
      loaded: true,
      exports: {
        getOrCreateDeviceId: async () => currentDevice,
        peekJwtDeviceId: (tk) => {
          if (!tk) return null;
          const parts = String(tk).split('.');
          if (parts.length < 2) return null;
          return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')).deviceId || null;
        },
      },
    };
    require.cache['mock-sc-api'] = {
      id: 'mock-sc-api',
      filename: 'mock-sc-api',
      loaded: true,
      exports: {
        apiRequest: async (url, _tk, opts) => {
          if (url === '/api/e2ee/keys/register') {
            const body = JSON.parse(opts.body);
            // Simulate Bob registered; Alice intentionally NOT registered yet during first send
            if (userId === USER_B) {
              bundleServer[userId] = [{
                userId,
                deviceId: body.deviceId,
                registrationId: body.registrationId,
                identityKeyPub: body.identityKeyPub,
                identitySignPub: body.identitySignPub,
                signedPreKey: body.signedPreKey,
                oneTimePreKeys: body.oneTimePreKeys || [],
              }];
            }
            return { ok: true, deviceId: body.deviceId };
          }
          if (url === '/api/e2ee/keys/status') {
            return { devices: [] };
          }
          if (url.startsWith('/api/e2ee/keys/bundle/')) {
            const target = url.split('/').pop();
            // Return [] for Alice (selfBundles empty!)
            const list = (bundleServer[target] || []).map((b) => ({
              userId: b.userId,
              deviceId: b.deviceId,
              registrationId: b.registrationId,
              identityKeyPub: b.identityKeyPub,
              identitySignPub: b.identitySignPub,
              signedPreKey: b.signedPreKey,
              oneTimePreKey: b.oneTimePreKeys.length ? b.oneTimePreKeys.pop() : null,
            }));
            return { userId: target, bundles: list };
          }
          return { ok: true };
        },
      },
    };
    return require(path.join(feRoot, 'utils/e2ee/sessionManager.ts'));
  };

  process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-e2ee-recovery-32chars';
  const tokA = makeToken(USER_A, 'a:alice-self');
  const tokB = makeToken(USER_B, 'a:bob-self');

  Module._resolveFilename = function (req, parent, isMain, opts) {
    if (req === 'expo-crypto') return 'mock-sc-crypto';
    if (req === '@react-native-async-storage/async-storage') return 'mock-sc-async';
    if (req === 'expo-secure-store') return 'mock-sc-secure';
    if (req === '../idle') return 'mock-sc-idle';
    if (req === '../auth') return 'mock-sc-auth';
    if (req === '../device') return 'mock-sc-device';
    if (req === '../api') return 'mock-sc-api';
    if (req.startsWith('@noble/')) {
      return origResolve.call(this, path.join(feRoot, 'node_modules', req), parent, isMain, opts);
    }
    return origResolve.call(this, req, parent, isMain, opts);
  };
  require.extensions['.ts'] = (mod, filename) => {
    const src = fs.readFileSync(filename, 'utf8');
    const out = ts.transpileModule(src, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
    }).outputText;
    mod._compile(out, filename);
  };

  try {
    const bobSM = makeSM('bob', USER_B, 'a:bob-self', tokB);
    assert.equal(await bobSM.ensureE2EEReady(USER_B, tokB), true);

    const aliceSM = makeSM('alice', USER_A, 'a:alice-self', tokA);
    const enc = await aliceSM.encryptDirectMessage(
      USER_A,
      USER_B,
      JSON.stringify({ text: 'Never disappear!' }),
      tokA,
      { clientMsgId: 'cid-123' },
    );
    assert.ok(enc);
    assert.equal(
      enc.encryptedPayloads.some((p) => p.recipientUserId === USER_A && p.recipientDeviceId === 'a:alice-self'),
      true,
      'must synthesize local self-copy envelope even when server selfBundles is empty',
    );

    // Even with empty encryptedPayloads, clientMsgId pre-cache resolves immediately
    const fromClientCache = await aliceSM.decryptDirectMessage(USER_A, {
      _id: 'srv-msg-1',
      senderId: USER_A,
      receiverId: USER_B,
      clientMsgId: 'cid-123',
      isEncrypted: true,
      encryptedPayloads: [],
    });
    assert.equal(fromClientCache, JSON.stringify({ text: 'Never disappear!' }));
  } finally {
    Module._resolveFilename = origResolve;
    if (origTsExt) require.extensions['.ts'] = origTsExt;
    else delete require.extensions['.ts'];
    for (const k of ['mock-sc-crypto', 'mock-sc-async', 'mock-sc-secure', 'mock-sc-idle', 'mock-sc-auth', 'mock-sc-device', 'mock-sc-api']) {
      delete require.cache[k];
    }
    for (const k of Object.keys(require.cache)) {
      if (k.startsWith(path.join(feRoot, 'utils/e2ee/'))) delete require.cache[k];
    }
  }
});

test('applyChatListPreviewPatch never overwrites real preview with placeholders & UI never renders fallback strings', () => {
  const Module = require('node:module');
  const ts = require(path.join(ROOT, 'frontend/node_modules/typescript'));
  const feRoot = path.join(ROOT, 'frontend');
  const origResolve = Module._resolveFilename;
  const origTsExt = require.extensions['.ts'];

  require.cache['mock-cl-cache'] = {
    id: 'mock-cl-cache',
    filename: 'mock-cl-cache',
    loaded: true,
    exports: { getChatListCache: () => ({}), setChatListCache: () => {} },
  };
  require.cache['mock-cl-peer'] = {
    id: 'mock-cl-peer',
    filename: 'mock-cl-peer',
    loaded: true,
    exports: {
      getRememberedPeerProfile: () => null,
      isUsableName: (n) => !!n,
      isUsablePhoto: (p) => !!p,
      mergePeerProfile: (_a, x, _b, y) => ({ name: y.name || x.name, photo: y.photo || x.photo, gender: y.gender || x.gender }),
      rememberPeerProfile: () => {},
      resolvePeerPhoto: (p) => p || '',
    },
  };

  Module._resolveFilename = function (req, parent, isMain, opts) {
    if (req === './chatListCache') return 'mock-cl-cache';
    if (req === './peerProfile') return 'mock-cl-peer';
    return origResolve.call(this, req, parent, isMain, opts);
  };
  require.extensions['.ts'] = (mod, filename) => {
    const src = fs.readFileSync(filename, 'utf8');
    const out = ts.transpileModule(src, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
    }).outputText;
    mod._compile(out, filename);
  };

  try {
    const patchMod = require(path.join(feRoot, 'utils/chatListPreviewPatch.ts'));
    const snap = {
      conversations: [
        {
          otherId: USER_B,
          name: 'Bob',
          photo: '',
          gender: '',
          isOnline: true,
          lastMessage: 'You: Hey there!',
          lastMessageAt: 1000,
          lastMessageId: 'm1',
          lastMessageFromMe: true,
          unread: 0,
          category: 'friend',
        },
      ],
      friendRows: [],
      requestRows: [],
      onlineRows: [],
      archiveRows: [],
    };
    for (const bad of ['New message', 'Message', 'Message unavailable', 'Waiting for this message', 'Tap to chat', '']) {
      const next = patchMod.applyChatListPreviewPatch(snap, {
        otherUserId: USER_B,
        lastMessage: bad,
        lastMessageAt: 1001,
        lastMessageId: 'm1',
        fromMe: true,
      });
      assert.equal(next.conversations[0].lastMessage, 'You: Hey there!', `must not overwrite real preview with "${bad}"`);
    }
  } finally {
    Module._resolveFilename = origResolve;
    if (origTsExt) require.extensions['.ts'] = origTsExt;
    else delete require.extensions['.ts'];
    delete require.cache['mock-cl-cache'];
    delete require.cache['mock-cl-peer'];
    delete require.cache[path.join(feRoot, 'utils/chatListPreviewPatch.ts')];
  }

  // Static invariants: no fallback assignments to "Message unavailable" or "New message"
  const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
  assert.equal(/:\s*["']Message unavailable["']|\?\?\s*["']Message unavailable["']/.test(read('frontend/app/messages/[id].tsx')), false);
  assert.equal(/:\s*["']Message unavailable["']|\?\?\s*["']Message unavailable["']/.test(read('frontend/app/groups/[id].tsx')), false);
  assert.equal(/\?\s*["']New message["']/.test(read('frontend/app/(tabs)/chat.tsx')), false);
  assert.equal(/text:\s*["']New message["']/.test(read('frontend/contexts/SocketContext.tsx')), false);
});
