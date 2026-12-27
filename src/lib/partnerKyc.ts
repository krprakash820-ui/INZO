import type {
  BillingCycle,
  OwnerPlanTier,
  PartnerAccountType,
  PartnerApplication,
  PartnerApplicationStatus,
} from '../types/campus';

export const PARTNER_ACTIVATION_SLA_HOURS = 24;
export const SAFE_KYC_FILE_URL_RE = /^\/api\/partner-kyc\/file\/[a-f0-9-]{36}\.(jpg|png|webp)$/;
export const AADHAAR_LAST4_RE = /^[0-9]{4}$/;
export const PIN_CODE_RE = /^[1-9][0-9]{5}$/;
export const PAN_FULL_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
export const PAN_LAST4_RE = /^[0-9]{3}[A-Z]$/;
export const DOB_RE = /^\d{4}-\d{2}-\d{2}$/;

export const PARTNER_ACCOUNT_TYPES: PartnerAccountType[] = [
  'Hostel / PG Owner',
  'Room / Home Landlord',
  'Property Manager',
  'Verified Agent / Broker',
];

export function extractDigits(raw: string | null | undefined): string {
  return String(raw ?? '').replace(/\D/g, '');
}

export function isValidAadhaarNumber(raw: string | null | undefined): boolean {
  const digits = extractDigits(raw);
  return digits.length === 12;
}

/**
 * Extracts only the last 4 digits of a 12-digit Aadhaar number so full
 * Aadhaar numbers are never stored in Firestore.
 */
export function maskAadhaarLast4(raw: string | null | undefined): string {
  const digits = extractDigits(raw);
  if (digits.length !== 12) return '';
  return digits.slice(-4);
}

export function formatMaskedAadhaar(last4: string | null | undefined): string {
  const clean = extractDigits(last4).slice(-4);
  if (clean.length !== 4) return 'XXXX XXXX XXXX';
  return `XXXX XXXX ${clean}`;
}

export function formatAadhaarInputDisplay(raw: string): string {
  const digits = extractDigits(raw).slice(0, 12);
  return digits.replace(/(\d{4})(?=\d)/g, '$1 ');
}

export function normalizePanInput(raw: string | null | undefined): string {
  return String(raw ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 10);
}

export function isValidPanNumber(raw: string | null | undefined): boolean {
  return PAN_FULL_RE.test(normalizePanInput(raw));
}

/**
 * Extracts only the last 4 characters of a valid 10-character PAN so full
 * PAN numbers are never stored in Firestore.
 */
export function maskPanLast4(raw: string | null | undefined): string {
  const clean = normalizePanInput(raw);
  if (!PAN_FULL_RE.test(clean)) return '';
  return clean.slice(-4);
}

