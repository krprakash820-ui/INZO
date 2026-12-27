import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import {
  SUPPORTED_RAZORPAY_WEBHOOK_EVENTS,
  computeRazorpayPaymentSignature,
  computeRazorpayWebhookSignature,
  detectRazorpayKeyMode,
  formatRazorpayMethodLabel,
  isRazorpayPaymentSettled,
  isWebhookAmountSufficient,
  safeHexDigestEqual,
  verifyRazorpayPaymentSignature,
  verifyRazorpayWebhookSignature,
} from './razorpayHelpers';

test('detectRazorpayKeyMode classifies live, test, and unknown key prefixes', () => {
  assert.equal(detectRazorpayKeyMode('rzp_live_ABC123'), 'live');
  assert.equal(detectRazorpayKeyMode('rzp_test_XYZ789'), 'test');
  assert.equal(detectRazorpayKeyMode('invalid_key'), 'unknown');
  assert.equal(detectRazorpayKeyMode(''), 'unknown');
});

test('verifyRazorpayPaymentSignature validates valid HMAC and rejects tampered signatures', () => {
  const secret = 'test_secret_key_123';
  const orderId = 'order_12345';
  const paymentId = 'pay_67890';
  const validSig = computeRazorpayPaymentSignature(orderId, paymentId, secret);

  assert.equal(verifyRazorpayPaymentSignature(orderId, paymentId, validSig, secret), true);
  assert.equal(verifyRazorpayPaymentSignature(orderId, 'pay_tampered', validSig, secret), false);
  assert.equal(verifyRazorpayPaymentSignature(orderId, paymentId, '00'.repeat(32), secret), false);
  assert.equal(verifyRazorpayPaymentSignature(orderId, paymentId, 'not-hex', secret), false);
  assert.equal(verifyRazorpayPaymentSignature('', paymentId, validSig, secret), false);
});

test('verifyRazorpayWebhookSignature validates raw body HMAC-SHA256 cleanly', () => {
  const webhookSecret = 'whsec_test_999';
  const rawBody = Buffer.from(JSON.stringify({ event: 'payment.captured', payload: {} }));
  const sig = computeRazorpayWebhookSignature(rawBody, webhookSecret);
  const nodeSig = crypto.createHmac('sha256', webhookSecret).update(rawBody).digest('hex');

  assert.equal(sig, nodeSig);
  assert.equal(verifyRazorpayWebhookSignature(rawBody, sig, webhookSecret), true);
  assert.equal(verifyRazorpayWebhookSignature(Buffer.from('{"event":"tampered"}'), sig, webhookSecret), false);
  assert.equal(verifyRazorpayWebhookSignature(rawBody, '', webhookSecret), false);
  assert.ok(SUPPORTED_RAZORPAY_WEBHOOK_EVENTS.includes('payment.captured'));
  assert.ok(SUPPORTED_RAZORPAY_WEBHOOK_EVENTS.includes('order.paid'));
});

test('safeHexDigestEqual rejects non-hex and mismatched lengths', () => {
  assert.equal(safeHexDigestEqual('abcd', 'ABCD'), true);
  assert.equal(safeHexDigestEqual('abcd', 'abc'), false);
  assert.equal(safeHexDigestEqual('zzzz', 'zzzz'), false);
});

test('isRazorpayPaymentSettled and formatRazorpayMethodLabel handle standard Razorpay payloads', () => {
  assert.equal(isRazorpayPaymentSettled('captured'), true);
  assert.equal(isRazorpayPaymentSettled('authorized'), true);
  assert.equal(isRazorpayPaymentSettled('failed'), false);
  assert.equal(isRazorpayPaymentSettled('created'), false);

  assert.equal(formatRazorpayMethodLabel({ method: 'upi', vpa: 'owner@okaxis' }), 'UPI · owner@okaxis');
  assert.equal(formatRazorpayMethodLabel({ method: 'card', cardLast4: '4242' }), 'Card •••• 4242');
  assert.equal(formatRazorpayMethodLabel({ method: 'netbanking', bank: 'HDFC' }), 'NetBanking · HDFC');
  assert.equal(formatRazorpayMethodLabel({ method: 'wallet', wallet: 'paytm' }), 'Wallet · paytm');
  assert.equal(formatRazorpayMethodLabel({ fallbackMethod: 'UPI' }), 'Razorpay (UPI)');
});

test('isWebhookAmountSufficient fails closed on missing or underpaid amounts', () => {
  assert.equal(isWebhookAmountSufficient(99900, undefined, 99900), true);
  assert.equal(isWebhookAmountSufficient(100000, undefined, 99900), true);
  assert.equal(isWebhookAmountSufficient(99800, 100000, 99900), false);
  assert.equal(isWebhookAmountSufficient(undefined, 99900, 99900), true);
  assert.equal(isWebhookAmountSufficient(undefined, undefined, 99900), false);
  assert.equal(isWebhookAmountSufficient('99900', undefined, 99900), false);
});
