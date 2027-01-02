const express = require('express');
const router = express.Router();
const User = require('../models/User');
const OTP = require('../models/OTP');
const auth = require('../middleware/auth');
const { smtpConfig } = require('../config/smtp');
const {
  generateOTP,
  sendOTPEmail,
  getSmtpStatus,
  shouldUseDevMode,
} = require('../utils/email');
const {
  normalizeEmail,
  checkSendRateLimit,
  recordOtpSent,
  checkVerifyRateLimit,
  recordVerifyAttempt,
} = require('../middleware/otpRateLimit');
const { serializeUser, hasCompletedProfileSetup } = require('../utils/userHelpers');
const { WELCOME_PROFILE_TOKENS } = require('../services/chatTokens');
const { issueToken: issueAuthToken } = require('../utils/authToken');
const { hashOtp, otpLookupValues } = require('../utils/otpHash');
const rateLimit = require('express-rate-limit');
const { ipKeyGenerator } = require('express-rate-limit');

/** Per-IP caps on top of the per-email OTP limits (stops one host spraying many emails) */
function ipLimiter(limit, windowMin) {
  return rateLimit({
    windowMs: windowMin * 60 * 1000,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: (req) => ipKeyGenerator(req.ip || ''),
    handler: (_req, res) =>
      res.status(429).json({
        error: 'Too many attempts from this network. Please try again in a few minutes.',
        code: 'RATE_LIMITED',
      }),
  });
}
const sendOtpIpLimiter = ipLimiter(40, 15);
const verifyIpLimiter = ipLimiter(80, 15);
const { generateUniquePublicId, ensureUserPublicId } = require('../utils/publicId');
const { checkAndRestoreOnLogin } = require('../jobs/accountDeletion');
const { isUserBanned, sendBanned } = require('../utils/accountBan');
const { verifyFirebaseIdToken, isFirebaseAdminReady } = require('../services/firebaseAdmin');
const { verifyGoogleIdToken, isGoogleAuthConfigured, getGoogleAuthStatus } = require('../services/googleAuth');
const {
  applyReferralOnSignup,
  extractReferralCodeFromReferrer,
  normalizeReferralCode,
} = require('../services/referrals');
const {
  isLocalTestEmail,
  isLocalTestCredential,
} = require('../utils/localTestAuth');
const {
  normalizeDeviceId,
  isOtherDeviceActive,
  isLegacyHardwareUpgrade,
} = require('../utils/deviceIdentity');

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DEVICE_IN_USE_MESSAGE =
  'This account is already logged in on another device. Please log out from the previous device before signing in on this one.';
const PLAY_REVIEW_LOGIN_ENABLED = false;
const PLAY_REVIEW_LOGIN_EMAIL = '';
const PLAY_REVIEW_LOGIN_OTP = '';

function isPlayReviewCredential(email, otp) {
  return (
    PLAY_REVIEW_LOGIN_ENABLED &&
    PLAY_REVIEW_LOGIN_EMAIL &&
    PLAY_REVIEW_LOGIN_OTP &&
    email === PLAY_REVIEW_LOGIN_EMAIL &&
    otp === PLAY_REVIEW_LOGIN_OTP
  );
}

function isValidDeviceId(deviceId) {
  return typeof deviceId === 'string' && deviceId.trim().length >= 8 && deviceId.trim().length <= 128;
}

/** Resolve invite code from body.referralCode or Play Install Referrer string. */
function resolveReferralCodeFromBody(body = {}) {
  const direct = normalizeReferralCode(body.referralCode);
  if (direct) return direct;
  return extractReferralCodeFromReferrer(body.installReferrer || body.referrer || '');
}

async function maybeApplyReferral(req, user, deviceId, isNewUser) {
  if (!isNewUser || !user) return;
  const referralCode = resolveReferralCodeFromBody(req.body);
  if (!referralCode) return;
  try {
    await applyReferralOnSignup({
      refereeUser: user,
      referralCode,
      deviceId,
      io: req.app.get('io'),
    });
  } catch (err) {
    console.warn('referral apply on signup failed:', err?.message || err);
  }
}

function issueToken(user) {
  return issueAuthToken(user._id, user.activeDeviceId);
}

