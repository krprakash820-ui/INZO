import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canRunAuthenticatedQuery,
  formatAuthErrorMessage,
  isSilentPopupCancelError,
  resolveStoredSessionRole,
} from './authSessionGate.ts';

test('canRunAuthenticatedQuery requires non-empty matching auth and target UIDs', () => {
  assert.equal(canRunAuthenticatedQuery(null, 'user_1'), false);
  assert.equal(canRunAuthenticatedQuery(undefined, 'user_1'), false);
  assert.equal(canRunAuthenticatedQuery('user_1', null), false);
  assert.equal(canRunAuthenticatedQuery('', 'user_1'), false);
  assert.equal(canRunAuthenticatedQuery('user_1', 'user_2'), false);
  assert.equal(canRunAuthenticatedQuery('user_1', 'user_1'), true);
});

test('resolveStoredSessionRole rejects missing stored roles', () => {
  assert.deepEqual(
    resolveStoredSessionRole({
      storedRole: null,
      emailVerified: true,
      email: 'student@example.com',
      primaryAdminEmail: 'krprakash820@gmail.com',
    }),
    {
      allowSession: false,
      role: null,
      shouldClearStoredRole: false,
      shouldSignOut: true,
    }
  );
});

test('resolveStoredSessionRole enforces verified primary admin email for admin role', () => {
  assert.deepEqual(
    resolveStoredSessionRole({
      storedRole: 'admin',
      emailVerified: false,
      email: 'krprakash820@gmail.com',
      primaryAdminEmail: 'krprakash820@gmail.com',
    }),
    {
      allowSession: false,
      role: null,
      shouldClearStoredRole: true,
      shouldSignOut: true,
    }
  );

  assert.deepEqual(
    resolveStoredSessionRole({
      storedRole: 'admin',
      emailVerified: true,
      email: 'other@example.com',
      primaryAdminEmail: 'krprakash820@gmail.com',
    }),
    {
      allowSession: false,
      role: null,
      shouldClearStoredRole: true,
      shouldSignOut: true,
    }
  );

  assert.deepEqual(
    resolveStoredSessionRole({
      storedRole: 'admin',
      emailVerified: true,
      email: 'KRPrakash820@gmail.com',
      primaryAdminEmail: 'krprakash820@gmail.com',
    }),
    {
      allowSession: true,
      role: 'admin',
      shouldClearStoredRole: false,
      shouldSignOut: false,
    }
  );
});

test('resolveStoredSessionRole allows valid owner and user sessions', () => {
  assert.deepEqual(
    resolveStoredSessionRole({
      storedRole: 'owner',
      emailVerified: true,
      email: 'owner@example.com',
      primaryAdminEmail: 'krprakash820@gmail.com',
    }),
    {
      allowSession: true,
      role: 'owner',
      shouldClearStoredRole: false,
      shouldSignOut: false,
    }
  );
});

test('isSilentPopupCancelError and formatAuthErrorMessage handle common Firebase Auth codes', () => {
  assert.equal(isSilentPopupCancelError('auth/popup-closed-by-user'), true);
  assert.equal(isSilentPopupCancelError('auth/cancelled-popup-request'), true);
  assert.equal(isSilentPopupCancelError('auth/popup-blocked'), false);

  assert.match(formatAuthErrorMessage('auth/popup-blocked'), /allow pop-ups/i);
  assert.match(formatAuthErrorMessage('auth/unauthorized-domain'), /Authorized domains/i);
  assert.match(formatAuthErrorMessage('auth/network-request-failed'), /Network error/i);
  assert.match(formatAuthErrorMessage('auth/web-storage-unsupported'), /storage/i);
  assert.match(formatAuthErrorMessage('auth/user-token-expired'), /expired/i);
  assert.match(formatAuthErrorMessage('auth/invalid-credential'), /credential/i);
  assert.equal(
    formatAuthErrorMessage('auth/unknown', 'Custom error'),
    'Custom error'
  );
  assert.equal(
    formatAuthErrorMessage('auth/unknown', ''),
    'Could not complete Google Sign-In. Please try again.'
  );
});
