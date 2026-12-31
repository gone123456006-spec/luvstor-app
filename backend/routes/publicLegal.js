const crypto = require('crypto');
const path = require('path');
const express = require('express');
const rateLimit = require('express-rate-limit');
const { ipKeyGenerator } = require('express-rate-limit');
const User = require('../models/User');
const SupportTicket = require('../models/SupportTicket');

const router = express.Router();
const PUBLIC_DIR = path.join(__dirname, '..', 'public');

const deletionRequestLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(req.ip || ''),
  handler: (_req, res) =>
    res.status(429).json({
      error: 'Too many requests. Please try again later or email support@luvstor.com.',
    }),
});

router.get('/privacy-policy', (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'privacy-policy.html'));
});

router.get('/terms', (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'terms.html'));
});

router.get('/delete-account', (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'delete-account.html'));
});

router.get('/delete-account.js', (_req, res) => {
  res.type('application/javascript');
  res.sendFile(path.join(PUBLIC_DIR, 'delete-account.js'));
});

/**
 * POST /api/public/account-deletion-request
 * Google Play Console User Data policy — functional web deletion request form.
 * Always returns a generic success message to prevent email enumeration.
 */
router.post(
  '/api/public/account-deletion-request',
  deletionRequestLimiter,
  express.json({ limit: '16kb' }),
  async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const publicId = String(req.body?.publicId || '').trim().toUpperCase().slice(0, 32);
    const reason = String(req.body?.reason || '').trim().slice(0, 1000);

    if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }

    const referenceId = `DEL-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

    try {
      const user = await User.findOne({ email }).select('_id email publicId').lean();
      if (user) {
        const lines = [
          'Web account deletion request submitted via /delete-account.',
          `Email: ${email}`,
          `User Public ID: ${user.publicId || publicId || 'N/A'}`,
        ];
        if (reason) lines.push(`Details: ${reason}`);
        await SupportTicket.create({
          userId: user._id,
          email,
          category: 'Account',
          subject: 'Web Account Deletion Request',
          description: lines.join('\n'),
          ticketNumber: referenceId,
        });
      }
    } catch (err) {
      console.warn('[publicLegal] deletion request log error:', err?.message || err);
    }

    return res.json({
      ok: true,
      referenceId,
      message:
        'If an account matches this email, your deletion request has been logged and will be processed within 30 days.',
    });
  },
);

module.exports = router;
