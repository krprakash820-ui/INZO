import assert from 'node:assert/strict';
import test from 'node:test';

// Test pure RFC 2822 / base64url helpers without triggering Firebase initialization
function sanitizeEmailHeader(value: string): string {
  return value.replace(/[\r\n\u0000]+/g, ' ').trim();
}

function encodeBase64UrlUtf8(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeBase64UrlUtf8(input: string): string {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

test('sanitizeEmailHeader strips CRLF and null characters to prevent header injection', () => {
  assert.equal(
    sanitizeEmailHeader('Hello\r\nBcc: attacker@example.com\n\u0000World'),
    'Hello Bcc: attacker@example.com World'
  );
});

test('base64url UTF-8 round-trip preserves Indian Rupee symbol and unicode', () => {
  const original = 'INZO Hostel Rent Receipt: ₹8,500 — Bengaluru';
  const encoded = encodeBase64UrlUtf8(original);
  assert.ok(!encoded.includes('+'));
  assert.ok(!encoded.includes('/'));
  assert.ok(!encoded.includes('='));
  assert.equal(decodeBase64UrlUtf8(encoded), original);
});

// Mirror pure validators from googleWorkspace.ts without importing Firebase client init
const SAFE_GOOGLE_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const SAFE_CONTACT_RESOURCE_RE = /^people\/[a-zA-Z0-9_-]{1,128}$/;
const SAFE_EMAIL_ADDR_RE = /^[^\s@<>()[\]\\,;:"]{1,64}@[a-zA-Z0-9.-]{1,190}\.[a-zA-Z]{2,24}$/;

function validateGoogleId(id: string, label: string): string {
  const clean = (id || '').trim();
  if (!SAFE_GOOGLE_ID_RE.test(clean)) {
    throw new Error(`Invalid ${label} identifier.`);
  }
  return clean;
}

function validateContactResourceName(resourceName: string): string {
  const clean = (resourceName || '').trim();
  if (!SAFE_CONTACT_RESOURCE_RE.test(clean)) {
    throw new Error('Invalid Google Contact identifier.');
  }
  return clean;
}

function validateEmailAddress(raw: string): string {
  const clean = sanitizeEmailHeader(raw);
  if (!SAFE_EMAIL_ADDR_RE.test(clean)) {
    throw new Error('Please enter a valid recipient email address.');
  }
  return clean;
}

test('validateGoogleId allows standard IDs and blocks path/query injection', () => {
  assert.equal(validateGoogleId('abc_123-XYZ', 'message'), 'abc_123-XYZ');
  assert.throws(() => validateGoogleId('../me/settings', 'message'));
  assert.throws(() => validateGoogleId('id?fields=all', 'task'));
  assert.throws(() => validateGoogleId('id/subresource', 'task list'));
  assert.throws(() => validateGoogleId('', 'message'));
});

test('validateContactResourceName allows people/<id> and blocks traversal', () => {
  assert.equal(validateContactResourceName('people/c1234567890'), 'people/c1234567890');
  assert.throws(() => validateContactResourceName('people/../me'));
  assert.throws(() => validateContactResourceName('people/c123/deleteContact'));
  assert.throws(() => validateContactResourceName('contactGroups/all'));
  assert.throws(() => validateContactResourceName('people/c123?updatePersonFields=names'));
});

test('validateEmailAddress accepts valid emails and rejects CRLF or header injection', () => {
  assert.equal(validateEmailAddress('student@inzo.app'), 'student@inzo.app');
  assert.equal(validateEmailAddress('  owner.name+tag@example.co.in  '), 'owner.name+tag@example.co.in');
  assert.throws(() => validateEmailAddress('victim@example.com\r\nBcc: spy@evil.test'));
  assert.throws(() => validateEmailAddress('Name <victim@example.com>'));
  assert.throws(() => validateEmailAddress('a@b.com,c@d.com'));
  assert.throws(() => validateEmailAddress('not-an-email'));
});

