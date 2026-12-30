const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadTsModule(relPath) {
  const fullPath = path.join(__dirname, '..', '..', 'frontend', 'utils', relPath);
  const src = fs.readFileSync(fullPath, 'utf8');
  // Strip TypeScript syntax cleanly using Node 22+ stripTypeScriptTypes or simple transform
  const mod = { exports: {} };
  const ts = require(path.join(__dirname, '..', '..', 'frontend', 'node_modules', 'typescript'));
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  const context = {
    module: mod,
    exports: mod.exports,
    require,
    console,
    Date,
    Math,
    String,
    Number,
    Object,
    Array,
    Set,
    Map,
  };
  vm.runInNewContext(transpiled, context, { filename: fullPath });
  return mod.exports;
}

const ownership = loadTsModule('chatOwnership.ts');
const isolation = loadTsModule('chatIsolation.ts');

test('extractUserId handles strings, ObjectId-like objects, populated docs, and invalid values', () => {
  assert.equal(ownership.extractUserId('507f1f77bcf86cd799439011'), '507f1f77bcf86cd799439011');
  assert.equal(ownership.extractUserId('  abc123  '), 'abc123');
  assert.equal(
    ownership.extractUserId({ toHexString: () => '507f1f77bcf86cd799439012' }),
    '507f1f77bcf86cd799439012',
  );
  assert.equal(
    ownership.extractUserId({ _id: '507f1f77bcf86cd799439013', name: 'Aarav' }),
    '507f1f77bcf86cd799439013',
  );
  assert.equal(
    ownership.extractUserId({ id: 'user_42', name: 'Priya' }),
    'user_42',
  );
  assert.equal(ownership.extractUserId(null), '');
  assert.equal(ownership.extractUserId(undefined), '');
  assert.equal(ownership.extractUserId('[object Object]'), '');
  assert.equal(ownership.extractUserId({}), '');
});

test('resolveMessageOwnership aligns strictly by authenticated user ID (never display names)', () => {
  const userA = '64b00000000000000000000a';
  const userB = '64b00000000000000000000b';

  // Even when both users share the exact same display name!
  const msgFromA = { senderId: { _id: userA, name: 'Rohan' }, receiverId: userB, text: 'Hi' };
  const msgFromB = { senderId: { _id: userB, name: 'Rohan' }, receiverId: userA, text: 'Hey' };

  // Viewed by User A: A's message RIGHT, B's message LEFT
  const aViewOfA = ownership.resolveMessageOwnership(msgFromA, userA);
  const aViewOfB = ownership.resolveMessageOwnership(msgFromB, userA);
  assert.deepEqual(
    { isMine: aViewOfA.isMine, sender: aViewOfA.sender, alignment: aViewOfA.alignment },
    { isMine: true, sender: 'me', alignment: 'right' },
  );
  assert.deepEqual(
    { isMine: aViewOfB.isMine, sender: aViewOfB.sender, alignment: aViewOfB.alignment },
    { isMine: false, sender: 'other', alignment: 'left' },
  );

  // Viewed by User B: A's message LEFT, B's message RIGHT
  const bViewOfA = ownership.resolveMessageOwnership(msgFromA, userB);
  const bViewOfB = ownership.resolveMessageOwnership(msgFromB, userB);
  assert.deepEqual(
    { isMine: bViewOfA.isMine, sender: bViewOfA.sender, alignment: bViewOfA.alignment },
    { isMine: false, sender: 'other', alignment: 'left' },
  );
  assert.deepEqual(
    { isMine: bViewOfB.isMine, sender: bViewOfB.sender, alignment: bViewOfB.alignment },
    { isMine: true, sender: 'me', alignment: 'right' },
  );

  // Missing authenticated user ID fails closed to left/'other'
  const unauth = ownership.resolveMessageOwnership(msgFromA, '');
  assert.equal(unauth.isMine, false);
  assert.equal(unauth.alignment, 'left');
});

test('reconcileMessageListOwnership corrects corrupted cached directions & replyTo quotes on refresh', () => {
  const userA = '64b00000000000000000000a';
  const userB = '64b00000000000000000000b';

  // Simulate stale/inverted cached thread
  const stale = [
    {
      _id: 'm1',
      senderId: userA,
      sender: 'other', // wrong cached direction!
      text: 'Hello',
    },
    {
      _id: 'm2',
      senderId: userB,
      sender: 'me', // wrong cached direction!
      text: 'Hi back',
      replyTo: { _id: 'm1', senderId: userA, sender: 'other' },
    },
  ];

  const fixedForA = ownership.reconcileMessageListOwnership(stale, userA);
  assert.equal(fixedForA[0].sender, 'me');
  assert.equal(fixedForA[1].sender, 'other');
  assert.equal(fixedForA[1].replyTo.sender, 'me');

  const fixedForB = ownership.reconcileMessageListOwnership(stale, userB);
  assert.equal(fixedForB[0].sender, 'other');
  assert.equal(fixedForB[1].sender, 'me');
  assert.equal(fixedForB[1].replyTo.sender, 'other');
});

test('belongsToConversation strictly prevents cross-conversation message leaks', () => {
  const A = '64b00000000000000000000a';
  const B = '64b00000000000000000000b';
  const C = '64b00000000000000000000c';
  const roomAB = isolation.canonicalRoomId(A, B);
  const roomAC = isolation.canonicalRoomId(A, C);

  assert.equal(isolation.belongsToConversation({ senderId: A, receiverId: B, roomId: roomAB }, A, B), true);
  assert.equal(isolation.belongsToConversation({ senderId: B, receiverId: A, roomId: roomAB }, A, B), true);
  assert.equal(isolation.belongsToConversation({ senderId: A, receiverId: C, roomId: roomAC }, A, B), false);
  assert.equal(isolation.belongsToConversation({ senderId: C, receiverId: B, roomId: roomAB }, A, B), false);
  assert.equal(isolation.belongsToConversation({ senderId: A, receiverId: A, roomId: roomAB }, A, A), false);
  assert.equal(isolation.belongsToConversation(null, A, B), false);
});

test('compareMessagesChronologically maintains deterministic ordering across devices', () => {
  const msgs = [
    { _id: 'm3', createdAt: 2000 },
    { _id: 'm2', createdAt: 1000 },
    { _id: 'm1', createdAt: 1000 },
  ];
  msgs.sort(isolation.compareMessagesChronologically);
  assert.deepEqual(
    msgs.map((m) => m._id),
    ['m1', 'm2', 'm3'],
  );
});
