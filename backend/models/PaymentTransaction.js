const mongoose = require('mongoose');

/**
 * Immutable ledger of verified Razorpay payments for Billing History
 * and GST-ready tax invoices/receipts.
 */
const paymentTransactionSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    invoiceNumber: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    type: {
      type: String,
      enum: ['subscription', 'discover_premium', 'token_pack', 'chat_pass'],
      required: true,
    },
    title: { type: String, required: true, trim: true },
    planId: { type: String, default: null },
    periodId: { type: String, default: null },
    packId: { type: String, default: null },
    tokensCredited: { type: Number, default: 0 },
    durationDays: { type: Number, default: 0 },
    amountInr: { type: Number, required: true },
    amountPaise: { type: Number, required: true },
    currency: { type: String, default: 'INR' },
    gstRatePercent: { type: Number, default: 18 },
    taxableAmountInr: { type: Number, required: true },
    cgstInr: { type: Number, required: true },
    sgstInr: { type: Number, required: true },
    gstTotalInr: { type: Number, required: true },
    sacCode: { type: String, default: '998439' },
    razorpayOrderId: { type: String, required: true, index: true },
    razorpayPaymentId: { type: String, unique: true, sparse: true },
    paymentMethod: { type: String, default: 'UPI / Card (Razorpay)' },
    status: {
      type: String,
      enum: ['paid', 'refunded', 'failed'],
      default: 'paid',
    },
    customerEmail: { type: String, default: '' },
    customerName: { type: String, default: '' },
    paidAt: { type: Date, default: Date.now },
  },
  { timestamps: true },
);

paymentTransactionSchema.index({ userId: 1, paidAt: -1 });

module.exports = mongoose.model('PaymentTransaction', paymentTransactionSchema);