async function bindDeviceAndRespond(res, user, deviceId, io = null) {
  // Every sign-in path ends here, so this is the single ban gate
  if (isUserBanned(user)) return sendBanned(res);

  const previousDeviceId = normalizeDeviceId(user.activeDeviceId);
  const nextDeviceId = normalizeDeviceId(deviceId);
  const upgradingLegacy =
    isLegacyHardwareUpgrade(previousDeviceId, nextDeviceId);
  // Real cross-device takeover — not UUID→hardware rewrite on the same phone
  const isNewDevice =
    Boolean(previousDeviceId) &&
    previousDeviceId !== nextDeviceId &&
    !upgradingLegacy;

  user.activeDeviceId = nextDeviceId;
  user.activeDeviceBoundAt = new Date();
  user.isVerified = true;
  await ensureUserPublicId(user);
  if (user.profileCompleted !== true && hasCompletedProfileSetup(user)) {
    user.profileCompleted = true;
    user.profileCompletedAt = user.profileCompletedAt || new Date();
  }
  await user.save();

  try {
    const { setCachedActiveDevice } = require('../utils/deviceSessionCache');
    setCachedActiveDevice(user._id, nextDeviceId);
  } catch {
    /* cache is best-effort */
  }

  res.json({
    success: true,
    token: issueToken(user),
    user: serializeUser(user),
  });

  if (!isNewDevice && !upgradingLegacy) return;
  // Housekeeping runs after the response so sign-in isn't kept waiting
  setImmediate(async () => {
    try {
      // Deactivate stale E2EE device key bundles from previous installation/device IDs
      if (nextDeviceId) {
        const DeviceKeyBundle = require('../models/DeviceKeyBundle');
        if (typeof DeviceKeyBundle.updateMany === 'function') {
          await DeviceKeyBundle.updateMany(
            { userId: user._id, deviceId: { $ne: nextDeviceId }, active: true },
            { $set: { active: false, oneTimePreKeys: [], lastSeenAt: new Date() } },
          );
        }
      }
    } catch {
      /* ignore */
    }
    try {
      // Drop push tokens for the previous installation id
      const { removeTokensForDevice } = require('../services/deviceTokens');
      if (previousDeviceId) await removeTokensForDevice(previousDeviceId);
    } catch {
      /* ignore */
    }
    if (!isNewDevice) return;
    try {
      const { createNotification } = require('../services/notifications');
      await createNotification(io, {
        userId: user._id,
        type: 'security',
        title: 'New device sign-in',
        body: 'Your account was signed in on a new device. If this was not you, secure your account.',
        data: { code: 'NEW_DEVICE_LOGIN' },
      });
    } catch {
      /* ignore */
    }
  });
}

// ─────────────────────────────────────────────
// GET /api/auth/smtp-status
// ─────────────────────────────────────────────
router.get('/smtp-status', (req, res) => {
  res.json({ success: true, smtp: getSmtpStatus() });
});

// ─────────────────────────────────────────────
// GET /api/auth/google-status  (production readiness, no secrets)
// ─────────────────────────────────────────────
router.get('/google-status', (req, res) => {
  res.json({
    success: true,
    google: getGoogleAuthStatus(),
    firebaseAdmin: isFirebaseAdminReady(),
  });
});

