const express = require('express');
const rateLimit = require('express-rate-limit');
const { ipKeyGenerator } = require('express-rate-limit');
const router = express.Router();
const auth = require('../middleware/auth');
const DeviceKeyBundle = require('../models/DeviceKeyBundle');
const EncryptedBackup = require('../models/EncryptedBackup');
const User = require('../models/User');
const {
  isValidKeyBase64,
  verifySignedPreKeySignature,
} = require('../services/e2eeProtocol');

const e2eeLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => (req.userId ? `e2ee:${req.userId}` : ipKeyGenerator(req.ip || '')),
});

function hasForbiddenPrivateFields(obj) {
  if (!obj || typeof obj !== 'object') return false;
  for (const [k, v] of Object.entries(obj)) {
    if (/private|privkey|secret/i.test(k)) return true;
    if (v && typeof v === 'object' && hasForbiddenPrivateFields(v)) return true;
  }
  return false;
}

function isValidObjectId(id) {
  return typeof id === 'string' && /^[0-9a-f]{24}$/i.test(id);
}

// POST /api/e2ee/keys/register
// Registers or refreshes this device's public X3DH prekey bundle.
router.post('/keys/register', auth, e2eeLimiter, async (req, res) => {
  try {
    if (hasForbiddenPrivateFields(req.body)) {
      return res.status(400).json({
        error: 'Private keys must never be sent to the server',
        code: 'PRIVATE_KEY_REJECTED',
      });
    }

    const deviceId = String(req.deviceId || req.body?.deviceId || '').trim();
    const registrationId = Math.trunc(Number(req.body?.registrationId));
    const identityKeyPub = String(req.body?.identityKeyPub || '').trim();
    const identitySignPub = String(req.body?.identitySignPub || '').trim();
    const signedPreKey = req.body?.signedPreKey;
    const rawOpks = Array.isArray(req.body?.oneTimePreKeys) ? req.body.oneTimePreKeys : [];

    if (!deviceId || deviceId.length > 128) {
      return res.status(400).json({ error: 'Valid deviceId is required' });
    }
    if (!Number.isFinite(registrationId) || registrationId < 1) {
      return res.status(400).json({ error: 'Valid registrationId is required' });
    }
    if (!isValidKeyBase64(identityKeyPub, 32) || !isValidKeyBase64(identitySignPub, 32)) {
      return res.status(400).json({ error: 'Invalid identity public keys (expected base64 32 bytes)' });
    }
    if (
      !signedPreKey ||
      !Number.isFinite(Number(signedPreKey.keyId)) ||
      !isValidKeyBase64(signedPreKey.publicKey, 32) ||
      !isValidKeyBase64(signedPreKey.signature, 64)
    ) {
      return res.status(400).json({ error: 'Invalid signedPreKey payload' });
    }

    if (!verifySignedPreKeySignature(identitySignPub, signedPreKey.publicKey, signedPreKey.signature)) {
      return res.status(400).json({
        error: 'Signed prekey signature verification failed',
        code: 'INVALID_SPK_SIGNATURE',
      });
    }

    const cleanOpks = [];
    const seen = new Set();
    for (const k of rawOpks.slice(0, 200)) {
      const keyId = Math.trunc(Number(k?.keyId));
      const publicKey = String(k?.publicKey || '').trim();
      if (!Number.isFinite(keyId) || seen.has(keyId) || !isValidKeyBase64(publicKey, 32)) {
        continue;
      }
      seen.add(keyId);
      cleanOpks.push({ keyId, publicKey });
    }

    const existing = await DeviceKeyBundle.findOne({ userId: req.userId, deviceId })
      .select('identityKeyPub identitySignPub registrationId signedPreKey oneTimePreKeys')
      .lean();
    const spkKeyId = Math.trunc(Number(signedPreKey.keyId));
    const spkPub = String(signedPreKey.publicKey).trim();
    const spkSig = String(signedPreKey.signature).trim();
    const identityChanged =
      !existing ||
      existing.identityKeyPub !== identityKeyPub ||
      existing.identitySignPub !== identitySignPub ||
      Number(existing.registrationId) !== registrationId ||
      existing.signedPreKey?.publicKey !== spkPub ||
      Number(existing.signedPreKey?.keyId) !== spkKeyId;

    const updateSet = {
      registrationId,
      identityKeyPub,
      identitySignPub,
      signedPreKey: {
        keyId: spkKeyId,
        publicKey: spkPub,
        signature: spkSig,
        createdAt: new Date(),
      },
      active: true,
      lastSeenAt: new Date(),
    };
    if (identityChanged) {
      // Fresh install or rotated identity on the same deviceId: wipe dead old OPKs
      // so peers never combine the new identity/SPK with stale prekeys.
      updateSet.oneTimePreKeys = cleanOpks;
    }

    const doc = await DeviceKeyBundle.findOneAndUpdate(
      { userId: req.userId, deviceId },
      { $set: updateSet },
      { upsert: true, new: true },
    );

    if (!identityChanged && cleanOpks.length) {
      const prevOpks = Array.isArray(doc.oneTimePreKeys) ? doc.oneTimePreKeys : [];
      const prevMaxKeyId = prevOpks.reduce(
        (max, k) => Math.max(max, Number(k.keyId) || 0),
        0,
      );
      const clientOpkMap = new Map(cleanOpks.map((k) => [k.keyId, k.publicKey]));
      // Prune orphan server OPKs whose private keys no longer exist on the device.
      const keptExisting = prevOpks.filter(
        (k) => clientOpkMap.get(k.keyId) === k.publicKey,
      );
      const keptIds = new Set(keptExisting.map((k) => k.keyId));
      const toAppend = cleanOpks.filter(
        (k) =>
          !keptIds.has(k.keyId) &&
          (k.keyId > prevMaxKeyId || keptExisting.length === 0),
      );
      if (keptExisting.length !== prevOpks.length || toAppend.length > 0) {
        doc.oneTimePreKeys = [...keptExisting, ...toAppend].slice(-200);
        await doc.save();
      }
    }

    res.json({
      ok: true,
      deviceId: doc.deviceId,
      oneTimePreKeyCount: doc.oneTimePreKeys.length,
    });
  } catch (err) {
    console.error('e2ee register error:', err);
    res.status(500).json({ error: 'Failed to register encryption keys' });
  }
});

