import type { LoginRole } from '../types/campus';

/**
 * Verifies that an active Firebase Auth user matches the target UID
 * before executing or reporting errors for user-scoped Firestore reads.
 */
export function canRunAuthenticatedQuery(
  authCurrentUid: string | null | undefined,
  targetUid: string | null | undefined
): boolean {
  if (!authCurrentUid || !targetUid) return false;
  return authCurrentUid === targetUid;
}

export interface SessionRoleResolution {
  allowSession: boolean;
  role: LoginRole | null;
  shouldClearStoredRole: boolean;
  shouldSignOut: boolean;
}

/**
 * Resolves whether a Firebase Auth session has a valid portal role bound.
 * Prevents unroled sessions or unverified/non-primary admin restorations.
 */
export function resolveStoredSessionRole(params: {
  storedRole: LoginRole | null;
  emailVerified: boolean;
  email: string | null | undefined;
  primaryAdminEmail: string;
}): SessionRoleResolution {
  const { storedRole, emailVerified, email, primaryAdminEmail } = params;
  if (!storedRole) {
    return {
      allowSession: false,
      role: null,
      shouldClearStoredRole: false,
      shouldSignOut: true,
    };
  }

  if (
    storedRole === 'admin' &&
    (!emailVerified || (email ?? '').toLowerCase() !== primaryAdminEmail.toLowerCase())
  ) {
    return {
      allowSession: false,
      role: null,
      shouldClearStoredRole: true,
      shouldSignOut: true,
    };
  }

  if (storedRole === 'staff' && (!emailVerified || !(email ?? '').trim())) {
    return {
      allowSession: false,
      role: null,
      shouldClearStoredRole: true,
      shouldSignOut: true,
    };
  }

  return {
    allowSession: true,
    role: storedRole,
    shouldClearStoredRole: false,
    shouldSignOut: false,
  };
}

export function isSilentPopupCancelError(code: string): boolean {
  return (
    code === 'auth/popup-closed-by-user' ||
    code === 'auth/cancelled-popup-request'
  );
}

/**
 * Converts Firebase Auth error codes into clear, actionable user-facing login messages.
 */
export function formatAuthErrorMessage(code: string, fallbackMessage?: string): string {
  switch (code) {
    case 'auth/popup-blocked':
      return 'Google Sign-In popup was blocked by your browser. Please allow pop-ups for this site or open INZO in a new browser tab and try again.';
    case 'auth/unauthorized-domain':
      return 'This domain is not yet authorized for Google Sign-In in Firebase Console. Open the app from its authorized URL or add this domain under Firebase Authentication → Settings → Authorized domains.';
    case 'auth/network-request-failed':
      return 'Network error during Google Sign-In. Please check your internet connection and try again.';
    case 'auth/operation-not-allowed':
      return 'Google Sign-In is currently disabled in Firebase Authentication settings. Please contact the administrator.';
    case 'auth/user-disabled':
      return 'This Google account has been disabled. Please sign in with another account or contact support.';
    case 'auth/too-many-requests':
      return 'Too many sign-in attempts in a short time. Please wait a moment and try again.';
    case 'auth/account-exists-with-different-credential':
      return 'An account already exists with this email using a different sign-in method.';
    case 'auth/internal-error':
      return 'Google Sign-In hit a temporary error. Please refresh the page or open INZO in a new browser tab and try again.';
    case 'auth/web-storage-unsupported':
      return 'Your browser is blocking storage required for sign-in. Enable cookies/storage or open INZO in a regular browser tab.';
    case 'auth/user-token-expired':
      return 'Your sign-in session expired. Please click Login to sign in again.';
    case 'auth/invalid-credential':
      return 'Your sign-in credential could not be verified. Please try signing in again.';
    default:
      return fallbackMessage && fallbackMessage.trim()
        ? fallbackMessage
        : 'Could not complete Google Sign-In. Please try again.';
  }
}