// ─────────────────────────────────────────────
// POST /api/auth/google
// Body: { idToken, deviceId, forceTransfer? }
// ─────────────────────────────────────────────
router.post('/google', verifyIpLimiter, async (req, res) => {
  try {
    const idToken = String(req.body.idToken || '').trim();
    const deviceId = String(req.body.deviceId || '').trim();
    const forceTransfer = Boolean(req.body.forceTransfer);

    if (!idToken) {
      return res.status(400).json({ error: 'Google ID token is required' });
    }

    if (!isValidDeviceId(deviceId)) {
      return res.status(400).json({ error: 'Valid device ID is required' });
    }

    if (!isGoogleAuthConfigured()) {
      return res.status(503).json({
        error:
          'Google sign-in is not configured on the server. Set GOOGLE_WEB_CLIENT_ID (and GOOGLE_ANDROID_CLIENT_ID) in production env.',
      });
    }

    let decoded;
    try {
      // Prefer direct Google OAuth ID token (native Google Sign-In)
      decoded = await verifyGoogleIdToken(idToken);
    } catch (googleErr) {
      // Fallback: Firebase ID token if client still sends one
      if (isFirebaseAdminReady()) {
        try {
          const firebaseDecoded = await verifyFirebaseIdToken(idToken);
          decoded = {
            sub: firebaseDecoded.uid,
            email: firebaseDecoded.email,
            name: firebaseDecoded.name,
            picture: firebaseDecoded.picture,
            email_verified: true,
          };
        } catch {
          console.error('google auth verify error:', googleErr.message);
          return res.status(401).json({
            error:
              googleErr.code === 'GOOGLE_TOKEN_INVALID'
                ? googleErr.message
                : 'Invalid or expired Google sign-in. Please try again.',
          });
        }
      } else {
        console.error('google auth verify error:', googleErr.message);
        return res.status(401).json({
          error:
            googleErr.code === 'GOOGLE_TOKEN_INVALID'
              ? googleErr.message
              : 'Invalid or expired Google sign-in. Please try again.',
        });
      }
    }

    const googleUid = decoded.sub;
    const email = normalizeEmail(decoded.email);
    if (!email) {
      return res.status(400).json({ error: 'Your Google account must have an email address' });
    }

    let user = await User.findOne({
      $or: [{ googleUid }, { email }],
    });
    let isNewUser = false;

    if (!user) {
      const publicId = await generateUniquePublicId();
      user = await User.create({
        email,
        googleUid,
        name: decoded.name || '',
        photo: decoded.picture || '',
        isVerified: true,
        publicId,
        authProvider: 'google',
        tokenBalance: WELCOME_PROFILE_TOKENS,
        welcomeTokensGrantedAt: new Date(),
      });
      isNewUser = true;
    } else {
      if (!user.googleUid) user.googleUid = googleUid;
      if (!user.name && decoded.name) user.name = decoded.name;
      if (!user.photo && decoded.picture) user.photo = decoded.picture;
      user.authProvider = 'google';
    }

    const restoreResult = await checkAndRestoreOnLogin(user._id, user);
    if (restoreResult?.error) {
      return res.status(403).json({
        error: restoreResult.error,
        expired: restoreResult.expired,
      });
    }
    if (restoreResult?.restored) {
      user = restoreResult.user;
    }

    if (isOtherDeviceActive(user, deviceId) && !forceTransfer) {
      return res.status(403).json({
        error: DEVICE_IN_USE_MESSAGE,
        code: 'DEVICE_IN_USE',
      });
    }

    await maybeApplyReferral(req, user, deviceId, isNewUser);
    await bindDeviceAndRespond(res, user, deviceId, req.app.get('io'));
  } catch (err) {
    console.error('google auth error:', err);
    res.status(500).json({ error: 'Server error during Google sign-in' });
  }
});

