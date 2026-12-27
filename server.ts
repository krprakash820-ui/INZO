import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import zlib from 'node:zlib';
import express, { type NextFunction, type Request, type Response } from 'express';
import {
  clearWaSessionCookie,
  createWaRouter,
  extractWaTokenFromRequest,
  getWaSigningSecret,
  readCookieValue,
  recordWaLoginSuccess,
  setWaSessionCookie,
  signWhatsAppSessionToken,
  verifyWhatsAppSessionToken,
  WA_COOKIE_NAME,
  waUidFromPhone,
} from './waAuthStore';
import {
  createSlidingWindowLimiter,
  isSameOriginRequest,
  stripControlChars,
} from './src/lib/securityGuards';
import {
  INDIA_COMPLIANCE_LAST_UPDATED,
  INDIA_COMPLIANCE_VERSION,
  INDIA_EMERGENCY_HELPLINES,
  INDIA_GRIEVANCE_OFFICER,
  containsPotentialAadhaarNumber,
  formatCertInAuditTimestamp,
} from './src/lib/indiaCompliance';
import {
  SUPPORTED_RAZORPAY_WEBHOOK_EVENTS,
  computeRazorpayWebhookSignature,
  detectRazorpayKeyMode,
  formatRazorpayMethodLabel,
  isRazorpayPaymentSettled,
  isWebhookAmountSufficient,
  verifyRazorpayPaymentSignature,
  verifyRazorpayWebhookSignature,
} from './src/lib/razorpayHelpers';
import {
  DEFAULT_RAZORPAY_ME_URL,
  extractRazorpayMeHandle,
  normalizeRazorpayMeUrl,
} from './src/lib/razorpayLinks';
import {
  DEFAULT_ANNUAL_DISCOUNT_PERCENT,
  computePlanPricingBreakdown,
  parsePlansConfigMap,
  parsePromoCodes,
  type SubscriptionPlanConfig,
  type SubscriptionPromoCode,
} from './src/lib/subscriptionPlans';
import { requireAuth, type AuthRequest } from './src/middleware/auth.ts';
import {
  getOrCreateUser,
  getWorkspaceActivityForUid,
  recordWorkspaceActivity,
  type WorkspaceServiceName,
} from './src/db/users.ts';

// CERT-In aligned structured security audit log (no secrets, tokens, or raw PII)
function logSecurityEvent(
  eventType: string,
  meta: {
    route?: string;
    method?: string;
    status?: number;
    ip?: string;
    detail?: string;
  }
): void {
  const ipHash = meta.ip
    ? crypto.createHash('sha256').update(meta.ip).digest('hex').slice(0, 12)
    : 'unknown';
  console.info(
    JSON.stringify({
      tsUtc: formatCertInAuditTimestamp(),
      level: 'security_audit',
      eventType,
      method: meta.method || '',
      route: stripControlChars((meta.route || '').slice(0, 120)),
      status: meta.status ?? 0,
      ipHash,
      detail: stripControlChars((meta.detail || '').slice(0, 160)),
    })
  );
}

interface FirebaseConfigFile {
  projectId: string;
  firestoreDatabaseId?: string;
}

interface VerifiedFirebaseUser {
  uid: string;
  email: string;
}

interface DetectedMedia {
  ext: 'jpg' | 'png' | 'webp' | 'mp4' | 'webm' | 'mov';
  mimeType: string;
  kind: 'photo' | 'video';
  maxBytes: number;
}

const MAX_PHOTO_BYTES = 8 * 1024 * 1024; // 8 MB
const MAX_VIDEO_BYTES = 35 * 1024 * 1024; // 35 MB
const UPLOAD_DIR = path.resolve(process.cwd(), 'uploads', 'hostel-media');
const KYC_UPLOAD_DIR = path.resolve(process.cwd(), 'uploads', 'partner-kyc');
const KYC_INDEX_PATH = path.resolve(KYC_UPLOAD_DIR, '_index.json');
const SAFE_FILENAME_RE = /^[a-f0-9-]{36}\.(jpg|png|webp|mp4|webm|mov)$/;
const SAFE_KYC_FILENAME_RE = /^[a-f0-9-]{36}\.(jpg|png|webp)$/;

const EXT_TO_MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
};

function loadFirebaseAppletConfig(): { projectId: string; databaseId: string } {
  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  const raw = fs.readFileSync(configPath, 'utf8');
  const parsed = JSON.parse(raw) as FirebaseConfigFile;
  if (!parsed.projectId || typeof parsed.projectId !== 'string') {
    throw new Error('firebase-applet-config.json is missing projectId');
  }
  return {
    projectId: parsed.projectId,
    databaseId:
      typeof parsed.firestoreDatabaseId === 'string' && parsed.firestoreDatabaseId.trim()
        ? parsed.firestoreDatabaseId.trim()
        : '(default)',
  };
}

const FIREBASE_APPLET_META = loadFirebaseAppletConfig();
const FIREBASE_PROJECT_ID = FIREBASE_APPLET_META.projectId;
const FIREBASE_DATABASE_ID = FIREBASE_APPLET_META.databaseId;
const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let certCache: { certs: Record<string, string>; expiresAt: number } | null = null;

async function getGooglePublicCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (certCache && certCache.expiresAt > now) {
    return certCache.certs;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 8000);
  let res: globalThis.Response;
  let certs: Record<string, string>;
  let ttlSeconds = 3600;
  try {
    res = await fetch(GOOGLE_CERTS_URL, { signal: controller.signal });
    if (!res.ok) {
      throw new Error(`Failed to fetch token verification certificates (${res.status})`);
    }
    const cacheControl = res.headers.get('cache-control') || '';
    const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
    ttlSeconds = maxAgeMatch ? Math.min(86400, Math.max(300, Number(maxAgeMatch[1]))) : 3600;
    certs = (await res.json()) as Record<string, string>;
  } finally {
    clearTimeout(timeoutId);
  }

  certCache = {
    certs,
    expiresAt: now + ttlSeconds * 1000,
  };
  return certs;
}

function decodeBase64UrlJson<T>(segment: string): T {
  const jsonStr = Buffer.from(segment, 'base64url').toString('utf8');
  return JSON.parse(jsonStr) as T;
}

async function verifyFirebaseIdToken(idToken: string): Promise<VerifiedFirebaseUser> {
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed token');
  }

  const [headerB64, payloadB64, signatureB64] = parts;
  const header = decodeBase64UrlJson<{ alg?: string; kid?: string }>(headerB64);
  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    throw new Error('Unsupported token algorithm or missing key ID');
  }

  let certs = await getGooglePublicCerts();
  let certPem = certs[header.kid];
  if (!certPem) {
    // Refresh once in case Google rotated signing keys
    certCache = null;
    certs = await getGooglePublicCerts();
    certPem = certs[header.kid];
  }
  if (!certPem) {
    throw new Error('Unknown token signing key');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const signature = Buffer.from(signatureB64, 'base64url');
  const validSig = verifier.verify(certPem, signature);
  if (!validSig) {
    throw new Error('Invalid token signature');
  }

  const payload = decodeBase64UrlJson<{
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    email?: string;
    email_verified?: boolean;
  }>(payloadB64);

  const nowSec = Math.floor(Date.now() / 1000);
  const expectedIssuer = `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`;

  if (payload.aud !== FIREBASE_PROJECT_ID) {
    throw new Error('Token audience mismatch');
  }
  if (payload.iss !== expectedIssuer) {
    throw new Error('Token issuer mismatch');
  }
  if (typeof payload.sub !== 'string' || payload.sub.length === 0 || payload.sub.length > 128) {
    throw new Error('Invalid token subject');
  }
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    throw new Error('Token expired');
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) {
    throw new Error('Invalid token issue time');
  }
  if (payload.email_verified !== true) {
    throw new Error('Verified email required to upload media');
  }

  return {
    uid: payload.sub,
    email: typeof payload.email === 'string' ? payload.email : '',
  };
}

function detectMediaByMagicBytes(buf: Buffer): DetectedMedia | null {
  if (buf.length < 12) return null;

  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: 'jpg', mimeType: 'image/jpeg', kind: 'photo', maxBytes: MAX_PHOTO_BYTES };
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { ext: 'png', mimeType: 'image/png', kind: 'photo', maxBytes: MAX_PHOTO_BYTES };
  }

  // WebP: RIFF....WEBP
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { ext: 'webp', mimeType: 'image/webp', kind: 'photo', maxBytes: MAX_PHOTO_BYTES };
  }

  // WebM / EBML: 1A 45 DF A3
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
    return { ext: 'webm', mimeType: 'video/webm', kind: 'video', maxBytes: MAX_VIDEO_BYTES };
  }

  // MP4 / MOV ISO Base Media File Format: ....ftyp
  if (buf.subarray(4, 8).toString('ascii') === 'ftyp') {
    const majorBrand = buf.subarray(8, 12).toString('ascii');
    if (majorBrand === 'qt  ') {
      return { ext: 'mov', mimeType: 'video/quicktime', kind: 'video', maxBytes: MAX_VIDEO_BYTES };
    }
    return { ext: 'mp4', mimeType: 'video/mp4', kind: 'video', maxBytes: MAX_VIDEO_BYTES };
  }

  return null;
}

// Per-user sliding window upload rate limiter (30 uploads per 10 minutes)
const uploadWindowMap = new Map<string, number[]>();
const RATE_WINDOW_MS = 10 * 60 * 1000;
const RATE_MAX_UPLOADS = 30;

function checkUploadRateLimit(uid: string): boolean {
  const now = Date.now();
  const timestamps = (uploadWindowMap.get(uid) ?? []).filter((ts) => now - ts < RATE_WINDOW_MS);
  if (timestamps.length >= RATE_MAX_UPLOADS) {
    uploadWindowMap.set(uid, timestamps);
    return false;
  }
  timestamps.push(now);
  uploadWindowMap.set(uid, timestamps);
  return true;
}

// --- Server-Side Login WhatsApp & SMS OTP Provider & Challenge Store ---
type OtpProviderId =
  | 'meta_whatsapp'
  | 'twilio_whatsapp'
  | 'msg91_whatsapp'
  | 'custom_whatsapp'
  | 'fast2sms'
  | 'msg91'
  | '2factor'
  | 'twilio'
  | 'custom'
  | 'unconfigured';

interface OtpProviderConfig {
  id: OtpProviderId;
  label: string;
  channel: 'whatsapp' | 'sms';
  configured: boolean;
}

interface OtpChallengeRecord {
  id: string;
  uid: string;
  phone: string;
  codeHash: string;
  expiresAt: number;
  attempts: number;
  usesTwilioVerify: boolean;
}

interface VerifiedOtpSession {
  phone: string;
  verifiedAt: number;
  expiresAt: number;
}

const OTP_TTL_MS = 5 * 60 * 1000; // 5 minutes
const OTP_MAX_ATTEMPTS = 5;
const OTP_COOLDOWN_MS = 30 * 1000; // 30 seconds between sends
const OTP_RATE_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const OTP_RATE_MAX_SENDS = 5;
const OTP_SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const otpChallenges = new Map<string, OtpChallengeRecord>();
const otpSendWindows = new Map<string, number[]>();
const otpLastSendAt = new Map<string, number>();
const verifiedOtpSessions = new Map<string, VerifiedOtpSession>();

function resolveOtpProviderConfig(): OtpProviderConfig {
  const explicitWa = (process.env.WHATSAPP_PROVIDER || '').trim().toLowerCase();
  const explicit = (process.env.OTP_PROVIDER || '').trim().toLowerCase();

  const waToken = (process.env.WHATSAPP_ACCESS_TOKEN || '').trim();
  const waPhoneId = (process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim();
  const waApiKey = (process.env.WHATSAPP_OTP_API_KEY || '').trim();
  const waApiUrl = (process.env.WHATSAPP_OTP_API_URL || '').trim();

  const apiKey = (process.env.OTP_API_KEY || '').trim();
  const twilioSid = (process.env.TWILIO_ACCOUNT_SID || '').trim();
  const twilioToken = (process.env.TWILIO_AUTH_TOKEN || '').trim();
  const twilioVerifySid = (process.env.TWILIO_VERIFY_SERVICE_SID || '').trim();
  const twilioWaFrom = (process.env.TWILIO_WHATSAPP_FROM || '').trim();
  const twilioFrom = (process.env.TWILIO_FROM_NUMBER || '').trim();
  const msg91AuthKey = (process.env.MSG91_AUTH_KEY || '').trim() || apiKey;
  const msg91WaNumber = (process.env.MSG91_WHATSAPP_INTEGRATED_NUMBER || '').trim();
  const msg91WaTemplate = (process.env.MSG91_WHATSAPP_TEMPLATE_NAME || '').trim();
  const msg91TemplateId = (process.env.MSG91_TEMPLATE_ID || '').trim();
  const customUrl = (process.env.OTP_API_URL || '').trim();

  // Priority 1: Meta WhatsApp Cloud API
  if (explicitWa === 'meta' || (!explicitWa && waToken && waPhoneId)) {
    return {
      id: 'meta_whatsapp',
      label: 'Meta WhatsApp Cloud API',
      channel: 'whatsapp',
      configured: Boolean(waToken && waPhoneId),
    };
  }

  // Priority 2: Twilio WhatsApp / Twilio Verify (WhatsApp channel)
  if (
    explicitWa === 'twilio_whatsapp' ||
    explicit === 'twilio_whatsapp' ||
    (!explicitWa && !explicit && twilioSid && twilioToken && (twilioWaFrom || twilioVerifySid))
  ) {
    return {
      id: 'twilio_whatsapp',
      label: twilioVerifySid ? 'Twilio Verify WhatsApp' : 'Twilio WhatsApp',
      channel: 'whatsapp',
      configured: Boolean(twilioSid && twilioToken && (twilioWaFrom || twilioVerifySid)),
    };
  }

  // Priority 3: MSG91 WhatsApp
  if (
    explicitWa === 'msg91_whatsapp' ||
    (!explicitWa && msg91AuthKey && msg91WaNumber && msg91WaTemplate)
  ) {
    return {
      id: 'msg91_whatsapp',
      label: 'MSG91 WhatsApp OTP',
      channel: 'whatsapp',
      configured: Boolean(msg91AuthKey && msg91WaNumber && msg91WaTemplate),
    };
  }

  // Priority 4: Custom HTTPS WhatsApp OTP Webhook
  if (explicitWa === 'custom_whatsapp' || (!explicitWa && waApiUrl && (waApiKey || apiKey))) {
    return {
      id: 'custom_whatsapp',
      label: 'WhatsApp OTP Gateway',
      channel: 'whatsapp',
      configured: Boolean(waApiUrl && (waApiKey || apiKey)),
    };
  }

  // Legacy SMS providers if explicitly configured
  if (explicit === 'twilio' || (!explicit && twilioSid && twilioToken && twilioFrom)) {
    return {
      id: 'twilio',
      label: 'Twilio SMS',
      channel: 'sms',
      configured: Boolean(twilioSid && twilioToken && (twilioVerifySid || twilioFrom)),
    };
  }
  if (explicit === 'msg91' || (!explicit && apiKey && msg91TemplateId)) {
    return {
      id: 'msg91',
      label: 'MSG91 OTP',
      channel: 'sms',
      configured: Boolean(apiKey && msg91TemplateId),
    };
  }
  if (explicit === '2factor') {
    return {
      id: '2factor',
      label: '2Factor.in OTP',
      channel: 'sms',
      configured: Boolean(apiKey),
    };
  }
  if (explicit === 'custom' || (!explicit && apiKey && customUrl)) {
    return {
      id: 'custom',
      label: 'Custom OTP Gateway',
      channel: 'whatsapp',
      configured: Boolean(apiKey && customUrl),
    };
  }
  if (explicit === 'fast2sms' || (!explicit && apiKey)) {
    return {
      id: 'fast2sms',
      label: 'Fast2SMS OTP',
      channel: 'sms',
      configured: Boolean(apiKey),
    };
  }

  return {
    id: 'unconfigured',
    label: 'WhatsApp OTP Provider Not Configured',
    channel: 'whatsapp',
    configured: false,
  };
}

function normalizePhoneNumber(raw: string): { e164: string; indian10: string | null } | null {
  const trimmed = raw.trim().replace(/[\s\-()]/g, '');
  if (!trimmed || trimmed.length > 20) return null;

  // Standard 10-digit Indian mobile number (starts with 6-9)
  if (/^[6-9]\d{9}$/.test(trimmed)) {
    return { e164: `+91${trimmed}`, indian10: trimmed };
  }
  // +91 or 91 prefixed Indian mobile
  const inMatch = /^(?:\+?91)([6-9]\d{9})$/.exec(trimmed);
  if (inMatch) {
    return { e164: `+91${inMatch[1]}`, indian10: inMatch[1] };
  }
  // General E.164 international mobile number
  if (/^\+[1-9]\d{9,14}$/.test(trimmed)) {
    return { e164: trimmed, indian10: null };
  }
  return null;
}

function maskPhoneNumber(e164: string): string {
  if (e164.length <= 6) return e164;
  return `${e164.slice(0, 3)} ••••• ${e164.slice(-4)}`;
}

function hashOtpCode(uid: string, phone: string, challengeId: string, otp: string): string {
  return crypto
    .createHmac('sha256', getWaSigningSecret())
    .update(`${uid}:${phone}:${challengeId}:${otp}`)
    .digest('hex');
}

function isPrivateOrLoopbackIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  if (parts[0] === 10 || parts[0] === 127 || parts[0] === 0) return true;
  if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true; // CGNAT 100.64.0.0/10
  if (parts[0] === 169 && parts[1] === 254) return true;
  if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
  if (parts[0] === 192 && parts[1] === 168) return true;
  return false;
}

function isPrivateOrLoopbackHost(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    !lower ||
    lower === 'localhost' ||
    lower === '::' ||
    lower === '::1' ||
    lower === '0.0.0.0' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }
  const ipVersion = net.isIP(lower);
  if (ipVersion === 4) {
    return isPrivateOrLoopbackIpv4(lower);
  }
  if (ipVersion === 6) {
    // Expand unspecified zero forms (e.g. 0:0:0:0:0:0:0:0 or 0:0:0:0:0:0:0:1)
    if (/^(0+:)+0*[01]?$/.test(lower)) {
      return true;
    }
    // IPv4-mapped IPv6 dotted form (e.g. ::ffff:127.0.0.1)
    const mappedDotted = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
    if (mappedDotted) {
      return isPrivateOrLoopbackIpv4(mappedDotted[1]);
    }
    // IPv4-mapped IPv6 hex form (e.g. ::ffff:7f00:1 or ::ffff:a9fe:a9fe)
    const mappedHex = lower.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
    if (mappedHex) {
      const hi = parseInt(mappedHex[1], 16);
      const lo = parseInt(mappedHex[2], 16);
      const ipv4 = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
      return isPrivateOrLoopbackIpv4(ipv4);
    }
    if (lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80')) {
      return true;
    }
  }
  return false;
}

function validateCustomOtpUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('OTP_API_URL is not a valid URL.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('OTP_API_URL must use https://.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('OTP_API_URL must not contain embedded credentials.');
  }
  if (isPrivateOrLoopbackHost(parsed.hostname)) {
    throw new Error('OTP_API_URL cannot point to a private or loopback host.');
  }
  return parsed;
}

function checkOtpSendRateLimit(key: string): { allowed: boolean; retryAfterSec?: number } {
  const now = Date.now();
  const lastSend = otpLastSendAt.get(key) ?? 0;
  if (now - lastSend < OTP_COOLDOWN_MS) {
    return {
      allowed: false,
      retryAfterSec: Math.ceil((OTP_COOLDOWN_MS - (now - lastSend)) / 1000),
    };
  }
  const windowTimestamps = (otpSendWindows.get(key) ?? []).filter(
    (ts) => now - ts < OTP_RATE_WINDOW_MS
  );
  if (windowTimestamps.length >= OTP_RATE_MAX_SENDS) {
    const oldest = windowTimestamps[0] ?? now;
    otpSendWindows.set(key, windowTimestamps);
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((OTP_RATE_WINDOW_MS - (now - oldest)) / 1000)),
    };
  }
  return { allowed: true };
}