export function formatMaskedPan(last4: string | null | undefined): string {
  const clean = String(last4 ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(-4);
  if (clean.length !== 4) return 'XXXXXX----';
  return `XXXXXX${clean}`;
}

export function isValidPinCode(raw: string | null | undefined): boolean {
  return PIN_CODE_RE.test(extractDigits(raw));
}

export function computeAgeYears(
  dob: string | null | undefined,
  nowDate: Date = new Date()
): number | null {
  const clean = String(dob ?? '').trim();
  if (!DOB_RE.test(clean)) return null;
  const [y, m, d] = clean.split('-').map(Number);
  if (!y || !m || !d || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const parsed = new Date(Date.UTC(y, m - 1, d));
  if (
    parsed.getUTCFullYear() !== y ||
    parsed.getUTCMonth() !== m - 1 ||
    parsed.getUTCDate() !== d
  ) {
    return null;
  }
  let age = nowDate.getUTCFullYear() - y;
  const monthDiff = nowDate.getUTCMonth() - (m - 1);
  if (monthDiff < 0 || (monthDiff === 0 && nowDate.getUTCDate() < d)) {
    age -= 1;
  }
  return age;
}

export function isAdultDob(dob: string | null | undefined, nowDate: Date = new Date()): boolean {
  const age = computeAgeYears(dob, nowDate);
  return age !== null && age >= 18 && age <= 100;
}

export function isSafeKycFileUrl(url: string | null | undefined): boolean {
  return typeof url === 'string' && SAFE_KYC_FILE_URL_RE.test(url.trim());
}

export interface PartnerApplicationFormInput {
  fullName: string;
  fatherOrGuardianName: string;
  dob: string;
  partnerType: PartnerAccountType;
  businessName: string;
  phone: string;
  emergencyContactName: string;
  emergencyContactPhone: string;
  email: string;
  state: string;
  city: string;
  pinCode: string;
  address: string;
  gstOrRegNo?: string;
  aadhaarNumber?: string;
  panNumber?: string;
  aadhaarFrontUrl?: string;
  aadhaarBackUrl?: string;
  selfieUrl: string;
  consentAccepted: boolean;
  reuseExistingMaskedAadhaar?: string;
  reuseExistingMaskedPan?: string;
  nowDate?: Date;
}

export function validatePartnerApplicationForm(
  input: PartnerApplicationFormInput
):
  | { ok: true; aadhaarLast4: string; panLast4: string; pinCode: string }
  | { ok: false; error: string } {
  const fullName = input.fullName.trim();
  if (fullName.length < 2 || fullName.length > 80) {
    return { ok: false, error: 'Enter your full legal name (2–80 characters).' };
  }

  const fatherOrGuardianName = input.fatherOrGuardianName.trim();
  if (fatherOrGuardianName.length < 2 || fatherOrGuardianName.length > 80) {
    return {
      ok: false,
      error: "Enter your Father's / Guardian's full name for identity safety verification.",
    };
  }

  if (!isAdultDob(input.dob, input.nowDate)) {
    return {
      ok: false,
      error: 'Enter a valid Date of Birth. INZO Partners must be at least 18 years old.',
    };
  }

  if (!PARTNER_ACCOUNT_TYPES.includes(input.partnerType)) {
    return { ok: false, error: 'Select your Partner Role / Account Type.' };
  }

  const businessName = input.businessName.trim();
  if (businessName.length < 2 || businessName.length > 120) {
    return { ok: false, error: 'Enter your business, hostel, or partner name (2–120 characters).' };
  }

  const phoneDigits = extractDigits(input.phone);
  if (phoneDigits.length < 10 || phoneDigits.length > 15) {
    return { ok: false, error: 'Enter a valid primary mobile number (10–15 digits).' };
  }

  const emergencyName = input.emergencyContactName.trim();
  if (emergencyName.length < 2 || emergencyName.length > 80) {
    return {
      ok: false,
      error: 'Enter an Emergency / Alternate Contact Name (family member or manager) for safety.',
    };
  }

  const emergencyDigits = extractDigits(input.emergencyContactPhone);
  if (emergencyDigits.length < 10 || emergencyDigits.length > 15) {
    return { ok: false, error: 'Enter a valid Emergency / Alternate Mobile Number (10–15 digits).' };
  }

  if (emergencyDigits.slice(-10) === phoneDigits.slice(-10)) {
    return {
      ok: false,
      error: 'Emergency / Alternate Mobile Number must be different from your primary mobile number.',
    };
  }

  const email = input.email.trim();
  if (email.length < 5 || !email.includes('@') || !email.includes('.')) {
    return { ok: false, error: 'Enter a valid email address for partner verification updates.' };
  }

  if (input.state.trim().length < 2) {
    return { ok: false, error: 'Select your State or Union Territory.' };
  }

  if (input.city.trim().length < 2) {
    return { ok: false, error: 'Select or enter your District / City.' };
  }

  const pinCode = extractDigits(input.pinCode);
  if (!PIN_CODE_RE.test(pinCode)) {
    return { ok: false, error: 'Enter a valid 6-digit Indian PIN Code (e.g., 800001).' };
  }

  if (input.address.trim().length < 10 || input.address.trim().length > 260) {
    return { ok: false, error: 'Enter your complete residential or office address (at least 10 characters).' };
  }

  let aadhaarLast4 = '';
  if (input.aadhaarNumber?.trim()) {
    aadhaarLast4 = maskAadhaarLast4(input.aadhaarNumber);
  } else if (
    input.reuseExistingMaskedAadhaar &&
    AADHAAR_LAST4_RE.test(input.reuseExistingMaskedAadhaar)
  ) {
    aadhaarLast4 = input.reuseExistingMaskedAadhaar;
  }

  let panLast4 = '';
  if (input.panNumber?.trim()) {
    panLast4 = maskPanLast4(input.panNumber);
  } else if (
    input.reuseExistingMaskedPan &&
    PAN_LAST4_RE.test(input.reuseExistingMaskedPan)
  ) {
    panLast4 = input.reuseExistingMaskedPan;
  }

  if (!isSafeKycFileUrl(input.selfieUrl)) {
    return {
      ok: false,
      error: 'Upload your clear Selfie / Face Photo so Admin & Staff can verify your identity.',
    };
  }

  if (!input.consentAccepted) {
    return {
      ok: false,
      error: 'Please accept the Safety Declaration confirming accurate details, 18+ age, and 24-hour verification.',
    };
  }

  return { ok: true, aadhaarLast4, panLast4, pinCode };
}

export interface VerificationSlaStatus {
  deadlineIso: string;
  remainingMs: number;
  remainingHours: number;
  remainingMinutes: number;
  isOverdue: boolean;
  label: string;
}

export function computeVerificationSla(
  submittedAtIso: string | null | undefined,
  nowMs: number = Date.now()
): VerificationSlaStatus {
  const parsed = submittedAtIso ? Date.parse(submittedAtIso) : NaN;
  const startMs = Number.isFinite(parsed) ? parsed : nowMs;
  const deadlineMs = startMs + PARTNER_ACTIVATION_SLA_HOURS * 60 * 60 * 1000;
  const remainingMs = deadlineMs - nowMs;

  if (remainingMs <= 0) {
    const overdueHours = Math.max(1, Math.floor(Math.abs(remainingMs) / (60 * 60 * 1000)));
    return {
      deadlineIso: new Date(deadlineMs).toISOString(),
      remainingMs: 0,
      remainingHours: 0,
      remainingMinutes: 0,
      isOverdue: true,
      label: `Overdue by ${overdueHours}h (Priority review)`,
    };
  }

  const remainingHours = Math.floor(remainingMs / (60 * 60 * 1000));
  const remainingMinutes = Math.floor((remainingMs % (60 * 60 * 1000)) / (60 * 1000));

  return {
    deadlineIso: new Date(deadlineMs).toISOString(),
    remainingMs,
    remainingHours,
    remainingMinutes,
    isOverdue: false,
    label:
      remainingHours > 0
        ? `Activates within ${remainingHours}h ${remainingMinutes}m`
        : `Activates within ${Math.max(1, remainingMinutes)}m`,
  };
}

export function filterPartnerApplications(
  applications: PartnerApplication[],
  filters: {
    status?: 'all' | PartnerApplicationStatus;
    state?: string;
    query?: string;
  }
): PartnerApplication[] {
  const status = filters.status ?? 'all';
  const stateFilter = (filters.state ?? '').trim().toLowerCase();
  const q = (filters.query ?? '').trim().toLowerCase();

  return applications.filter((app) => {
    if (status !== 'all' && app.verificationStatus !== status) return false;
    if (stateFilter && stateFilter !== 'all' && app.state.trim().toLowerCase() !== stateFilter) {
      return false;
    }
    if (!q) return true;
    return `${app.fullName} ${app.fatherOrGuardianName || ''} ${app.businessName} ${app.partnerType || ''} ${app.email} ${app.phone} ${app.emergencyContactPhone || ''} ${app.state} ${app.city} ${app.pinCode || ''} ${app.aadhaarLast4} ${app.panLast4 || ''} ${app.uid} ${app.planTier}`
      .toLowerCase()
      .includes(q);
  });
}

export function summarizePartnerApplications(
  applications: Pick<PartnerApplication, 'verificationStatus' | 'submittedAtIso'>[],
  nowMs: number = Date.now()
): {
  total: number;
  pending: number;
  approved: number;
  rejected: number;
  overdue: number;
} {
  let pending = 0;
  let approved = 0;
  let rejected = 0;
  let overdue = 0;

  for (const app of applications) {
    if (app.verificationStatus === 'Pending Verification') {
      pending += 1;
      if (computeVerificationSla(app.submittedAtIso, nowMs).isOverdue) {
        overdue += 1;
      }
    } else if (app.verificationStatus === 'Approved') {
      approved += 1;
    } else if (app.verificationStatus === 'Rejected') {
      rejected += 1;
    }
  }

  return {
    total: applications.length,
    pending,
    approved,
    rejected,
    overdue,
  };
}

export interface BuildPartnerApplicationPayloadInput {
  uid: string;
  fullName: string;
  fatherOrGuardianName: string;
  dob: string;
  partnerType: PartnerAccountType;
  businessName: string;
  phone: string;
  emergencyContactName: string;
  emergencyContactPhone: string;
  email: string;
  state: string;
  city: string;
  pinCode: string;
  address: string;
  gstOrRegNo?: string;
  aadhaarLast4?: string;
  panLast4?: string;
  aadhaarFrontUrl?: string;
  aadhaarBackUrl?: string;
  selfieUrl: string;
  safetyDeclarationAccepted: boolean;
  planTier: OwnerPlanTier;
  billingCycle: BillingCycle;
  amountINR: number;
  subscriptionId: string;
  submittedAtIso?: string;
}

export function buildPartnerApplicationDoc(input: BuildPartnerApplicationPayloadInput) {
  return {
    uid: input.uid.trim().slice(0, 128),
    fullName: input.fullName.trim().slice(0, 80),
    fatherOrGuardianName: input.fatherOrGuardianName.trim().slice(0, 80),
    dob: input.dob.trim().slice(0, 10),
    partnerType: input.partnerType,
    businessName: input.businessName.trim().slice(0, 120),
    phone: input.phone.trim().slice(0, 24),
    emergencyContactName: input.emergencyContactName.trim().slice(0, 80),
    emergencyContactPhone: input.emergencyContactPhone.trim().slice(0, 24),
    email: input.email.trim().slice(0, 160),
    state: input.state.trim().slice(0, 60),
    city: input.city.trim().slice(0, 60),
    pinCode: extractDigits(input.pinCode).slice(0, 6),
    address: input.address.trim().slice(0, 260),
    gstOrRegNo: String(input.gstOrRegNo ?? '').trim().slice(0, 40),
    aadhaarLast4: extractDigits(input.aadhaarLast4).slice(-4),
    panLast4: normalizePanInput(input.panLast4).slice(-4),
    aadhaarFrontUrl: String(input.aadhaarFrontUrl ?? '').trim(),
    aadhaarBackUrl: String(input.aadhaarBackUrl ?? '').trim(),
    selfieUrl: input.selfieUrl.trim(),
    safetyDeclarationAccepted: Boolean(input.safetyDeclarationAccepted),
    planTier: input.planTier,
    billingCycle: input.billingCycle,
    amountINR: Math.min(200000, Math.max(99, Math.round(Number(input.amountINR) || 99))),
    subscriptionId: input.subscriptionId.trim().slice(0, 128),
    verificationStatus: 'Pending Verification' as const,
    reviewNote: '',
    reviewedByEmail: '',
    reviewedAtIso: '',
    submittedAtIso: input.submittedAtIso || new Date().toISOString(),
  };
}