// ─────────────────────────────────────────────
// POST /api/auth/send-otp
// ─────────────────────────────────────────────
router.post('/send-otp', sendOtpIpLimiter, async (req, res) => {
  try {
    const email = normalizeEmail(req.body.email);
    if (!email || !EMAIL_REGEX.test(email)) {
      return res.status(400).json({ error: 'Valid email address is required' });
    }

    const rateCheck = checkSendRateLimit(email);
    if (!rateCheck.allowed) {
      return res.status(429).json({
        error: rateCheck.error || `Please wait ${rateCheck.retryAfterSeconds}s before requesting another code`,
        retryAfterSeconds: rateCheck.retryAfterSeconds,
      });
    }

    if (PLAY_REVIEW_LOGIN_ENABLED && email === PLAY_REVIEW_LOGIN_EMAIL) {
      return res.json({
        success: true,
        message: `Verification code sent to ${email}`,
        expiresInMinutes: smtpConfig.otpExpiryMinutes,
        resendCooldownSeconds: smtpConfig.resendCooldownSeconds,
      });
    }

    if (isLocalTestEmail(email)) {
      console.log(`[Local Test Auth] Bypassing email delivery for ${email}`);
      return res.json({
        success: true,
        message: `Verification code sent to ${email}`,
        expiresInMinutes: smtpConfig.otpExpiryMinutes,
        resendCooldownSeconds: smtpConfig.resendCooldownSeconds,
        localTest: true,
      });
    }

    const [existing] = await Promise.all([
      User.findOne({ email }).select('isBanned').lean(),
      OTP.updateMany({ email, used: false }, { used: true }),
    ]);
    if (isUserBanned(existing)) return sendBanned(res);

    const otp = generateOTP();
    const expiresAt = new Date(Date.now() + smtpConfig.otpExpiryMinutes * 60 * 1000);
    await OTP.create({ email, otp: hashOtp(email, otp), expiresAt });

    await sendOTPEmail(email, otp);
    recordOtpSent(email);

    const payload = {
      success: true,
      message: `Verification code sent to ${email}`,
      expiresInMinutes: smtpConfig.otpExpiryMinutes,
      resendCooldownSeconds: smtpConfig.resendCooldownSeconds,
    };

    if (shouldUseDevMode()) {
      payload.devMode = true;
      payload.hint = 'SMTP dev mode: check the backend console for the OTP code';
    }

    res.json(payload);
  } catch (err) {
    console.error('send-otp error:', err);
    const message =
      err.code === 'RENDER_SMTP_BLOCKED'
        ? 'Email blocked on this host. Set BREVO_API_KEY in Render (SMTP ports are blocked on free tier).'
        : err.code === 'BREVO_API'
          ? 'Brevo API rejected the email. Check BREVO_API_KEY and that SMTP_FROM_EMAIL is verified in Brevo.'
          : err.code === 'EAUTH'
            ? 'SMTP authentication failed. Check SMTP_USER / SMTP_PASS or use BREVO_API_KEY.'
            : err.code === 'ESOCKET' || err.code === 'ECONNECTION' || /timeout/i.test(err.message || '')
              ? `Cannot reach SMTP (${smtpConfig.host}:${smtpConfig.port}). On Render free tier set BREVO_API_KEY instead.`
              : 'Failed to send verification email. Check BREVO_API_KEY / SMTP settings.';

    res.status(500).json({
      error:
        process.env.NODE_ENV === 'production'
          ? 'Could not send the verification email. Please try again in a moment.'
          : message,
    });
  }
});

// ─────────────────────────────────────────────
// POST /api/auth/verify-otp
// Body: { email, otp, deviceId, forceTransfer? }
// forceTransfer: after OTP identity check, move the session to this device
// ─────────────────────────────────────────────
router.post('/verify-otp', verifyIpLimiter, async (req, res) => {
  try {
    const email = normalizeEmail(req.body.email);
    const otp = String(req.body.otp || '').trim();
    const deviceId = String(req.body.deviceId || '').trim();
    const forceTransfer = Boolean(req.body.forceTransfer);

    if (!email || !otp) {
      return res.status(400).json({ error: 'Email and OTP are required' });
    }

    if (!isValidDeviceId(deviceId)) {
      return res.status(400).json({ error: 'Valid device ID is required' });
    }

    if (!/^\d{6}$/.test(otp)) {
      return res.status(400).json({ error: 'OTP must be a 6-digit number' });
    }

    const isReviewCredential =
      isPlayReviewCredential(email, otp) || isLocalTestCredential(email, otp);

    const verifyLimit = checkVerifyRateLimit(email);
    if (!verifyLimit.allowed) {
      return res.status(429).json({ error: verifyLimit.error });
    }

    const [record, existingUser] = await Promise.all([
      isReviewCredential
        ? null
        : OTP.findOne({
            email,
            otp: otpLookupValues(email, otp),
            used: false,
            expiresAt: { $gt: new Date() },
          }).sort({ createdAt: -1 }),
      User.findOne({ email }),
    ]);

    if (!record && !isReviewCredential) {
      recordVerifyAttempt(email, false);
      return res.status(400).json({ error: 'Invalid or expired verification code' });
    }

    let user = existingUser;
    let isNewUser = false;
    if (!user) {
      const publicId = await generateUniquePublicId();
      // Do not set googleUid — sparse unique index rejects multiple nulls
      user = await User.create({
        email,
        isVerified: true,
        publicId,
        authProvider: 'email',
        tokenBalance: WELCOME_PROFILE_TOKENS,
        welcomeTokensGrantedAt: new Date(),
      });
      isNewUser = true;
    }

    // Check if account is deactivated and restore if within grace period
    const restoreResult = await checkAndRestoreOnLogin(user._id, user);
    if (restoreResult?.error) {
      return res.status(403).json({
        error: restoreResult.error,
        expired: restoreResult.expired,
      });
    }
    if (restoreResult?.restored) {
      user = restoreResult.user; // Use restored user
    }

    if (isOtherDeviceActive(user, deviceId) && !forceTransfer) {
      // Keep OTP unused so the user can confirm Transfer Device with the same code
      recordVerifyAttempt(email, true);
      return res.status(403).json({
        error: DEVICE_IN_USE_MESSAGE,
        code: 'DEVICE_IN_USE',
      });
    }

    if (record) {
      record.used = true;
      await record.save();
    }
    recordVerifyAttempt(email, true);

    await maybeApplyReferral(req, user, deviceId, isNewUser);
    await bindDeviceAndRespond(res, user, deviceId, req.app.get('io'));
  } catch (err) {
    console.error('verify-otp error:', err);
    const dup =
      err?.code === 11000 ||
      String(err?.message || '').includes('E11000') ||
      String(err?.message || '').includes('duplicate key');
    if (dup) {
      try {
        const { repairGoogleUidIndex } = require('../utils/repairGoogleUidIndex');
        await repairGoogleUidIndex();
        // Retry create once after clearing null googleUid duplicates
        const email = normalizeEmail(req.body.email);
        const deviceId = String(req.body.deviceId || '').trim();
        let user = await User.findOne({ email });
        let isNewUser = false;
        if (!user) {
          const publicId = await generateUniquePublicId();
          user = await User.create({
            email,
            isVerified: true,
            publicId,
            authProvider: 'email',
            tokenBalance: WELCOME_PROFILE_TOKENS,
            welcomeTokensGrantedAt: new Date(),
          });
          isNewUser = true;
        }
        const otp = String(req.body.otp || '').trim();
        const record = await OTP.findOne({
          email,
          otp: otpLookupValues(email, otp),
          used: false,
          expiresAt: { $gt: new Date() },
        }).sort({ createdAt: -1 });
        if (record) {
          record.used = true;
          await record.save();
        }
        recordVerifyAttempt(email, true);
        await maybeApplyReferral(req, user, deviceId, isNewUser);
        return await bindDeviceAndRespond(res, user, deviceId, req.app.get('io'));
      } catch (retryErr) {
        console.error('verify-otp retry error:', retryErr);
      }
    }
    res.status(500).json({ error: 'Server error during verification' });
  }
});

