const crypto = require('crypto');
const mongoose = require('mongoose');
const PaymentTransaction = require('../models/PaymentTransaction');

const DEFAULT_GST_RATE = 18;
const DEFAULT_SAC_CODE = '998439';

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

/**
 * Splits an INR tax-inclusive total into taxable value + CGST + SGST.
 * Guarantees taxableAmountInr + cgstInr + sgstInr === amountInr (no penny drift).
 */
function calculateGstBreakdown(amountInr, gstRatePercent = DEFAULT_GST_RATE) {
  const total = round2(Math.max(0, Number(amountInr) || 0));
  const rate = Math.max(0, Number(gstRatePercent) || 0);
  if (rate === 0) {
    return {
      gstRatePercent: 0,
      taxableAmountInr: total,
      gstTotalInr: 0,
      cgstInr: 0,
      sgstInr: 0,
    };
  }
  const taxableAmountInr = round2(total / (1 + rate / 100));
  const gstTotalInr = round2(total - taxableAmountInr);
  const cgstInr = round2(gstTotalInr / 2);
  const sgstInr = round2(gstTotalInr - cgstInr);

  return {
    gstRatePercent: rate,
    taxableAmountInr,
    gstTotalInr,
    cgstInr,
    sgstInr,
  };
}

/** Format: LUV-YYYYMM-XXXXXX */
function generateInvoiceNumber(now = new Date()) {
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const suffix = String(crypto.randomInt(100000, 1000000));
  return `LUV-${y}${m}-${suffix}`;
}

/**
 * Persist a verified payment receipt idempotently.
 * Safe in unit tests without MongoDB (returns null immediately when disconnected).
 */
async function recordPaymentTransaction(payload = {}) {
  try {
    if (mongoose.connection.readyState !== 1) return null;
    if (!payload.userId || !payload.razorpayOrderId || !payload.amountInr) {
      return null;
    }

    const now = payload.paidAt ? new Date(payload.paidAt) : new Date();
    const gst = calculateGstBreakdown(
      payload.amountInr,
      payload.gstRatePercent ?? DEFAULT_GST_RATE,
    );
    const amountPaise =
      Number(payload.amountPaise) || Math.round(Number(payload.amountInr) * 100);
    const razorpayPaymentId = payload.razorpayPaymentId
      ? String(payload.razorpayPaymentId)
      : null;

    let customerEmail = payload.customerEmail || '';
    let customerName = payload.customerName || '';
    if ((!customerEmail || !customerName) && mongoose.connection.readyState === 1) {
      try {
        const User = require('../models/User');
        const u = await User.findById(payload.userId)
          .select('email name')
          .lean();
        if (u) {
          customerEmail = customerEmail || u.email || '';
          customerName = customerName || u.name || '';
        }
      } catch {
        /* non-fatal */
      }
    }

    const doc = {
      userId: payload.userId,
      invoiceNumber: payload.invoiceNumber || generateInvoiceNumber(now),
      type: payload.type || 'subscription',
      title: String(payload.title || 'Luvstor Purchase').trim(),
      planId: payload.planId || null,
      periodId: payload.periodId || null,
      packId: payload.packId || null,
      tokensCredited: Number(payload.tokensCredited) || 0,
      durationDays: Number(payload.durationDays) || 0,
      amountInr: round2(payload.amountInr),
      amountPaise,
      currency: payload.currency || 'INR',
      gstRatePercent: gst.gstRatePercent,
      taxableAmountInr: gst.taxableAmountInr,
      cgstInr: gst.cgstInr,
      sgstInr: gst.sgstInr,
      gstTotalInr: gst.gstTotalInr,
      sacCode: payload.sacCode || DEFAULT_SAC_CODE,
      razorpayOrderId: String(payload.razorpayOrderId),
      ...(razorpayPaymentId ? { razorpayPaymentId } : {}),
      paymentMethod: payload.paymentMethod || 'UPI / Card (Razorpay)',
      status: payload.status || 'paid',
      customerEmail,
      customerName,
      paidAt: now,
    };

    if (razorpayPaymentId) {
      const saved = await PaymentTransaction.findOneAndUpdate(
        { razorpayPaymentId },
        { $setOnInsert: doc },
        { upsert: true, returnDocument: 'after' },
      ).lean();
      return saved;
    }

    const created = await PaymentTransaction.create(doc);
    return created.toObject ? created.toObject() : created;
  } catch (err) {
    console.warn('recordPaymentTransaction failed:', err?.message || err);
    return null;
  }
}

function serializeReceipt(tx) {
  if (!tx) return null;
  const gst =
    tx.taxableAmountInr != null && tx.cgstInr != null && tx.sgstInr != null
      ? {
          gstRatePercent: Number(tx.gstRatePercent ?? DEFAULT_GST_RATE),
          taxableAmountInr: round2(tx.taxableAmountInr),
          cgstInr: round2(tx.cgstInr),
          sgstInr: round2(tx.sgstInr),
          gstTotalInr: round2(tx.gstTotalInr ?? tx.cgstInr + tx.sgstInr),
        }
      : calculateGstBreakdown(tx.amountInr, tx.gstRatePercent ?? DEFAULT_GST_RATE);

  return {
    id: String(tx._id || tx.id || ''),
    invoiceNumber: tx.invoiceNumber || '',
    type: tx.type,
    title: tx.title,
    planId: tx.planId || null,
    periodId: tx.periodId || null,
    packId: tx.packId || null,
    tokensCredited: Number(tx.tokensCredited) || 0,
    durationDays: Number(tx.durationDays) || 0,
    amountInr: round2(tx.amountInr),
    amountPaise: Number(tx.amountPaise) || Math.round(Number(tx.amountInr) * 100),
    currency: tx.currency || 'INR',
    ...gst,
    sacCode: tx.sacCode || DEFAULT_SAC_CODE,
    sellerName: process.env.LUVSTOR_LEGAL_NAME || 'Luvstor Digital Services',
    sellerGstin: process.env.LUVSTOR_GSTIN || '',
    razorpayOrderId: tx.razorpayOrderId || '',
    razorpayPaymentId: tx.razorpayPaymentId || '',
    paymentMethod: tx.paymentMethod || 'UPI / Card (Razorpay)',
    status: tx.status || 'paid',
    customerEmail: tx.customerEmail || '',
    customerName: tx.customerName || '',
    paidAt: tx.paidAt ? new Date(tx.paidAt).toISOString() : null,
  };
}

module.exports = {
  DEFAULT_GST_RATE,
  DEFAULT_SAC_CODE,
  calculateGstBreakdown,
  generateInvoiceNumber,
  recordPaymentTransaction,
  serializeReceipt,
};
