/**
 * Regression tests for WhatsApp-style delivery & read receipts (blue ticks).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');

const ROOT = path.resolve(__dirname, '../..');

test('applyChatListReceiptPatch upgrades sent messages sent -> delivered -> read monotonically without touching received rows', () => {
  const feRoot = path.join(ROOT, 'frontend');
  const ts = require(path.join(feRoot, 'node_modules/typescript'));
  const origResolve = Module._resolveFilename;
  const origTsExt = require.extensions['.ts'];

  require.cache['mock-cache'] = {
    id: 'mock-cache',
    filename: 'mock-cache',
    loaded: true,
    exports: { getChatListCache: () => ({ archiveRows: [] }), setChatListCache: () => {} },
  };
  require.cache['mock-peer'] = {
    id: 'mock-peer',
    filename: 'mock-peer',
    loaded: true,
    exports: {
      getRememberedPeerProfile: () => null,
      isUsableName: (v) => Boolean(v),
      isUsablePhoto: (v) => Boolean(v),
      mergePeerProfile: (_id, e, _pid, p) => ({ ...e, ...p }),
      rememberPeerProfile: () => {},
      resolvePeerPhoto: (v) => v || '',
    },
  };

  Module._resolveFilename = function (req, parent, isMain, opts) {
    if (req === './chatListCache') return 'mock-cache';
    if (req === './peerProfile') return 'mock-peer';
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
    const modPath = path.join(feRoot, 'utils/chatListPreviewPatch.ts');
    delete require.cache[modPath];
    const { applyChatListReceiptPatch } = require(modPath);

    const base = {
      conversations: [
        {
          otherId: 'peer1',
          name: 'Asha',
          photo: '',
          gender: 'Female',
          isOnline: true,
          lastMessage: 'You: Hi',
          lastMessageAt: 1000,
          lastMessageId: 'm1',
          lastMessageFromMe: true,
          lastMessageDelivered: false,
          lastMessageRead: false,
          unread: 0,
          category: 'friend',
        },
        {
          otherId: 'peer2',
          name: 'Riya',
          photo: '',
          gender: 'Female',
          isOnline: true,
          lastMessage: 'Hey',
          lastMessageAt: 2000,
          lastMessageId: 'm2',
          lastMessageFromMe: false,
          lastMessageDelivered: false,
          lastMessageRead: false,
          unread: 1,
          category: 'friend',
        },
      ],
      friendRows: [],
      requestRows: [],
      onlineRows: [],
      archiveRows: [],
    };

    const delivered = applyChatListReceiptPatch(base, {
      otherUserId: 'peer1',
      messageIds: ['m1'],
      delivered: true,
    });
    assert.equal(delivered.conversations[0].lastMessageDelivered, true);
    assert.equal(delivered.conversations[0].lastMessageRead, false);

    const seen = applyChatListReceiptPatch(delivered, {
      otherUserId: 'peer1',
      messageIds: ['m1'],
      delivered: true,
      read: true,
    });
    assert.equal(seen.conversations[0].lastMessageDelivered, true);
    assert.equal(seen.conversations[0].lastMessageRead, true);

    // Must never revert read: true back to false
    const lateDelivered = applyChatListReceiptPatch(seen, {
      otherUserId: 'peer1',
      messageIds: ['m1'],
      delivered: true,
      read: false,
    });
    assert.equal(lateDelivered.conversations[0].lastMessageRead, true);

    // Must not touch received rows
    const ignoreRecv = applyChatListReceiptPatch(seen, {
      otherUserId: 'peer2',
      messageIds: ['m2'],
      delivered: true,
      read: true,
    });
    assert.equal(ignoreRecv.conversations[1].lastMessageRead, false);
  } finally {
    Module._resolveFilename = origResolve;
    if (origTsExt) require.extensions['.ts'] = origTsExt;
    else delete require.extensions['.ts'];
    delete require.cache['mock-cache'];
    delete require.cache['mock-peer'];
    delete require.cache[path.join(feRoot, 'utils/chatListPreviewPatch.ts')];
  }
});

test('Blue-tick read receipt invariants are wired across backend, SocketContext, thread view, and chat list', () => {
  const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

  const chatRoutes = read('backend/routes/chat.js');
  const markReadMatches = chatRoutes.match(/read:\s*\{\s*\$ne:\s*true\s*\}/g) || [];
  assert.equal(markReadMatches.length >= 2, true, 'history and poll must query read: { $ne: true }');

  const socketCtx = read('frontend/contexts/SocketContext.tsx');
  assert.match(socketCtx, /active\.on\('chat:delivered'/);
  assert.match(socketCtx, /active\.on\('chat:read'/);
  assert.match(socketCtx, /applyChatListReceiptPatch/);
  assert.match(socketCtx, /markThreadReceiptsInCache/);

  const msgScreen = read('frontend/app/messages/[id].tsx');
  assert.match(msgScreen, /name="checkmark-done"/);
  assert.match(msgScreen, /#53BDEB/);
  assert.match(msgScreen, /readIdsRef/);
  assert.match(msgScreen, /deliveredIdsRef/);

  const chatList = read('frontend/app/(tabs)/chat.tsx');
  assert.match(chatList, /item\.lastMessageFromMe/);
  assert.match(chatList, /item\.lastMessageRead \? "#53BDEB"/);
});
