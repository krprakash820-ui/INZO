export const SAFE_EMAIL_RE = /^[^\s@<>()[\]\\,;:"]{1,64}@[a-zA-Z0-9.-]{1,190}\.[a-zA-Z]{2,24}$/;
export const SAFE_LOCAL_MEDIA_RE = /^\/uploads\/hostel-media\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp|mp4|webm|mov)$/i;

/**
 * Strips CR, LF, NUL, and non-printable ASCII control characters
 * to prevent header injection and log forging.
 */
export function stripControlChars(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
}

/**
 * Validates that a media URL is either a server-managed uploaded media path
 * or a clean https:// URL without embedded credentials or unsafe schemes.
 */
export function isSafeMediaUrl(raw: string): boolean {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 500) return false;
  if (/[\u0000-\u001f\u007f\s]/.test(trimmed)) return false;

  if (trimmed.startsWith('/uploads/hostel-media/')) {
    return SAFE_LOCAL_MEDIA_RE.test(trimmed);
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    return parsed.hostname.length > 0;
  } catch {
    return false;
  }
}

/**
 * Filters a list of media URLs down to verified safe URLs up to maxItems.
 */
export function sanitizeMediaUrlList(raw: unknown, maxItems = 6): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    if (out.length >= maxItems) break;
    if (typeof item === 'string' && isSafeMediaUrl(item)) {
      out.push(item.trim());
    }
  }
  return out;
}

/**
 * Sanitizes a phone string into a safe tel: URI, or '#' when empty/invalid.
 */
export function sanitizeTelHref(raw: string): string {
  if (typeof raw !== 'string') return '#';
  const cleaned = raw.replace(/[^+\d]/g, '');
  const normalized = cleaned.startsWith('+')
    ? `+${cleaned.slice(1).replace(/\+/g, '')}`
    : cleaned.replace(/\+/g, '');
  const digitsOnly = normalized.replace(/\D/g, '');
  if (digitsOnly.length < 3 || digitsOnly.length > 20) return '#';
  return `tel:${normalized}`;
}

/**
 * Sanitizes an email address into a safe mailto: URI, or '#' when invalid.
 */
export function sanitizeMailtoHref(raw: string): string {
  if (typeof raw !== 'string') return '#';
  const clean = stripControlChars(raw).slice(0, 160);
  if (!SAFE_EMAIL_RE.test(clean)) return '#';
  return `mailto:${encodeURIComponent(clean)}`;
}

/**
 * Validates a full mailto: URL (optionally containing encoded subject/body query params).
 * Returns '#' if the scheme, recipient, or characters are unsafe.
 */
export function sanitizeMailtoUrlWithParams(raw: string): string {
  if (typeof raw !== 'string') return '#';
  const trimmed = raw.trim();
  if (!trimmed.toLowerCase().startsWith('mailto:')) return '#';
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) return '#';
  const afterScheme = trimmed.slice('mailto:'.length);
  const qIdx = afterScheme.indexOf('?');
  const rawRecipient = qIdx === -1 ? afterScheme : afterScheme.slice(0, qIdx);
  let decodedRecipient = rawRecipient;
  try {
    decodedRecipient = decodeURIComponent(rawRecipient);
  } catch {
    return '#';
  }
  const cleanRecipient = stripControlChars(decodedRecipient).slice(0, 160);
  if (!SAFE_EMAIL_RE.test(cleanRecipient)) return '#';
  if (qIdx === -1) return `mailto:${encodeURIComponent(cleanRecipient)}`;
  const rawQuery = afterScheme.slice(qIdx + 1);
  try {
    const params = new URLSearchParams(rawQuery);
    const out = new URLSearchParams();
    const subject = params.get('subject');
    const body = params.get('body');
    if (subject) out.set('subject', subject.slice(0, 300));
    if (body) out.set('body', body.slice(0, 4000));
    const qs = out.toString();
    return qs ? `mailto:${encodeURIComponent(cleanRecipient)}?${qs}` : `mailto:${encodeURIComponent(cleanRecipient)}`;
  } catch {
    return `mailto:${encodeURIComponent(cleanRecipient)}`;
  }
}

function firstHostToken(headerValue: string | string[] | undefined): string {
  const raw = Array.isArray(headerValue) ? headerValue[0] : headerValue;
  if (typeof raw !== 'string') return '';
  return raw.split(',')[0].trim().toLowerCase();
}

function extractOriginHost(urlValue: string | string[] | undefined): string {
  const raw = Array.isArray(urlValue) ? urlValue[0] : urlValue;
  if (typeof raw !== 'string' || !raw.trim()) return '';
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.host.toLowerCase();
  } catch {
    return '';
  }
}

/**
 * Verifies that a cookie-authenticated mutating request originates from the
 * same host as the server (handles reverse-proxy X-Forwarded-Host safely).
 * Fails closed when neither Origin nor Referer is present.
 */
export function isSameOriginRequest(
  originHeader: string | string[] | undefined,
  refererHeader: string | string[] | undefined,
  hostHeader: string | string[] | undefined,
  forwardedHostHeader?: string | string[] | undefined
): boolean {
  const requestHost = firstHostToken(forwardedHostHeader) || firstHostToken(hostHeader);
  if (!requestHost) return false;

  const originHost = extractOriginHost(originHeader);
  if (originHost) {
    return originHost === requestHost;
  }

  const refererHost = extractOriginHost(refererHeader);
  if (refererHost) {
    return refererHost === requestHost;
  }

  return false;
}

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSec: number;
}

export interface SlidingWindowLimiter {
  check(key: string, nowMs?: number): RateLimitResult;
  size(): number;
}

/**
 * Memory-bounded sliding-window rate limiter for API burst protection.
 */
export function createSlidingWindowLimiter(options: {
  maxRequests: number;
  windowMs: number;
  maxKeys?: number;
}): SlidingWindowLimiter {
  const maxRequests = Math.max(1, options.maxRequests);
  const windowMs = Math.max(1000, options.windowMs);
  const maxKeys = Math.max(100, options.maxKeys ?? 5000);
  const buckets = new Map<string, number[]>();

  function prune(now: number) {
    for (const [key, timestamps] of buckets.entries()) {
      const fresh = timestamps.filter((ts) => now - ts < windowMs);
      if (fresh.length === 0) {
        buckets.delete(key);
      } else {
        buckets.set(key, fresh);
      }
    }
    while (buckets.size > maxKeys) {
      const oldestKey = buckets.keys().next().value;
      if (oldestKey === undefined) break;
      buckets.delete(oldestKey);
    }
  }

  return {
    check(key: string, nowMs = Date.now()): RateLimitResult {
      if (buckets.size > maxKeys) {
        prune(nowMs);
      }
      const existing = buckets.get(key) ?? [];
      const fresh = existing.filter((ts) => nowMs - ts < windowMs);
      if (fresh.length >= maxRequests) {
        buckets.set(key, fresh);
        const oldest = fresh[0] ?? nowMs;
        const retryAfterSec = Math.max(1, Math.ceil((windowMs - (nowMs - oldest)) / 1000));
        return { allowed: false, retryAfterSec };
      }
      fresh.push(nowMs);
      buckets.set(key, fresh);
      return { allowed: true, retryAfterSec: 0 };
    },
    size(): number {
      return buckets.size;
    },
  };
}