// ─────────────────────────────────────────────
// POST /api/auth/transfer-device
// OTP-verified force bind to a new device (reinstall / new phone)
// Body: { email, otp, deviceId }
// ─────────────────────────────────────────────
router.post('/transfer-device', verifyIpLimiter, async (req, res) => {
  try {
    const email = normalizeEmail(req.body.email);
    const otp = String(req.body.otp || '').trim();
    const deviceId = String(req.body.deviceId || '').trim();

    if (!email || !otp) {
      return res.status(400).json({ error: 'Email and OTP are required' });
    }
    if (!isValidDeviceId(deviceId)) {
      return res.status(400).json({ error: 'Valid device ID is required' });
    }
    if (!/^\d{6}$/.test(otp)) {
      return res.status(400).json({ error: 'OTP must be a 6-digit number' });
    }

    const verifyLimit = checkVerifyRateLimit(email);
    if (!verifyLimit.allowed) {
      return res.status(429).json({ error: verifyLimit.error });
    }

    const record = await OTP.findOne({
      email,
      otp: otpLookupValues(email, otp),
      used: false,
      expiresAt: { $gt: new Date() },
    }).sort({ createdAt: -1 });

    if (!record) {
      recordVerifyAttempt(email, false);
      return res.status(400).json({ error: 'Invalid or expired verification code' });
    }

    record.used = true;
    await record.save();
    recordVerifyAttempt(email, true);

    let user = await User.findOne({ email });
    if (!user) {
      const publicId = await generateUniquePublicId();
      user = await User.create({
        email,
        isVerified: true,
        publicId,
        authProvider: 'email',
        tokenBalance: WELCOME_PROFILE_TOKENS,
        welcomeTokensGrantedAt: new Date(),
      });
    }

    // Check if account is deactivated and restore if within grace period
    const restoreResult = await checkAndRestoreOnLogin(user._id, user);
    if (restoreResult?.error) {
      return res.status(403).json({
        error: restoreResult.error,
        expired: restoreResult.expired,
      });
    }
    if (restoreResult?.restored) {
      user = restoreResult.user; // Use restored user
    }

    // Clears any previous device binding and binds this installation
    await bindDeviceAndRespond(res, user, deviceId, req.app.get('io'));
  } catch (err) {
    console.error('transfer-device error:', err);
    res.status(500).json({ error: 'Server error during device transfer' });
  }
});

