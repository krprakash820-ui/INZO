import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_RAZORPAY_ME_URL,
  extractRazorpayMeHandle,
  normalizeRazorpayMeUrl,
  validateRazorpayReference,
} from './razorpayLinks';

test('normalizeRazorpayMeUrl accepts valid razorpay.me URLs and handles only', () => {
  assert.equal(normalizeRazorpayMeUrl('razorpay.me/@INZO1997'), 'https://razorpay.me/@INZO1997');
  assert.equal(
    normalizeRazorpayMeUrl('https://razorpay.me/@INZO1997'),
    'https://razorpay.me/@INZO1997'
  );
  assert.equal(
    normalizeRazorpayMeUrl('https://www.razorpay.me/@inzo_pay.1/'),
    'https://razorpay.me/@inzo_pay.1'
  );
  assert.equal(normalizeRazorpayMeUrl('@INZO1997'), 'https://razorpay.me/@INZO1997');
});

test('normalizeRazorpayMeUrl rejects untrusted domains, schemes, queries, and empty strings', () => {
  assert.equal(normalizeRazorpayMeUrl(''), null);
  assert.equal(normalizeRazorpayMeUrl('http://razorpay.me/@INZO1997'), null);
  assert.equal(normalizeRazorpayMeUrl('javascript:alert(1)'), null);
  assert.equal(normalizeRazorpayMeUrl('https://evil.example/@INZO1997'), null);
  assert.equal(normalizeRazorpayMeUrl('https://razorpay.me/@INZO1997?redirect=evil'), null);
  assert.equal(normalizeRazorpayMeUrl('https://razorpay.me/INZO1997'), null);
  assert.equal(normalizeRazorpayMeUrl('https://razorpay.me/@a'), null);
});

test('extractRazorpayMeHandle extracts canonical @handle', () => {
  assert.equal(extractRazorpayMeHandle(DEFAULT_RAZORPAY_ME_URL), '@INZO1997');
  assert.equal(extractRazorpayMeHandle('razorpay.me/@campus_pay'), '@campus_pay');
});

test('validateRazorpayReference validates pay_ IDs and UTR numbers', () => {
  assert.deepEqual(validateRazorpayReference('  pay_P9abc12345XYZ  '), {
    valid: true,
    cleaned: 'pay_P9abc12345XYZ',
  });
  assert.deepEqual(validateRazorpayReference('432198765432'), {
    valid: true,
    cleaned: '432198765432',
  });
  assert.equal(validateRazorpayReference('').valid, false);
  assert.equal(validateRazorpayReference('1234').valid, false);
  assert.equal(validateRazorpayReference('pay_<script>').valid, false);
});
