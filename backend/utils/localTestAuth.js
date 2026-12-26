/**
 * Local-only test OTP helper.
 *
 * Strictly disabled in production and on Render — requires ALL three:
 *   1. NODE_ENV !== 'production'
 *   2. Not running on Render (!isRenderHost())
 *   3. LOCAL_TEST_AUTH_ENABLED === 'true'
 */
const { isRenderHost } = require('../config/smtp');
const { normalizeEmail } = require('../middleware/otpRateLimit');

const OTP_RE = /^\d{6}$/;

function isLocalTestAuthEnabled() {
  if (process.env.NODE_ENV === 'production') return false;
  if (isRenderHost()) return false;
  return String(process.env.LOCAL_TEST_AUTH_ENABLED || '').trim().toLowerCase() === 'true';
}

function getLocalTestAccounts() {
  const accounts = new Map();
  if (!isLocalTestAuthEnabled()) return accounts;

  const raw = String(process.env.LOCAL_TEST_ACCOUNTS || '').trim();
  if (!raw) return accounts;

  for (const entry of raw.split(',')) {
    const idx = entry.lastIndexOf(':');
    if (idx <= 0) continue;
    const email = normalizeEmail(entry.slice(0, idx));
    const otp = entry.slice(idx + 1).trim();
    if (!email || !email.includes('@') || !OTP_RE.test(otp)) continue;
    accounts.set(email, otp);
  }
  return accounts;
}

function isLocalTestEmail(email) {
  if (!isLocalTestAuthEnabled()) return false;
  const normalized = normalizeEmail(email);
  if (!normalized) return false;
  return getLocalTestAccounts().has(normalized);
}

function isLocalTestCredential(email, otp) {
  if (!isLocalTestAuthEnabled()) return false;
  const normalized = normalizeEmail(email);
  const code = String(otp || '').trim();
  if (!normalized || !OTP_RE.test(code)) return false;
  return getLocalTestAccounts().get(normalized) === code;
}

module.exports = {
  isLocalTestAuthEnabled,
  getLocalTestAccounts,
  isLocalTestEmail,
  isLocalTestCredential,
};