// ─────────────────────────────────────────────
// POST /api/auth/sync-device
// Quietly upgrade the bound device id (e.g. legacy AsyncStorage UUID → hardware id)
// while this device still holds a valid session. Does NOT trigger transfer UX.
// Body: { deviceId }
// ─────────────────────────────────────────────
router.post('/sync-device', auth, async (req, res) => {
  try {
    const deviceId = normalizeDeviceId(req.body.deviceId);
    if (!isValidDeviceId(deviceId)) {
      return res.status(400).json({ error: 'Valid device ID is required' });
    }

    const user = await User.findById(req.userId);
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    const active = normalizeDeviceId(user.activeDeviceId);
    const jwtDevice = normalizeDeviceId(req.deviceId);

    // Only the currently active session may rewrite the binding
    if (!active || !jwtDevice || active !== jwtDevice) {
      return res.status(401).json({
        error: 'Session invalidated. Please log in again.',
        code: 'DEVICE_MISMATCH',
      });
    }

    // Already on the stable id
    if (active === deviceId) {
      return res.json({
        success: true,
        synced: false,
        token: issueToken(user),
        user: serializeUser(user),
      });
    }

    const previousDeviceId = active;
    user.activeDeviceId = deviceId;
    user.activeDeviceBoundAt = new Date();
    await user.save();

    try {
      const { setCachedActiveDevice } = require('../utils/deviceSessionCache');
      setCachedActiveDevice(user._id, deviceId);
    } catch {
      /* cache is best-effort */
    }

    // Retire push tokens registered under the legacy installation id
    try {
      const { removeTokensForDevice } = require('../services/deviceTokens');
      if (previousDeviceId) await removeTokensForDevice(previousDeviceId);
    } catch {
      /* ignore */
    }
    // Deactivate stale E2EE device key bundles from previous installation/device IDs
    try {
      const DeviceKeyBundle = require('../models/DeviceKeyBundle');
      if (typeof DeviceKeyBundle.updateMany === 'function') {
        await DeviceKeyBundle.updateMany(
          { userId: user._id, deviceId: { $ne: deviceId }, active: true },
          { $set: { active: false, oneTimePreKeys: [], lastSeenAt: new Date() } },
        );
      }
    } catch {
      /* ignore */
    }

    res.json({
      success: true,
      synced: true,
      token: issueToken(user),
      user: serializeUser(user),
    });
  } catch (err) {
    console.error('sync-device error:', err);
    res.status(500).json({ error: 'Server error during device sync' });
  }
});

// ─────────────────────────────────────────────
// POST /api/auth/logout
// Clears active device so another device can sign in
// ─────────────────────────────────────────────
router.post('/logout', auth, async (req, res) => {
  try {
    const user = await User.findById(req.userId);
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    // Only the currently bound device may clear the session via logout
    if (isOtherDeviceActive(user, req.deviceId)) {
      return res.status(401).json({
        error: 'Session invalidated. Please log in again.',
        code: 'DEVICE_MISMATCH',
      });
    }

    user.activeDeviceId = null;
    user.activeDeviceBoundAt = null;
    user.isOnline = false;
    user.lastSeen = new Date();
    await user.save();

    // Revoke this device's E2EE prekey bundle so logged-out sessions stop receiving new envelopes
    if (req.deviceId) {
      try {
        const DeviceKeyBundle = require('../models/DeviceKeyBundle');
        await DeviceKeyBundle.updateOne(
          { userId: req.userId, deviceId: String(req.deviceId).trim() },
          { $set: { active: false, oneTimePreKeys: [], lastSeenAt: new Date() } },
        );
      } catch (err) {
        console.warn('logout: device key revocation failed:', err?.message || err);
      }
    }

    try {
      const presence = require('../utils/presence');
      await presence.markAway(req.userId);
    } catch {
      /* presence is best-effort */
    }

    try {
      const io = req.app?.get?.('io');
      if (io) {
        io.emit('user:offline', {
          userId: String(req.userId),
          isOnline: false,
          lastSeen: user.lastSeen.toISOString(),
        });
      }
    } catch {
      /* ignore */
    }

    try {
      const { invalidateActiveDevice } = require('../utils/deviceSessionCache');
      invalidateActiveDevice(req.userId);
    } catch {
      /* cache is best-effort */
    }

    // Stop pushing to a device that is no longer signed in
    try {
      const { removeTokensForDevice } = require('../services/deviceTokens');
      if (req.deviceId) await removeTokensForDevice(req.deviceId);
    } catch {
      /* logout must succeed regardless */
    }

    res.json({ success: true, message: 'Logged out successfully' });
  } catch (err) {
    console.error('logout error:', err);
    res.status(500).json({ error: 'Server error during logout' });
  }
});

