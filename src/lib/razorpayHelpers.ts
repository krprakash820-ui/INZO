import crypto from 'node:crypto';

export type RazorpayKeyMode = 'live' | 'test' | 'unknown';

export function detectRazorpayKeyMode(keyId: string): RazorpayKeyMode {
  const clean = (keyId || '').trim();
  if (clean.startsWith('rzp_live_')) return 'live';
  if (clean.startsWith('rzp_test_')) return 'test';
  return 'unknown';
}

export function safeHexDigestEqual(expectedHex: string, actualHex: string): boolean {
  if (typeof expectedHex !== 'string' || typeof actualHex !== 'string') return false;
  const expClean = expectedHex.trim().toLowerCase();
  const actClean = actualHex.trim().toLowerCase();
  if (!/^[a-f0-9]+$/.test(expClean) || !/^[a-f0-9]+$/.test(actClean)) return false;
  if (expClean.length !== actClean.length || expClean.length === 0) return false;
  return crypto.timingSafeEqual(Buffer.from(expClean, 'hex'), Buffer.from(actClean, 'hex'));
}

export function computeRazorpayPaymentSignature(
  orderId: string,
  paymentId: string,
  keySecret: string
): string {
  return crypto
    .createHmac('sha256', keySecret)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');
}

export function verifyRazorpayPaymentSignature(
  orderId: string,
  paymentId: string,
  signature: string,
  keySecret: string
): boolean {
  if (!orderId || !paymentId || !signature || !keySecret) return false;
  const expected = computeRazorpayPaymentSignature(orderId, paymentId, keySecret);
  return safeHexDigestEqual(expected, signature);
}

export const SUPPORTED_RAZORPAY_WEBHOOK_EVENTS = [
  'payment.captured',
  'order.paid',
  'payment.failed',
  'refund.processed',
] as const;

export function computeRazorpayWebhookSignature(
  rawBody: Buffer | string,
  webhookSecret: string
): string {
  return crypto
    .createHmac('sha256', webhookSecret)
    .update(rawBody)
    .digest('hex');
}

export function verifyRazorpayWebhookSignature(
  rawBody: Buffer | string,
  signatureHeader: string,
  webhookSecret: string
): boolean {
  if (!rawBody || !signatureHeader || !webhookSecret) return false;
  const expected = computeRazorpayWebhookSignature(rawBody, webhookSecret);
  return safeHexDigestEqual(expected, signatureHeader);
}

export function isRazorpayPaymentSettled(status: unknown): boolean {
  return status === 'captured' || status === 'authorized';
}

export function formatRazorpayMethodLabel(details: {
  method?: string;
  vpa?: string;
  cardLast4?: string;
  bank?: string;
  wallet?: string;
  fallbackMethod?: string;
}): string {
  const m = (details.method || '').toLowerCase();
  if (m === 'upi') {
    return details.vpa ? `UPI · ${details.vpa}` : 'Razorpay (UPI)';
  }
  if (m === 'card') {
    return details.cardLast4 ? `Card •••• ${details.cardLast4}` : 'Razorpay (Card)';
  }
  if (m === 'netbanking') {
    return details.bank ? `NetBanking · ${details.bank}` : 'Razorpay (NetBanking)';
  }
  if (m === 'wallet') {
    return details.wallet ? `Wallet · ${details.wallet}` : 'Razorpay (Wallet)';
  }
  return details.fallbackMethod ? `Razorpay (${details.fallbackMethod})` : 'Razorpay';
}

/**
 * Verifies a Razorpay webhook carries an explicit numeric INR amount covering
 * the expected order total (fails closed when amount fields are absent).
 */
export function isWebhookAmountSufficient(
  paymentAmountPaise: unknown,
  orderAmountPaidPaise: unknown,
  expectedAmountPaise: number
): boolean {
  if (!Number.isFinite(expectedAmountPaise) || expectedAmountPaise <= 0) return false;
  if (typeof paymentAmountPaise === 'number' && Number.isFinite(paymentAmountPaise)) {
    return paymentAmountPaise >= expectedAmountPaise;
  }
  if (typeof orderAmountPaidPaise === 'number' && Number.isFinite(orderAmountPaidPaise)) {
    return orderAmountPaidPaise >= expectedAmountPaise;
  }
  return false;
}
