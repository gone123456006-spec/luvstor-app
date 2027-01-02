/**
 * Regression tests for real-time DP change and removal propagation.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');

const ROOT = path.resolve(__dirname, '../..');

test('emitProfileUpdate refreshes live socket userPhoto and emits change/removal to user rooms with block redaction', async () => {
  const blockState = require('../utils/blockState');
  const origGetBlockState = blockState.getBlockState;
  const { emitProfileUpdate } = require('../utils/realtime');

  const OWNER = '64a000000000000000000101';
  const VIEWER = '64b000000000000000000202';
  const BLOCKED = '64c000000000000000000303';

  blockState.getBlockState = async (viewerId, ownerId) => ({
    iBlocked: false,
    theyBlocked: String(viewerId) === BLOCKED && String(ownerId) === OWNER,
  });

  const ownerSock = { userId: OWNER, userName: 'Old', userPhoto: '/api/media/old123', userGender: 'Male' };
  const emitted = [];
  const io = {
    onlineUsers: new Map([
      [OWNER, 's1'],
      [VIEWER, 's2'],
      [BLOCKED, 's3'],
    ]),
    sockets: { sockets: new Map([['s1', ownerSock]]) },
    to(room) {
      return {
        emit(event, payload) {
          emitted.push({ room, event, payload });
        },
      };
    },
  };

  try {
    // 1. DP changed
    await emitProfileUpdate(io, {
      _id: OWNER,
      name: 'NewName',
      photo: '/api/media/507f1f77bcf86cd799439011',
      gender: 'Male',
      photos: [],
    });

    assert.equal(ownerSock.userPhoto, '/api/media/507f1f77bcf86cd799439011');
    assert.equal(ownerSock.userName, 'NewName');

    const viewerEvt = emitted.find((e) => e.room === `user:${VIEWER}`);
    assert.ok(viewerEvt);
    assert.equal(viewerEvt.event, 'profile:update');
    assert.equal(viewerEvt.payload.photo, '/api/media/507f1f77bcf86cd799439011');
    assert.equal(viewerEvt.payload.privacyHidden, false);

    const blockedEvt = emitted.find((e) => e.room === `user:${BLOCKED}`);
    assert.ok(blockedEvt);
    assert.equal(blockedEvt.payload.photo, '');
    assert.equal(blockedEvt.payload.privacyHidden, true);

    // 2. DP removed
    emitted.length = 0;
    await emitProfileUpdate(io, {
      _id: OWNER,
      name: 'NewName',
      photo: '',
      gender: 'Male',
      photos: [],
    });

    assert.equal(ownerSock.userPhoto, '');
    const viewerRemoveEvt = emitted.find((e) => e.room === `user:${VIEWER}`);
    assert.ok(viewerRemoveEvt);
    assert.equal(viewerRemoveEvt.payload.photo, '');
  } finally {
    blockState.getBlockState = origGetBlockState;
  }
});

test('peerProfile rememberPeerProfile clears removed DP cleanly when clearPhoto is true', () => {
  const feRoot = path.join(ROOT, 'frontend');
  const ts = require(path.join(feRoot, 'node_modules/typescript'));
  const origResolve = Module._resolveFilename;
  const origTsExt = require.extensions['.ts'];

  require.cache['mock-media'] = {
    id: 'mock-media',
    filename: 'mock-media',
    loaded: true,
    exports: { resolveMediaUrl: (u) => (u ? `https://luvstor-api2.onrender.com${u}` : '') },
  };
  Module._resolveFilename = function (req, parent, isMain, opts) {
    if (req === './media') return 'mock-media';
    return origResolve.call(this, req, parent, isMain, opts);
  };
  require.extensions['.ts'] = (mod, filename) => {
    const src = fs.readFileSync(filename, 'utf8');
    const out = ts.transpileModule(src, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    }).outputText;
    mod._compile(out, filename);
  };

  try {
    const ppPath = path.join(feRoot, 'utils/peerProfile.ts');
    delete require.cache[ppPath];
    const pp = require(ppPath);

    pp.rememberPeerProfile('u1', { name: 'Asha', photo: '/api/media/abc', gender: 'Female' });
    assert.equal(pp.getRememberedPeerProfile('u1').photo, 'https://luvstor-api2.onrender.com/api/media/abc');

    // Change DP
    pp.rememberPeerProfile('u1', { name: 'Asha', photo: '/api/media/xyz', gender: 'Female' });
    assert.equal(pp.getRememberedPeerProfile('u1').photo, 'https://luvstor-api2.onrender.com/api/media/xyz');

    // Remove DP -> must clear instead of keeping old DP
    pp.rememberPeerProfile('u1', { name: 'Asha', photo: '', gender: 'Female', clearPhoto: true });
    assert.equal(pp.getRememberedPeerProfile('u1').photo, '');
  } finally {
    Module._resolveFilename = origResolve;
    if (origTsExt) require.extensions['.ts'] = origTsExt;
    else delete require.extensions['.ts'];
    delete require.cache['mock-media'];
    delete require.cache[path.join(feRoot, 'utils/peerProfile.ts')];
  }
});
