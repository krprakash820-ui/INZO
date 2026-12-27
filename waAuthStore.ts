import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type Request, type Response } from 'express';
import {
  isSafeMediaUrl,
  sanitizeMediaUrlList,
  stripControlChars,
} from './src/lib/securityGuards';
import { containsPotentialAadhaarNumber } from './src/lib/indiaCompliance';
import { clampNightlyRateINR, clampShortStayDays } from './src/lib/hostelStayDuration';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const STORE_PATH = path.resolve(DATA_DIR, 'campusnest-wa-store.json');
export const WA_COOKIE_NAME = 'cn_wa_session';
export const WA_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export interface WaSessionUser {
  uid: string;
  phone: string;
  displayName: string;
  iat: number;
  exp: number;
}

interface WaStoreData {
  users: Record<string, Record<string, unknown>>;
  profiles: Record<string, Record<string, unknown>>;
  loginLogs: Array<Record<string, unknown>>;
  bookings: Array<Record<string, unknown>>;
  rentalBookings: Array<Record<string, unknown>>;
  subscriptions: Array<Record<string, unknown>>;
  hostels: Array<Record<string, unknown>>;
  hostelContacts: Record<string, Record<string, unknown>>;
  rentals: Array<Record<string, unknown>>;
  rentalContacts: Record<string, Record<string, unknown>>;
  reviews: Array<Record<string, unknown>>;
}

function emptyStore(): WaStoreData {
  return {
    users: {},
    profiles: {},
    loginLogs: [],
    bookings: [],
    rentalBookings: [],
    subscriptions: [],
    hostels: [],
    hostelContacts: {},
    rentals: [],
    rentalContacts: {},
    reviews: [],
  };
}

let cachedSecret: string | null = null;

export function getWaSigningSecret(): string {
  const envSecret = process.env.OTP_SIGNING_SECRET?.trim();
  if (envSecret && envSecret.length >= 32) return envSecret;
  if (cachedSecret) return cachedSecret;
  // Keep auto-generated signing secrets strictly in memory rather than writing plaintext files to disk.
  cachedSecret = crypto.randomBytes(32).toString('hex');
  return cachedSecret;
}

export function waUidFromPhone(phoneE164: string): string {
  const hash = crypto.createHash('sha256').update(phoneE164).digest('hex').slice(0, 20);
  return `wa_${hash}`;
}

export function signWhatsAppSessionToken(
  phoneE164: string,
  displayName?: string,
  fixedExpMs?: number
): { token: string; session: WaSessionUser } {
  const now = Date.now();
  const exp = typeof fixedExpMs === 'number' && fixedExpMs > now ? Math.min(fixedExpMs, now + WA_SESSION_TTL_MS) : now + WA_SESSION_TTL_MS;
  const session: WaSessionUser = {
    uid: waUidFromPhone(phoneE164),
    phone: phoneE164,
    displayName: (displayName || phoneE164).trim().slice(0, 80) || phoneE164,
    iat: now,
    exp,
  };
  const payloadB64 = Buffer.from(JSON.stringify(session), 'utf8').toString('base64url');
  const sigB64 = crypto
    .createHmac('sha256', getWaSigningSecret())
    .update(payloadB64)
    .digest('base64url');
  return { token: `wa.${payloadB64}.${sigB64}`, session };
}

