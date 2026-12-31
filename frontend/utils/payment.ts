import { Alert, Platform } from 'react-native';
import { apiRequest } from './api';
import {
  RazorpayCheckout,
  isRazorpayAvailable,
  razorpayCheckoutMethods,
} from './razorpay.native';

interface RazorpayOrderResponse {
  success: boolean;
  orderId: string;
  amount: number;
  currency: string;
  keyId: string;
  packId: string;
  tokens: number;
}

interface RazorpayPaymentResponse {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
}

interface PaymentVerificationResponse {
  success: boolean;
  verified: boolean;
  credited: number;
  baseTokens?: number;
  bonusTokens?: number;
  tokenBonusPercent?: number;
  tokenBalance: number;
  paymentId: string;
  orderId: string;
}

/**
 * Initiate Razorpay payment for token purchase
 */
export async function initiateTokenPurchase(
  token: string,
  packId: string,
  userName: string,
  userEmail: string
): Promise<{
  success: boolean;
  tokenBalance?: number;
  credited?: number;
  bonusTokens?: number;
  error?: string;
}> {
  try {
    // Check if Razorpay is available (requires development build)
    if (!isRazorpayAvailable || !RazorpayCheckout) {
      Alert.alert(
        'Development Build Required',
        'Payment functionality requires a development build. Please run:\n\nnpx expo prebuild\nnpx expo run:android\n\nSee RAZORPAY_QUICK_START.md for details.',
        [{ text: 'OK' }]
      );
      return { success: false, error: 'Razorpay not available in Expo Go' };
    }

    // 1. Create order on backend
    const orderData: RazorpayOrderResponse = await apiRequest(
      '/api/payment/create-order',
      token,
      {
        method: 'POST',
        body: JSON.stringify({ packId }),
      }
    );

    if (!orderData.success) {
      return { success: false, error: 'Failed to create payment order' };
    }

    // 2. Prepare Razorpay options (UPI / GPay / QR enabled)
    const options = {
      description: `${orderData.tokens} Tokens`,
      currency: orderData.currency,
      key: orderData.keyId,
      amount: orderData.amount,
      name: 'Luvstor',
      order_id: orderData.orderId,
      prefill: {
        name: userName || 'User',
        email: userEmail || '',
      },
      theme: { color: '#8E2DE2' },
      ...razorpayCheckoutMethods(),
    };

    // 3. Open Razorpay checkout
    const paymentResult: RazorpayPaymentResponse = await new Promise(
      (resolve, reject) => {
        RazorpayCheckout.open(options)
          .then((data: RazorpayPaymentResponse) => resolve(data))
          .catch((error: { code: number; description: string }) => {
            reject(error);
          });
      }
    );

    // 4. Verify payment on backend
    const verificationData: PaymentVerificationResponse = await apiRequest(
      '/api/payment/verify',
      token,
      {
        method: 'POST',
        body: JSON.stringify({
          razorpay_order_id: paymentResult.razorpay_order_id,
          razorpay_payment_id: paymentResult.razorpay_payment_id,
          razorpay_signature: paymentResult.razorpay_signature,
          packId: packId,
        }),
      }
    );

    if (verificationData.success && verificationData.verified) {
      return {
        success: true,
        tokenBalance: verificationData.tokenBalance,
        credited: verificationData.credited,
        bonusTokens: verificationData.bonusTokens || 0,
      };
    } else {
      return {
        success: false,
        error: 'Payment verification failed',
      };
    }
  } catch (error: any) {
    console.error('Payment error:', error);
    
    // Handle specific Razorpay errors
    if (error.code === 0) {
      // Payment cancelled by user
      return { success: false, error: 'Payment cancelled' };
    } else if (error.code === 1) {
      // Payment failed
      return { success: false, error: 'Payment failed' };
    } else if (error.code === 2) {
      // Network error
      return { success: false, error: 'Network error. Please try again.' };
    }
    
    return {
      success: false,
      error: error.description || error.message || 'Payment failed',
    };
  }
}

/**
 * Get Razorpay key from backend (optional, for additional validation)
 */
export async function getRazorpayKey(
  token: string
): Promise<{ keyId: string } | null> {
  try {
    const data = await apiRequest('/api/payment/razorpay-key', token);
    return data;
  } catch (error) {
    console.error('Failed to get Razorpay key:', error);
    return null;
  }
}

export type TokenPackOffer = {
  id: string;
  tokens: number;
  listPriceInr: number;
  priceInr: number;
  pricePaise: number;
  isOffer?: boolean;
  offerLabel?: string;
};

/** Personalized pack prices (10-token ladder: ₹4 → ₹7 → ₹9). */
export async function fetchTokenPacks(
  token: string,
): Promise<{ packs: TokenPackOffer[]; tokenPack10PurchaseCount: number }> {
  const data = await apiRequest('/api/payment/packs', token);
  return {
    packs: Array.isArray(data?.packs) ? data.packs : [],
    tokenPack10PurchaseCount: Number(data?.tokenPack10PurchaseCount) || 0,
  };
}

