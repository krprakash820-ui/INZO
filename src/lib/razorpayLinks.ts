export const DEFAULT_RAZORPAY_ME_HANDLE = 'INZO1997';
export const DEFAULT_RAZORPAY_ME_URL = `https://razorpay.me/@${DEFAULT_RAZORPAY_ME_HANDLE}`;

const HANDLE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{1,59}$/;
const REF_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{5,63}$/;

/**
 * Strictly normalizes a Razorpay.me handle or URL to a canonical HTTPS URL.
 * Rejects arbitrary domains, query strings, fragments, and non-HTTPS schemes.
 */
export function normalizeRazorpayMeUrl(raw?: string | null): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  let handle = '';
  if (trimmed.startsWith('@')) {
    handle = trimmed.slice(1);
  } else {
    const withScheme = /^https?:\/\//i.test(trimmed)
      ? trimmed
      : /^razorpay\.me\//i.test(trimmed)
      ? `https://${trimmed}`
      : '';
    if (!withScheme) return null;

    let parsed: URL;
    try {
      parsed = new URL(withScheme);
    } catch {
      return null;
    }

    const host = parsed.hostname.toLowerCase();
    if (parsed.protocol !== 'https:' || (host !== 'razorpay.me' && host !== 'www.razorpay.me')) {
      return null;
    }
    if (parsed.search || parsed.hash) return null;

    const match = /^\/@([^/]+)\/?$/.exec(parsed.pathname);
    if (!match) return null;
    handle = match[1];
  }

  if (!HANDLE_PATTERN.test(handle)) return null;
  return `https://razorpay.me/@${handle}`;
}

export function extractRazorpayMeHandle(url: string): string {
  const normalized = normalizeRazorpayMeUrl(url);
  if (!normalized) return `@${DEFAULT_RAZORPAY_ME_HANDLE}`;
  const idx = normalized.indexOf('/@');
  return idx >= 0 ? normalized.slice(idx + 1) : `@${DEFAULT_RAZORPAY_ME_HANDLE}`;
}

/**
 * Validates a user-submitted Razorpay Payment ID (pay_...) or UPI/bank UTR reference
 * before storing it on a Pending Verification subscription record.
 */
export function validateRazorpayReference(raw: string): {
  valid: boolean;
  cleaned: string;
  error?: string;
} {
  const cleaned = (raw || '').trim();
  if (!cleaned) {
    return {
      valid: false,
      cleaned: '',
      error: 'Enter your Razorpay Payment ID (pay_...) or UPI/Bank UTR reference.',
    };
  }
  if (!REF_PATTERN.test(cleaned)) {
    return {
      valid: false,
      cleaned,
      error: 'Reference must be 6–64 letters, numbers, underscores, dots, or hyphens.',
    };
  }
  return { valid: true, cleaned };
}