// ─────────────────────────────────────────────
// POST /api/auth/delete-account
// Schedules account deletion with 7-day grace period
// ─────────────────────────────────────────────
router.post('/delete-account', auth, async (req, res) => {
  try {
    const user = await User.findById(req.userId);
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    // Check if already scheduled
    if (user.deletionScheduledAt && !user.isDeactivated) {
      return res.status(400).json({
        error: 'Account deletion already scheduled',
        scheduledAt: user.deletionScheduledAt,
      });
    }

    const deletionDate = new Date();
    deletionDate.setDate(deletionDate.getDate() + 7);

    user.deletionScheduledAt = deletionDate;
    user.deletionReason = req.body.reason || null;
    user.isDeactivated = true;
    user.isOnline = false;
    user.lastSeen = new Date();
    await user.save();

    // Send deactivation email
    try {
      await sendOTPEmail(
        user.email,
        null,
        `Account Deletion Scheduled`,
        `Hi ${user.name || 'there'},\n\nYour Luvstor account has been deactivated and is scheduled for permanent deletion on ${deletionDate.toLocaleDateString()}.\n\nYou have a 7-day grace period to restore your account by simply logging in. After 7 days, all your data (profile, matches, chats, photos) will be permanently deleted.\n\nIf you change your mind, just log in anytime within the next 7 days to restore your account.\n\nBest regards,\nLuvstor Team`
      );
    } catch (emailErr) {
      console.error('Failed to send deletion email:', emailErr);
    }

    try {
      const { createNotification } = require('../services/notifications');
      await createNotification(req.app.get('io'), {
        userId: req.userId,
        type: 'system',
        title: 'Account deactivation started',
        body: 'Your account is hidden. You have 7 days to restore it by logging in.',
        data: { screen: 'settings', code: 'ACCOUNT_DEACTIVATED' },
      });
    } catch {
      /* ignore */
    }

    res.json({
      success: true,
      message: 'Account deactivated. You have 7 days to restore it by logging in.',
      deletionScheduledAt: deletionDate,
    });
  } catch (err) {
    console.error('delete-account error:', err);
    res.status(500).json({ error: 'Server error during account deletion' });
  }
});

// ─────────────────────────────────────────────
// POST /api/auth/restore-account
// Restores a deactivated account within grace period
// ─────────────────────────────────────────────
router.post('/restore-account', auth, async (req, res) => {
  try {
    const user = await User.findById(req.userId);
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    if (!user.isDeactivated) {
      return res.status(400).json({ error: 'Account is not deactivated' });
    }

    // Check if grace period has expired
    if (user.deletionScheduledAt && new Date() >= user.deletionScheduledAt) {
      return res.status(400).json({
        error: 'Grace period has expired. Account cannot be restored.',
      });
    }

    user.isDeactivated = false;
    user.deletionScheduledAt = null;
    user.deletionReason = null;
    user.reminderSentAt = null;
    await user.save();

    // Send restoration email
    try {
      await sendOTPEmail(
        user.email,
        null,
        `Account Restored`,
        `Hi ${user.name || 'there'},\n\nWelcome back! Your Luvstor account has been successfully restored.\n\nAll your matches, chats, and profile data are intact. You can continue using Luvstor as before.\n\nBest regards,\nLuvstor Team`
      );
    } catch (emailErr) {
      console.error('Failed to send restoration email:', emailErr);
    }

    res.json({
      success: true,
      message: 'Account restored successfully',
      user: serializeUser(user),
    });
  } catch (err) {
    console.error('restore-account error:', err);
    res.status(500).json({ error: 'Server error during account restoration' });
  }
});

module.exports = router;