export type PaymentReceipt = {
  id: string;
  invoiceNumber: string;
  type: 'subscription' | 'discover_premium' | 'token_pack' | 'chat_pass';
  title: string;
  planId?: string | null;
  periodId?: string | null;
  packId?: string | null;
  tokensCredited?: number;
  durationDays?: number;
  amountInr: number;
  amountPaise: number;
  currency: string;
  gstRatePercent: number;
  taxableAmountInr: number;
  cgstInr: number;
  sgstInr: number;
  gstTotalInr: number;
  sacCode: string;
  sellerName: string;
  sellerGstin: string;
  razorpayOrderId: string;
  razorpayPaymentId: string;
  paymentMethod: string;
  status: 'paid' | 'refunded' | 'failed';
  customerEmail: string;
  customerName: string;
  paidAt: string | null;
};

/** Fetch authenticated user's verified payment & GST-ready receipt history. */
export async function fetchPaymentHistory(
  token: string,
): Promise<PaymentReceipt[]> {
  const data = await apiRequest('/api/payment/history', token);
  return Array.isArray(data?.transactions) ? data.transactions : [];
}

/** Recover a paid ₹10 24h Chat Pass order if checkout closed before verify. */
export async function recoverDailyChatPassOrder(
  authToken: string,
  orderId: string,
): Promise<{
  success: boolean;
  hasDailyChatPass?: boolean;
  dailyChatPassExpiresAt?: string;
  error?: string;
  orderId?: string;
}> {
  try {
    const verified = await apiRequest('/api/payment/chat-pass/recover', authToken, {
      method: 'POST',
      body: JSON.stringify({ orderId }),
    });
    if (verified?.success && verified?.verified) {
      return {
        success: true,
        hasDailyChatPass: true,
        dailyChatPassExpiresAt: verified.dailyChatPassExpiresAt,
        orderId,
      };
    }
    return { success: false, error: 'Recovery failed', orderId };
  } catch (error: any) {
    return {
      success: false,
      error: error?.message || 'Could not recover chat pass payment',
      orderId,
    };
  }
}

/** Purchase the ₹10 24-Hour Unlimited Chat Pass via Razorpay. */
export async function initiateDailyChatPassPurchase(
  authToken: string,
  userName: string,
  userEmail: string,
): Promise<{
  success: boolean;
  hasDailyChatPass?: boolean;
  dailyChatPassExpiresAt?: string;
  error?: string;
  orderId?: string;
}> {
  let orderId: string | undefined;
  try {
    if (!isRazorpayAvailable || !RazorpayCheckout) {
      return {
        success: false,
        error: 'Payments need the Luvstor APK (Razorpay is not in Expo Go).',
      };
    }

    const order = await apiRequest('/api/payment/chat-pass/create-order', authToken, {
      method: 'POST',
      body: JSON.stringify({}),
    });
    if (!order?.success || !order?.orderId) {
      return {
        success: false,
        error: order?.error || 'Failed to create payment order',
      };
    }
    orderId = String(order.orderId);

    const payment: RazorpayPaymentResponse = await RazorpayCheckout.open({
      description: '24-Hour Unlimited Chat Pass',
      currency: order.currency || 'INR',
      key: order.keyId,
      amount: order.amount,
      name: 'Luvstor',
      order_id: order.orderId,
      prefill: {
        name: userName || 'User',
        email: userEmail || '',
      },
      theme: { color: '#6750A4' },
      retry: { enabled: true, max_count: 2 },
      ...razorpayCheckoutMethods(),
    });

    try {
      const verified = await apiRequest('/api/payment/chat-pass/verify', authToken, {
        method: 'POST',
        body: JSON.stringify({
          razorpay_order_id: payment.razorpay_order_id,
          razorpay_payment_id: payment.razorpay_payment_id,
          razorpay_signature: payment.razorpay_signature,
        }),
      });
      if (verified?.success && verified?.verified) {
        return {
          success: true,
          hasDailyChatPass: true,
          dailyChatPassExpiresAt: verified.dailyChatPassExpiresAt,
          orderId,
        };
      }
      return { success: false, error: 'Verification failed', orderId };
    } catch (verifyErr: any) {
      const recovered = await recoverDailyChatPassOrder(authToken, orderId);
      if (recovered.success) return recovered;
      return {
        success: false,
        error: verifyErr?.message || 'Verification failed',
        orderId,
      };
    }
  } catch (error: any) {
    if (
      error?.code === 0 ||
      /cancel/i.test(String(error?.description || error?.message || ''))
    ) {
      return { success: false, error: 'Payment cancelled', orderId };
    }
    if (orderId) {
      const recovered = await recoverDailyChatPassOrder(authToken, orderId);
      if (recovered.success) return recovered;
    }
    return {
      success: false,
      error: error?.description || error?.message || 'Payment failed',
      orderId,
    };
  }
}
