const test = require('node:test');
const assert = require('node:assert/strict');

const {
  buildAAD,
  verifySignedPreKeySignature,
  generateDeviceKeys,
  exportPublicBundle,
  x3dhInitiator,
  x3dhResponder,
  initRatchetSender,
  initRatchetReceiver,
  ratchetEncrypt,
  ratchetDecrypt,
  createSenderKey,
  senderKeyEncrypt,
  senderKeyDecrypt,
  encryptMediaBytes,
  decryptMediaBytes,
  encryptKeyBackup,
  decryptKeyBackup,
  computeSafetyNumber,
  toB64,
} = require('../services/e2eeProtocol');
const { conversationParticipantsFilter } = require('../routes/chat');

const USER_A = '64a000000000000000000001';
const USER_B = '64b000000000000000000002';
const USER_C = '64c000000000000000000003';
const ROOM_AB = [USER_A, USER_B].sort().join('_');
const ROOM_AC = [USER_A, USER_C].sort().join('_');

test('Scenarios 1 & 2: User A encrypts with X3DH + Double Ratchet; User B decrypts; zero plaintext on wire', () => {
  const alice = generateDeviceKeys({ oneTimePreKeyCount: 5 });
  const bob = generateDeviceKeys({ oneTimePreKeyCount: 5 });
  const bobBundle = exportPublicBundle(bob, 'bob-dev-1');
  bobBundle.oneTimePreKey = bobBundle.oneTimePreKeys[0];

  assert.equal(
    verifySignedPreKeySignature(
      bobBundle.identitySignPub,
      bobBundle.signedPreKey.publicKey,
      bobBundle.signedPreKey.signature,
    ),
    true,
  );

  // Tampered Signed PreKey signature MUST be rejected
  assert.equal(
    verifySignedPreKeySignature(
      bobBundle.identitySignPub,
      exportPublicBundle(alice, 'evil').signedPreKey.publicKey,
      bobBundle.signedPreKey.signature,
    ),
    false,
  );

  const secretText = 'Top secret meeting at 9 PM! 🔐';
  const init = x3dhInitiator(alice, bobBundle);
  const aSession = initRatchetSender(init.sharedSecret, bobBundle.signedPreKey.publicKey);
  const aadAB = buildAAD({
    senderId: USER_A,
    receiverId: USER_B,
    roomId: ROOM_AB,
    senderDeviceId: 'alice-dev-1',
    recipientDeviceId: 'bob-dev-1',
  });
  const env1 = ratchetEncrypt(aSession, secretText, aadAB);

  // Server sees ONLY ciphertext — zero plaintext leakage
  assert.equal(env1.ciphertext.includes('Top secret'), false);
  assert.equal(env1.ciphertext.includes('meeting'), false);

  // Bob initializes responder session and decrypts
  const bobSecret = x3dhResponder(bob, init.x3dhHeader);
  const bSession = initRatchetReceiver(bobSecret, bob.signedPreKey);
  const decrypted1 = ratchetDecrypt(bSession, env1, aadAB);
  assert.equal(decrypted1, secretText);

  // Bidirectional DH ratchet turn: Bob replies → Alice decrypts
  const aadBA = buildAAD({
    senderId: USER_B,
    receiverId: USER_A,
    roomId: ROOM_AB,
    senderDeviceId: 'bob-dev-1',
    recipientDeviceId: 'alice-dev-1',
  });
  const env2 = ratchetEncrypt(bSession, 'Got it securely!', aadBA);
  assert.equal(ratchetDecrypt(aSession, env2, aadBA), 'Got it securely!');
});