// POST /api/e2ee/keys/prekeys — replenish one-time prekeys
router.post('/keys/prekeys', auth, e2eeLimiter, async (req, res) => {
  try {
    if (hasForbiddenPrivateFields(req.body)) {
      return res.status(400).json({ error: 'Private keys rejected', code: 'PRIVATE_KEY_REJECTED' });
    }
    const deviceId = String(req.deviceId || req.body?.deviceId || '').trim();
    const rawOpks = Array.isArray(req.body?.oneTimePreKeys) ? req.body.oneTimePreKeys : [];
    const doc = await DeviceKeyBundle.findOne({ userId: req.userId, deviceId, active: true });
    if (!doc) return res.status(404).json({ error: 'Device key bundle not found' });

    const existingIds = new Set((doc.oneTimePreKeys || []).map((k) => k.keyId));
    const added = [];
    for (const k of rawOpks.slice(0, 100)) {
      const keyId = Math.trunc(Number(k?.keyId));
      const publicKey = String(k?.publicKey || '').trim();
      if (!Number.isFinite(keyId) || existingIds.has(keyId) || !isValidKeyBase64(publicKey, 32)) {
        continue;
      }
      existingIds.add(keyId);
      added.push({ keyId, publicKey });
    }
    if (added.length) {
      doc.oneTimePreKeys = [...(doc.oneTimePreKeys || []), ...added].slice(-200);
      doc.lastSeenAt = new Date();
      await doc.save();
    }
    res.json({ ok: true, added: added.length, oneTimePreKeyCount: doc.oneTimePreKeys.length });
  } catch (err) {
    console.error('e2ee prekeys error:', err);
    res.status(500).json({ error: 'Failed to replenish prekeys' });
  }
});