function recordOtpSend(key: string): void {
  const now = Date.now();
  const windowTimestamps = (otpSendWindows.get(key) ?? []).filter(
    (ts) => now - ts < OTP_RATE_WINDOW_MS
  );
  windowTimestamps.push(now);
  otpSendWindows.set(key, windowTimestamps);
  otpLastSendAt.set(key, now);
}

function pruneExpiredOtpChallenges(): void {
  const now = Date.now();
  for (const [id, rec] of otpChallenges.entries()) {
    if (rec.expiresAt <= now) {
      otpChallenges.delete(id);
    }
  }
  while (otpChallenges.size > 5000) {
    const oldestKey = otpChallenges.keys().next().value;
    if (oldestKey === undefined) break;
    otpChallenges.delete(oldestKey);
  }
  for (const [uid, sess] of verifiedOtpSessions.entries()) {
    if (sess.expiresAt <= now) {
      verifiedOtpSessions.delete(uid);
    }
  }
  while (verifiedOtpSessions.size > 5000) {
    const oldestUid = verifiedOtpSessions.keys().next().value;
    if (oldestUid === undefined) break;
    verifiedOtpSessions.delete(oldestUid);
  }
}

async function dispatchOtpMessage(
  provider: OtpProviderConfig,
  phone: { e164: string; indian10: string | null },
  otp: string
): Promise<{ usesTwilioVerify: boolean }> {
  const apiKey = (process.env.OTP_API_KEY || '').trim();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);

  try {
    if (provider.id === 'meta_whatsapp') {
      const accessToken = (process.env.WHATSAPP_ACCESS_TOKEN || '').trim();
      const phoneNumberId = (process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim();
      const templateName = (process.env.WHATSAPP_OTP_TEMPLATE_NAME || '').trim();
      const templateLang = (process.env.WHATSAPP_OTP_TEMPLATE_LANG || 'en_US').trim();
      const apiVersion = (process.env.WHATSAPP_API_VERSION || 'v21.0').trim();
      if (!/^v\d{1,2}\.\d$/.test(apiVersion) || !/^\d{5,30}$/.test(phoneNumberId)) {
        throw new Error('Invalid Meta WhatsApp API version or phone number ID configuration.');
      }
      const toDigits = phone.e164.replace(/^\+/, '');

      const bodyPayload = templateName
        ? {
            messaging_product: 'whatsapp',
            to: toDigits,
            type: 'template',
            template: {
              name: templateName,
              language: { code: templateLang },
              components: [
                {
                  type: 'body',
                  parameters: [{ type: 'text', text: otp }],
                },
              ],
            },
          }
        : {
            messaging_product: 'whatsapp',
            recipient_type: 'individual',
            to: toDigits,
            type: 'text',
            text: {
              preview_url: false,
              body: `Your INZO login OTP is ${otp}. Valid for 5 minutes. Do not share this code.`,
            },
          };

      const res = await fetch(
        `https://graph.facebook.com/${encodeURIComponent(apiVersion)}/${encodeURIComponent(phoneNumberId)}/messages`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(bodyPayload),
          signal: controller.signal,
        }
      );
      const data = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
      if (!res.ok) {
        throw new Error(data.error?.message || `Meta WhatsApp returned HTTP ${res.status}`);
      }
      return { usesTwilioVerify: false };
    }

    if (provider.id === 'twilio_whatsapp') {
      const sid = (process.env.TWILIO_ACCOUNT_SID || '').trim();
      const token = (process.env.TWILIO_AUTH_TOKEN || '').trim();
      const verifySid = (process.env.TWILIO_VERIFY_SERVICE_SID || '').trim();
      const waFrom = (process.env.TWILIO_WHATSAPP_FROM || '').trim();
      const basicAuth = Buffer.from(`${sid}:${token}`).toString('base64');

      if (verifySid && !waFrom) {
        const res = await fetch(
          `https://verify.twilio.com/v2/Services/${encodeURIComponent(verifySid)}/Verifications`,
          {
            method: 'POST',
            headers: {
              Authorization: `Basic ${basicAuth}`,
              'Content-Type': 'application/x-www-form-urlencoded',
            },
            body: new URLSearchParams({ To: phone.e164, Channel: 'whatsapp' }).toString(),
            signal: controller.signal,
          }
        );
        const data = (await res.json().catch(() => ({}))) as { message?: string };
        if (!res.ok) {
          throw new Error(data.message || `Twilio Verify WhatsApp returned HTTP ${res.status}`);
        }
        return { usesTwilioVerify: true };
      }

      const formattedFrom = waFrom.startsWith('whatsapp:') ? waFrom : `whatsapp:${waFrom}`;
      const res = await fetch(
        `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`,
        {
          method: 'POST',
          headers: {
            Authorization: `Basic ${basicAuth}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: new URLSearchParams({
            From: formattedFrom,
            To: `whatsapp:${phone.e164}`,
            Body: `Your INZO login OTP is ${otp}. Valid for 5 minutes. Do not share this code.`,
          }).toString(),
          signal: controller.signal,
        }
      );
      const data = (await res.json().catch(() => ({}))) as { message?: string };
      if (!res.ok) {
        throw new Error(data.message || `Twilio WhatsApp returned HTTP ${res.status}`);
      }
      return { usesTwilioVerify: false };
    }

    if (provider.id === 'msg91_whatsapp') {
      const authKey = (process.env.MSG91_AUTH_KEY || '').trim() || apiKey;
      const integratedNumber = (process.env.MSG91_WHATSAPP_INTEGRATED_NUMBER || '').trim();
      const templateName = (process.env.MSG91_WHATSAPP_TEMPLATE_NAME || '').trim();
      const toDigits = phone.e164.replace(/^\+/, '');
      const res = await fetch(
        'https://api.msg91.com/api/v5/whatsapp/whatsapp-outbound-message/bulk/',
        {
          method: 'POST',
          headers: {
            authkey: authKey,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            integrated_number: integratedNumber,
            content_type: 'template',
            payload: {
              messaging_product: 'whatsapp',
              type: 'template',
              template: {
                name: templateName,
                language: { code: 'en', policy: 'deterministic' },
                to_and_components: [
                  {
                    to: [toDigits],
                    components: {
                      body_1: { type: 'text', value: otp },
                    },
                  },
                ],
              },
            },
          }),
          signal: controller.signal,
        }
      );
      if (!res.ok) {
        throw new Error(`MSG91 WhatsApp returned HTTP ${res.status}`);
      }
      return { usesTwilioVerify: false };
    }

    if (provider.id === 'custom_whatsapp') {
      const waUrl = (process.env.WHATSAPP_OTP_API_URL || '').trim();
      const waKey = (process.env.WHATSAPP_OTP_API_KEY || '').trim() || apiKey;
      const parsedUrl = validateCustomOtpUrl(waUrl);
      const res = await fetch(parsedUrl.toString(), {
        method: 'POST',
        redirect: 'error',
        headers: {
          Authorization: `Bearer ${waKey}`,
          'X-API-Key': waKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          channel: 'whatsapp',
          phone: phone.e164,
          otp,
          app: 'INZO',
          expiresInSeconds: Math.floor(OTP_TTL_MS / 1000),
        }),
        signal: controller.signal,
      });
      if (!res.ok) {
        throw new Error(`WhatsApp OTP gateway returned HTTP ${res.status}`);
      }
      return { usesTwilioVerify: false };
    }

    if (provider.id === 'fast2sms') {
      if (!phone.indian10) {
        throw new Error('Fast2SMS supports 10-digit Indian (+91) mobile numbers.');
      }
      const res = await fetch('https://www.fast2sms.com/dev/bulkV2', {
        method: 'POST',
        headers: {
          authorization: apiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          route: 'otp',
          variables_values: otp,
          numbers: phone.indian10,
        }),
        signal: controller.signal,
      });
      const data = (await res.json().catch(() => ({}))) as {
        return?: boolean;
        message?: string | string[];
      };
      if (!res.ok || data.return === false) {
        const msg = Array.isArray(data.message) ? data.message.join(' ') : data.message;
        throw new Error(msg || `Fast2SMS returned HTTP ${res.status}`);
      }
      return { usesTwilioVerify: false };
    }

    if (provider.id === 'msg91') {
      const templateId = (process.env.MSG91_TEMPLATE_ID || '').trim();
      const mobileDigits = phone.e164.replace(/^\+/, '');
      const url = new URL('https://control.msg91.com/api/v5/otp');
      url.searchParams.set('template_id', templateId);
      url.searchParams.set('mobile', mobileDigits);
      url.searchParams.set('otp', otp);
      const res = await fetch(url.toString(), {
        method: 'POST',
        headers: {
          authkey: apiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ OTP: otp }),
        signal: controller.signal,
      });
      const data = (await res.json().catch(() => ({}))) as { type?: string; message?: string };
      if (!res.ok || data.type === 'error') {
        throw new Error(data.message || `MSG91 returned HTTP ${res.status}`);
      }
      return { usesTwilioVerify: false };
    }

    if (provider.id === '2factor') {
      const templateName = (process.env.TWOFACTOR_TEMPLATE_NAME || '').trim();
      const templatePart = templateName ? `/${encodeURIComponent(templateName)}` : '';
      const targetUrl = `https://2factor.in/API/V1/${encodeURIComponent(apiKey)}/SMS/${encodeURIComponent(phone.e164)}/${otp}${templatePart}`;
      const res = await fetch(targetUrl, {
        method: 'GET',
        signal: controller.signal,
      });
      const data = (await res.json().catch(() => ({}))) as { Status?: string; Details?: string };
      if (!res.ok || data.Status !== 'Success') {
        throw new Error(data.Details || `2Factor returned HTTP ${res.status}`);
      }
      return { usesTwilioVerify: false };
    }

    if (provider.id === 'twilio') {
      const sid = (process.env.TWILIO_ACCOUNT_SID || '').trim();
      const token = (process.env.TWILIO_AUTH_TOKEN || '').trim();
      const verifySid = (process.env.TWILIO_VERIFY_SERVICE_SID || '').trim();
      const fromNumber = (process.env.TWILIO_FROM_NUMBER || '').trim();
      const basicAuth = Buffer.from(`${sid}:${token}`).toString('base64');

      if (verifySid) {
        const res = await fetch(
          `https://verify.twilio.com/v2/Services/${encodeURIComponent(verifySid)}/Verifications`,
          {
            method: 'POST',
            headers: {
              Authorization: `Basic ${basicAuth}`,
              'Content-Type': 'application/x-www-form-urlencoded',
            },
            body: new URLSearchParams({ To: phone.e164, Channel: 'sms' }).toString(),
            signal: controller.signal,
          }
        );
        const data = (await res.json().catch(() => ({}))) as { message?: string };
        if (!res.ok) {
          throw new Error(data.message || `Twilio Verify returned HTTP ${res.status}`);
        }
        return { usesTwilioVerify: true };
      }

      const res = await fetch(
        `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`,
        {
          method: 'POST',
          headers: {
            Authorization: `Basic ${basicAuth}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: new URLSearchParams({
            From: fromNumber,
            To: phone.e164,
            Body: `Your INZO login OTP is ${otp}. Valid for 5 minutes. Do not share this code.`,
          }).toString(),
          signal: controller.signal,
        }
      );
      const data = (await res.json().catch(() => ({}))) as { message?: string };
      if (!res.ok) {
        throw new Error(data.message || `Twilio SMS returned HTTP ${res.status}`);
      }
      return { usesTwilioVerify: false };
    }

    if (provider.id === 'custom') {
      const parsedUrl = validateCustomOtpUrl((process.env.OTP_API_URL || '').trim());
      const res = await fetch(parsedUrl.toString(), {
        method: 'POST',
        redirect: 'error',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'X-API-Key': apiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          phone: phone.e164,
          otp,
          app: 'INZO',
          expiresInSeconds: Math.floor(OTP_TTL_MS / 1000),
        }),
        signal: controller.signal,
      });
      if (!res.ok) {
        throw new Error(`Custom OTP gateway returned HTTP ${res.status}`);
      }
      return { usesTwilioVerify: false };
    }

    throw new Error('No SMS OTP provider is configured.');
  } finally {
    clearTimeout(timeout);
  }
}

async function verifyTwilioCode(phoneE164: string, code: string): Promise<boolean> {
  const sid = (process.env.TWILIO_ACCOUNT_SID || '').trim();
  const token = (process.env.TWILIO_AUTH_TOKEN || '').trim();
  const verifySid = (process.env.TWILIO_VERIFY_SERVICE_SID || '').trim();
  const basicAuth = Buffer.from(`${sid}:${token}`).toString('base64');

  const res = await fetch(
    `https://verify.twilio.com/v2/Services/${encodeURIComponent(verifySid)}/VerificationCheck`,
    {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basicAuth}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ To: phoneE164, Code: code }).toString(),
    }
  );
  if (!res.ok) return false;
  const data = (await res.json().catch(() => ({}))) as { status?: string };
  return data.status === 'approved';
}

// --- Server-Side Post-Booking Hostel Owner Email Notification ---
type EmailProviderId = 'resend' | 'brevo' | 'sendgrid' | 'custom' | 'unconfigured';

interface EmailProviderConfig {
  id: EmailProviderId;
  label: string;
  apiKey: string;
  fromAddress: string;
  configured: boolean;
}

interface OwnerBookingEmailPayload {
  bookingId: string;
  bookingKind: 'hostel' | 'rental';
  propertyCategory: string;
  ownerEmail: string;
  ownerName: string;
  ownerPhone: string;
  businessName: string;
  hostelName: string;
  hostelAddress: string;
  city: string;
  area: string;
  roomType: string;
  monthlyRent: number;
  maintenanceMonthly: number;
  securityDeposit: number;
  durationMonths: number;
  stayType?: 'monthly' | 'short_stay';
  durationDays?: number;
  durationLabel?: string;
  nightlyRate?: number;
  stayTotalINR?: number;
  occupantsCount: number;
  moveInDate: string;
  roommateNote: string;
  studentName: string;
  studentEmail: string;
  studentPhone: string;
  studentCollege: string;
  studentCourseYear: string;
  studentGender: string;
  studentCity: string;
  studentUniversityEmail: string;
  studentIdCode: string;
  studentEmergencyContact: string;
}

const SAFE_EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]{2,}$/;
const SAFE_BOOKING_ID_RE = /^[a-zA-Z0-9_-]{3,128}$/;
const OWNER_EMAIL_RATE_WINDOW_MS = 15 * 60 * 1000;
const OWNER_EMAIL_RATE_MAX = 10;
const ownerEmailSendWindows = new Map<string, number[]>();
const sentOwnerEmailBookings = new Map<string, number>();
const MAX_SENT_EMAIL_DEDUPE = 5000;
const FORCE_RESEND_COOLDOWN_MS = 60 * 1000;
function recordSentOwnerEmailBooking(key: string): void {
  sentOwnerEmailBookings.set(key, Date.now());
  if (sentOwnerEmailBookings.size > MAX_SENT_EMAIL_DEDUPE) {
    const oldest = sentOwnerEmailBookings.keys().next().value;
    if (oldest) sentOwnerEmailBookings.delete(oldest);
  }
}
const bookingEmailIpLimiter = createSlidingWindowLimiter({
  maxRequests: 15,
  windowMs: 15 * 60 * 1000,
  maxKeys: 5000,
});
const bookingEmailTargetLimiter = createSlidingWindowLimiter({
  maxRequests: 5,
  windowMs: 15 * 60 * 1000,
  maxKeys: 5000,
});
const otpVerifyIpLimiter = createSlidingWindowLimiter({
  maxRequests: 25,
  windowMs: 10 * 60 * 1000,
  maxKeys: 5000,
});
const otpSendIpAttemptLimiter = createSlidingWindowLimiter({
  maxRequests: 15,
  windowMs: 15 * 60 * 1000,
  maxKeys: 5000,
});
const promoValidateLimiter = createSlidingWindowLimiter({
  maxRequests: 15,
  windowMs: 5 * 60 * 1000,
  maxKeys: 5000,
});
const webhookDeliveryLimiter = createSlidingWindowLimiter({
  maxRequests: 120,
  windowMs: 60 * 1000,
  maxKeys: 5000,
});

function resolveEmailProviderConfig(): EmailProviderConfig {
  const explicit = (process.env.EMAIL_PROVIDER || '').trim().toLowerCase();
  const genericKey = (process.env.EMAIL_API_KEY || '').trim();
  const resendKey = (process.env.RESEND_API_KEY || '').trim();
  const brevoKey = (process.env.BREVO_API_KEY || '').trim();
  const sendgridKey = (process.env.SENDGRID_API_KEY || '').trim();
  const customUrl = (process.env.EMAIL_API_URL || '').trim();
  const fromAddress = (process.env.EMAIL_FROM || '').trim() || 'INZO Bookings <onboarding@resend.dev>';

  if (explicit === 'brevo' || (!explicit && brevoKey)) {
    const key = brevoKey || genericKey;
    return { id: 'brevo', label: 'Brevo Email API', apiKey: key, fromAddress, configured: Boolean(key) };
  }
  if (explicit === 'sendgrid' || (!explicit && sendgridKey)) {
    const key = sendgridKey || genericKey;
    return { id: 'sendgrid', label: 'SendGrid Email API', apiKey: key, fromAddress, configured: Boolean(key) };
  }
  if (explicit === 'custom' || (!explicit && genericKey && customUrl)) {
    return {
      id: 'custom',
      label: 'Custom Email Relay',
      apiKey: genericKey,
      fromAddress,
      configured: Boolean(genericKey && customUrl),
    };
  }
  if (explicit === 'resend' || (!explicit && (resendKey || genericKey))) {
    const key = resendKey || genericKey;
    return { id: 'resend', label: 'Resend Email API', apiKey: key, fromAddress, configured: Boolean(key) };
  }

  return {
    id: 'unconfigured',
    label: 'Email Provider Not Configured',
    apiKey: '',
    fromAddress,
    configured: false,
  };
}

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function clampServerStr(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

function formatInrServer(amount: number): string {
  return `₹${Math.max(0, Math.round(amount)).toLocaleString('en-IN')}`;
}

function parseFromHeader(fromRaw: string): { name: string; email: string } {
  const match = /^(.*)<([^<>]+)>$/.exec(fromRaw.trim());
  if (match && SAFE_EMAIL_RE.test(match[2].trim())) {
    return {
      name: match[1].trim().replace(/^"|"$/g, '') || 'INZO Bookings',
      email: match[2].trim(),
    };
  }
  if (SAFE_EMAIL_RE.test(fromRaw.trim())) {
    return { name: 'INZO Bookings', email: fromRaw.trim() };
  }
  return { name: 'INZO Bookings', email: 'noreply@inzo.in' };
}

function renderEmailRow(label: string, value: string): string {
  return value
    ? `<tr>
        <td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;color:#475569;font-size:13px;width:42%;vertical-align:top;">${escapeHtml(label)}</td>
        <td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;color:#0f172a;font-size:13px;font-weight:600;vertical-align:top;">${escapeHtml(value)}</td>
      </tr>`
    : '';
}

function buildOwnerBookingEmailContent(data: OwnerBookingEmailPayload): {
  subject: string;
  text: string;
  html: string;
  mailtoUrl: string;
} {
  const refCode = data.bookingId.slice(-6).toUpperCase();
  const isRental = data.bookingKind === 'rental';
  const isShortStay =
    !isRental &&
    (data.stayType === 'short_stay' ||
      (typeof data.durationDays === 'number' && data.durationDays >= 1 && data.durationDays <= 29));
  const durationText =
    data.durationLabel ||
    (isShortStay && data.durationDays
      ? `${data.durationDays} ${data.durationDays === 1 ? 'Day' : 'Days'}`
      : `${data.durationMonths} month(s)`);
  const totalMoveIn = isShortStay
    ? data.stayTotalINR || data.monthlyRent + data.securityDeposit
    : data.monthlyRent + data.maintenanceMonthly + data.securityDeposit;
  const ownerFallbackTitle = isRental ? 'Room / Home Owner' : 'Hostel Owner';
  const propertyLabel = isRental ? data.propertyCategory || 'Home / Private Room' : 'Hostel';
  const guestLabel = isRental ? 'Tenant' : 'Student';
  const subject = isRental
    ? `New ${propertyLabel} Booking #${refCode} — ${data.studentName} (${data.hostelName})`
    : `New Hostel Booking #${refCode} — ${data.studentName} (${data.hostelName})`;

  const lines = [
    `Hello ${data.ownerName || ownerFallbackTitle},`,
    '',
    isRental
      ? `A verified customer has confirmed a ${propertyLabel} booking for "${data.hostelName}" via INZO.`
      : `A verified student has confirmed a bed booking at ${data.hostelName} via INZO.`,
    '',
    '=== BOOKING SUMMARY ===',
    `Booking Reference: #${refCode} (${data.bookingId})`,
    `${propertyLabel}: ${data.hostelName}`,
    `Location: ${data.area}, ${data.city}`,
    data.hostelAddress ? `Address: ${data.hostelAddress}` : '',
    isRental ? `Property Type: ${propertyLabel}` : `Room Occupancy: ${data.roomType}`,
    isRental ? `Occupants: ${data.occupantsCount}` : '',
    `${isShortStay ? 'Check-In' : 'Move-In'} Date: ${data.moveInDate}`,
    `${isRental ? 'Lease' : 'Stay'} Duration: ${durationText}`,
    isShortStay && data.nightlyRate
      ? `Nightly Rate: ${formatInrServer(data.nightlyRate)}/night`
      : `Monthly Rent: ${formatInrServer(data.monthlyRent)}/mo`,
    isRental && data.maintenanceMonthly > 0
      ? `Monthly Maintenance: ${formatInrServer(data.maintenanceMonthly)}/mo`
      : '',
    `Security Deposit: ${formatInrServer(data.securityDeposit)}`,
    `${isShortStay ? 'Total Stay Payable' : 'Total Due at Move-In'}: ${formatInrServer(totalMoveIn)}`,
    '',
    `=== ${guestLabel.toUpperCase()} DETAILS ===`,
    `${guestLabel} Name: ${data.studentName}`,
    `${guestLabel} Mobile Number: ${data.studentPhone}`,
    `${guestLabel} Email ID: ${data.studentEmail || 'Not provided'}`,
    !isRental ? `College / University: ${data.studentCollege || 'Not provided'}` : '',
    data.studentCourseYear ? `Course & Year: ${data.studentCourseYear}` : '',
    data.studentGender ? `Gender: ${data.studentGender}` : '',
    data.studentCity ? `${guestLabel} City: ${data.studentCity}` : '',
    data.studentUniversityEmail ? `University Email: ${data.studentUniversityEmail}` : '',
    data.studentIdCode ? `Student ID / Roll No: ${data.studentIdCode}` : '',
    data.studentEmergencyContact ? `Parent / Emergency Contact: ${data.studentEmergencyContact}` : '',
    data.roommateNote ? `Check-In / Preference Note: ${data.roommateNote}` : '',
    '',
    `Please reach out to the ${guestLabel.toLowerCase()} on their mobile number to coordinate check-in and key handover.`,
    '— INZO All-India Housing',
  ].filter((line, idx, arr) => line !== '' || (idx > 0 && arr[idx - 1] !== ''));

  const text = lines.join('\n');

  const html = `<!doctype html>
<html>
<body style="margin:0;padding:24px;background:#f4f7f6;font-family:Arial,Helvetica,sans-serif;color:#0f172a;">
  <div style="max-width:620px;margin:0 auto;background:#ffffff;border:1px solid #d5e0dd;border-radius:14px;overflow:hidden;">
    <div style="background:#0f766e;color:#ffffff;padding:20px 24px;">
      <p style="margin:0;font-size:12px;letter-spacing:0.04em;opacity:0.9;">INZO · NEW ${escapeHtml(propertyLabel.toUpperCase())} BOOKING</p>
      <h1 style="margin:6px 0 0;font-size:20px;line-height:1.3;">${escapeHtml(data.hostelName)}</h1>
      <p style="margin:4px 0 0;font-size:13px;opacity:0.9;">Ref #${escapeHtml(refCode)} · ${escapeHtml(data.area)}, ${escapeHtml(data.city)}</p>
    </div>
    <div style="padding:22px 24px;">
      <p style="margin:0 0 16px;font-size:14px;color:#334155;">
        Hello <strong>${escapeHtml(data.ownerName || ownerFallbackTitle)}</strong>, a verified ${escapeHtml(guestLabel.toLowerCase())} has confirmed a booking at your property. Full contact and reservation details are below.
      </p>

      <h2 style="margin:0 0 8px;font-size:14px;color:#0f766e;">${escapeHtml(guestLabel)} Contact &amp; Details</h2>
      <table style="width:100%;border-collapse:collapse;border:1px solid #e2e8f0;border-radius:8px;margin-bottom:18px;">
        ${renderEmailRow(`${guestLabel} Name`, data.studentName)}
        ${renderEmailRow('Mobile Number', data.studentPhone)}
        ${renderEmailRow('Email ID', data.studentEmail || 'Not provided')}
        ${!isRental ? renderEmailRow('College / University', data.studentCollege || 'Not provided') : ''}
        ${renderEmailRow('Course & Year', data.studentCourseYear)}
        ${renderEmailRow('Gender', data.studentGender)}
        ${renderEmailRow(`${guestLabel} City`, data.studentCity)}
        ${renderEmailRow('University Email', data.studentUniversityEmail)}
        ${renderEmailRow('Student ID / Roll No', data.studentIdCode)}
        ${renderEmailRow('Emergency Contact', data.studentEmergencyContact)}
        ${renderEmailRow('Check-In / Preference Note', data.roommateNote)}
      </table>

      <h2 style="margin:0 0 8px;font-size:14px;color:#0f766e;">Reservation &amp; Rent Breakdown</h2>
      <table style="width:100%;border-collapse:collapse;border:1px solid #e2e8f0;border-radius:8px;margin-bottom:18px;">
        ${renderEmailRow('Booking Ref #', `#${refCode}`)}
        ${renderEmailRow(isRental ? 'Property Type' : 'Room Occupancy', isRental ? propertyLabel : data.roomType)}
        ${isRental ? renderEmailRow('Occupants', `${data.occupantsCount}`) : ''}
        ${renderEmailRow(isShortStay ? 'Check-In Date' : 'Move-In Date', data.moveInDate)}
        ${renderEmailRow(isRental ? 'Lease Duration' : 'Stay Duration', durationText)}
        ${isShortStay && data.nightlyRate ? renderEmailRow('Nightly Rate', `${formatInrServer(data.nightlyRate)} / night`) : renderEmailRow('Monthly Rent', `${formatInrServer(data.monthlyRent)} / month`)}
        ${isRental && data.maintenanceMonthly > 0 ? renderEmailRow('Monthly Maintenance', `${formatInrServer(data.maintenanceMonthly)} / month`) : ''}
        ${renderEmailRow('Security Deposit', formatInrServer(data.securityDeposit))}
        ${renderEmailRow(isShortStay ? 'Total Stay Payable' : 'Total Due at Move-In', formatInrServer(totalMoveIn))}
      </table>

      <p style="margin:0;font-size:12px;color:#64748b;">
        Sent automatically by INZO. View all incoming bookings and customer contacts inside your Owner Dashboard under the Bookings tab.
      </p>
    </div>
  </div>
</body>
</html>`;

  const mailtoUrl = `mailto:${encodeURIComponent(data.ownerEmail)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}`;

  return { subject, text, html, mailtoUrl };
}

function buildCustomerBookingEmailContent(data: OwnerBookingEmailPayload): {
  subject: string;
  text: string;
  html: string;
  mailtoUrl: string;
} {
  const refCode = data.bookingId.slice(-6).toUpperCase();
  const isRental = data.bookingKind === 'rental';
  const isShortStay =
    !isRental &&
    (data.stayType === 'short_stay' ||
      (typeof data.durationDays === 'number' && data.durationDays >= 1 && data.durationDays <= 29));
  const durationText =
    data.durationLabel ||
    (isShortStay && data.durationDays
      ? `${data.durationDays} ${data.durationDays === 1 ? 'Day' : 'Days'}`
      : `${data.durationMonths} month(s)`);
  const totalMoveIn = isShortStay
    ? data.stayTotalINR || data.monthlyRent + data.securityDeposit
    : data.monthlyRent + data.maintenanceMonthly + data.securityDeposit;
  const propertyLabel = isRental ? data.propertyCategory || 'Home / Room' : 'Hostel';
  const ownerTitle = isRental ? 'Room / Home Owner' : 'Hostel Owner';
  const subject = `Booking Confirmed #${refCode} — ${data.hostelName} (${data.city})`;

  const lines = [
    `Hello ${data.studentName},`,
    '',
    `Your ${propertyLabel} booking at ${data.hostelName} (${data.area}, ${data.city}) is confirmed on INZO!`,
    '',
    '=== YOUR BOOKING SUMMARY ===',
    `Booking Reference: #${refCode} (${data.bookingId})`,
    `${propertyLabel}: ${data.hostelName}`,
    data.hostelAddress ? `Address: ${data.hostelAddress}` : '',
    isRental ? `Property Type: ${propertyLabel}` : `Room Occupancy: ${data.roomType}`,
    `${isShortStay ? 'Check-In' : 'Move-In'} Date: ${data.moveInDate}`,
    `${isRental ? 'Lease' : 'Stay'} Duration: ${durationText}`,
    isShortStay && data.nightlyRate
      ? `Nightly Rate: ${formatInrServer(data.nightlyRate)}/night`
      : `Monthly Rent: ${formatInrServer(data.monthlyRent)}/mo`,
    isRental && data.maintenanceMonthly > 0
      ? `Monthly Maintenance: ${formatInrServer(data.maintenanceMonthly)}/mo`
      : '',
    `Security Deposit: ${formatInrServer(data.securityDeposit)}`,
    `${isShortStay ? 'Total Stay Payable' : 'Total Due at Move-In'}: ${formatInrServer(totalMoveIn)}`,
    '',
    `=== UNLOCKED ${ownerTitle.toUpperCase()} CONTACT ===`,
    `${ownerTitle}: ${data.ownerName}`,
    data.ownerPhone ? `Owner Mobile: ${data.ownerPhone}` : '',
    `Owner Email: ${data.ownerEmail}`,
    '',
    `The ${ownerTitle.toLowerCase()} has also been notified of your booking. Reach out anytime to coordinate move-in.`,
    '— INZO All-India Housing',
  ].filter((line, idx, arr) => line !== '' || (idx > 0 && arr[idx - 1] !== ''));

  const text = lines.join('\n');

  const html = `<!doctype html>
<html>
<body style="margin:0;padding:24px;background:#f4f7f6;font-family:Arial,Helvetica,sans-serif;color:#0f172a;">
  <div style="max-width:620px;margin:0 auto;background:#ffffff;border:1px solid #d5e0dd;border-radius:14px;overflow:hidden;">
    <div style="background:#1d4ed8;color:#ffffff;padding:20px 24px;">
      <p style="margin:0;font-size:12px;letter-spacing:0.04em;opacity:0.9;">INZO · BOOKING CONFIRMATION</p>
      <h1 style="margin:6px 0 0;font-size:20px;line-height:1.3;">${escapeHtml(data.hostelName)}</h1>
      <p style="margin:4px 0 0;font-size:13px;opacity:0.9;">Ref #${escapeHtml(refCode)} · ${escapeHtml(data.area)}, ${escapeHtml(data.city)}</p>
    </div>
    <div style="padding:22px 24px;">
      <p style="margin:0 0 16px;font-size:14px;color:#334155;">
        Hello <strong>${escapeHtml(data.studentName)}</strong>, your reservation is confirmed and the ${escapeHtml(ownerTitle.toLowerCase())} has been notified. Keep these details handy for move-in.
      </p>

      <h2 style="margin:0 0 8px;font-size:14px;color:#1d4ed8;">Your Stay Summary</h2>
      <table style="width:100%;border-collapse:collapse;border:1px solid #e2e8f0;border-radius:8px;margin-bottom:18px;">
        ${renderEmailRow('Booking Ref #', `#${refCode}`)}
        ${renderEmailRow('Property', data.hostelName)}
        ${renderEmailRow('Address', data.hostelAddress || `${data.area}, ${data.city}`)}
        ${renderEmailRow(isRental ? 'Property Type' : 'Room Occupancy', isRental ? propertyLabel : data.roomType)}
        ${renderEmailRow(isShortStay ? 'Check-In Date' : 'Move-In Date', data.moveInDate)}
        ${renderEmailRow(isRental ? 'Lease Duration' : 'Stay Duration', durationText)}
        ${isShortStay && data.nightlyRate ? renderEmailRow('Nightly Rate', `${formatInrServer(data.nightlyRate)} / night`) : renderEmailRow('Monthly Rent', `${formatInrServer(data.monthlyRent)} / month`)}
        ${isRental && data.maintenanceMonthly > 0 ? renderEmailRow('Maintenance', `${formatInrServer(data.maintenanceMonthly)} / month`) : ''}
        ${renderEmailRow('Security Deposit', formatInrServer(data.securityDeposit))}
        ${renderEmailRow(isShortStay ? 'Total Stay Payable' : 'Total Due at Move-In', formatInrServer(totalMoveIn))}
      </table>

      <h2 style="margin:0 0 8px;font-size:14px;color:#1d4ed8;">Unlocked ${escapeHtml(ownerTitle)} Contact</h2>
      <table style="width:100%;border-collapse:collapse;border:1px solid #e2e8f0;border-radius:8px;margin-bottom:18px;">
        ${renderEmailRow(ownerTitle, data.ownerName)}
        ${renderEmailRow('Mobile Number', data.ownerPhone)}
        ${renderEmailRow('Email ID', data.ownerEmail)}
      </table>

      <p style="margin:0;font-size:12px;color:#64748b;">
        You can view this reservation, directions, and your notifications anytime inside My Bookings on INZO.
      </p>
    </div>
  </div>
</body>
</html>`;

  const mailtoUrl = data.studentEmail
    ? `mailto:${encodeURIComponent(data.studentEmail)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}`
    : '';

  return { subject, text, html, mailtoUrl };
}

function checkOwnerEmailRateLimit(uid: string): boolean {
  const now = Date.now();
  const timestamps = (ownerEmailSendWindows.get(uid) ?? []).filter(
    (ts) => now - ts < OWNER_EMAIL_RATE_WINDOW_MS
  );
  if (timestamps.length >= OWNER_EMAIL_RATE_MAX) {
    ownerEmailSendWindows.set(uid, timestamps);
    return false;
  }
  timestamps.push(now);
  ownerEmailSendWindows.set(uid, timestamps);
  return true;
}

async function dispatchSingleBookingEmail(
  provider: EmailProviderConfig,
  params: {
    to: string;
    toName: string;
    replyTo?: string;
    replyToName?: string;
    subject: string;
    text: string;
    html: string;
    meta: OwnerBookingEmailPayload;
  }
): Promise<void> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  const safeSubject = stripControlChars(params.subject).slice(0, 200);
  const safeTo = stripControlChars(params.to).slice(0, 160);
  const safeToName = stripControlChars(params.toName).slice(0, 80);
  const safeReplyTo = params.replyTo ? stripControlChars(params.replyTo).slice(0, 160) : undefined;
  const safeReplyToName = params.replyToName ? stripControlChars(params.replyToName).slice(0, 80) : undefined;
  const safeFromAddress = stripControlChars(provider.fromAddress).slice(0, 200);
  const parsedFrom = parseFromHeader(safeFromAddress);

  params = {
    ...params,
    subject: safeSubject,
    to: safeTo,
    toName: safeToName,
    replyTo: safeReplyTo,
    replyToName: safeReplyToName,
  };
  provider = {
    ...provider,
    fromAddress: safeFromAddress,
  };

  try {
    if (provider.id === 'resend') {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${provider.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: provider.fromAddress,
          to: [params.to],
          reply_to: params.replyTo || undefined,
          subject: params.subject,
          text: params.text,
          html: params.html,
        }),
        signal: controller.signal,
      });
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { message?: string };
        throw new Error(errData.message || `Resend returned HTTP ${res.status}`);
      }
      return;
    }

    if (provider.id === 'brevo') {
      const res = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'api-key': provider.apiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          sender: parsedFrom,
          to: [{ email: params.to, name: params.toName }],
          replyTo: params.replyTo
            ? { email: params.replyTo, name: params.replyToName || params.replyTo }
            : undefined,
          subject: params.subject,
          textContent: params.text,
          htmlContent: params.html,
        }),
        signal: controller.signal,
      });
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { message?: string };
        throw new Error(errData.message || `Brevo returned HTTP ${res.status}`);
      }
      return;
    }

    if (provider.id === 'sendgrid') {
      const res = await fetch('https://api.sendgrid.com/v3/mail/send', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${provider.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          personalizations: [{ to: [{ email: params.to, name: params.toName }] }],
          from: parsedFrom,
          reply_to: params.replyTo
            ? { email: params.replyTo, name: params.replyToName || params.replyTo }
            : undefined,
          subject: params.subject,
          content: [
            { type: 'text/plain', value: params.text },
            { type: 'text/html', value: params.html },
          ],
        }),
        signal: controller.signal,
      });
      if (!res.ok) {
        throw new Error(`SendGrid returned HTTP ${res.status}`);
      }
      return;
    }

    if (provider.id === 'custom') {
      const parsedUrl = validateCustomOtpUrl((process.env.EMAIL_API_URL || '').trim());
      const res = await fetch(parsedUrl.toString(), {
        method: 'POST',
        redirect: 'error',
        headers: {
          Authorization: `Bearer ${provider.apiKey}`,
          'X-API-Key': provider.apiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          to: params.to,
          from: provider.fromAddress,
          replyTo: params.replyTo || undefined,
          subject: params.subject,
          text: params.text,
          html: params.html,
          booking: params.meta,
        }),
        signal: controller.signal,
      });
      if (!res.ok) {
        throw new Error(`Custom email relay returned HTTP ${res.status}`);
      }
      return;
    }

    throw new Error('No email provider configured.');
  } finally {
    clearTimeout(timeout);
  }
}

const COMPRESSIBLE_MIME_RE =
  /^(text\/|application\/(javascript|json|xml|wasm)|image\/svg\+xml)/i;

function createGzipMiddleware() {
  return (req: Request, res: Response, next: NextFunction) => {
    const acceptEncoding = String(req.headers['accept-encoding'] || '');
    if (
      !acceptEncoding.includes('gzip') ||
      req.method === 'HEAD' ||
      req.path.startsWith('/uploads/')
    ) {
      next();
      return;
    }

    const origWriteHead = res.writeHead.bind(res);
    const origWrite = res.write.bind(res);
    const origEnd = res.end.bind(res);

    let pendingHead: { statusCode: number; statusMessage?: string } | null = null;
    let chunks: Buffer[] | null = null;
    let decided = false;
    let shouldCompress = false;

    const restoreResponseMethods = () => {
      res.writeHead = origWriteHead;
      res.write = origWrite;
      res.end = origEnd;
    };

    const flushPendingHead = () => {
      res.writeHead = origWriteHead;
      if (!pendingHead) return;
      const head = pendingHead;
      pendingHead = null;
      if (head.statusMessage) {
        origWriteHead(head.statusCode, head.statusMessage);
      } else {
        origWriteHead(head.statusCode);
      }
    };

    const decide = () => {
      if (decided) return;
      decided = true;
      const contentType = String(res.getHeader('Content-Type') || '');
      const hasEncoding = Boolean(res.getHeader('Content-Encoding'));
      const isPartial = res.statusCode === 206 || Boolean(res.getHeader('Content-Range'));
      shouldCompress =
        !hasEncoding && !isPartial && COMPRESSIBLE_MIME_RE.test(contentType);
      if (shouldCompress) {
        chunks = [];
        res.removeHeader('Content-Length');
      } else {
        restoreResponseMethods();
        flushPendingHead();
      }
    };

    res.writeHead = function (
      statusCode: number,
      statusMessageOrHeaders?: unknown,
      maybeHeaders?: unknown
    ): Response {
      const statusMessage =
        typeof statusMessageOrHeaders === 'string' ? statusMessageOrHeaders : undefined;
      const headers =
        typeof statusMessageOrHeaders === 'string' ? maybeHeaders : statusMessageOrHeaders;
      if (headers && typeof headers === 'object') {
        for (const [k, v] of Object.entries(headers as Record<string, unknown>)) {
          if (v !== undefined) {
            res.setHeader(k, v as string | string[]);
          }
        }
      }
      pendingHead = { statusCode, statusMessage };
      res.statusCode = statusCode;
      return res;
    };

    res.write = function (
      chunk: unknown,
      encodingOrCb?: BufferEncoding | ((error?: Error | null) => void),
      cb?: (error?: Error | null) => void
    ): boolean {
      decide();
      if (!shouldCompress || !chunks) {
        return origWrite(chunk as never, encodingOrCb as never, cb as never);
      }
      if (chunk != null) {
        const enc = typeof encodingOrCb === 'string' ? encodingOrCb : 'utf8';
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), enc));
      }
      const callback = typeof encodingOrCb === 'function' ? encodingOrCb : cb;
      if (callback) callback();
      return true;
    };

    res.end = function (
      chunk?: unknown,
      encodingOrCb?: BufferEncoding | (() => void),
      cb?: () => void
    ): Response {
      decide();
      if (!shouldCompress || !chunks) {
        return origEnd(chunk as never, encodingOrCb as never, cb as never);
      }
      if (chunk != null && typeof chunk !== 'function') {
        const enc = typeof encodingOrCb === 'string' ? encodingOrCb : 'utf8';
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), enc));
      }
      const body = Buffer.concat(chunks);
      const callback =
        typeof chunk === 'function'
          ? chunk
          : typeof encodingOrCb === 'function'
          ? encodingOrCb
          : cb;

      restoreResponseMethods();

      if (body.length < 1024 || res.headersSent) {
        res.setHeader('Content-Length', String(body.length));
        flushPendingHead();
        return origEnd(body, callback as never);
      }

      zlib.gzip(body, { level: 5 }, (err, compressed) => {
        if (err) {
          res.setHeader('Content-Length', String(body.length));
          flushPendingHead();
          origEnd(body, callback as never);
          return;
        }
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Vary', 'Accept-Encoding');
        res.setHeader('Content-Length', String(compressed.length));
        flushPendingHead();
        origEnd(compressed, callback as never);
      });
      return res;
    };

    next();
  };
}

async function startServer() {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  fs.mkdirSync(KYC_UPLOAD_DIR, { recursive: true });

  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  // Global security headers (keeps AI Studio iframe preview & Google Sign-In popup functional)
  app.use((req: Request, res: Response, next: NextFunction) => {
    const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(self)');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    res.setHeader(
      'Content-Security-Policy',
      "object-src 'none'; base-uri 'self'; form-action 'self'"
    );
    if (isHttps) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });

  // Prevent caching of sensitive API responses on browsers or shared proxies
  app.use('/api', (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store, private');
    res.setHeader('Pragma', 'no-cache');
    next();
  });

  // Block raw path traversal sequences and direct access to server/config/data files
  const RAW_TRAVERSAL_RE = /(?:^|\/|\\)\.\.(?:\/|\\|$)|%2e%2e/i;
  const BLOCKED_ROOT_PATHS = new Set([
    '/server.ts',
    '/waauthstore.ts',
    '/firestore.rules',
    '/draft_firestore.rules',
    '/firebase-blueprint.json',
    '/package.json',
    '/package-lock.json',
    '/bun.lock',
    '/bun.lockb',
    '/tsconfig.json',
    '/eslint.config.js',
    '/vite.config.ts',
    '/security_spec.md',
    '/metadata.json',
  ]);
  app.use((req: Request, res: Response, next: NextFunction) => {
    const rawUrl = (req.originalUrl || req.url || '').split('?')[0];
    if (RAW_TRAVERSAL_RE.test(rawUrl)) {
      logSecurityEvent('path_traversal_blocked', {
        method: req.method,
        route: rawUrl,
        status: 404,
        ip: req.ip || req.socket.remoteAddress,
      });
      res.status(404).end();
      return;
    }
    const lowerPath = req.path.toLowerCase();
    if (
      BLOCKED_ROOT_PATHS.has(lowerPath) ||
      lowerPath.startsWith('/data/') ||
      lowerPath === '/data' ||
      lowerPath.startsWith('/src/db/') ||
      lowerPath === '/src/db' ||
      lowerPath.startsWith('/src/middleware/') ||
      lowerPath === '/src/middleware' ||
      lowerPath === '/src/lib/firebase-admin.ts' ||
      lowerPath.startsWith('/.env') ||
      lowerPath.startsWith('/.git') ||
      lowerPath.startsWith('/.aistudio') ||
      lowerPath.includes('.wa-hmac.secret')
    ) {
      logSecurityEvent('sensitive_file_probe_blocked', {
        method: req.method,
        route: lowerPath,
        status: 404,
        ip: req.ip || req.socket.remoteAddress,
      });
      res.status(404).end();
      return;
    }
    next();
  });

  // Global API burst rate limiting (per IP, sliding window)
  const apiRateLimiter = createSlidingWindowLimiter({
    maxRequests: 180,
    windowMs: 60_000,
    maxKeys: 5000,
  });
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    const check = apiRateLimiter.check(clientIp);
    if (!check.allowed) {
      logSecurityEvent('api_rate_limit_triggered', {
        method: req.method,
        route: req.path,
        status: 429,
        ip: clientIp,
      });
      res.setHeader('Retry-After', String(check.retryAfterSec));
      res.status(429).json({
        error: 'Too many requests in a short period. Please slow down and try again.',
      });
      return;
    }
    next();
  });

  // Same-origin CSRF defense for cookie-authenticated mutating API calls
  const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    if (!MUTATING_METHODS.has(req.method.toUpperCase())) {
      next();
      return;
    }
    const authHeader = req.headers.authorization || '';
    const hasWaBearerToken = authHeader.startsWith('Bearer wa.');
    const hasSessionCookie = Boolean(readCookieValue(req, WA_COOKIE_NAME));
    if (hasSessionCookie && !hasWaBearerToken) {
      const sameOrigin = isSameOriginRequest(
        req.headers.origin,
        req.headers.referer,
        req.headers.host,
        req.headers['x-forwarded-host']
      );
      if (!sameOrigin) {
        logSecurityEvent('csrf_origin_rejected', {
          method: req.method,
          route: req.path,
          status: 403,
          ip: req.ip || req.socket.remoteAddress,
        });
        res.status(403).json({ error: 'Cross-origin request rejected.' });
        return;
      }
    }
    next();
  });

  app.use(createGzipMiddleware());

  const otpJsonParser = express.json({ limit: '16kb' });

  async function resolveAnyAuthUser(
    req: Request
  ): Promise<{ uid: string; email: string; phone: string; displayName: string; provider: 'google' | 'whatsapp' } | null> {
    const waToken = extractWaTokenFromRequest(req);
    if (waToken) {
      const waSession = verifyWhatsAppSessionToken(waToken);
      if (waSession) {
        return {
          uid: waSession.uid,
          email: '',
          phone: waSession.phone,
          displayName: waSession.displayName,
          provider: 'whatsapp',
        };
      }
    }

    const authHeader = req.headers.authorization || '';
    if (authHeader.startsWith('Bearer ') && !authHeader.startsWith('Bearer wa.')) {
      try {
        const fbUser = await verifyFirebaseIdToken(authHeader.slice(7).trim());
        return {
          uid: fbUser.uid,
          email: fbUser.email,
          phone: '',
          displayName: '',
          provider: 'google',
        };
      } catch {
        return null;
      }
    }
    return null;
  }

  async function requireAnyAuthUser(
    req: Request,
    res: Response
  ): Promise<{ uid: string; email: string; phone: string; displayName: string; provider: 'google' | 'whatsapp' } | null> {
    const resolved = await resolveAnyAuthUser(req);
    if (!resolved) {
      res.status(401).json({ error: 'Please sign in with WhatsApp OTP before continuing.' });
      return null;
    }
    return resolved;
  }

  // Mount WhatsApp-authenticated account/booking/owner routes & public WA catalog
  app.use('/api', createWaRouter());

  // Public Indian regulatory compliance metadata (non-sensitive)
  app.get('/api/compliance/info', (_req: Request, res: Response) => {
    res.json({
      policyVersion: INDIA_COMPLIANCE_VERSION,
      lastUpdated: INDIA_COMPLIANCE_LAST_UPDATED,
      grievanceOfficer: INDIA_GRIEVANCE_OFFICER,
      helplines: INDIA_EMERGENCY_HELPLINES,
      noRawAadhaarStored: true,
      noCardOrUpiPinStored: true,
    });
  });

  // Non-sensitive OTP gateway readiness check (never returns any API key or secret)
  app.get('/api/otp/config', (_req: Request, res: Response) => {
    const provider = resolveOtpProviderConfig();
    res.json({
      configured: provider.configured,
      provider: provider.id,
      providerLabel: provider.label,
      channel: provider.channel,
    });
  });

  // Check active login / OTP session (supports WhatsApp mobile-only login OR Google + OTP session)
  app.get('/api/otp/session', async (req: Request, res: Response) => {
    const authUser = await resolveAnyAuthUser(req);
    if (!authUser) {
      res.json({ authenticated: false, verified: false });
      return;
    }

    if (authUser.provider === 'whatsapp') {
      const existingWaToken = extractWaTokenFromRequest(req);
      const existingWaSession = existingWaToken ? verifyWhatsAppSessionToken(existingWaToken) : null;
      const { token } = existingWaSession
        ? signWhatsAppSessionToken(authUser.phone, authUser.displayName, existingWaSession.exp)
        : signWhatsAppSessionToken(authUser.phone, authUser.displayName);
      res.json({
        authenticated: true,
        verified: true,
        provider: 'whatsapp',
        uid: authUser.uid,
        phone: authUser.phone,
        displayName: authUser.displayName,
        sessionToken: token,
      });
      return;
    }

    const existing = verifiedOtpSessions.get(authUser.uid);
    if (!existing || existing.expiresAt <= Date.now()) {
      verifiedOtpSessions.delete(authUser.uid);
      res.json({ authenticated: true, verified: false, provider: 'google' });
      return;
    }
    res.json({
      authenticated: true,
      verified: true,
      provider: 'google',
      phone: existing.phone,
      verifiedAt: existing.verifiedAt,
    });
  });

  // Send 6-digit login WhatsApp OTP directly by mobile number (no Google sign-in required)
  app.post('/api/otp/send', otpJsonParser, async (req: Request, res: Response) => {
    const provider = resolveOtpProviderConfig();
    if (!provider.configured) {
      res.status(503).json({
        code: 'OTP_NOT_CONFIGURED',
        error:
          'WhatsApp OTP API is not configured yet. Add WHATSAPP_ACCESS_TOKEN & WHATSAPP_PHONE_NUMBER_ID (or Twilio WhatsApp / WHATSAPP_OTP_API_URL) in Settings → Secrets.',
      });
      return;
    }

    const rawPhone = typeof req.body?.phone === 'string' ? req.body.phone : '';
    const normalized = normalizePhoneNumber(rawPhone);
    if (!normalized) {
      res.status(400).json({
        error: 'Please enter a valid 10-digit Indian mobile number (or E.164 format like +919876543210).',
      });
      return;
    }

    const callerAuth = await resolveAnyAuthUser(req);
    const ownerKey = callerAuth?.provider === 'google' ? callerAuth.uid : waUidFromPhone(normalized.e164);
    const clientIp = req.ip || 'unknown';

    const ipAttemptCheck = otpSendIpAttemptLimiter.check(`otp_attempt:${clientIp}`);
    if (!ipAttemptCheck.allowed) {
      res.setHeader('Retry-After', String(ipAttemptCheck.retryAfterSec));
      res.status(429).json({
        error: `Too many OTP requests from this network. Try again in ${ipAttemptCheck.retryAfterSec}s.`,
        retryAfterSec: ipAttemptCheck.retryAfterSec,
      });
      return;
    }

    const ipLimit = checkOtpSendRateLimit(`ip:${clientIp}`);
    if (!ipLimit.allowed) {
      res.status(429).json({
        error: `Please wait ${ipLimit.retryAfterSec}s before requesting another WhatsApp OTP.`,
        retryAfterSec: ipLimit.retryAfterSec,
      });
      return;
    }

    const phoneLimit = checkOtpSendRateLimit(`p:${normalized.e164}`);
    if (!phoneLimit.allowed) {
      res.status(429).json({
        error: `Too many OTP requests for this WhatsApp number. Try again in ${phoneLimit.retryAfterSec}s.`,
        retryAfterSec: phoneLimit.retryAfterSec,
      });
      return;
    }

    pruneExpiredOtpChallenges();

    const otpCode = String(crypto.randomInt(100000, 1000000));
    const challengeId = crypto.randomUUID();

    try {
      const dispatchResult = await dispatchOtpMessage(provider, normalized, otpCode);
      recordOtpSend(`ip:${clientIp}`);
      recordOtpSend(`p:${normalized.e164}`);

      // Replace any previous pending challenge for this phone/owner
      for (const [existingId, rec] of otpChallenges.entries()) {
        if (rec.uid === ownerKey || rec.phone === normalized.e164) {
          otpChallenges.delete(existingId);
        }
      }

      otpChallenges.set(challengeId, {
        id: challengeId,
        uid: ownerKey,
        phone: normalized.e164,
        codeHash: dispatchResult.usesTwilioVerify
          ? ''
          : hashOtpCode(ownerKey, normalized.e164, challengeId, otpCode),
        expiresAt: Date.now() + OTP_TTL_MS,
        attempts: 0,
        usesTwilioVerify: dispatchResult.usesTwilioVerify,
      });

      res.status(200).json({
        challengeId,
        maskedPhone: maskPhoneNumber(normalized.e164),
        expiresInSeconds: Math.floor(OTP_TTL_MS / 1000),
        resendAfterSeconds: Math.floor(OTP_COOLDOWN_MS / 1000),
        providerLabel: provider.label,
        channel: provider.channel,
      });
    } catch (error) {
      const rawDetail = error instanceof Error ? error.message : 'WhatsApp OTP gateway error';
      const secretsToRedact = [
        process.env.WHATSAPP_ACCESS_TOKEN,
        process.env.WHATSAPP_OTP_API_KEY,
        process.env.OTP_API_KEY,
        process.env.TWILIO_AUTH_TOKEN,
        process.env.MSG91_AUTH_KEY,
      ]
        .map((s) => (s || '').trim())
        .filter(Boolean);
      let safeDetail = rawDetail;
      for (const sec of secretsToRedact) {
        safeDetail = safeDetail.split(sec).join('[REDACTED]');
      }
      console.error(`WhatsApp OTP send failed (${provider.id}):`, safeDetail);
      res.status(502).json({
        error: `Could not send WhatsApp OTP via ${provider.label}. Verify your WhatsApp API credentials in Settings → Secrets.`,
      });
    }
  });

  // Verify 6-digit WhatsApp OTP & issue signed mobile login session
  app.post('/api/otp/verify', otpJsonParser, async (req: Request, res: Response) => {
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    const verifyIpCheck = otpVerifyIpLimiter.check(`otp_verify:${clientIp}`);
    if (!verifyIpCheck.allowed) {
      res.setHeader('Retry-After', String(verifyIpCheck.retryAfterSec));
      res.status(429).json({
        error: `Too many OTP verification attempts. Please wait ${verifyIpCheck.retryAfterSec}s and try again.`,
      });
      return;
    }

    const challengeId = typeof req.body?.challengeId === 'string' ? req.body.challengeId.trim() : '';
    const otp = typeof req.body?.otp === 'string' ? req.body.otp.trim() : '';

    if (!UUID_RE.test(challengeId) || !/^\d{6}$/.test(otp)) {
      res.status(400).json({ error: 'Please enter the valid 6-digit numeric WhatsApp OTP.' });
      return;
    }

    const challenge = otpChallenges.get(challengeId);
    if (!challenge) {
      res.status(400).json({ error: 'OTP session not found or already used. Please request a new OTP.' });
      return;
    }

    const callerAuth = await resolveAnyAuthUser(req);
    const expectedOwnerKey =
      callerAuth?.provider === 'google' ? callerAuth.uid : waUidFromPhone(challenge.phone);
    if (challenge.uid !== expectedOwnerKey && challenge.uid !== waUidFromPhone(challenge.phone)) {
      res.status(400).json({ error: 'OTP session does not match this request. Please request a new OTP.' });
      return;
    }

    if (challenge.expiresAt <= Date.now()) {
      otpChallenges.delete(challengeId);
      res.status(410).json({ error: 'This WhatsApp OTP has expired. Please request a fresh 6-digit code.' });
      return;
    }

    if (challenge.attempts >= OTP_MAX_ATTEMPTS) {
      otpChallenges.delete(challengeId);
      res.status(429).json({ error: 'Too many incorrect OTP attempts. Please request a new OTP.' });
      return;
    }

    challenge.attempts += 1;

    let matched = false;
    if (challenge.usesTwilioVerify) {
      try {
        matched = await verifyTwilioCode(challenge.phone, otp);
      } catch {
        matched = false;
      }
    } else {
      const candidateHash = hashOtpCode(challenge.uid, challenge.phone, challenge.id, otp);
      const expectedBuf = Buffer.from(challenge.codeHash, 'hex');
      const actualBuf = Buffer.from(candidateHash, 'hex');
      matched =
        expectedBuf.length === actualBuf.length &&
        crypto.timingSafeEqual(expectedBuf, actualBuf);
    }

    if (!matched) {
      const remaining = Math.max(0, OTP_MAX_ATTEMPTS - challenge.attempts);
      if (remaining === 0) {
        otpChallenges.delete(challengeId);
      }
      res.status(400).json({
        error:
          remaining > 0
            ? `Incorrect OTP. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`
            : 'Too many incorrect attempts. Please request a new OTP.',
      });
      return;
    }

    // Single-use OTP: invalidate immediately on success
    otpChallenges.delete(challengeId);

    const now = Date.now();
    if (callerAuth?.provider === 'google') {
      verifiedOtpSessions.set(callerAuth.uid, {
        phone: challenge.phone,
        verifiedAt: now,
        expiresAt: now + OTP_SESSION_TTL_MS,
      });
      res.json({
        verified: true,
        authenticated: true,
        provider: 'google',
        phone: challenge.phone,
        verifiedAt: now,
      });
      return;
    }

    const nowDt = new Date();
    const loginDate = `${nowDt.getFullYear()}-${String(nowDt.getMonth() + 1).padStart(2, '0')}-${String(nowDt.getDate()).padStart(2, '0')}`;
    const loginTime = `${String(nowDt.getHours()).padStart(2, '0')}:${String(nowDt.getMinutes()).padStart(2, '0')}`;
    const waUser = recordWaLoginSuccess(challenge.phone, loginDate, loginTime);
    const { token } = signWhatsAppSessionToken(waUser.phone, waUser.displayName);
    setWaSessionCookie(req, res, token);

    res.json({
      verified: true,
      authenticated: true,
      provider: 'whatsapp',
      uid: waUser.uid,
      phone: waUser.phone,
      displayName: waUser.displayName,
      sessionToken: token,
      verifiedAt: now,
    });
  });

  // Clear server-side OTP / WhatsApp login session on sign-out
  app.post('/api/otp/logout', async (req: Request, res: Response) => {
    clearWaSessionCookie(req, res);
    const authUser = await resolveAnyAuthUser(req);
    if (authUser?.provider === 'google') {
      verifiedOtpSessions.delete(authUser.uid);
    }
    res.json({ cleared: true });
  });

  // Post-booking email notifications: send details to Hostel Owner / Room Owner AND Customer
  const bookingNotifyJsonParser = express.json({ limit: '24kb' });
  const handleBookingEmailNotifications = async (req: Request, res: Response) => {
    const verifiedUser = await requireAnyAuthUser(req, res);
    if (!verifiedUser) return;

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;
    const bookingId = clampServerStr(body.bookingId, 128);
    const bookingKind: 'hostel' | 'rental' =
      body.bookingKind === 'rental' ? 'rental' : 'hostel';
    const ownerEmail = clampServerStr(body.ownerEmail, 160);
    const hostelName = clampServerStr(body.hostelName, 140);
    const studentName = clampServerStr(body.studentName, 80);
    const studentPhone = clampServerStr(body.studentPhone, 24);
    const forceResend = body.forceResend === true;

    if (!SAFE_BOOKING_ID_RE.test(bookingId)) {
      res.status(400).json({ error: 'Invalid booking reference.' });
      return;
    }
    if (!SAFE_EMAIL_RE.test(ownerEmail)) {
      res.status(400).json({ error: 'Valid owner email ID is required.' });
      return;
    }
    if (hostelName.length < 2 || studentName.length < 2 || studentPhone.length < 7) {
      res.status(400).json({ error: 'Incomplete customer or booking details.' });
      return;
    }
    if (
      containsPotentialAadhaarNumber(clampServerStr(body.roommateNote, 240)) ||
      containsPotentialAadhaarNumber(clampServerStr(body.studentIdCode, 64))
    ) {
      res.status(400).json({
        error: 'For safety under the Aadhaar Act, please remove any 12-digit Aadhaar number from booking notes.',
      });
      return;
    }

    const customerEmailCandidate =
      verifiedUser.email || clampServerStr(body.studentEmail, 160);
    const customerEmail = SAFE_EMAIL_RE.test(customerEmailCandidate)
      ? customerEmailCandidate
      : '';

    const payload: OwnerBookingEmailPayload = {
      bookingId,
      bookingKind,
      propertyCategory:
        clampServerStr(body.propertyCategory, 60) ||
        (bookingKind === 'rental' ? 'Home / Room' : 'Hostel'),
      ownerEmail,
      ownerName:
        clampServerStr(body.ownerName, 80) ||
        (bookingKind === 'rental' ? 'Room / Home Owner' : 'Hostel Owner'),
      ownerPhone: clampServerStr(body.ownerPhone, 24),
      businessName: clampServerStr(body.businessName, 120) || hostelName,
      hostelName,
      hostelAddress: clampServerStr(body.hostelAddress, 200),
      city: clampServerStr(body.city, 60),
      area: clampServerStr(body.area, 80),
      roomType: clampServerStr(body.roomType, 40) || 'Standard Room',
      monthlyRent: Math.min(250000, Math.max(0, Number(body.monthlyRent) || 0)),
      maintenanceMonthly: Math.min(
        50000,
        Math.max(0, Number(body.maintenanceMonthly) || 0)
      ),
      securityDeposit: Math.min(500000, Math.max(0, Number(body.securityDeposit) || 0)),
      durationMonths: Math.min(36, Math.max(1, Number(body.durationMonths) || 6)),
      stayType:
        body.stayType === 'short_stay' || body.stayType === 'monthly'
          ? body.stayType
          : undefined,
      durationDays:
        body.stayType === 'short_stay' && Number.isFinite(Number(body.durationDays))
          ? Math.min(29, Math.max(1, Math.round(Number(body.durationDays))))
          : undefined,
      durationLabel: clampServerStr(body.durationLabel, 40) || undefined,
      nightlyRate:
        body.stayType === 'short_stay' && Number.isFinite(Number(body.nightlyRate))
          ? Math.min(50000, Math.max(100, Math.round(Number(body.nightlyRate))))
          : undefined,
      stayTotalINR:
        Number.isFinite(Number(body.stayTotalINR)) && Number(body.stayTotalINR) >= 100
          ? Math.min(500000, Math.round(Number(body.stayTotalINR)))
          : undefined,
      occupantsCount: Math.min(8, Math.max(1, Number(body.occupantsCount) || 1)),
      moveInDate: clampServerStr(body.moveInDate, 32),
      roommateNote: clampServerStr(body.roommateNote, 240),
      studentName,
      studentEmail: customerEmail,
      studentPhone,
      studentCollege: clampServerStr(body.studentCollege, 120),
      studentCourseYear: clampServerStr(body.studentCourseYear, 80),
      studentGender: clampServerStr(body.studentGender, 30),
      studentCity: clampServerStr(body.studentCity, 60),
      studentUniversityEmail: clampServerStr(body.studentUniversityEmail, 160),
      studentIdCode: clampServerStr(body.studentIdCode, 64),
      studentEmergencyContact: clampServerStr(body.studentEmergencyContact, 120),
    };

    const ownerEmailContent = buildOwnerBookingEmailContent(payload);
    const customerEmailContent = buildCustomerBookingEmailContent(payload);
    const provider = resolveEmailProviderConfig();

    if (!provider.configured) {
      res.status(200).json({
        sent: false,
        configured: false,
        ownerEmail: payload.ownerEmail,
        providerLabel: provider.label,
        mailtoUrl: ownerEmailContent.mailtoUrl,
        message:
          'In-app alerts delivered. Add EMAIL_API_KEY (Resend, Brevo, or SendGrid) in Secrets for automatic emails, or use the Email App button.',
        customerEmail: payload.studentEmail || undefined,
        customerEmailSent: false,
        customerMailtoUrl: customerEmailContent.mailtoUrl || undefined,
        customerMessage: payload.studentEmail
          ? `Confirmation saved in your Notifications & Bookings (${payload.studentEmail}).`
          : 'Confirmation saved in your Notifications & Bookings.',
      });
      return;
    }

    const dedupeKey = `${verifiedUser.uid}:${bookingId}`;
    const lastSentAt = sentOwnerEmailBookings.get(dedupeKey);
    if (lastSentAt !== undefined && (!forceResend || Date.now() - lastSentAt < FORCE_RESEND_COOLDOWN_MS)) {
      res.status(200).json({
        sent: true,
        configured: true,
        ownerEmail: payload.ownerEmail,
        providerLabel: provider.label,
        mailtoUrl: ownerEmailContent.mailtoUrl,
        message: `Booking details already emailed to ${payload.ownerEmail}.`,
        customerEmail: payload.studentEmail || undefined,
        customerEmailSent: Boolean(payload.studentEmail),
        customerMailtoUrl: customerEmailContent.mailtoUrl || undefined,
        customerMessage: payload.studentEmail
          ? `Confirmation email already delivered to ${payload.studentEmail}.`
          : undefined,
      });
      return;
    }

    const emailIp = req.ip || req.socket.remoteAddress || 'unknown';
    const ipEmailCheck = bookingEmailIpLimiter.check(`email_ip:${emailIp}`);
    const targetEmailCheck = bookingEmailTargetLimiter.check(
      `email_to:${payload.ownerEmail.toLowerCase()}`
    );
    if (!checkOwnerEmailRateLimit(verifiedUser.uid) || !ipEmailCheck.allowed || !targetEmailCheck.allowed) {
      res.status(429).json({
        error:
          'Too many booking email notifications sent recently. Please try again in a few minutes.',
      });
      return;
    }

    let ownerSent = false;
    let ownerError = '';
    try {
      await dispatchSingleBookingEmail(provider, {
        to: payload.ownerEmail,
        toName: payload.ownerName,
        replyTo: payload.studentEmail || undefined,
        replyToName: payload.studentName,
        subject: ownerEmailContent.subject,
        text: ownerEmailContent.text,
        html: ownerEmailContent.html,
        meta: payload,
      });
      ownerSent = true;
    } catch (error) {
      const rawDetail = error instanceof Error ? error.message : 'Email provider error';
      const safeDetail = provider.apiKey
        ? rawDetail.split(provider.apiKey).join('[REDACTED]')
        : rawDetail;
      console.error(`Owner booking email dispatch failed (${provider.id}):`, safeDetail);
      ownerError = `Could not auto-send owner email via ${provider.label}. Check EMAIL_API_KEY and EMAIL_FROM in Secrets, or use the Email App button.`;
    }

    let customerSent = false;
    let customerMessage = '';
    if (payload.studentEmail) {
      try {
        await dispatchSingleBookingEmail(provider, {
          to: payload.studentEmail,
          toName: payload.studentName,
          replyTo: payload.ownerEmail,
          replyToName: payload.ownerName,
          subject: customerEmailContent.subject,
          text: customerEmailContent.text,
          html: customerEmailContent.html,
          meta: payload,
        });
        customerSent = true;
        customerMessage = `Confirmation email sent to ${payload.studentEmail}.`;
      } catch (error) {
        const rawDetail = error instanceof Error ? error.message : 'Email provider error';
        const safeDetail = provider.apiKey
          ? rawDetail.split(provider.apiKey).join('[REDACTED]')
          : rawDetail;
        console.error(`Customer booking email dispatch failed (${provider.id}):`, safeDetail);
        customerMessage = `Could not auto-send confirmation email to ${payload.studentEmail}; your in-app alert is ready.`;
      }
    }

    if (ownerSent) {
      recordSentOwnerEmailBooking(dedupeKey);
    }

    res.status(ownerSent || customerSent ? 200 : 502).json({
      sent: ownerSent,
      configured: true,
      ownerEmail: payload.ownerEmail,
      providerLabel: provider.label,
      mailtoUrl: ownerEmailContent.mailtoUrl,
      message: ownerSent
        ? `Complete booking details emailed to ${payload.ownerEmail}.`
        : undefined,
      error: ownerSent ? undefined : ownerError,
      customerEmail: payload.studentEmail || undefined,
      customerEmailSent: customerSent,
      customerMailtoUrl: customerEmailContent.mailtoUrl || undefined,
      customerMessage: customerMessage || undefined,
    });
  };

  app.post('/api/bookings/notify-owner', bookingNotifyJsonParser, handleBookingEmailNotifications);
  app.post('/api/bookings/notify-all', bookingNotifyJsonParser, handleBookingEmailNotifications);

  // Authenticated photo & video upload endpoint for hostel owners
  // Auth & rate-limit BEFORE express.raw so unauthenticated callers cannot buffer 36 MB payloads
  app.post(
    '/api/media/upload',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const verifiedUser = await resolveAnyAuthUser(req);
        if (!verifiedUser) {
          res.status(401).json({ error: 'Please sign in before uploading hostel media.' });
          return;
        }
        if (!checkUploadRateLimit(verifiedUser.uid)) {
          res.status(429).json({
            error: 'Too many uploads in a short period. Please wait a few minutes and try again.',
          });
          return;
        }
        next();
      } catch {
        res.status(401).json({ error: 'Please sign in before uploading hostel media.' });
      }
    },
    express.raw({
      type: [
        'image/jpeg',
        'image/png',
        'image/webp',
        'video/mp4',
        'video/webm',
        'video/quicktime',
      ],
      limit: '36mb',
    }),
    async (req: Request, res: Response) => {
      try {

        if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
          res.status(400).json({
            error: 'Unsupported or empty file. Upload JPG, PNG, WebP photos or MP4, WebM, MOV videos.',
          });
          return;
        }

        const detected = detectMediaByMagicBytes(req.body);
        if (!detected) {
          res.status(415).json({
            error: 'Invalid file format. Only JPG, PNG, WebP images and MP4, WebM, MOV videos are allowed.',
          });
          return;
        }

        if (req.body.length > detected.maxBytes) {
          const maxMb = Math.round(detected.maxBytes / (1024 * 1024));
          res.status(413).json({
            error:
              detected.kind === 'photo'
                ? `Photos must be ${maxMb} MB or smaller.`
                : `Walkthrough videos must be ${maxMb} MB or smaller.`,
          });
          return;
        }

        const filename = `${crypto.randomUUID()}.${detected.ext}`;
        const destPath = path.resolve(UPLOAD_DIR, filename);
        if (!destPath.startsWith(UPLOAD_DIR + path.sep)) {
          res.status(400).json({ error: 'Invalid upload destination.' });
          return;
        }

        await fs.promises.writeFile(destPath, req.body);

        res.status(201).json({
          url: `/uploads/hostel-media/${filename}`,
          kind: detected.kind,
          mimeType: detected.mimeType,
          sizeBytes: req.body.length,
        });
      } catch (error) {
        console.error('Media upload failed:', error);
        res.status(500).json({ error: 'Unable to save media file right now.' });
      }
    }
  );

  // Convert body-parser size errors on /api/media/upload into clean JSON
  app.use(
    '/api/media/upload',
    (err: { status?: number; type?: string }, _req: Request, res: Response, next: NextFunction) => {
      if (err && (err.type === 'entity.too.large' || err.status === 413)) {
        res.status(413).json({
          error: 'File is too large. Photos can be up to 8 MB and videos up to 35 MB.',
        });
        return;
      }
      next(err);
    }
  );

  // =========================================================================
  // PROTECTED PARTNER AADHAAR KYC UPLOAD & VIEWING (Owner, Admin, Active Staff)
  // =========================================================================
  interface KycIndexEntry {
    ownerUid: string;
    mimeType: string;
    sizeBytes: number;
    uploadedAt: string;
  }

  let kycWriteLock: Promise<void> = Promise.resolve();

  async function readKycIndex(): Promise<Record<string, KycIndexEntry>> {
    try {
      const raw = await fs.promises.readFile(KYC_INDEX_PATH, 'utf8');
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, KycIndexEntry>;
      }
      return {};
    } catch {
      return {};
    }
  }

  async function recordKycIndexEntry(filename: string, entry: KycIndexEntry): Promise<void> {
    const run = async () => {
      const current = await readKycIndex();
      current[filename] = entry;
      const tmpPath = path.resolve(KYC_UPLOAD_DIR, `_index.${crypto.randomUUID()}.tmp`);
      await fs.promises.writeFile(tmpPath, JSON.stringify(current, null, 2), 'utf8');
      await fs.promises.rename(tmpPath, KYC_INDEX_PATH);
    };
    const next = kycWriteLock.then(run, run);
    kycWriteLock = next.catch(() => undefined);
    await next;
  }

  function extractBearerToken(req: Request): string {
    const authHeader = req.headers.authorization;
    if (!authHeader || typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
      return '';
    }
    return authHeader.slice('Bearer '.length).trim();
  }

  async function isVerifiedActiveStaffViaFirestore(
    idToken: string,
    uid: string,
    email: string
  ): Promise<boolean> {
    if (!idToken || !uid || !email) return false;
    const base = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      FIREBASE_PROJECT_ID
    )}/databases/${encodeURIComponent(FIREBASE_DATABASE_ID)}/documents`;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 8000);
    try {
      const ptrRes = await fetch(`${base}/authorized_staff_uids/${encodeURIComponent(uid)}`, {
        headers: { Authorization: `Bearer ${idToken}` },
        signal: controller.signal,
      });
      if (!ptrRes.ok) return false;
      const ptrDoc = (await ptrRes.json()) as {
        fields?: { staffId?: { stringValue?: string } };
      };
      const staffId = ptrDoc.fields?.staffId?.stringValue || '';
      if (!/^[a-zA-Z0-9_-]{1,128}$/.test(staffId)) return false;

      const staffRes = await fetch(`${base}/admin_staff/${encodeURIComponent(staffId)}`, {
        headers: { Authorization: `Bearer ${idToken}` },
        signal: controller.signal,
      });
      if (!staffRes.ok) return false;
      const staffDoc = (await staffRes.json()) as {
        fields?: {
          emailLower?: { stringValue?: string };
          authorizationStatus?: { stringValue?: string };
          status?: { stringValue?: string };
        };
      };
      const f = staffDoc.fields;
      if (!f) return false;
      return (
        f.emailLower?.stringValue === email.toLowerCase() &&
        f.authorizationStatus?.stringValue === 'Authorized' &&
        f.status?.stringValue === 'Active'
      );
    } catch {
      return false;
    } finally {
      clearTimeout(timeoutId);
    }
  }

  app.post(
    '/api/partner-kyc/upload',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const idToken = extractBearerToken(req);
        if (!idToken) {
          res.status(401).json({ error: 'Please sign in with a verified Google account to upload Aadhaar.' });
          return;
        }
        const verifiedUser = await verifyFirebaseIdToken(idToken);
        if (!checkUploadRateLimit(verifiedUser.uid)) {
          res.status(429).json({ error: 'Too many uploads right now. Please wait a few minutes.' });
          return;
        }
        (req as Request & { kycUser?: VerifiedFirebaseUser }).kycUser = verifiedUser;
        next();
      } catch {
        res.status(401).json({ error: 'Please sign in with a verified Google account to upload Aadhaar.' });
      }
    },
    express.raw({
      type: ['image/jpeg', 'image/png', 'image/webp'],
      limit: '9mb',
    }),
    async (req: Request, res: Response) => {
      try {
        const kycUser = (req as Request & { kycUser?: VerifiedFirebaseUser }).kycUser;
        if (!kycUser) {
          res.status(401).json({ error: 'Authentication required.' });
          return;
        }
        if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
          res.status(400).json({ error: 'Upload a JPG, PNG, or WebP photo of your Aadhaar card.' });
          return;
        }
        const detected = detectMediaByMagicBytes(req.body);
        if (!detected || detected.kind !== 'photo') {
          res.status(415).json({ error: 'Only clear JPG, PNG, or WebP image files are accepted for Aadhaar KYC.' });
          return;
        }
        if (req.body.length > MAX_PHOTO_BYTES) {
          res.status(413).json({ error: 'Aadhaar photo must be 8 MB or smaller.' });
          return;
        }

        const filename = `${crypto.randomUUID()}.${detected.ext}`;
        const destPath = path.resolve(KYC_UPLOAD_DIR, filename);
        if (!destPath.startsWith(KYC_UPLOAD_DIR + path.sep)) {
          res.status(400).json({ error: 'Invalid upload destination.' });
          return;
        }

        await fs.promises.writeFile(destPath, req.body);
        await recordKycIndexEntry(filename, {
          ownerUid: kycUser.uid,
          mimeType: detected.mimeType,
          sizeBytes: req.body.length,
          uploadedAt: new Date().toISOString(),
        });

        res.status(201).json({
          url: `/api/partner-kyc/file/${filename}`,
          filename,
          mimeType: detected.mimeType,
          sizeBytes: req.body.length,
        });
      } catch (error) {
        console.error('Partner KYC upload failed:', error);
        res.status(500).json({ error: 'Unable to save Aadhaar photo right now.' });
      }
    }
  );

  app.use(
    '/api/partner-kyc/upload',
    (err: { status?: number; type?: string }, _req: Request, res: Response, next: NextFunction) => {
      if (err && (err.type === 'entity.too.large' || err.status === 413)) {
        res.status(413).json({ error: 'Aadhaar photo must be 8 MB or smaller.' });
        return;
      }
      next(err);
    }
  );

  app.get('/api/partner-kyc/file/:filename', async (req: Request, res: Response) => {
    const filename = String(req.params.filename || '');
    if (!SAFE_KYC_FILENAME_RE.test(filename)) {
      res.status(404).end();
      return;
    }

    const idToken = extractBearerToken(req);
    if (!idToken) {
      res.status(401).json({ error: 'Authentication required to view KYC documents.' });
      return;
    }

    let caller: VerifiedFirebaseUser;
    try {
      caller = await verifyFirebaseIdToken(idToken);
    } catch {
      res.status(401).json({ error: 'Invalid or expired session.' });
      return;
    }

    const index = await readKycIndex();
    const meta = Object.prototype.hasOwnProperty.call(index, filename) ? index[filename] : undefined;
    const isAdminCaller = caller.email.toLowerCase() === PRIMARY_ADMIN_EMAIL;
    const isOwnerCaller = Boolean(meta && meta.ownerUid === caller.uid);

    if (!isAdminCaller && !isOwnerCaller) {
      const isStaffCaller = await isVerifiedActiveStaffViaFirestore(
        idToken,
        caller.uid,
        caller.email
      );
      if (!isStaffCaller) {
        res.status(403).json({ error: 'Only the applicant, Admin, or authorized Staff may view this KYC document.' });
        return;
      }
    }

    const filePath = path.resolve(KYC_UPLOAD_DIR, filename);
    if (!filePath.startsWith(KYC_UPLOAD_DIR + path.sep)) {
      res.status(404).end();
      return;
    }

    try {
      const stat = await fs.promises.stat(filePath);
      if (!stat.isFile()) {
        res.status(404).end();
        return;
      }
      const ext = filename.split('.').pop() || '';
      const mimeType = meta?.mimeType || EXT_TO_MIME[ext] || 'application/octet-stream';
      res.setHeader('Content-Type', mimeType);
      res.setHeader('Content-Length', String(stat.size));
      res.setHeader('Content-Disposition', 'inline');
      res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
      res.setHeader('Cache-Control', 'private, no-store, max-age=0');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      fs.createReadStream(filePath).pipe(res);
    } catch {
      res.status(404).json({ error: 'KYC document not found.' });
    }
  });

  // =========================================================================
  // SUBSCRIPTION & PLANS PAYMENT GATEWAY (Razorpay / Stripe / Sandbox HMAC)
  // =========================================================================
  type ServerPlanTier = 'Starter' | 'Growth' | 'Campus Chain';
  type ServerBillingCycle = 'Monthly' | 'Annual';
  type ServerPaymentGatewayMode = 'razorpay' | 'stripe' | 'sandbox';
  type ServerPaymentMethod = 'UPI' | 'Card' | 'NetBanking';

  interface CanonicalPlanPricing {
    starterMonthlyINR: number;
    growthMonthlyINR: number;
    chainMonthlyINR: number;
    annualDiscountPercent: number;
    offersBannerText: string;
    plans: Record<ServerPlanTier, SubscriptionPlanConfig>;
    promoCodes: SubscriptionPromoCode[];
    fetchedAt: number;
  }

  interface PendingPaymentOrder {
    orderId: string;
    uid: string;
    email: string;
    ownerName: string;
    businessName: string;
    phone: string;
    planTier: ServerPlanTier;
    billingCycle: ServerBillingCycle;
    purpose: 'new_subscription' | 'plan_switch';
    amountINR: number;
    amountPaise: number;
    receiptNo: string;
    gateway: ServerPaymentGatewayMode;
    orderToken: string;
    consumed: boolean;
    webhookConfirmed?: boolean;
    webhookPaymentId?: string;
    createdAt: number;
    expiresAt: number;
  }

  const DEFAULT_CANONICAL_PRICING: CanonicalPlanPricing = {
    starterMonthlyINR: 999,
    growthMonthlyINR: 2499,
    chainMonthlyINR: 5999,
    annualDiscountPercent: DEFAULT_ANNUAL_DISCOUNT_PERCENT,
    offersBannerText: '',
    plans: parsePlansConfigMap(null),
    promoCodes: [],
    fetchedAt: 0,
  };

  let pricingCache: CanonicalPlanPricing | null = null;
  const paymentOrders = new Map<string, PendingPaymentOrder>();
  const paymentRateMap = new Map<string, { windowStart: number; count: number }>();

  function checkPaymentRateLimit(key: string): boolean {
    const now = Date.now();
    const entry = paymentRateMap.get(key);
    if (!entry || now - entry.windowStart > 60_000) {
      paymentRateMap.set(key, { windowStart: now, count: 1 });
      return true;
    }
    if (entry.count >= 15) {
      return false;
    }
    entry.count += 1;
    return true;
  }

  function pruneExpiredPaymentOrders() {
    const now = Date.now();
    for (const [key, order] of paymentOrders.entries()) {
      if (order.expiresAt <= now) {
        paymentOrders.delete(key);
      }
    }
    if (paymentRateMap.size > 2000) {
      for (const [key, entry] of paymentRateMap.entries()) {
        if (now - entry.windowStart > 60_000) {
          paymentRateMap.delete(key);
        }
      }
    }
    if (uploadWindowMap.size > 2000) {
      for (const [key, list] of uploadWindowMap.entries()) {
        if (!list.some((ts) => now - ts < RATE_WINDOW_MS)) {
          uploadWindowMap.delete(key);
        }
      }
    }
    if (ownerEmailSendWindows.size > 2000) {
      for (const [key, list] of ownerEmailSendWindows.entries()) {
        if (!list.some((ts) => now - ts < OWNER_EMAIL_RATE_WINDOW_MS)) {
          ownerEmailSendWindows.delete(key);
        }
      }
    }
    if (otpSendWindows.size > 2000) {
      for (const [key, list] of otpSendWindows.entries()) {
        if (!list.some((ts) => now - ts < OTP_RATE_WINDOW_MS)) {
          otpSendWindows.delete(key);
        }
      }
    }
    if (otpLastSendAt.size > 2000) {
      for (const [key, ts] of otpLastSendAt.entries()) {
        if (now - ts >= OTP_COOLDOWN_MS) {
          otpLastSendAt.delete(key);
        }
      }
    }
  }

  function resolvePaymentGatewayConfig(): {
    mode: ServerPaymentGatewayMode;
    providerLabel: string;
    liveConfigured: boolean;
    razorpayKeyId: string;
    razorpayKeySecret: string;
    razorpayWebhookSecret: string;
    razorpayKeyMode: 'live' | 'test' | 'unknown';
    stripeSecretKey: string;
    stripePublishableKey: string;
  } {
    const requestedMode = (process.env.PAYMENT_GATEWAY_MODE || '').trim().toLowerCase();
    const razorpayKeyId = (process.env.RAZORPAY_KEY_ID || '').trim();
    const razorpayKeySecret = (process.env.RAZORPAY_KEY_SECRET || '').trim();
    const razorpayWebhookSecret = (process.env.RAZORPAY_WEBHOOK_SECRET || '').trim();
    const stripeSecretKey = (process.env.STRIPE_SECRET_KEY || '').trim();
    const stripePublishableKey = (process.env.STRIPE_PUBLISHABLE_KEY || '').trim();

    const hasRazorpay = Boolean(razorpayKeyId && razorpayKeySecret);
    const hasStripe = Boolean(stripeSecretKey);

    if (requestedMode !== 'sandbox') {
      if ((requestedMode === 'razorpay' || !requestedMode) && hasRazorpay) {
        return {
          mode: 'razorpay',
          providerLabel: 'Razorpay Checkout (UPI · Cards · NetBanking)',
          liveConfigured: true,
          razorpayKeyId,
          razorpayKeySecret,
          razorpayWebhookSecret,
          razorpayKeyMode: detectRazorpayKeyMode(razorpayKeyId),
          stripeSecretKey: '',
          stripePublishableKey: '',
        };
      }
      if ((requestedMode === 'stripe' || (!requestedMode && !hasRazorpay)) && hasStripe) {
        return {
          mode: 'stripe',
          providerLabel: 'Stripe India Checkout',
          liveConfigured: true,
          razorpayKeyId: '',
          razorpayKeySecret: '',
          razorpayWebhookSecret: '',
          razorpayKeyMode: 'unknown',
          stripeSecretKey,
          stripePublishableKey,
        };
      }
    }

    return {
      mode: 'sandbox',
      providerLabel: 'INZO Sandbox Payment Gateway',
      liveConfigured: false,
      razorpayKeyId: '',
      razorpayKeySecret: '',
      razorpayWebhookSecret: '',
      razorpayKeyMode: 'unknown',
      stripeSecretKey: '',
      stripePublishableKey: '',
    };
  }

  // Bounded idempotency set for processed Razorpay webhook event IDs
  const processedRazorpayWebhookEvents = new Set<string>();
  function recordRazorpayWebhookEvent(eventId: string): boolean {
    if (!eventId) return true;
    if (processedRazorpayWebhookEvents.has(eventId)) return false;
    processedRazorpayWebhookEvents.add(eventId);
    if (processedRazorpayWebhookEvents.size > 2000) {
      const oldest = processedRazorpayWebhookEvents.values().next().value;
      if (oldest) processedRazorpayWebhookEvents.delete(oldest);
    }
    return true;
  }

  interface WebhookDeliveryEntry {
    id: string;
    event: string;
    status: number;
    duplicate: boolean;
    verified: boolean;
    source: 'razorpay' | 'self_test';
    receivedAt: string;
  }
  const recentWebhookDeliveries: WebhookDeliveryEntry[] = [];
  let totalWebhookProcessed = 0;
  let lastWebhookReceivedAt: string | null = null;
  const webhookSelfTestLimiter = new Map<string, number[]>();

  function recordWebhookDelivery(entry: Omit<WebhookDeliveryEntry, 'id' | 'receivedAt'>): WebhookDeliveryEntry {
    const saved: WebhookDeliveryEntry = {
      id: `wh_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      receivedAt: new Date().toISOString(),
      ...entry,
    };
    recentWebhookDeliveries.unshift(saved);
    if (recentWebhookDeliveries.length > 15) {
      recentWebhookDeliveries.length = 15;
    }
    if (entry.verified && !entry.duplicate && entry.status === 200) {
      totalWebhookProcessed += 1;
    }
    lastWebhookReceivedAt = saved.receivedAt;
    return saved;
  }

  function checkWebhookSelfTestRateLimit(uid: string): boolean {
    const now = Date.now();
    const recent = (webhookSelfTestLimiter.get(uid) ?? []).filter((ts) => now - ts < 60_000);
    if (recent.length >= 10) {
      webhookSelfTestLimiter.set(uid, recent);
      return false;
    }
    recent.push(now);
    webhookSelfTestLimiter.set(uid, recent);
    if (webhookSelfTestLimiter.size > 500) {
      const oldest = webhookSelfTestLimiter.keys().next().value;
      if (oldest) webhookSelfTestLimiter.delete(oldest);
    }
    return true;
  }

  function readFirestoreIntField(
    fields: Record<string, { integerValue?: string; doubleValue?: number }> | undefined,
    name: string,
    fallback: number,
    maxValue = 100000
  ): number {
    const raw = fields?.[name];
    if (!raw) return fallback;
    const parsed = Number(raw.integerValue ?? raw.doubleValue);
    if (!Number.isFinite(parsed) || parsed < 99 || parsed > maxValue) return fallback;
    return Math.round(parsed);
  }

  async function fetchCanonicalPlanPricing(bypassCache = false): Promise<CanonicalPlanPricing> {
    const now = Date.now();
    if (!bypassCache && pricingCache && now - pricingCache.fetchedAt < 5_000) {
      return pricingCache;
    }

    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      FIREBASE_PROJECT_ID
    )}/databases/${encodeURIComponent(FIREBASE_DATABASE_ID)}/documents/app_settings/global`;

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3500);
      const res = await fetch(url, { signal: controller.signal }).finally(() =>
        clearTimeout(timeout)
      );
      if (res.ok) {
        const docJson = (await res.json()) as {
          fields?: Record<
            string,
            { integerValue?: string; doubleValue?: number; stringValue?: string }
          >;
        };
        const fields = docJson.fields;
        const starterMonthlyINR = readFirestoreIntField(
          fields,
          'starterMonthlyINR',
          DEFAULT_CANONICAL_PRICING.starterMonthlyINR,
          50000
        );
        const growthMonthlyINR = readFirestoreIntField(
          fields,
          'growthMonthlyINR',
          DEFAULT_CANONICAL_PRICING.growthMonthlyINR,
          100000
        );
        const chainMonthlyINR = readFirestoreIntField(
          fields,
          'chainMonthlyINR',
          DEFAULT_CANONICAL_PRICING.chainMonthlyINR,
          200000
        );
        const rawAnnualPct = fields?.annualDiscountPercent;
        const parsedAnnualPct = rawAnnualPct
          ? Number(rawAnnualPct.integerValue ?? rawAnnualPct.doubleValue)
          : DEFAULT_ANNUAL_DISCOUNT_PERCENT;
        const annualDiscountPercent = Number.isFinite(parsedAnnualPct)
          ? Math.min(60, Math.max(0, Math.round(parsedAnnualPct)))
          : DEFAULT_ANNUAL_DISCOUNT_PERCENT;
        const offersBannerText =
          typeof fields?.offersBannerText?.stringValue === 'string'
            ? clampServerStr(fields.offersBannerText.stringValue, 160)
            : '';
        const plansConfigJson =
          typeof fields?.plansConfigJson?.stringValue === 'string'
            ? fields.plansConfigJson.stringValue.slice(0, 8000)
            : '';
        const promoCodesJson =
          typeof fields?.promoCodesJson?.stringValue === 'string'
            ? fields.promoCodesJson.stringValue.slice(0, 6000)
            : '';

        const resolved: CanonicalPlanPricing = {
          starterMonthlyINR,
          growthMonthlyINR,
          chainMonthlyINR,
          annualDiscountPercent,
          offersBannerText,
          plans: parsePlansConfigMap({
            starterMonthlyINR,
            growthMonthlyINR,
            chainMonthlyINR,
            plansConfigJson,
          }),
          promoCodes: parsePromoCodes(promoCodesJson),
          fetchedAt: now,
        };
        pricingCache = resolved;
        return resolved;
      }
    } catch {
      // Fallback cleanly to default canonical pricing
    }

    return {
      ...DEFAULT_CANONICAL_PRICING,
      fetchedAt: now,
    };
  }

  function signPaymentOrderToken(
    orderId: string,
    uid: string,
    amountPaise: number,
    planTier: ServerPlanTier,
    billingCycle: ServerBillingCycle
  ): string {
    return crypto
      .createHmac('sha256', getWaSigningSecret())
      .update(`${orderId}|${uid}|${amountPaise}|${planTier}|${billingCycle}`)
      .digest('hex');
  }

  function safeHexCompare(expectedHex: string, actualHex: string): boolean {
    if (!/^[a-f0-9]+$/i.test(expectedHex) || !/^[a-f0-9]+$/i.test(actualHex)) {
      return false;
    }
    const a = Buffer.from(expectedHex.toLowerCase(), 'hex');
    const b = Buffer.from(actualHex.toLowerCase(), 'hex');
    return a.length > 0 && a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  async function requireFirebasePaymentUser(
    req: Request,
    res: Response
  ): Promise<VerifiedFirebaseUser | null> {
    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Bearer ') || authHeader.startsWith('Bearer wa.')) {
      res.status(401).json({ error: 'Please sign in with Owner Login (Google) before paying.' });
      return null;
    }
    try {
      return await verifyFirebaseIdToken(authHeader.slice(7).trim());
    } catch {
      res.status(401).json({ error: 'Your owner session expired. Please sign in again.' });
      return null;
    }
  }

  const paymentJsonParser = express.json({ limit: '24kb' });

  const resolveRazorpayMeUrl = (): string => {
    return normalizeRazorpayMeUrl(process.env.RAZORPAY_ME_URL) || DEFAULT_RAZORPAY_ME_URL;
  };

  app.get('/api/payments/health', (_req: Request, res: Response) => {
    const cfg = resolvePaymentGatewayConfig();
    const razorpayMeUrl = resolveRazorpayMeUrl();
    const razorpayWebhookConfigured = Boolean((process.env.RAZORPAY_WEBHOOK_SECRET || '').trim());

    res.json({
      ok: true,
      mode: cfg.mode,
      liveConfigured: cfg.liveConfigured,
      razorpayKeyMode: cfg.mode === 'razorpay' ? cfg.razorpayKeyMode : 'unset',
      razorpayMeUrl,
      razorpayMeHandle: extractRazorpayMeHandle(razorpayMeUrl),
      webhookPath: '/api/payments/razorpay/webhook',
      webhookReady: true,
      webhookSecretConfigured: razorpayWebhookConfigured,
      endpoints: [
        'GET /api/payments/health',
        'GET /api/payments/config',
        'POST /api/payments/validate-promo',
        'POST /api/payments/create-order',
        'POST /api/payments/verify',
        'GET /api/payments/razorpay/webhook',
        'POST /api/payments/razorpay/webhook',
        'POST /api/payments/razorpay/webhook/test',
        'GET /api/payments/razorpay/status/:paymentId',
        'POST /api/payments/razorpay/test-connection',
      ],
    });
  });

  app.get('/api/payments/config', async (req: Request, res: Response) => {
    const caller = await requireFirebasePaymentUser(req, res);
    if (!caller) return;

    const cfg = resolvePaymentGatewayConfig();
    const razorpayMeUrl = resolveRazorpayMeUrl();
    const pricing = await fetchCanonicalPlanPricing();
    const isPrimaryAdminCaller = caller.email.toLowerCase() === PRIMARY_ADMIN_EMAIL;

    res.json({
      mode: cfg.mode,
      providerLabel: cfg.providerLabel,
      liveConfigured: cfg.liveConfigured,
      keyId: cfg.mode === 'razorpay' ? cfg.razorpayKeyId : undefined,
      razorpayKeyMode: cfg.mode === 'razorpay' ? cfg.razorpayKeyMode : undefined,
      razorpayMeUrl,
      razorpayMeHandle: extractRazorpayMeHandle(razorpayMeUrl),
      webhookConfigured: Boolean(cfg.razorpayWebhookSecret),
      webhookPath: '/api/payments/razorpay/webhook',
      ...(isPrimaryAdminCaller
        ? {
            checks: {
              razorpayKeyId: Boolean((process.env.RAZORPAY_KEY_ID || '').trim()),
              razorpayKeySecret: Boolean((process.env.RAZORPAY_KEY_SECRET || '').trim()),
              razorpayWebhookSecret: Boolean((process.env.RAZORPAY_WEBHOOK_SECRET || '').trim()),
              stripeSecretKey: Boolean((process.env.STRIPE_SECRET_KEY || '').trim()),
            },
            recentWebhookDeliveries: recentWebhookDeliveries.slice(0, 10),
            totalWebhookProcessed,
            lastWebhookReceivedAt,
          }
        : {}),
      publishableKey:
        cfg.mode === 'stripe' && cfg.stripePublishableKey
          ? cfg.stripePublishableKey
          : undefined,
      currency: 'INR',
      supportedMethods: ['UPI', 'Card', 'NetBanking'],
      pricing: {
        starterMonthlyINR: pricing.starterMonthlyINR,
        growthMonthlyINR: pricing.growthMonthlyINR,
        chainMonthlyINR: pricing.chainMonthlyINR,
        annualDiscountPercent: pricing.annualDiscountPercent,
        offersBannerText: pricing.offersBannerText,
        activePromoCount: pricing.promoCodes.filter(
          (p) => p.active && (!p.expiresAt || p.expiresAt >= new Date().toISOString().slice(0, 10))
        ).length,
      },
    });
  });

  app.post('/api/payments/razorpay/test-connection', async (req: Request, res: Response) => {
    const admin = await requirePrimaryAdmin(req, res);
    if (!admin) return;

    const cfg = resolvePaymentGatewayConfig();
    if (cfg.mode !== 'razorpay' || !cfg.razorpayKeyId || !cfg.razorpayKeySecret) {
      res.status(503).json({
        connected: false,
        error: 'Add RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in AI Studio Settings → Secrets first.',
      });
      return;
    }

    try {
      const authToken = Buffer.from(`${cfg.razorpayKeyId}:${cfg.razorpayKeySecret}`).toString('base64');
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      const rzpRes = await fetch('https://api.razorpay.com/v1/orders?count=1', {
        method: 'GET',
        headers: { Authorization: `Basic ${authToken}` },
        signal: controller.signal,
      }).finally(() => clearTimeout(timeout));

      if (!rzpRes.ok) {
        const errBody = (await rzpRes.json().catch(() => ({}))) as {
          error?: { description?: string };
        };
        res.status(rzpRes.status === 401 ? 401 : 502).json({
          connected: false,
          keyMode: cfg.razorpayKeyMode,
          error:
            rzpRes.status === 401
              ? 'Razorpay rejected the Key ID / Key Secret pair. Verify both secrets match the same mode (Test or Live).'
              : errBody.error?.description || `Razorpay API responded with status ${rzpRes.status}.`,
        });
        return;
      }

      res.json({
        connected: true,
        keyMode: cfg.razorpayKeyMode,
        webhookConfigured: Boolean(cfg.razorpayWebhookSecret),
        message: `Connected to Razorpay ${cfg.razorpayKeyMode === 'live' ? 'Live' : cfg.razorpayKeyMode === 'test' ? 'Test' : ''} API successfully.`,
      });
    } catch {
      res.status(502).json({
        connected: false,
        keyMode: cfg.razorpayKeyMode,
        error: 'Could not reach api.razorpay.com right now. Check network connectivity and retry.',
      });
    }
  });

  app.post('/api/payments/validate-promo', paymentJsonParser, async (req: Request, res: Response) => {
    const caller = await requireFirebasePaymentUser(req, res);
    if (!caller) return;

    const promoIp = req.ip || req.socket.remoteAddress || 'unknown';
    const uidLimit = promoValidateLimiter.check(`promo_u:${caller.uid}`);
    const ipLimit = promoValidateLimiter.check(`promo_ip:${promoIp}`);
    if (!uidLimit.allowed || !ipLimit.allowed) {
      res.setHeader('Retry-After', String(Math.max(uidLimit.retryAfterSec, ipLimit.retryAfterSec)));
      res.status(429).json({ valid: false, error: 'Too many promo code attempts. Please wait a few minutes.' });
      return;
    }

    const planTier = req.body?.planTier;
    const billingCycle = req.body?.billingCycle;
    const promoCode = clampServerStr(req.body?.promoCode, 24);

    if (planTier !== 'Starter' && planTier !== 'Growth' && planTier !== 'Campus Chain') {
      res.status(400).json({ error: 'Invalid subscription plan selected.' });
      return;
    }
    if (billingCycle !== 'Monthly' && billingCycle !== 'Annual') {
      res.status(400).json({ error: 'Invalid billing cycle selected.' });
      return;
    }
    const validTier: ServerPlanTier = planTier;
    const validCycle: ServerBillingCycle = billingCycle;

    const pricing = await fetchCanonicalPlanPricing(true);
    const plan = pricing.plans[validTier];
    const isAdminCaller = caller.email.toLowerCase() === PRIMARY_ADMIN_EMAIL;
    if (!plan.enabled && !isAdminCaller) {
      res.status(403).json({
        valid: false,
        error: `The ${plan.label} plan is currently paused by the administrator.`,
      });
      return;
    }
    const breakdown = computePlanPricingBreakdown({
      plan,
      billingCycle: validCycle,
      annualDiscountPercent: pricing.annualDiscountPercent,
      promoCodes: pricing.promoCodes,
      promoCodeInput: promoCode,
    });

    if (promoCode && breakdown.promoError) {
      res.status(400).json({ valid: false, error: breakdown.promoError, breakdown });
      return;
    }

    res.json({
      valid: Boolean(breakdown.appliedPromoCode || !promoCode),
      breakdown,
    });
  });

  // Public readiness check so visiting the webhook URL returns clean JSON instead of SPA HTML
  app.get('/api/payments/razorpay/webhook', (_req: Request, res: Response) => {
    const cfg = resolvePaymentGatewayConfig();
    const configured = Boolean(cfg.razorpayWebhookSecret);
    res.status(200).json({
      ok: true,
      endpoint: '/api/payments/razorpay/webhook',
      method: 'POST',
      signatureHeader: 'x-razorpay-signature',
      configured,
      mode: cfg.mode,
      acceptedEvents: SUPPORTED_RAZORPAY_WEBHOOK_EVENTS,
      totalProcessed: totalWebhookProcessed,
      lastReceivedAt: lastWebhookReceivedAt,
      message: configured
        ? 'Razorpay webhook endpoint is live, verified, and ready to accept signed POST events.'
        : 'Webhook endpoint is reachable. Add RAZORPAY_WEBHOOK_SECRET in AI Studio Settings → Secrets to accept live signed POST events from Razorpay.',
    });
  });

  // Shared core webhook verification & processing logic (used by live POST and admin self-test)
  function processRazorpayWebhookEvent(params: {
    rawBody: Buffer;
    signature: string;
    eventId: string;
    secret: string;
    source: 'razorpay' | 'self_test';
    checkReplaySet?: Set<string>;
  }): { status: number; body: Record<string, unknown>; eventName: string; duplicate: boolean } {
    const { rawBody, signature, eventId, secret, source, checkReplaySet } = params;
    if (!verifyRazorpayWebhookSignature(rawBody, signature, secret)) {
      if (source === 'razorpay') {
        recordWebhookDelivery({
          event: 'invalid_signature',
          status: 400,
          duplicate: false,
          verified: false,
          source,
        });
      }
      return {
        status: 400,
        body: { error: 'Invalid Razorpay webhook signature.' },
        eventName: 'invalid_signature',
        duplicate: false,
      };
    }

    let payload: {
      event?: string;
      payload?: {
        payment?: { entity?: { id?: string; order_id?: string; status?: string; amount?: number; currency?: string } };
        order?: { entity?: { id?: string; status?: string; amount_paid?: number; currency?: string } };
        refund?: { entity?: { id?: string; payment_id?: string; status?: string } };
      };
    };
    try {
      payload = JSON.parse(rawBody.toString('utf8'));
    } catch {
      return {
        status: 400,
        body: { error: 'Malformed webhook JSON payload.' },
        eventName: 'malformed_json',
        duplicate: false,
      };
    }

    const effectiveEventId =
      eventId || `sha256:${crypto.createHash('sha256').update(rawBody).digest('hex')}`;
    const isFresh = checkReplaySet
      ? !checkReplaySet.has(effectiveEventId) && (checkReplaySet.add(effectiveEventId), true)
      : recordRazorpayWebhookEvent(effectiveEventId);

    const eventName = clampServerStr(payload.event, 64) || 'unknown';
    if (!isFresh) {
      recordWebhookDelivery({
        event: eventName,
        status: 200,
        duplicate: true,
        verified: true,
        source,
      });
      return {
        status: 200,
        body: { received: true, duplicate: true, event: eventName },
        eventName,
        duplicate: true,
      };
    }

    const paymentEntity = payload.payload?.payment?.entity;
    const orderEntity = payload.payload?.order?.entity;
    const refundEntity = payload.payload?.refund?.entity;
    const orderId =
      clampServerStr(paymentEntity?.order_id, 128) ||
      clampServerStr(orderEntity?.id, 128);
    const paymentId =
      clampServerStr(paymentEntity?.id, 128) ||
      clampServerStr(refundEntity?.payment_id, 128);

    if (source === 'razorpay' && (eventName === 'payment.captured' || eventName === 'order.paid')) {
      const order = orderId ? paymentOrders.get(orderId) : undefined;
      if (order) {
        const amountOk = isWebhookAmountSufficient(
          paymentEntity?.amount,
          orderEntity?.amount_paid,
          order.amountPaise
        );
        const currencyRaw = paymentEntity?.currency || orderEntity?.currency || '';
        const currencyOk = currencyRaw.toUpperCase() === 'INR';
        if (amountOk && currencyOk) {
          order.webhookConfirmed = true;
          if (paymentId) {
            order.webhookPaymentId = paymentId;
          }
        }
      }
    }

    recordWebhookDelivery({
      event: eventName,
      status: 200,
      duplicate: false,
      verified: true,
      source,
    });

    return {
      status: 200,
      body: { received: true, event: eventName, executed: source === 'self_test' ? true : undefined },
      eventName,
      duplicate: false,
    };
  }

  // Verified Razorpay Webhook Handler (raw body HMAC-SHA256 via RAZORPAY_WEBHOOK_SECRET)
  app.post(
    '/api/payments/razorpay/webhook',
    (req: Request, res: Response, next: NextFunction) => {
      const ip = req.ip || req.socket.remoteAddress || 'unknown';
      const limit = webhookDeliveryLimiter.check(`rzp_wh:${ip}`);
      if (!limit.allowed) {
        res.setHeader('Retry-After', String(limit.retryAfterSec));
        res.status(429).json({ error: 'Too many webhook requests.' });
        return;
      }
      next();
    },
    express.raw({ type: 'application/json', limit: '64kb' }),
    (req: Request, res: Response) => {
      const cfg = resolvePaymentGatewayConfig();
      if (!cfg.razorpayWebhookSecret) {
        logSecurityEvent('razorpay_webhook_unconfigured', {
          method: req.method,
          route: req.path,
          status: 503,
          ip: req.ip || req.socket.remoteAddress,
        });
        res.status(503).json({ error: 'Razorpay webhook secret is not configured.' });
        return;
      }

      const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
      const signature = String(req.headers['x-razorpay-signature'] || '').trim();
      const eventId = clampServerStr(req.headers['x-razorpay-event-id'], 128);

      const outcome = processRazorpayWebhookEvent({
        rawBody,
        signature,
        eventId,
        secret: cfg.razorpayWebhookSecret,
        source: 'razorpay',
      });

      if (outcome.status !== 200) {
        logSecurityEvent('razorpay_webhook_invalid_signature', {
          method: req.method,
          route: req.path,
          status: outcome.status,
          ip: req.ip || req.socket.remoteAddress,
        });
        res.status(outcome.status).json(outcome.body);
        return;
      }

      logSecurityEvent('razorpay_webhook_processed', {
        method: req.method,
        route: req.path,
        status: 200,
        ip: req.ip || req.socket.remoteAddress,
        detail: `${outcome.eventName}${outcome.duplicate ? ' duplicate=true' : ''}`,
      });

      res.status(200).json(outcome.body);
    }
  );

  // Primary-Admin Webhook Execution & Self-Test Endpoint
  app.post('/api/payments/razorpay/webhook/test', async (req: Request, res: Response) => {
    const admin = await requirePrimaryAdmin(req, res);
    if (!admin) return;

    if (!checkWebhookSelfTestRateLimit(admin.uid)) {
      res.status(429).json({
        ok: false,
        error: 'Too many webhook tests right now. Please wait a minute and retry.',
      });
      return;
    }

    const cfg = resolvePaymentGatewayConfig();
    const usingLiveSecret = Boolean(cfg.razorpayWebhookSecret);
    const activeSecret = usingLiveSecret
      ? cfg.razorpayWebhookSecret
      : crypto.randomBytes(32).toString('hex');

    const testEventId = `evt_test_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const rawBody = Buffer.from(
      JSON.stringify({
        event: 'payment.captured',
        created_at: Math.floor(Date.now() / 1000),
        payload: {
          payment: {
            entity: {
              id: 'pay_selftest_000000',
              order_id: 'order_selftest_000000',
              status: 'captured',
              amount: 99900,
              currency: 'INR',
            },
          },
        },
      })
    );

    const validSignature = computeRazorpayWebhookSignature(rawBody, activeSecret);
    const tamperedSignature = '00'.repeat(32);
    const isolatedReplaySet = new Set<string>();

    const validRun = processRazorpayWebhookEvent({
      rawBody,
      signature: validSignature,
      eventId: testEventId,
      secret: activeSecret,
      source: 'self_test',
      checkReplaySet: isolatedReplaySet,
    });
    const tamperedRun = processRazorpayWebhookEvent({
      rawBody,
      signature: tamperedSignature,
      eventId: `${testEventId}_bad`,
      secret: activeSecret,
      source: 'self_test',
      checkReplaySet: isolatedReplaySet,
    });
    const replayRun = processRazorpayWebhookEvent({
      rawBody,
      signature: validSignature,
      eventId: testEventId,
      secret: activeSecret,
      source: 'self_test',
      checkReplaySet: isolatedReplaySet,
    });

    const allPassed =
      validRun.status === 200 &&
      !validRun.duplicate &&
      tamperedRun.status === 400 &&
      replayRun.status === 200 &&
      replayRun.duplicate === true;

    res.status(allPassed ? 200 : 500).json({
      ok: allPassed,
      endpoint: '/api/payments/razorpay/webhook',
      executedAt: new Date().toISOString(),
      configured: usingLiveSecret,
      secretMode: usingLiveSecret ? 'live_secret' : 'ephemeral_self_test',
      steps: [
        {
          name: 'Signed payment.captured delivery',
          passed: validRun.status === 200 && !validRun.duplicate,
          status: validRun.status,
          detail: validRun.status === 200 ? 'Verified & processed (HTTP 200)' : 'Unexpected status',
        },
        {
          name: 'Tampered signature rejection',
          passed: tamperedRun.status === 400,
          status: tamperedRun.status,
          detail: tamperedRun.status === 400 ? 'Rejected safely (HTTP 400)' : 'Did not reject tampered payload',
        },
        {
          name: 'Duplicate replay guard',
          passed: replayRun.status === 200 && replayRun.duplicate === true,
          status: replayRun.status,
          detail: replayRun.duplicate ? 'Duplicate ignored safely (HTTP 200)' : 'Duplicate was not detected',
        },
      ],
      recentDeliveries: recentWebhookDeliveries.slice(0, 10),
      message: usingLiveSecret
        ? 'Webhook executed cleanly using your live RAZORPAY_WEBHOOK_SECRET.'
        : 'Webhook execution pipeline passed all 3 checks (simulation key used). Add RAZORPAY_WEBHOOK_SECRET in AI Studio Settings → Secrets to accept real Razorpay deliveries.',
    });
  });

  // Authenticated Razorpay Payment Status Reconciliation Endpoint
  app.get('/api/payments/razorpay/status/:paymentId', async (req: Request, res: Response) => {
    const caller = await requireFirebasePaymentUser(req, res);
    if (!caller) return;

    const cfg = resolvePaymentGatewayConfig();
    if (cfg.mode !== 'razorpay' || !cfg.razorpayKeyId || !cfg.razorpayKeySecret) {
      res.status(503).json({ error: 'Razorpay API credentials are not configured on the server.' });
      return;
    }

    const paymentId = clampServerStr(req.params.paymentId, 64);
    if (!/^pay_[a-zA-Z0-9]{6,40}$/.test(paymentId)) {
      res.status(400).json({ error: 'Invalid Razorpay payment ID format.' });
      return;
    }

    try {
      const authToken = Buffer.from(`${cfg.razorpayKeyId}:${cfg.razorpayKeySecret}`).toString('base64');
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      const rzpRes = await fetch(
        `https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}`,
        {
          headers: { Authorization: `Basic ${authToken}` },
          signal: controller.signal,
        }
      ).finally(() => clearTimeout(timeout));

      const data = (await rzpRes.json().catch(() => ({}))) as {
        id?: string;
        order_id?: string;
        status?: string;
        amount?: number;
        currency?: string;
        method?: string;
        vpa?: string;
        bank?: string;
        wallet?: string;
        card?: { last4?: string };
        notes?: { ownerId?: string };
        error?: { description?: string };
      };

      if (!rzpRes.ok || !data.id) {
        res.status(rzpRes.status === 404 ? 404 : 502).json({
          error: data.error?.description || 'Unable to fetch payment status from Razorpay.',
        });
        return;
      }

      // Ensure caller owns this payment (via notes or matching server order)
      const matchedOrder = data.order_id ? paymentOrders.get(data.order_id) : undefined;
      const isPrimaryAdmin = caller.email.toLowerCase() === PRIMARY_ADMIN_EMAIL;
      if (!isPrimaryAdmin && data.notes?.ownerId !== caller.uid && matchedOrder?.uid !== caller.uid) {
        res.status(403).json({ error: 'You are not authorized to inspect this payment.' });
        return;
      }

      res.json({
        id: data.id,
        orderId: data.order_id || '',
        status: data.status || 'unknown',
        settled: isRazorpayPaymentSettled(data.status),
        amountPaise: data.amount ?? 0,
        currency: data.currency || 'INR',
        methodLabel: formatRazorpayMethodLabel({
          method: data.method,
          vpa: data.vpa,
          cardLast4: data.card?.last4,
          bank: data.bank,
          wallet: data.wallet,
        }),
      });
    } catch {
      res.status(502).json({ error: 'Could not reach Razorpay status API right now.' });
    }
  });

  app.post('/api/payments/create-order', paymentJsonParser, async (req: Request, res: Response) => {
    const caller = await requireFirebasePaymentUser(req, res);
    if (!caller) return;

    if (!checkPaymentRateLimit(`order:${caller.uid}`) || !checkPaymentRateLimit(`ip:${req.ip}`)) {
      res.status(429).json({ error: 'Too many payment attempts. Please wait a minute and retry.' });
      return;
    }

    const planTier = req.body?.planTier;
    const billingCycle = req.body?.billingCycle;
    const purpose = req.body?.purpose === 'plan_switch' ? 'plan_switch' : 'new_subscription';

    if (
      planTier !== 'Starter' &&
      planTier !== 'Growth' &&
      planTier !== 'Campus Chain'
    ) {
      res.status(400).json({ error: 'Invalid subscription plan selected.' });
      return;
    }
    if (billingCycle !== 'Monthly' && billingCycle !== 'Annual') {
      res.status(400).json({ error: 'Invalid billing cycle selected.' });
      return;
    }
    const validTier: ServerPlanTier = planTier;
    const validCycle: ServerBillingCycle = billingCycle;

    const ownerName = clampServerStr(req.body?.ownerName, 80) || 'Hostel Owner';
    const businessName = clampServerStr(req.body?.businessName, 120) || 'INZO Partner';
    const phone = clampServerStr(req.body?.phone, 24);
    const promoCode = clampServerStr(req.body?.promoCode, 24);

    pruneExpiredPaymentOrders();

    const pricing = await fetchCanonicalPlanPricing(true);
    const selectedPlan = pricing.plans[validTier];
    const isAdminCaller = caller.email.toLowerCase() === PRIMARY_ADMIN_EMAIL;
    if (!selectedPlan.enabled && !isAdminCaller) {
      res.status(403).json({
        error: `The ${selectedPlan.label} plan is currently paused by the administrator. Please select another plan.`,
      });
      return;
    }

    const breakdown = computePlanPricingBreakdown({
      plan: selectedPlan,
      billingCycle: validCycle,
      annualDiscountPercent: pricing.annualDiscountPercent,
      promoCodes: pricing.promoCodes,
      promoCodeInput: promoCode,
    });
    if (promoCode && breakdown.promoError) {
      res.status(400).json({ error: breakdown.promoError });
      return;
    }

    const amountINR = breakdown.finalINR;
    const amountPaise = Math.round(amountINR * 100);
    const cfg = resolvePaymentGatewayConfig();

    const suffix = crypto.randomBytes(4).toString('hex').toUpperCase();
    const dateStamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const receiptNo = `INV-${dateStamp}-${suffix}`;

    let orderId = '';
    let stripeClientSecret: string | undefined;

    try {
      if (cfg.mode === 'razorpay') {
        const authToken = Buffer.from(`${cfg.razorpayKeyId}:${cfg.razorpayKeySecret}`).toString(
          'base64'
        );
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 8000);
        const rzpRes = await fetch('https://api.razorpay.com/v1/orders', {
          method: 'POST',
          headers: {
            Authorization: `Basic ${authToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            amount: amountPaise,
            currency: 'INR',
            receipt: receiptNo,
            notes: {
              ownerId: caller.uid,
              planTier,
              billingCycle,
              purpose,
              businessName,
              ...(breakdown.appliedPromoCode ? { promoCode: breakdown.appliedPromoCode } : {}),
            },
          }),
          signal: controller.signal,
        }).finally(() => clearTimeout(timeout));

        const rzpData = (await rzpRes.json().catch(() => ({}))) as {
          id?: string;
          error?: { description?: string };
        };
        if (!rzpRes.ok || !rzpData.id) {
          throw new Error(rzpData.error?.description || 'Razorpay order creation failed');
        }
        orderId = rzpData.id;
      } else if (cfg.mode === 'stripe') {
        const params = new URLSearchParams();
        params.set('amount', String(amountPaise));
        params.set('currency', 'inr');
        params.set('description', `INZO ${planTier} (${billingCycle}) — ${businessName}`);
        params.set('metadata[ownerId]', caller.uid);
        params.set('metadata[planTier]', planTier);
        params.set('metadata[billingCycle]', billingCycle);
        params.set('metadata[receiptNo]', receiptNo);
        params.set('automatic_payment_methods[enabled]', 'true');

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 8000);
        const stRes = await fetch('https://api.stripe.com/v1/payment_intents', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cfg.stripeSecretKey}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: params.toString(),
          signal: controller.signal,
        }).finally(() => clearTimeout(timeout));

        const stData = (await stRes.json().catch(() => ({}))) as {
          id?: string;
          client_secret?: string;
          error?: { message?: string };
        };
        if (!stRes.ok || !stData.id) {
          throw new Error(stData.error?.message || 'Stripe PaymentIntent creation failed');
        }
        orderId = stData.id;
        stripeClientSecret = stData.client_secret;
      } else {
        orderId = `order_sbx_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Payment gateway unavailable';
      console.error(`Payment order creation error (${cfg.mode}):`, msg);
      res.status(502).json({
        error: `Could not initialize ${cfg.providerLabel}. Please try again in a moment.`,
      });
      return;
    }

    const now = Date.now();
    const expiresAt = now + 15 * 60 * 1000;
    const orderToken = signPaymentOrderToken(
      orderId,
      caller.uid,
      amountPaise,
      planTier,
      billingCycle
    );

    paymentOrders.set(orderId, {
      orderId,
      uid: caller.uid,
      email: caller.email,
      ownerName,
      businessName,
      phone,
      planTier,
      billingCycle,
      purpose,
      amountINR,
      amountPaise,
      receiptNo,
      gateway: cfg.mode,
      orderToken,
      consumed: false,
      createdAt: now,
      expiresAt,
    });

    res.json({
      orderId,
      orderToken,
      receiptNo,
      amountINR,
      amountPaise,
      currency: 'INR',
      planTier,
      billingCycle,
      purpose,
      mode: cfg.mode,
      providerLabel: cfg.providerLabel,
      liveConfigured: cfg.liveConfigured,
      keyId: cfg.mode === 'razorpay' ? cfg.razorpayKeyId : undefined,
      clientSecret: stripeClientSecret,
      publishableKey:
        cfg.mode === 'stripe' && cfg.stripePublishableKey
          ? cfg.stripePublishableKey
          : undefined,
      discountBreakdown: breakdown,
      expiresAt,
    });
  });

  app.post('/api/payments/verify', paymentJsonParser, async (req: Request, res: Response) => {
    const caller = await requireFirebasePaymentUser(req, res);
    if (!caller) return;

    const orderId = clampServerStr(req.body?.orderId, 128);
    const orderToken = clampServerStr(req.body?.orderToken, 128);
    const paymentMethodRaw = req.body?.paymentMethod;
    const paymentMethod: ServerPaymentMethod =
      paymentMethodRaw === 'Card' || paymentMethodRaw === 'NetBanking'
        ? paymentMethodRaw
        : 'UPI';

    if (!orderId || !orderToken) {
      res.status(400).json({ error: 'Missing order verification parameters.' });
      return;
    }

    const order = paymentOrders.get(orderId);
    if (!order) {
      res.status(404).json({ error: 'Payment order not found or expired. Please retry checkout.' });
      return;
    }
    if (order.uid !== caller.uid) {
      res.status(403).json({ error: 'Order ownership mismatch.' });
      return;
    }
    if (order.consumed) {
      res.status(409).json({ error: 'This payment order has already been completed.' });
      return;
    }
    if (order.expiresAt <= Date.now()) {
      paymentOrders.delete(orderId);
      res.status(410).json({ error: 'Payment session expired. Please initiate a new checkout.' });
      return;
    }

    const expectedToken = signPaymentOrderToken(
      order.orderId,
      order.uid,
      order.amountPaise,
      order.planTier,
      order.billingCycle
    );
    if (!safeHexCompare(expectedToken, orderToken)) {
      res.status(400).json({ error: 'Invalid payment order signature.' });
      return;
    }

    const detailRaw = clampServerStr(req.body?.paymentDetailLabel, 64);
    let paymentId = '';
    let paymentDetailLabel = detailRaw;

    if (order.gateway === 'razorpay') {
      const cfg = resolvePaymentGatewayConfig();
      const razorpayOrderId = clampServerStr(req.body?.razorpayOrderId, 128);
      const razorpayPaymentId = clampServerStr(req.body?.razorpayPaymentId, 128);
      const razorpaySignature = clampServerStr(req.body?.razorpaySignature, 256);

      if (!razorpayOrderId || !razorpayPaymentId || !razorpaySignature || !cfg.razorpayKeySecret) {
        res.status(400).json({ error: 'Incomplete Razorpay payment signature response.' });
        return;
      }
      if (razorpayOrderId !== order.orderId) {
        logSecurityEvent('razorpay_order_mismatch', {
          method: req.method,
          route: req.path,
          status: 400,
          ip: req.ip || req.socket.remoteAddress,
        });
        res.status(400).json({ error: 'Razorpay order ID mismatch.' });
        return;
      }

      if (
        !verifyRazorpayPaymentSignature(
          razorpayOrderId,
          razorpayPaymentId,
          razorpaySignature,
          cfg.razorpayKeySecret
        )
      ) {
        logSecurityEvent('razorpay_signature_failed', {
          method: req.method,
          route: req.path,
          status: 400,
          ip: req.ip || req.socket.remoteAddress,
          detail: `order=${razorpayOrderId}`,
        });
        res.status(400).json({ error: 'Razorpay payment signature verification failed.' });
        return;
      }

      // Server-to-server double-check with Razorpay Payments API for amount, currency, and capture status
      try {
        const authToken = Buffer.from(`${cfg.razorpayKeyId}:${cfg.razorpayKeySecret}`).toString(
          'base64'
        );
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 8000);
        const rzpCheck = await fetch(
          `https://api.razorpay.com/v1/payments/${encodeURIComponent(razorpayPaymentId)}`,
          {
            headers: { Authorization: `Basic ${authToken}` },
            signal: controller.signal,
          }
        ).finally(() => clearTimeout(timeout));

        if (!rzpCheck.ok) {
          const confirmedByWebhook =
            order.webhookConfirmed === true &&
            (!order.webhookPaymentId || order.webhookPaymentId === razorpayPaymentId);
          if (!confirmedByWebhook) {
            logSecurityEvent('razorpay_verify_api_rejected', {
              method: req.method,
              route: req.path,
              status: rzpCheck.status,
              ip: req.ip || req.socket.remoteAddress,
              detail: `order=${order.orderId}`,
            });
            res.status(502).json({
              error: 'Unable to confirm payment settlement with Razorpay right now. Please retry verification.',
            });
            return;
          }
        } else {
          const payInfo = (await rzpCheck.json().catch(() => ({}))) as {
            order_id?: string;
            amount?: number;
            currency?: string;
            status?: string;
            method?: string;
            vpa?: string;
            bank?: string;
            wallet?: string;
            card?: { last4?: string };
          };

          if (
            (payInfo.order_id && payInfo.order_id !== order.orderId) ||
            typeof payInfo.amount !== 'number' ||
            payInfo.amount < order.amountPaise ||
            (payInfo.currency || '').toUpperCase() !== 'INR' ||
            !isRazorpayPaymentSettled(payInfo.status)
          ) {
            logSecurityEvent('razorpay_verify_mismatch', {
              method: req.method,
              route: req.path,
              status: 400,
              ip: req.ip || req.socket.remoteAddress,
              detail: `order=${order.orderId} status=${payInfo.status || 'unknown'}`,
            });
            res.status(400).json({
              error: 'Razorpay payment status or amount did not match this order.',
            });
            return;
          }

          paymentDetailLabel = formatRazorpayMethodLabel({
            method: payInfo.method,
            vpa: payInfo.vpa,
            cardLast4: payInfo.card?.last4,
            bank: payInfo.bank,
            wallet: payInfo.wallet,
            fallbackMethod: paymentMethod,
          });
        }
      } catch {
        const confirmedByWebhook =
          order.webhookConfirmed === true &&
          (!order.webhookPaymentId || order.webhookPaymentId === razorpayPaymentId);
        if (!confirmedByWebhook) {
          res.status(502).json({
            error: 'Could not reach Razorpay to confirm payment settlement. Please retry in a moment.',
          });
          return;
        }
      }

      paymentId = razorpayPaymentId;
      if (!paymentDetailLabel) {
        paymentDetailLabel = `Razorpay (${paymentMethod})`;
      }
      logSecurityEvent('razorpay_payment_verified', {
        method: req.method,
        route: req.path,
        status: 200,
        ip: req.ip || req.socket.remoteAddress,
        detail: `order=${order.orderId} pay=${paymentId}`,
      });
    } else if (order.gateway === 'stripe') {
      const cfg = resolvePaymentGatewayConfig();
      const stripeIntentId = clampServerStr(req.body?.stripePaymentIntentId, 128) || order.orderId;
      if (!cfg.stripeSecretKey) {
        res.status(500).json({ error: 'Stripe credentials are unavailable on server.' });
        return;
      }
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 8000);
        const stRes = await fetch(
          `https://api.stripe.com/v1/payment_intents/${encodeURIComponent(stripeIntentId)}`,
          {
            headers: { Authorization: `Bearer ${cfg.stripeSecretKey}` },
            signal: controller.signal,
          }
        ).finally(() => clearTimeout(timeout));
        const stData = (await stRes.json().catch(() => ({}))) as {
          id?: string;
          status?: string;
          amount_received?: number;
        };
        if (
          !stRes.ok ||
          stData.id !== order.orderId ||
          stData.status !== 'succeeded' ||
          Number(stData.amount_received) < order.amountPaise
        ) {
          res.status(400).json({ error: 'Stripe payment has not settled yet.' });
          return;
        }
        paymentId = stData.id;
        if (!paymentDetailLabel) {
          paymentDetailLabel = `Stripe (${paymentMethod})`;
        }
      } catch {
        res.status(502).json({ error: 'Unable to verify Stripe payment status.' });
        return;
      }
    } else {
      // Server-signed Sandbox Checkout confirmation
      if (paymentMethod === 'UPI') {
        const upiId = clampServerStr(req.body?.upiId, 64) || 'owner@okaxis';
        if (!/^[\w.\-]{2,40}@[a-zA-Z]{2,20}$/.test(upiId)) {
          res.status(400).json({ error: 'Enter a valid UPI ID (e.g., name@okaxis or 9876543210@ybl).' });
          return;
        }
        paymentDetailLabel = `UPI · ${upiId}`;
      } else if (paymentMethod === 'Card') {
        const last4 = clampServerStr(req.body?.cardLast4, 4).replace(/\D/g, '') || '4242';
        if (last4.length !== 4) {
          res.status(400).json({ error: 'Enter valid 16-digit card details.' });
          return;
        }
        paymentDetailLabel = `Card •••• ${last4}`;
      } else {
        const bankName = clampServerStr(req.body?.bankName, 40) || 'HDFC Bank';
        paymentDetailLabel = `NetBanking · ${bankName}`;
      }
      paymentId = `pay_sbx_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    }

    order.consumed = true;
    const paidAtIso = new Date().toISOString();

    res.json({
      verified: true,
      paymentId,
      orderId: order.orderId,
      receiptNo: order.receiptNo,
      amountINR: order.amountINR,
      planTier: order.planTier,
      billingCycle: order.billingCycle,
      paymentGateway: order.gateway,
      paymentMethod,
      paymentDetailLabel: paymentDetailLabel || paymentMethod,
      paymentStatus: 'Paid',
      paidAtIso,
    });
  });

  const PRIMARY_ADMIN_EMAIL = 'krprakash820@gmail.com';

  async function requirePrimaryAdmin(req: Request, res: Response): Promise<VerifiedFirebaseUser | null> {
    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Bearer ')) {
      logSecurityEvent('admin_auth_missing', {
        method: req.method,
        route: req.path,
        status: 401,
        ip: req.ip || req.socket.remoteAddress,
      });
      res.status(401).json({ error: 'Admin authentication required.' });
      return null;
    }
    try {
      const verified = await verifyFirebaseIdToken(authHeader.slice(7).trim());
      if (verified.email.toLowerCase() !== PRIMARY_ADMIN_EMAIL) {
        logSecurityEvent('admin_auth_forbidden', {
          method: req.method,
          route: req.path,
          status: 403,
          ip: req.ip || req.socket.remoteAddress,
        });
        res.status(403).json({ error: 'Primary administrator access is required for media management.' });
        return null;
      }
      return verified;
    } catch {
      logSecurityEvent('admin_auth_invalid_token', {
        method: req.method,
        route: req.path,
        status: 401,
        ip: req.ip || req.socket.remoteAddress,
      });
      res.status(401).json({ error: 'Unable to verify admin session.' });
      return null;
    }
  }

  // Admin-only: list uploaded hostel photos and videos on server storage
  app.get('/api/admin/media', async (req: Request, res: Response) => {
    const admin = await requirePrimaryAdmin(req, res);
    if (!admin) return;

    try {
      const entries = await fs.promises.readdir(UPLOAD_DIR, { withFileTypes: true });
      const items = await Promise.all(
        entries
          .filter((entry) => entry.isFile() && SAFE_FILENAME_RE.test(entry.name))
          .map(async (entry) => {
            const fullPath = path.resolve(UPLOAD_DIR, entry.name);
            const stat = await fs.promises.stat(fullPath);
            const ext = entry.name.split('.').pop() || '';
            const mimeType = EXT_TO_MIME[ext] || 'application/octet-stream';
            return {
              filename: entry.name,
              url: `/uploads/hostel-media/${entry.name}`,
              kind: mimeType.startsWith('video/') ? 'video' : 'photo',
              mimeType,
              sizeBytes: stat.size,
              uploadedAt: stat.mtime.toISOString(),
            };
          })
      );
      items.sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));
      res.json({ items });
    } catch (error) {
      console.error('Admin media listing failed:', error);
      res.status(500).json({ error: 'Unable to read uploaded media files.' });
    }
  });

  // Admin-only: delete an uploaded media file from server storage
  app.delete('/api/admin/media/:filename', async (req: Request, res: Response) => {
    const admin = await requirePrimaryAdmin(req, res);
    if (!admin) return;

    const filename = String(req.params.filename || '');
    if (!SAFE_FILENAME_RE.test(filename)) {
      res.status(400).json({ error: 'Invalid media filename.' });
      return;
    }

    const filePath = path.resolve(UPLOAD_DIR, filename);
    if (!filePath.startsWith(UPLOAD_DIR + path.sep)) {
      res.status(400).json({ error: 'Invalid media path.' });
      return;
    }

    try {
      await fs.promises.unlink(filePath);
      res.json({ deleted: true, filename });
    } catch {
      res.status(404).json({ error: 'Media file not found.' });
    }
  });

  // Safe static media streaming with path confinement & HTTP Range support for videos
  app.get('/uploads/hostel-media/:filename', async (req: Request, res: Response) => {
    const filename = String(req.params.filename || '');
    if (!SAFE_FILENAME_RE.test(filename)) {
      res.status(404).end();
      return;
    }

    const filePath = path.resolve(UPLOAD_DIR, filename);
    if (!filePath.startsWith(UPLOAD_DIR + path.sep)) {
      res.status(404).end();
      return;
    }

    let stat: fs.Stats;
    try {
      stat = await fs.promises.stat(filePath);
      if (!stat.isFile()) {
        res.status(404).end();
        return;
      }
    } catch {
      res.status(404).end();
      return;
    }

    const ext = filename.split('.').pop() || '';
    const contentType = EXT_TO_MIME[ext] || 'application/octet-stream';
    const fileSize = stat.size;

    res.setHeader('Content-Type', contentType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');

    const range = req.headers.range;
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
      if (!match || (!match[1] && !match[2])) {
        res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
        return;
      }

      let start: number;
      let end: number;
      if (!match[1] && match[2]) {
        const suffixLen = Number(match[2]);
        if (!Number.isFinite(suffixLen) || suffixLen <= 0 || fileSize === 0) {
          res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
          return;
        }
        start = Math.max(0, fileSize - suffixLen);
        end = fileSize - 1;
      } else {
        start = Number(match[1]);
        end = match[2] ? Math.min(Number(match[2]), fileSize - 1) : fileSize - 1;
      }

      if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= fileSize) {
        res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
        return;
      }

      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${fileSize}`);
      res.setHeader('Content-Length', String(end - start + 1));
      fs.createReadStream(filePath, { start, end }).pipe(res);
      return;
    }

    res.setHeader('Content-Length', String(fileSize));
    fs.createReadStream(filePath).pipe(res);
  });

  // Protected Cloud SQL endpoints for authenticated user's Workspace activity history
  const ALLOWED_WORKSPACE_SERVICES = new Set<WorkspaceServiceName>([
    'gmail',
    'tasks',
    'contacts',
  ]);
  const workspaceActivityLimiter = new Map<string, number[]>();
  const WORKSPACE_ACTIVITY_WINDOW_MS = 60 * 1000;
  const WORKSPACE_ACTIVITY_MAX_PER_WINDOW = 60;

  function checkWorkspaceActivityRateLimit(uid: string): boolean {
    const now = Date.now();
    const recent = (workspaceActivityLimiter.get(uid) ?? []).filter(
      (ts) => now - ts < WORKSPACE_ACTIVITY_WINDOW_MS
    );
    if (recent.length >= WORKSPACE_ACTIVITY_MAX_PER_WINDOW) {
      workspaceActivityLimiter.set(uid, recent);
      return false;
    }
    recent.push(now);
    workspaceActivityLimiter.set(uid, recent);
    if (workspaceActivityLimiter.size > 2000) {
      const firstKey = workspaceActivityLimiter.keys().next().value;
      if (firstKey) workspaceActivityLimiter.delete(firstKey);
    }
    return true;
  }

  app.get('/api/workspace/activity', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const uid = req.user!.uid;
      const email = req.user!.email ?? '';
      await getOrCreateUser(uid, email);
      const rows = await getWorkspaceActivityForUid(uid, 25);
      res.json({ logs: rows });
    } catch (error: unknown) {
      console.error('Failed to fetch workspace activity:', error);
      res.status(500).json({ error: 'Failed to fetch workspace activity.' });
    }
  });

  app.post(
    '/api/workspace/activity',
    express.json({ limit: '16kb' }),
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const uid = req.user!.uid;
        if (!checkWorkspaceActivityRateLimit(uid)) {
          res.status(429).json({ error: 'Too many activity updates. Please wait a moment.' });
          return;
        }
        const email = req.user!.email ?? '';
        const body = req.body as Record<string, unknown> | undefined;
        const rawService = typeof body?.service === 'string' ? body.service.trim() : '';
        const rawAction = typeof body?.action === 'string' ? stripControlChars(body.action) : '';
        const rawSummary =
          typeof body?.summary === 'string' ? stripControlChars(body.summary) : '';

        if (!ALLOWED_WORKSPACE_SERVICES.has(rawService as WorkspaceServiceName)) {
          res.status(400).json({ error: 'Invalid workspace service.' });
          return;
        }
        if (!rawAction.trim() || !rawSummary.trim()) {
          res.status(400).json({ error: 'Action and summary are required.' });
          return;
        }

        const created = await recordWorkspaceActivity({
          uid,
          email,
          service: rawService as WorkspaceServiceName,
          action: rawAction,
          summary: rawSummary,
        });
        res.status(201).json({ log: created });
      } catch (error: unknown) {
        console.error('Failed to save workspace activity:', error);
        res.status(500).json({ error: 'Failed to save workspace activity.' });
      }
    }
  );

  // Safe JSON error handler for malformed JSON or oversized bodies on /api routes
  app.use('/api', (err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (!err) {
      next();
      return;
    }
    const status =
      typeof err === 'object' &&
      err !== null &&
      'status' in err &&
      typeof (err as { status?: unknown }).status === 'number'
        ? (err as { status: number }).status
        : 400;
    if (status === 413) {
      res.status(413).json({ error: 'Request payload is too large.' });
      return;
    }
    if (err instanceof SyntaxError || status === 400) {
      res.status(400).json({ error: 'Invalid request body format.' });
      return;
    }
    console.error('Unhandled API error:', err instanceof Error ? err.message : 'Unknown error');
    res.status(500).json({ error: 'An unexpected server error occurred.' });
  });

  if (process.env.NODE_ENV !== 'production') {
    app.use((req: Request, res: Response, next: NextFunction) => {
      if (req.path.startsWith('/src/assets/') || req.path.startsWith('/assets/')) {
        res.setHeader('Cache-Control', 'public, max-age=3600');
      }
      next();
    });
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(
      express.static(distDir, {
        index: false,
        setHeaders: (res, filePath) => {
          if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          } else if (filePath.endsWith('.html')) {
            res.setHeader('Cache-Control', 'no-cache');
          } else {
            res.setHeader('Cache-Control', 'public, max-age=86400');
          }
        },
      })
    );
    app.get('*', (req: Request, res: Response, next: NextFunction) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/uploads/')) {
        next();
        return;
      }
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`INZO server running on http://0.0.0.0:${port}`);
  });
}

void startServer();
