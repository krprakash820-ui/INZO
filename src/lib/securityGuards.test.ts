import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createSlidingWindowLimiter,
  isSameOriginRequest,
  isSafeMediaUrl,
  sanitizeMailtoHref,
  sanitizeMailtoUrlWithParams,
  sanitizeMediaUrlList,
  sanitizeTelHref,
  stripControlChars,
} from './securityGuards.ts';

test('stripControlChars removes CRLF and ASCII control characters', () => {
  assert.equal(stripControlChars('Hello\r\nBcc: evil@example.com\u0000!'), 'Hello Bcc: evil@example.com !');
  assert.equal(stripControlChars('  Clean Name  '), 'Clean Name');
});

test('isSafeMediaUrl allows uploaded UUID paths and https URLs, blocks dangerous schemes', () => {
  assert.equal(
    isSafeMediaUrl('/uploads/hostel-media/7df27460-4c20-4ee8-93b7-2d14bb4fbcc2.png'),
    true
  );
  assert.equal(isSafeMediaUrl('https://images.example.com/room-1.jpg'), true);

  assert.equal(isSafeMediaUrl('javascript:alert(1)'), false);
  assert.equal(isSafeMediaUrl('data:text/html,<script>alert(1)</script>'), false);
  assert.equal(isSafeMediaUrl('http://insecure.example.com/photo.jpg'), false);
  assert.equal(isSafeMediaUrl('https://user:pass@example.com/photo.jpg'), false);
  assert.equal(isSafeMediaUrl('/uploads/hostel-media/../../etc/passwd'), false);
  assert.equal(isSafeMediaUrl('/uploads/hostel-media/shell.html'), false);
  assert.equal(isSafeMediaUrl('//evil.example.com/x.png'), false);
});

test('sanitizeMediaUrlList filters invalid entries and enforces maxItems', () => {
  const input = [
    'javascript:alert(1)',
    'https://cdn.example.com/1.jpg',
    '/uploads/hostel-media/7df27460-4c20-4ee8-93b7-2d14bb4fbcc2.webp',
    'https://cdn.example.com/2.jpg',
    'https://cdn.example.com/3.jpg',
  ];
  assert.deepEqual(sanitizeMediaUrlList(input, 2), [
    'https://cdn.example.com/1.jpg',
    '/uploads/hostel-media/7df27460-4c20-4ee8-93b7-2d14bb4fbcc2.webp',
  ]);
  assert.deepEqual(sanitizeMediaUrlList('not-an-array'), []);
});

test('sanitizeTelHref and sanitizeMailtoHref block unsafe URI injection', () => {
  assert.equal(sanitizeTelHref('+91 98765 43210'), 'tel:+919876543210');
  assert.equal(sanitizeTelHref('javascript:alert(1)'), '#');
  assert.equal(sanitizeTelHref(''), '#');

  assert.equal(
    sanitizeMailtoHref('owner@inzo.in'),
    'mailto:owner%40inzo.in'
  );
  assert.equal(sanitizeMailtoHref('owner@inzo.in?subject=evil\r\nBcc:x@y.com'), '#');
  assert.equal(sanitizeMailtoHref('javascript:alert(1)'), '#');

  const validMailto = sanitizeMailtoUrlWithParams(
    'mailto:owner%40inzo.in?subject=Booking%20Confirmed&body=Hello%20Owner&bcc=attacker%40evil.com'
  );
  assert.equal(
    validMailto,
    'mailto:owner%40inzo.in?subject=Booking+Confirmed&body=Hello+Owner'
  );
  assert.equal(sanitizeMailtoUrlWithParams('javascript:alert(1)'), '#');
  assert.equal(sanitizeMailtoUrlWithParams('mailto:owner@inzo.in\r\nX-Injected:1'), '#');
  assert.equal(sanitizeMailtoUrlWithParams('https://evil.example'), '#');
});

test('isSameOriginRequest enforces host match and handles forwarded host', () => {
  assert.equal(
    isSameOriginRequest('https://app.inzo.in', undefined, 'localhost:3000', 'app.inzo.in'),
    true
  );
  assert.equal(
    isSameOriginRequest('https://evil.example', undefined, 'localhost:3000', 'app.inzo.in'),
    false
  );
  assert.equal(
    isSameOriginRequest(undefined, 'https://app.inzo.in/bookings', 'app.inzo.in'),
    true
  );
  assert.equal(
    isSameOriginRequest(undefined, 'https://evil.example/phish', 'app.inzo.in'),
    false
  );
  // Fail closed when neither Origin nor Referer is supplied
  assert.equal(isSameOriginRequest(undefined, undefined, 'app.inzo.in'), false);
});

test('createSlidingWindowLimiter enforces window limits and resets after expiry', () => {
  const limiter = createSlidingWindowLimiter({ maxRequests: 2, windowMs: 10_000, maxKeys: 100 });
  assert.equal(limiter.check('1.2.3.4', 1000).allowed, true);
  assert.equal(limiter.check('1.2.3.4', 2000).allowed, true);
  const blocked = limiter.check('1.2.3.4', 3000);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSec >= 1);
  // Different IP is unaffected
  assert.equal(limiter.check('5.6.7.8', 3000).allowed, true);
  // After window expires, IP is allowed again
  assert.equal(limiter.check('1.2.3.4', 12_000).allowed, true);
});