export function verifyWhatsAppSessionToken(token: string): WaSessionUser | null {
  if (!token || !token.startsWith('wa.')) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [, payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;

  const expectedSig = crypto
    .createHmac('sha256', getWaSigningSecret())
    .update(payloadB64)
    .digest('base64url');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  const actualBuf = Buffer.from(sigB64, 'utf8');
  if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
    return null;
  }

  try {
    const decoded = JSON.parse(
      Buffer.from(payloadB64, 'base64url').toString('utf8')
    ) as WaSessionUser;
    if (
      !decoded ||
      typeof decoded.uid !== 'string' ||
      typeof decoded.phone !== 'string' ||
      typeof decoded.exp !== 'number' ||
      decoded.exp <= Date.now()
    ) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

export function readCookieValue(req: Request, cookieName: string): string | null {
  const header = req.headers.cookie;
  if (!header) return null;
  const pairs = header.split(';');
  for (const pair of pairs) {
    const eqIdx = pair.indexOf('=');
    if (eqIdx === -1) continue;
    const key = pair.slice(0, eqIdx).trim();
    if (key === cookieName) {
      try {
        return decodeURIComponent(pair.slice(eqIdx + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}

export function extractWaTokenFromRequest(req: Request): string | null {
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer wa.')) {
    return authHeader.slice(7).trim();
  }
  const cookieToken = readCookieValue(req, WA_COOKIE_NAME);
  if (cookieToken && cookieToken.startsWith('wa.')) {
    return cookieToken;
  }
  return null;
}

export function setWaSessionCookie(req: Request, res: Response, token: string): void {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const maxAgeSec = Math.floor(WA_SESSION_TTL_MS / 1000);
  const attrs = [
    `${WA_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    `Max-Age=${maxAgeSec}`,
    'HttpOnly',
    isHttps ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (isHttps) {
    attrs.push('Secure', 'Partitioned');
  }
  res.setHeader('Set-Cookie', attrs.join('; '));
}

export function clearWaSessionCookie(req: Request, res: Response): void {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const attrs = [
    `${WA_COOKIE_NAME}=`,
    'Path=/',
    'Max-Age=0',
    'HttpOnly',
    isHttps ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (isHttps) {
    attrs.push('Secure', 'Partitioned');
  }
  res.setHeader('Set-Cookie', attrs.join('; '));
}

let storeCache: WaStoreData | null = null;

function loadStore(): WaStoreData {
  if (storeCache) return storeCache;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  try {
    const raw = fs.readFileSync(STORE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<WaStoreData> | null;
    const base = emptyStore();
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const isPlainObj = (v: unknown): v is Record<string, Record<string, unknown>> =>
        Boolean(v && typeof v === 'object' && !Array.isArray(v));
      const isObjArr = (v: unknown): v is Array<Record<string, unknown>> =>
        Array.isArray(v);
      storeCache = {
        users: isPlainObj(parsed.users) ? parsed.users : base.users,
        profiles: isPlainObj(parsed.profiles) ? parsed.profiles : base.profiles,
        loginLogs: isObjArr(parsed.loginLogs) ? parsed.loginLogs : base.loginLogs,
        bookings: isObjArr(parsed.bookings) ? parsed.bookings : base.bookings,
        rentalBookings: isObjArr(parsed.rentalBookings) ? parsed.rentalBookings : base.rentalBookings,
        subscriptions: isObjArr(parsed.subscriptions) ? parsed.subscriptions : base.subscriptions,
        hostels: isObjArr(parsed.hostels) ? parsed.hostels : base.hostels,
        hostelContacts: isPlainObj(parsed.hostelContacts) ? parsed.hostelContacts : base.hostelContacts,
        rentals: isObjArr(parsed.rentals) ? parsed.rentals : base.rentals,
        rentalContacts: isPlainObj(parsed.rentalContacts) ? parsed.rentalContacts : base.rentalContacts,
        reviews: isObjArr(parsed.reviews) ? parsed.reviews : base.reviews,
      };
    } else {
      storeCache = base;
    }
  } catch {
    storeCache = emptyStore();
  }
  return storeCache;
}

function persistStore(store: WaStoreData): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmpPath = `${STORE_PATH}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(store), 'utf8');
  fs.renameSync(tmpPath, STORE_PATH);
}

function str(val: unknown, max = 200): string {
  return typeof val === 'string' ? stripControlChars(val).slice(0, max) : '';
}

function strList(val: unknown, maxItems = 12, maxLen = 60): string[] {
  if (!Array.isArray(val)) return [];
  const out: string[] = [];
  for (const item of val) {
    if (out.length >= maxItems) break;
    const cleaned = str(item, maxLen);
    if (cleaned) out.push(cleaned);
  }
  return out;
}

function enumVal<T extends string>(val: unknown, allowed: readonly T[], fallback: T): T {
  return typeof val === 'string' && (allowed as readonly string[]).includes(val)
    ? (val as T)
    : fallback;
}

function num(val: unknown, min: number, max: number, fallback: number): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function sanitizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  return cleaned.length > 0 ? cleaned : `id_${Date.now()}`;
}

const MAX_OWNER_LISTINGS = 50;
const MAX_REVIEWS_STORED = 500;
const ALLOWED_REGIONS = ['North', 'South', 'West', 'East', 'Central & NE'] as const;
const ALLOWED_PLAN_TIERS = ['Starter', 'Growth', 'Campus Chain'] as const;
const ALLOWED_BILLING_CYCLES = ['Monthly', 'Annual'] as const;
const ALLOWED_GENDER_POLICIES = ['Co-ed', 'Boys Only', 'Girls Only'] as const;
const ALLOWED_RENTAL_CATEGORIES = [
  'Private Room',
  '1 BHK Home',
  '2 BHK Flat',
  'Studio Apartment',
  'Shared Apartment Room',
] as const;
const ALLOWED_FURNISHING = ['Fully Furnished', 'Semi-Furnished', 'Unfurnished'] as const;
const ALLOWED_TENANT_PREF = [
  'Students & Working',
  'Families & Students',
  'Bachelors Only',
  'Girls Only',
  'Boys Only',
] as const;

export function recordWaLoginSuccess(phoneE164: string, loginDate: string, loginTime: string): WaSessionUser {
  const store = loadStore();
  const uid = waUidFromPhone(phoneE164);
  const now = Date.now();
  const existingProfile = store.profiles[uid] as { displayName?: string } | undefined;
  const existingUser = store.users[uid] as { email?: string; phone?: string } | undefined;
  const displayName =
    str(existingProfile?.displayName, 80) || phoneE164;

  if (!existingUser) {
    store.users[uid] = {
      uid,
      email: '',
      phone: phoneE164,
      universityEmail: '',
      studentIdCode: '',
      emergencyContact: '',
      createdAt: now,
      updatedAt: now,
    };
  } else {
    store.users[uid] = {
      ...existingUser,
      phone: phoneE164,
      updatedAt: now,
    };
  }

  const logId = sanitizeId(`login_${now}_${crypto.randomBytes(4).toString('hex')}`);
  store.loginLogs.unshift({
    id: logId,
    userId: uid,
    email: str(existingUser?.email, 160),
    displayName,
    phone: phoneE164,
    loginMethod: 'WhatsApp OTP',
    loginDate,
    loginTime,
    status: 'Allowed',
    createdAt: now,
  });
  store.loginLogs = store.loginLogs.slice(0, 500);
  persistStore(store);

  return { uid, phone: phoneE164, displayName, iat: now, exp: now + WA_SESSION_TTL_MS };
}

function requireWaAuth(req: Request, res: Response): WaSessionUser | null {
  const token = extractWaTokenFromRequest(req);
  if (!token) {
    res.status(401).json({ error: 'Please sign in with WhatsApp OTP first.' });
    return null;
  }
  const session = verifyWhatsAppSessionToken(token);
  if (!session) {
    res.status(401).json({ error: 'WhatsApp login session expired. Please sign in again.' });
    return null;
  }
  return session;
}

export function createWaRouter() {
  const router = express.Router();
  // Scope JSON parsing strictly to /wa/* routes so /api/payments/razorpay/webhook receives raw Buffer bodies
  const waJsonParser = express.json({ limit: '64kb' });

  // Public listings & reviews published by WhatsApp-authenticated owners/tenants (zero PII)
  router.get('/public/wa-catalog', (_req: Request, res: Response) => {
    const store = loadStore();
    res.json({
      hostels: store.hostels.filter((h) => h.active === true),
      rentals: store.rentals.filter((r) => r.active === true),
      reviews: store.reviews.slice(0, 100),
    });
  });

  // Load all account-scoped state for a WhatsApp-authenticated user
  router.get('/wa/account', (req: Request, res: Response) => {
    const user = requireWaAuth(req, res);
    if (!user) return;
    const store = loadStore();
    const uid = user.uid;

    res.json({
      profile: store.profiles[uid] ?? null,
      privateProfile: store.users[uid] ?? {
        uid,
        email: '',
        phone: user.phone,
        universityEmail: '',
        studentIdCode: '',
        emergencyContact: '',
      },
      loginLogs: store.loginLogs.filter((l) => l.userId === uid).slice(0, 15),
      bookings: store.bookings.filter((b) => b.userId === uid),
      rentalBookings: store.rentalBookings.filter((b) => b.userId === uid),
      ownerBookings: store.bookings.filter((b) => b.ownerId === uid),
      ownerRentalBookings: store.rentalBookings.filter((b) => b.ownerId === uid),
      subscriptions: store.subscriptions.filter((s) => s.ownerId === uid),
      hostels: store.hostels.filter((h) => h.ownerId === uid),
      rentals: store.rentals.filter((r) => r.ownerId === uid),
    });
  });

  // Save profile + private contact PII
  router.post('/wa/profile', waJsonParser, (req: Request, res: Response) => {
    const user = requireWaAuth(req, res);
    if (!user) return;
    const store = loadStore();
    const now = Date.now();
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      publicData?: Record<string, unknown>;
      privateData?: Record<string, unknown>;
    };

    if (body.publicData && typeof body.publicData === 'object') {
      const p = body.publicData;
      const existing = store.profiles[user.uid];
      store.profiles[user.uid] = {
        uid: user.uid,
        displayName: str(p.displayName, 80) || user.phone,
        college: str(p.college, 120),
        courseYear: str(p.courseYear, 80),
        city: str(p.city, 60) || 'Bengaluru',
        area: str(p.area, 80),
        budgetMax: num(p.budgetMax, 2000, 100000, 12500),
        gender: str(p.gender, 20) || 'Male',
        preferredGender: str(p.preferredGender, 20) || 'Any',
        sleepSchedule: str(p.sleepSchedule, 30) || 'Flexible',
        foodPreference: str(p.foodPreference, 30) || 'Flexible',
        cleanliness: str(p.cleanliness, 30) || 'Neat & Tidy',
        studyHabit: str(p.studyHabit, 30) || 'Quiet Room',
        moveInMonth: str(p.moveInMonth, 40) || 'Jan 2027',
        bio: str(p.bio, 400),
        verifiedStudent: Boolean(existing?.verifiedStudent),
        photoUrl: typeof p.photoUrl === 'string' && isSafeMediaUrl(p.photoUrl) ? p.photoUrl.trim() : '',
        lookingForRoommate: Boolean(p.lookingForRoommate),
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      };
    }

    if (body.privateData && typeof body.privateData === 'object') {
      const priv = body.privateData;
      const existing = store.users[user.uid];
      store.users[user.uid] = {
        uid: user.uid,
        email: str(priv.email, 160),
        phone: str(priv.phone, 24) || user.phone,
        universityEmail: str(priv.universityEmail, 160),
        studentIdCode: str(priv.studentIdCode, 64),
        emergencyContact: str(priv.emergencyContact, 120),
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      };
    }

    persistStore(store);
    res.json({
      profile: store.profiles[user.uid] ?? null,
      privateProfile: store.users[user.uid] ?? null,
    });
  });

  // Create Hostel Booking
  router.post('/wa/bookings', waJsonParser, (req: Request, res: Response) => {
    const user = requireWaAuth(req, res);
    if (!user) return;
    const store = loadStore();
    const now = Date.now();
    const body = (req.body || {}) as Record<string, unknown>;
    const bookingId = sanitizeId(`bk_${now}_${crypto.randomBytes(4).toString('hex')}`);
    const hostelId = sanitizeId(str(body.hostelId, 64));
    const roommateNote = str(body.roommateNote, 240);
    const studentPhone = str(body.studentPhone, 24) || user.phone;
    if (
      containsPotentialAadhaarNumber(roommateNote) ||
      containsPotentialAadhaarNumber(studentPhone)
    ) {
      res.status(400).json({
        error: 'For your safety under the Aadhaar Act, please remove any 12-digit Aadhaar number.',
      });
      return;
    }

    const matchedHostel = store.hostels.find((h) => h.id === hostelId);
    const matchedContact = store.hostelContacts[hostelId];
    const authoritativeOwnerId =
      str(matchedContact?.ownerId, 128) ||
      str(matchedHostel?.ownerId, 128) ||
      str(body.ownerId, 128);
    const isShortStay = body.stayType === 'short_stay';
    const monthlyRent = num(body.monthlyRent, 1000, 150000, 10000);
    const authoritativeDeposit =
      matchedHostel && !isShortStay && typeof matchedHostel.securityDeposit === 'number'
        ? matchedHostel.securityDeposit
        : num(body.securityDeposit, 0, 300000, isShortStay ? 0 : 10000);

    const record = {
      id: bookingId,
      userId: user.uid,
      studentName: str(body.studentName, 80) || user.displayName || 'Student',
      studentPhone,
      studentEmail: str(body.studentEmail, 160),
      studentCollege: str(body.studentCollege, 120),
      hostelId,
      hostelName: str(body.hostelName, 120),
      city: str(body.city, 60),
      area: str(body.area, 80),
      hostelAddress: str(body.hostelAddress, 200),
      wardenName: str(body.wardenName, 80),
      ownerId: authoritativeOwnerId,
      roomType: str(body.roomType, 40),
      monthlyRent,
      securityDeposit: authoritativeDeposit,
      durationMonths: Math.round(num(body.durationMonths, 1, 24, 6)),
      ...(body.stayType === 'short_stay' || body.stayType === 'monthly'
        ? { stayType: body.stayType }
        : {}),
      ...(isShortStay && body.durationDays !== undefined
        ? { durationDays: clampShortStayDays(Number(body.durationDays)) }
        : {}),
      ...(body.durationLabel ? { durationLabel: str(body.durationLabel, 40) } : {}),
      ...(isShortStay && body.nightlyRate !== undefined
        ? { nightlyRate: clampNightlyRateINR(Number(body.nightlyRate), monthlyRent) }
        : {}),
      ...(body.stayTotalINR !== undefined
        ? { stayTotalINR: Math.round(num(body.stayTotalINR, 100, 500000, monthlyRent)) }
        : {}),
      moveInDate: str(body.moveInDate, 32),
      roommateNote,
      status: 'Confirmed',
      createdAt: now,
      updatedAt: now,
    };
    store.bookings.unshift(record);
    persistStore(store);

    const ownerContact = matchedContact ?? null;
    res.status(201).json({ booking: record, ownerContact });
  });

  // Cancel Hostel Booking
  router.post('/wa/bookings/:id/cancel', (req: Request, res: Response) => {
    const user = requireWaAuth(req, res);
    if (!user) return;
    const store = loadStore();
    const targetId = sanitizeId(String(req.params.id || ''));
    const idx = store.bookings.findIndex(
      (b) => b.id === targetId && b.userId === user.uid
    );
    if (idx === -1) {
      res.status(404).json({ error: 'Booking not found.' });
      return;
    }
    if (store.bookings[idx].status !== 'Confirmed') {
      res.status(409).json({ error: 'Only confirmed bookings can be cancelled.' });
      return;
    }
    store.bookings[idx] = {
      ...store.bookings[idx],
      status: 'Cancelled',
      updatedAt: Date.now(),
    };
    persistStore(store);
    res.json({ booking: store.bookings[idx] });
  });

  // Protected Hostel Owner Contact (only if caller is owner or has confirmed booking)
  router.get('/wa/hostel-contact/:hostelId', (req: Request, res: Response) => {
    const user = requireWaAuth(req, res);
    if (!user) return;
    const store = loadStore();
    const hostelId = sanitizeId(String(req.params.hostelId || ''));
    const contact = store.hostelContacts[hostelId];
    if (!contact) {
      res.status(404).json({ error: 'Contact not found.' });
      return;
    }
    const isOwner = contact.ownerId === user.uid;
    const hasBooking = store.bookings.some(
      (b) => b.userId === user.uid && b.hostelId === hostelId && b.status === 'Confirmed'
    );
    if (!isOwner && !hasBooking) {
      res.status(403).json({ error: 'Confirmed booking required to view owner contact.' });
      return;
    }
    res.json({ contact });
  });

  // Create Home/Room Rental Booking
  router.post('/wa/rental-bookings', waJsonParser, (req: Request, res: Response) => {
    const user = requireWaAuth(req, res);
    if (!user) return;
    const store = loadStore();
    const now = Date.now();
    const body = (req.body || {}) as Record<string, unknown>;
    const bookingId = sanitizeId(`rb_${now}_${crypto.randomBytes(4).toString('hex')}`);
    const rentalId = sanitizeId(str(body.rentalId, 64));
    const notes = str(body.notes, 240);
    const tenantPhone = str(body.tenantPhone, 24) || user.phone;
    if (
      containsPotentialAadhaarNumber(notes) ||
      containsPotentialAadhaarNumber(tenantPhone)
    ) {
      res.status(400).json({
        error: 'For your safety under the Aadhaar Act, please remove any 12-digit Aadhaar number.',
      });
      return;
    }

    const matchedRental = store.rentals.find((r) => r.id === rentalId);
    const matchedContact = store.rentalContacts[rentalId];
    const authoritativeOwnerId =
      str(matchedContact?.ownerId, 128) ||
      str(matchedRental?.ownerId, 128) ||
      str(body.ownerId, 128);

    const record = {
      id: bookingId,
      userId: user.uid,
      tenantName: str(body.tenantName, 80) || user.displayName || 'Resident',
      tenantEmail: str(body.tenantEmail, 160),
      tenantPhone,
      rentalId,
      rentalTitle: str(body.rentalTitle, 140),
      category: str(body.category, 60),
      city: str(body.city, 60),
      area: str(body.area, 80),
      address: str(body.address, 200),
      monthlyRent: num(body.monthlyRent, 1000, 250000, 12000),
      securityDeposit: num(body.securityDeposit, 0, 500000, 24000),
      maintenanceMonthly: num(body.maintenanceMonthly, 0, 50000, 0),
      leaseMonths: Math.round(num(body.leaseMonths, 1, 36, 11)),
      moveInDate: str(body.moveInDate, 32),
      occupantsCount: Math.round(num(body.occupantsCount, 1, 8, 1)),
      notes,
      ownerId: authoritativeOwnerId,
      ownerName: matchedContact ? str(matchedContact.ownerName, 80) : str(body.ownerName, 80),
      ownerPhone: matchedContact ? str(matchedContact.ownerPhone, 24) : str(body.ownerPhone, 24),
      ownerEmail: matchedContact ? str(matchedContact.ownerEmail, 160) : str(body.ownerEmail, 160),
      status: 'Confirmed',
      createdAt: now,
      updatedAt: now,
    };
    store.rentalBookings.unshift(record);
    persistStore(store);

    const ownerContact = matchedContact ?? null;
    res.status(201).json({ booking: record, ownerContact });
  });

  // Cancel Home/Room Rental Booking
  router.post('/wa/rental-bookings/:id/cancel', (req: Request, res: Response) => {
    const user = requireWaAuth(req, res);
    if (!user) return;
    const store = loadStore();
    const targetId = sanitizeId(String(req.params.id || ''));
    const idx = store.rentalBookings.findIndex(
      (b) => b.id === targetId && b.userId === user.uid
    );
    if (idx === -1) {
      res.status(404).json({ error: 'Rental booking not found.' });
      return;
    }
    if (store.rentalBookings[idx].status !== 'Confirmed') {
      res.status(409).json({ error: 'Only confirmed rental bookings can be cancelled.' });
      return;
    }
    store.rentalBookings[idx] = {
      ...store.rentalBookings[idx],
      status: 'Cancelled',
      updatedAt: Date.now(),
    };
    persistStore(store);
    res.json({ booking: store.rentalBookings[idx] });
  });

  // Protected Homeowner Contact
  router.get('/wa/rental-contact/:rentalId', (req: Request, res: Response) => {
    const user = requireWaAuth(req, res);
    if (!user) return;
    const store = loadStore();
    const rentalId = sanitizeId(String(req.params.rentalId || ''));
    const contact = store.rentalContacts[rentalId];
    if (!contact) {
      res.status(404).json({ error: 'Contact not found.' });
      return;
    }
    const isOwner = contact.ownerId === user.uid;
    const hasBooking = store.rentalBookings.some(
      (b) => b.userId === user.uid && b.rentalId === rentalId && b.status === 'Confirmed'
    );
    if (!isOwner && !hasBooking) {
      res.status(403).json({ error: 'Confirmed booking required to view homeowner contact.' });
      return;
    }
    res.json({ contact });
  });

  // Create Owner Subscription (starts Pending Verification until payment is verified)
  router.post('/wa/subscriptions', waJsonParser, (req: Request, res: Response) => {
    const user = requireWaAuth(req, res);
    if (!user) return;
    const store = loadStore();
    const now = Date.now();
    const body = (req.body || {}) as Record<string, unknown>;
    const subId = sanitizeId(`sub_${now}_${crypto.randomBytes(4).toString('hex')}`);

    const record = {
      id: subId,
      ownerId: user.uid,
      ownerName: str(body.ownerName, 80) || user.displayName || 'Property Owner',
      businessName: str(body.businessName, 120) || 'Verified Property Partner',
      email: str(body.email, 160),
      phone: str(body.phone, 24) || user.phone,
      gstOrRegNo: str(body.gstOrRegNo, 40),
      planTier: enumVal(body.planTier, ALLOWED_PLAN_TIERS, 'Starter'),
      billingCycle: enumVal(body.billingCycle, ALLOWED_BILLING_CYCLES, 'Monthly'),
      amountINR: num(body.amountINR, 99, 200000, 999),
      status: 'Pending Verification',
      renewalDate: str(body.renewalDate, 32),
      createdAt: now,
      updatedAt: now,
    };
    store.subscriptions.unshift(record);
    persistStore(store);
    res.status(201).json({ subscription: record });
  });

  // Update Owner Subscription (allow cancellation only; plan upgrades require verified payment checkout)
  router.patch('/wa/subscriptions/:id', waJsonParser, (req: Request, res: Response) => {
    const user = requireWaAuth(req, res);
    if (!user) return;
    const store = loadStore();
    const targetId = sanitizeId(String(req.params.id || ''));
    const idx = store.subscriptions.findIndex(
      (s) => s.id === targetId && s.ownerId === user.uid
    );
    if (idx === -1) {
      res.status(404).json({ error: 'Subscription not found.' });
      return;
    }
    const existing = store.subscriptions[idx];
    if (existing.status === 'Cancelled') {
      res.status(400).json({ error: 'Cancelled subscriptions cannot be modified.' });
      return;
    }
    const body = (req.body || {}) as Record<string, unknown>;
    if (body.status !== 'Cancelled') {
      res.status(403).json({
        error: 'Plan changes require verified payment checkout with a Google Owner account.',
      });
      return;
    }
    store.subscriptions[idx] = {
      ...existing,
      status: 'Cancelled',
      updatedAt: Date.now(),
    };
    persistStore(store);
    res.json({ subscription: store.subscriptions[idx] });
  });

  // Create Owner Hostel + Protected Contact
  router.post('/wa/hostels', waJsonParser, (req: Request, res: Response) => {
    const user = requireWaAuth(req, res);
    if (!user) return;
    const store = loadStore();
    const now = Date.now();
    const ownedCount = store.hostels.filter((item) => item.ownerId === user.uid).length;
    if (ownedCount >= MAX_OWNER_LISTINGS) {
      res.status(429).json({ error: 'Maximum listing limit reached for this account.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      hostel?: Record<string, unknown>;
      contact?: Record<string, unknown> | null;
    };
    const h = body.hostel && typeof body.hostel === 'object' ? body.hostel : {};
    const hostelId = sanitizeId(`oh_${now}_${crypto.randomBytes(4).toString('hex')}`);
    const rawVideoUrl = typeof h.videoUrl === 'string' ? h.videoUrl.trim() : '';

    const hName = str(h.name, 120);
    const hCity = str(h.city, 60);
    const hAddress = str(h.address, 200);
    if (hName.length < 2 || hCity.length < 2 || hAddress.length < 5) {
      res.status(400).json({ error: 'Hostel name, city, and full address are required.' });
      return;
    }
    if (containsPotentialAadhaarNumber(str(h.description, 500))) {
      res.status(400).json({
        error: 'For safety under the Aadhaar Act, please remove any 12-digit Aadhaar number from the listing.',
      });
      return;
    }
    const triplePrice = num(h.triplePrice, 2000, 100000, 7500);
    const twinPrice = num(h.twinPrice, 2000, 120000, 9500);
    const singlePrice = num(h.singlePrice, 2000, 150000, 13000);

    const hostel = {
      id: hostelId,
      ownerId: user.uid,
      name: hName,
      city: hCity,
      state: str(h.state, 60),
      region: enumVal(h.region, ALLOWED_REGIONS, 'South'),
      area: str(h.area, 80),
      address: hAddress,
      nearbyCampus: str(h.nearbyCampus, 120),
      distanceToCampusKm: num(h.distanceToCampusKm, 0.1, 30, 1.0),
      genderPolicy: enumVal(h.genderPolicy, ALLOWED_GENDER_POLICIES, 'Co-ed'),
      triplePrice,
      twinPrice,
      singlePrice,
      ...(h.shortStayTriplePrice !== undefined
        ? { shortStayTriplePrice: clampNightlyRateINR(Number(h.shortStayTriplePrice), triplePrice) }
        : {}),
      ...(h.shortStayTwinPrice !== undefined
        ? { shortStayTwinPrice: clampNightlyRateINR(Number(h.shortStayTwinPrice), twinPrice) }
        : {}),
      ...(h.shortStaySinglePrice !== undefined
        ? { shortStaySinglePrice: clampNightlyRateINR(Number(h.shortStaySinglePrice), singlePrice) }
        : {}),
      securityDeposit: num(h.securityDeposit, 0, 300000, 10000),
      availableBeds: Math.round(num(h.availableBeds, 1, 500, 10)),
      curfew: str(h.curfew, 100) || '11:00 PM',
      wardenName: str(h.wardenName, 80),
      description: str(h.description, 500),
      facilities: strList(h.facilities, 12, 60),
      photoUrls: sanitizeMediaUrlList(h.photoUrls, 6),
      videoUrl: rawVideoUrl && isSafeMediaUrl(rawVideoUrl) ? rawVideoUrl : '',
      planTier: enumVal(h.planTier, ALLOWED_PLAN_TIERS, 'Starter'),
      active: true,
      createdAt: now,
      updatedAt: now,
    };
    store.hostels.unshift(hostel);
    if (body.contact && typeof body.contact === 'object') {
      const c = body.contact;
      store.hostelContacts[hostelId] = {
        hostelId,
        ownerId: user.uid,
        ownerName: str(c.ownerName, 80),
        businessName: str(c.businessName, 120),
        ownerPhone: str(c.ownerPhone, 24) || user.phone,
        ownerEmail: str(c.ownerEmail, 160),
        wardenName: str(c.wardenName, 80),
        wardenPhone: str(c.wardenPhone, 24),
        address: str(c.address, 200),
        curfew: str(c.curfew, 100),
        checkInInstructions: str(c.checkInInstructions, 400),
        createdAt: now,
        updatedAt: now,
      };
    }
    persistStore(store);
    res.status(201).json({ hostel });
  });

  // Update Owner Hostel
  router.patch('/wa/hostels/:id', waJsonParser, (req: Request, res: Response) => {
    const user = requireWaAuth(req, res);
    if (!user) return;
    const store = loadStore();
    const targetId = sanitizeId(String(req.params.id || ''));
    const idx = store.hostels.findIndex(
      (h) => h.id === targetId && h.ownerId === user.uid
    );
    if (idx === -1) {
      res.status(404).json({ error: 'Hostel listing not found.' });
      return;
    }
    const body = (req.body || {}) as Record<string, unknown>;
    const existing = store.hostels[idx];
    store.hostels[idx] = {
      ...existing,
      ...(typeof body.active === 'boolean' ? { active: body.active } : {}),
      ...(body.availableBeds !== undefined
        ? { availableBeds: num(body.availableBeds, 1, 500, 10) }
        : {}),
      ...(body.triplePrice !== undefined
        ? { triplePrice: num(body.triplePrice, 2000, 100000, 7500) }
        : {}),
      ...(body.twinPrice !== undefined
        ? { twinPrice: num(body.twinPrice, 2000, 120000, 9500) }
        : {}),
      ...(body.singlePrice !== undefined
        ? { singlePrice: num(body.singlePrice, 2000, 150000, 13000) }
        : {}),
      ...(body.shortStayTriplePrice !== undefined
        ? {
            shortStayTriplePrice: clampNightlyRateINR(
              Number(body.shortStayTriplePrice),
              Number(body.triplePrice ?? existing.triplePrice) || 7500
            ),
          }
        : {}),
      ...(body.shortStayTwinPrice !== undefined
        ? {
            shortStayTwinPrice: clampNightlyRateINR(
              Number(body.shortStayTwinPrice),
              Number(body.twinPrice ?? existing.twinPrice) || 9500
            ),
          }
        : {}),
      ...(body.shortStaySinglePrice !== undefined
        ? {
            shortStaySinglePrice: clampNightlyRateINR(
              Number(body.shortStaySinglePrice),
              Number(body.singlePrice ?? existing.singlePrice) || 13000
            ),
          }
        : {}),
      updatedAt: Date.now(),
    };
    persistStore(store);
    res.json({ hostel: store.hostels[idx] });
  });

  // Delete Owner Hostel
  router.delete('/wa/hostels/:id', (req: Request, res: Response) => {
    const user = requireWaAuth(req, res);
    if (!user) return;
    const store = loadStore();
    const targetId = sanitizeId(String(req.params.id || ''));
    const before = store.hostels.length;
    store.hostels = store.hostels.filter(
      (h) => !(h.id === targetId && h.ownerId === user.uid)
    );
    if (store.hostels.length === before) {
      res.status(404).json({ error: 'Hostel listing not found.' });
      return;
    }
    delete store.hostelContacts[targetId];
    persistStore(store);
    res.json({ deleted: true });
  });

  // Create Owner Home/Room Rental + Protected Contact
  router.post('/wa/rentals', waJsonParser, (req: Request, res: Response) => {
    const user = requireWaAuth(req, res);
    if (!user) return;
    const store = loadStore();
    const now = Date.now();
    const ownedCount = store.rentals.filter((item) => item.ownerId === user.uid).length;
    if (ownedCount >= MAX_OWNER_LISTINGS) {
      res.status(429).json({ error: 'Maximum listing limit reached for this account.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      rental?: Record<string, unknown>;
      contact?: Record<string, unknown> | null;
    };
    const r = body.rental && typeof body.rental === 'object' ? body.rental : {};
    const rentalId = sanitizeId(`or_${now}_${crypto.randomBytes(4).toString('hex')}`);
    const rTitle = str(r.title, 140);
    const rCity = str(r.city, 60);
    const rAddress = str(r.address, 200);
    const rDescription = str(r.description, 500);
    if (rTitle.length < 2 || rCity.length < 2 || rAddress.length < 5) {
      res.status(400).json({ error: 'Listing title, city, and full address are required.' });
      return;
    }
    if (containsPotentialAadhaarNumber(rDescription)) {
      res.status(400).json({
        error: 'For safety under the Aadhaar Act, please remove any 12-digit Aadhaar number from the listing.',
      });
      return;
    }

    const rental = {
      id: rentalId,
      ownerId: user.uid,
      ownerDisplayName: str(r.ownerDisplayName, 80) || user.displayName || 'Owner',
      title: rTitle,
      category: enumVal(r.category, ALLOWED_RENTAL_CATEGORIES, 'Private Room'),
      city: rCity,
      state: str(r.state, 60),
      region: enumVal(r.region, ALLOWED_REGIONS, 'South'),
      area: str(r.area, 80),
      address: str(r.address, 200),
      nearbyLandmark: str(r.nearbyLandmark, 120),
      furnishing: enumVal(r.furnishing, ALLOWED_FURNISHING, 'Semi-Furnished'),
      tenantPreference: enumVal(r.tenantPreference, ALLOWED_TENANT_PREF, 'Students & Working'),
      bedrooms: Math.round(num(r.bedrooms, 1, 10, 1)),
      bathrooms: Math.round(num(r.bathrooms, 1, 10, 1)),
      areaSqFt: Math.round(num(r.areaSqFt, 80, 10000, 500)),
      monthlyRent: num(r.monthlyRent, 1000, 250000, 12000),
      securityDeposit: num(r.securityDeposit, 0, 500000, 24000),
      maintenanceMonthly: num(r.maintenanceMonthly, 0, 50000, 0),
      minLeaseMonths: Math.round(num(r.minLeaseMonths, 1, 36, 11)),
      availableFrom: str(r.availableFrom, 60),
      amenities: strList(r.amenities, 12, 60),
      description: str(r.description, 500),
      photoUrls: sanitizeMediaUrlList(r.photoUrls, 6),
      planTier: enumVal(r.planTier, ALLOWED_PLAN_TIERS, 'Starter'),
      active: true,
      createdAt: now,
      updatedAt: now,
    };
    store.rentals.unshift(rental);
    if (body.contact && typeof body.contact === 'object') {
      const c = body.contact;
      store.rentalContacts[rentalId] = {
        rentalId,
        ownerId: user.uid,
        ownerName: str(c.ownerName, 80),
        ownerPhone: str(c.ownerPhone, 24) || user.phone,
        ownerEmail: str(c.ownerEmail, 160),
        address: str(c.address, 200),
        checkInInstructions: str(c.checkInInstructions, 400),
        createdAt: now,
        updatedAt: now,
      };
    }
    persistStore(store);
    res.status(201).json({ rental });
  });

  // Update Owner Rental
  router.patch('/wa/rentals/:id', waJsonParser, (req: Request, res: Response) => {
    const user = requireWaAuth(req, res);
    if (!user) return;
    const store = loadStore();
    const targetId = sanitizeId(String(req.params.id || ''));
    const idx = store.rentals.findIndex(
      (r) => r.id === targetId && r.ownerId === user.uid
    );
    if (idx === -1) {
      res.status(404).json({ error: 'Rental listing not found.' });
      return;
    }
    const body = (req.body || {}) as Record<string, unknown>;
    const existing = store.rentals[idx];
    store.rentals[idx] = {
      ...existing,
      ...(typeof body.active === 'boolean' ? { active: body.active } : {}),
      ...(body.monthlyRent !== undefined
        ? { monthlyRent: num(body.monthlyRent, 1000, 250000, 12000) }
        : {}),
      ...(body.securityDeposit !== undefined
        ? { securityDeposit: num(body.securityDeposit, 0, 500000, 24000) }
        : {}),
      ...(body.maintenanceMonthly !== undefined
        ? { maintenanceMonthly: num(body.maintenanceMonthly, 0, 50000, 0) }
        : {}),
      ...(body.availableFrom !== undefined
        ? { availableFrom: str(body.availableFrom, 60) }
        : {}),
      updatedAt: Date.now(),
    };
    persistStore(store);
    res.json({ rental: store.rentals[idx] });
  });

  // Delete Owner Rental
  router.delete('/wa/rentals/:id', (req: Request, res: Response) => {
    const user = requireWaAuth(req, res);
    if (!user) return;
    const store = loadStore();
    const targetId = sanitizeId(String(req.params.id || ''));
    const before = store.rentals.length;
    store.rentals = store.rentals.filter(
      (r) => !(r.id === targetId && r.ownerId === user.uid)
    );
    if (store.rentals.length === before) {
      res.status(404).json({ error: 'Rental listing not found.' });
      return;
    }
    delete store.rentalContacts[targetId];
    persistStore(store);
    res.json({ deleted: true });
  });

  // Add Review
  router.post('/wa/reviews', waJsonParser, (req: Request, res: Response) => {
    const user = requireWaAuth(req, res);
    if (!user) return;
    const store = loadStore();
    const now = Date.now();
    const body = (req.body || {}) as Record<string, unknown>;
    const reviewId = sanitizeId(`rev_${now}_${crypto.randomBytes(4).toString('hex')}`);
    const authorName = str(body.authorName, 80) || user.displayName || 'Verified Resident';
    const comment = str(body.comment, 500);
    if (comment.length < 5) {
      res.status(400).json({ error: 'Please write at least 5 characters for your review.' });
      return;
    }
    if (containsPotentialAadhaarNumber(authorName) || containsPotentialAadhaarNumber(comment)) {
      res.status(400).json({
        error: 'For your safety under the Aadhaar Act, please remove any 12-digit Aadhaar number from your review.',
      });
      return;
    }
    const review = {
      id: reviewId,
      userId: user.uid,
      authorName,
      authorCollege: str(body.authorCollege, 120) || 'WhatsApp Verified',
      hostelId: sanitizeId(str(body.hostelId, 64)),
      rating: Math.round(num(body.rating, 1, 5, 5)),
      comment,
      verifiedStay: true,
      createdAt: now,
    };
    store.reviews.unshift(review);
    store.reviews = store.reviews.slice(0, MAX_REVIEWS_STORED);
    persistStore(store);
    res.status(201).json({ review });
  });

  // Delete Review
  router.delete('/wa/reviews/:id', (req: Request, res: Response) => {
    const user = requireWaAuth(req, res);
    if (!user) return;
    const store = loadStore();
    const targetId = sanitizeId(String(req.params.id || ''));
    const before = store.reviews.length;
    store.reviews = store.reviews.filter(
      (r) => !(r.id === targetId && r.userId === user.uid)
    );
    if (store.reviews.length === before) {
      res.status(404).json({ error: 'Review not found.' });
      return;
    }
    persistStore(store);
    res.json({ deleted: true });
  });

  return router;
}