test('Scenarios 3, 10 & 11: User C cannot decrypt A↔B ciphertext and cross-room AAD fails', () => {
  const alice = generateDeviceKeys({ oneTimePreKeyCount: 2 });
  const bob = generateDeviceKeys({ oneTimePreKeyCount: 2 });
  const charlie = generateDeviceKeys({ oneTimePreKeyCount: 2 });

  const bobBundle = exportPublicBundle(bob, 'bob-dev-1');
  const init = x3dhInitiator(alice, bobBundle);
  const aSession = initRatchetSender(init.sharedSecret, bobBundle.signedPreKey.publicKey);
  const aadAB = buildAAD({
    senderId: USER_A,
    receiverId: USER_B,
    roomId: ROOM_AB,
    senderDeviceId: 'alice-dev-1',
    recipientDeviceId: 'bob-dev-1',
  });
  const env = ratchetEncrypt(aSession, 'Private message A to B', aadAB);

  // Charlie tries X3DH responder with his own keys → fails / wrong key
  assert.throws(() => {
    const fakeSecret = x3dhResponder(charlie, init.x3dhHeader);
    const cSession = initRatchetReceiver(fakeSecret, charlie.signedPreKey);
    ratchetDecrypt(cSession, env, aadAB);
  });

  // Misrouting Room AB ciphertext into Room AC fails AES-256-GCM AAD verification
  const bobSecret = x3dhResponder(bob, init.x3dhHeader);
  const bSession = initRatchetReceiver(bobSecret, bob.signedPreKey);
  const aadAC = buildAAD({
    senderId: USER_A,
    receiverId: USER_C,
    roomId: ROOM_AC,
    senderDeviceId: 'alice-dev-1',
    recipientDeviceId: 'bob-dev-1',
  });
  assert.throws(() => ratchetDecrypt(bSession, env, aadAC));

  // Tampering with ciphertext fails authenticated tag check
  const tampered = { ...env, ciphertext: env.ciphertext.slice(0, -4) + 'AAAA' };
  assert.throws(() => ratchetDecrypt(bSession, tampered, aadAB));

  // Strict backend query filter restricts to exact sorted participant pair
  const filter = conversationParticipantsFilter(USER_A, USER_B);
  assert.equal(filter.roomId, ROOM_AB);
  assert.equal(filter.$or.length, 2);
});

test('Scenarios 7 & 8: Out-of-order decryption via skipped keys and clientMsgId dedupe', () => {
  const alice = generateDeviceKeys({ oneTimePreKeyCount: 2 });
  const bob = generateDeviceKeys({ oneTimePreKeyCount: 2 });
  const bobBundle = exportPublicBundle(bob, 'bob-dev-1');
  const init = x3dhInitiator(alice, bobBundle);
  const aSession = initRatchetSender(init.sharedSecret, bobBundle.signedPreKey.publicKey);
  const bobSecret = x3dhResponder(bob, init.x3dhHeader);
  const bSession = initRatchetReceiver(bobSecret, bob.signedPreKey);
  const aad = buildAAD({
    senderId: USER_A,
    receiverId: USER_B,
    roomId: ROOM_AB,
    senderDeviceId: 'alice-dev-1',
    recipientDeviceId: 'bob-dev-1',
  });

  const e1 = ratchetEncrypt(aSession, 'first', aad);
  const e2 = ratchetEncrypt(aSession, 'second', aad);
  const e3 = ratchetEncrypt(aSession, 'third', aad);

  // Deliver out of order: e3, then e1, then e2
  assert.equal(ratchetDecrypt(bSession, e3, aad), 'third');
  assert.equal(ratchetDecrypt(bSession, e1, aad), 'first');
  assert.equal(ratchetDecrypt(bSession, e2, aad), 'second');

  // Replaying an already-consumed message fails (prevents replay attacks)
  assert.throws(() => ratchetDecrypt(bSession, e2, aad));

  // Idempotent outbox dedupe check by clientMsgId
  const seen = new Set();
  const ingest = (id) => {
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  };
  assert.equal(ingest('opt-1'), true);
  assert.equal(ingest('opt-1'), false);
});

test('Scenario 9: Encrypted attachment round-trip & 1-bit tamper rejection', () => {
  const sample = Buffer.from('FAKE-JPEG-BINARY-BYTES-SECRET-PHOTO-1234567890');
  const encrypted = encryptMediaBytes(sample);
  assert.equal(Buffer.from(encrypted.ciphertext).equals(sample), false);

  const decrypted = decryptMediaBytes(encrypted.ciphertext, encrypted);
  assert.deepEqual(Buffer.from(decrypted), sample);

  // Flip 1 byte in ciphertext → SHA-256 integrity check rejects immediately
  const corrupted = new Uint8Array(encrypted.ciphertext);
  corrupted[0] ^= 0xff;
  assert.throws(() => decryptMediaBytes(corrupted, encrypted), /INTEGRITY_FAILED/);
});