// GET /api/e2ee/keys/status — caller's active devices & remaining OPKs
router.get('/keys/status', auth, e2eeLimiter, async (req, res) => {
  try {
    const docs = await DeviceKeyBundle.find({ userId: req.userId, active: true })
      .select('deviceId registrationId signedPreKey.keyId signedPreKey.createdAt oneTimePreKeys lastSeenAt')
      .lean();
    res.json({
      devices: docs.map((d) => ({
        deviceId: d.deviceId,
        registrationId: d.registrationId,
        signedPreKeyId: d.signedPreKey?.keyId ?? null,
        oneTimePreKeyCount: Array.isArray(d.oneTimePreKeys) ? d.oneTimePreKeys.length : 0,
        lastSeenAt: d.lastSeenAt,
      })),
    });
  } catch (err) {
    console.error('e2ee status error:', err);
    res.status(500).json({ error: 'Failed to check key status' });
  }
});

// GET /api/e2ee/keys/bundle/:userId — fetch public prekey bundles (atomically pops 1 OPK per device)
router.get('/keys/bundle/:userId', auth, e2eeLimiter, async (req, res) => {
  try {
    const targetUserId = String(req.params.userId || '').trim();
    if (!isValidObjectId(targetUserId)) {
      return res.status(400).json({ error: 'Invalid userId' });
    }

    // Refuse serving key bundles for deleted or banned accounts
    const targetUser = await User.findById(targetUserId)
      .select('isBanned isDeactivated')
      .lean();
    if (!targetUser || targetUser.isBanned === true) {
      return res.status(404).json({ error: 'User not found', userId: targetUserId, bundles: [] });
    }

    const docs = await DeviceKeyBundle.find({ userId: targetUserId, active: true })
      .sort({ lastSeenAt: -1 })
      .limit(10)
      .lean();

    const bundles = [];
    for (const d of docs) {
      let oneTimePreKey = null;
      if (Array.isArray(d.oneTimePreKeys) && d.oneTimePreKeys.length > 0) {
        // Atomically pop one OPK so two sessions never reuse the same one-time key
        const popped = await DeviceKeyBundle.findOneAndUpdate(
          { _id: d._id, 'oneTimePreKeys.0': { $exists: true } },
          { $pop: { oneTimePreKeys: 1 } },
          { new: false, projection: { oneTimePreKeys: { $slice: -1 } } },
        ).lean();
        if (popped?.oneTimePreKeys?.[0]) {
          oneTimePreKey = {
            keyId: popped.oneTimePreKeys[0].keyId,
            publicKey: popped.oneTimePreKeys[0].publicKey,
          };
        }
      }
      bundles.push({
        userId: String(d.userId),
        deviceId: d.deviceId,
        registrationId: d.registrationId,
        identityKeyPub: d.identityKeyPub,
        identitySignPub: d.identitySignPub,
        signedPreKey: {
          keyId: d.signedPreKey.keyId,
          publicKey: d.signedPreKey.publicKey,
          signature: d.signedPreKey.signature,
        },
        oneTimePreKey,
      });
    }

    res.json({ userId: targetUserId, bundles });
  } catch (err) {
    console.error('e2ee bundle fetch error:', err);
    res.status(500).json({ error: 'Failed to fetch encryption bundle' });
  }
});