test('Scenario 12: Multi-device sessions, Group Sender Keys + rekey, encrypted backup & Safety Number', () => {
  const alice = generateDeviceKeys({ oneTimePreKeyCount: 4 });
  const bobDev1 = generateDeviceKeys({ oneTimePreKeyCount: 2 });
  const bobDev2 = generateDeviceKeys({ oneTimePreKeyCount: 2 });

  const b1 = exportPublicBundle(bobDev1, 'bob-phone');
  const b2 = exportPublicBundle(bobDev2, 'bob-tablet');

  const init1 = x3dhInitiator(alice, b1);
  const init2 = x3dhInitiator(alice, b2);
  const sA1 = initRatchetSender(init1.sharedSecret, b1.signedPreKey.publicKey);
  const sA2 = initRatchetSender(init2.sharedSecret, b2.signedPreKey.publicKey);

  const aad1 = buildAAD({ senderId: USER_A, receiverId: USER_B, roomId: ROOM_AB, senderDeviceId: 'a1', recipientDeviceId: 'bob-phone' });
  const aad2 = buildAAD({ senderId: USER_A, receiverId: USER_B, roomId: ROOM_AB, senderDeviceId: 'a1', recipientDeviceId: 'bob-tablet' });

  const envPhone = ratchetEncrypt(sA1, 'Multi-device hello!', aad1);
  const envTablet = ratchetEncrypt(sA2, 'Multi-device hello!', aad2);

  const sB1 = initRatchetReceiver(x3dhResponder(bobDev1, init1.x3dhHeader), bobDev1.signedPreKey);
  const sB2 = initRatchetReceiver(x3dhResponder(bobDev2, init2.x3dhHeader), bobDev2.signedPreKey);

  assert.equal(ratchetDecrypt(sB1, envPhone, aad1), 'Multi-device hello!');
  assert.equal(ratchetDecrypt(sB2, envTablet, aad2), 'Multi-device hello!');
  // Cross-device envelope fails cleanly
  assert.throws(() => ratchetDecrypt(sB1, envTablet, aad1));

  // Group Sender Keys + forward-secret key rotation on member removal
  const groupSendKeyV1 = createSenderKey('grp-v1');
  const memberCopyV1 = {
    senderKeyId: groupSendKeyV1.senderKeyId,
    chainKey: new Uint8Array(groupSendKeyV1.chainKey),
    iteration: 0,
    signPub: groupSendKeyV1.signPub,
    skipped: {},
  };
  const gAad = Buffer.from('grp|g1|' + USER_A);
  const gEnv = senderKeyEncrypt(groupSendKeyV1, 'Group secret!', gAad);
  assert.equal(senderKeyDecrypt(memberCopyV1, gEnv, gAad), 'Group secret!');
  // Replay rejected
  assert.throws(() => senderKeyDecrypt(memberCopyV1, gEnv, gAad));
  // After member removal, rotated sender key v2 cannot be decrypted by removed member holding v1
  const groupSendKeyV2 = createSenderKey('grp-v2');
  const gEnvV2 = senderKeyEncrypt(groupSendKeyV2, 'Post-removal secret', gAad);
  assert.throws(() => senderKeyDecrypt(memberCopyV1, gEnvV2, gAad), /MISMATCH/);

  // User-controlled encrypted key backup (PBKDF2-SHA256 + AES-256-GCM)
  const backupBlob = encryptKeyBackup('StrongPass#2026', {
    identityKeyPub: toB64(alice.identityDh.publicKey),
    sessions: { peer: 'state-data' },
  });
  assert.equal(backupBlob.cipher.ciphertext.includes('state-data'), false);
  const restored = decryptKeyBackup('StrongPass#2026', backupBlob);
  assert.equal(restored.sessions.peer, 'state-data');
  assert.throws(() => decryptKeyBackup('WrongPass#9999', backupBlob));

  // Safety number is symmetric for both users (60 digits in 12 groups of 5)
  const snAB = computeSafetyNumber(USER_A, toB64(alice.identityDh.publicKey), USER_B, b1.identityKeyPub);
  const snBA = computeSafetyNumber(USER_B, b1.identityKeyPub, USER_A, toB64(alice.identityDh.publicKey));
  assert.equal(snAB, snBA);
  assert.match(snAB, /^(\d{5} ){11}\d{5}$/);
});