// POST /api/e2ee/keys/revoke — revoke a device's key bundle (or all other devices)
router.post('/keys/revoke', auth, e2eeLimiter, async (req, res) => {
  try {
    const requestedDeviceId = String(req.body?.deviceId || '').trim();
    const allOthers = req.body?.allOthers === true;
    const callerDeviceId = String(req.deviceId || '').trim();

    let filter = null;
    if (allOthers) {
      if (!callerDeviceId) {
        return res.status(400).json({ error: 'Current deviceId unavailable' });
      }
      filter = { userId: req.userId, deviceId: { $ne: callerDeviceId }, active: true };
    } else if (requestedDeviceId) {
      if (requestedDeviceId.length > 128) {
        return res.status(400).json({ error: 'Invalid deviceId' });
      }
      filter = { userId: req.userId, deviceId: requestedDeviceId, active: true };
    } else if (callerDeviceId) {
      filter = { userId: req.userId, deviceId: callerDeviceId, active: true };
    } else {
      return res.status(400).json({ error: 'deviceId or allOthers is required' });
    }

    const matching = await DeviceKeyBundle.find(filter).select('deviceId').lean();
    const revokedDeviceIds = matching.map((d) => String(d.deviceId));
    if (revokedDeviceIds.length > 0) {
      await DeviceKeyBundle.updateMany(
        { userId: req.userId, deviceId: { $in: revokedDeviceIds } },
        { $set: { active: false, oneTimePreKeys: [], lastSeenAt: new Date() } },
      );
      const io = req.app?.get?.('io');
      if (io) {
        io.to(`user:${String(req.userId)}`).emit('e2ee:device-revoked', {
          userId: String(req.userId),
          deviceIds: revokedDeviceIds,
          revokedAt: new Date().toISOString(),
        });
      }
    }

    res.json({ ok: true, revokedCount: revokedDeviceIds.length, revokedDeviceIds });
  } catch (err) {
    console.error('e2ee revoke error:', err);
    res.status(500).json({ error: 'Failed to revoke device keys' });
  }
});

// POST /api/e2ee/backup — store user-encrypted key backup (ciphertext only)
router.post('/backup', auth, e2eeLimiter, async (req, res) => {
  try {
    if (hasForbiddenPrivateFields(req.body)) {
      return res.status(400).json({ error: 'Unencrypted private material rejected' });
    }
    const { kdf, cipher, version = 1 } = req.body || {};
    if (
      !kdf?.salt ||
      !Number.isFinite(Number(kdf.iterations)) ||
      Number(kdf.iterations) < 100000 ||
      !cipher?.nonce ||
      !cipher?.ciphertext ||
      String(cipher.ciphertext).length > 2_000_000
    ) {
      return res.status(400).json({ error: 'Invalid encrypted backup payload' });
    }

    const doc = await EncryptedBackup.findOneAndUpdate(
      { userId: req.userId },
      {
        $set: {
          version: Number(version) || 1,
          kdf: {
            algorithm: 'PBKDF2-SHA256',
            iterations: Math.trunc(Number(kdf.iterations)),
            salt: String(kdf.salt),
          },
          cipher: {
            algorithm: 'AES-256-GCM',
            nonce: String(cipher.nonce),
            ciphertext: String(cipher.ciphertext),
          },
          deviceId: String(req.deviceId || ''),
        },
      },
      { upsert: true, new: true },
    );

    res.json({ ok: true, updatedAt: doc.updatedAt });
  } catch (err) {
    console.error('e2ee backup save error:', err);
    res.status(500).json({ error: 'Failed to save encrypted backup' });
  }
});

// GET /api/e2ee/backup — retrieve caller's own encrypted backup
router.get('/backup', auth, e2eeLimiter, async (req, res) => {
  try {
    const doc = await EncryptedBackup.findOne({ userId: req.userId }).lean();
    if (!doc) return res.json({ exists: false, backup: null });
    res.json({
      exists: true,
      backup: {
        version: doc.version,
        kdf: doc.kdf,
        cipher: doc.cipher,
        updatedAt: doc.updatedAt,
      },
    });
  } catch (err) {
    console.error('e2ee backup fetch error:', err);
    res.status(500).json({ error: 'Failed to load encrypted backup' });
  }
});

module.exports = router;
