import { SAFE_EMAIL_RE, stripControlChars } from './securityGuards';
import type { GrievanceCategory, GrievanceStatus } from '../types/campus';

export interface ComplianceHelpline {
  label: string;
  number: string;
  description: string;
  href?: string;
}

export interface IndianRegulationSummary {
  id: string;
  act: string;
  scope: string;
  statusLabel: string;
  summary: string;
}

export const INDIA_COMPLIANCE_VERSION = '2026.1';
export const INDIA_COMPLIANCE_LAST_UPDATED = '19 Dec 2026';

export const INDIA_GRIEVANCE_OFFICER = {
  designation: 'Grievance Redressal Officer (IT Rules 2021 & E-Commerce Rules 2020)',
  email: 'grievance@inzo.in',
  supportEmail: 'support@inzo.in',
  jurisdiction: 'India (Courts in Bengaluru, Karnataka)',
  acknowledgementSlaHours: 24,
  resolutionSlaDays: 15,
  takedownSlaHours: 36,
  certInReportingHours: 6,
  logRetentionDays: 180,
} as const;

export const INDIA_EMERGENCY_HELPLINES: readonly ComplianceHelpline[] = [
  {
    label: 'National Emergency',
    number: '112',
    description: 'Police, Fire & Ambulance (24×7 All-India)',
  },
  {
    label: 'Women Helpline',
    number: '181',
    description: 'All-India Women Safety & Distress Support',
  },
  {
    label: 'Cyber Crime Helpline',
    number: '1930',
    description: 'Online fraud, fake listing scams & UPI complaints',
    href: 'https://cybercrime.gov.in',
  },
  {
    label: 'Childline India',
    number: '1098',
    description: 'Support & protection for students under 18',
  },
  {
    label: 'Police Assistance',
    number: '100',
    description: 'Immediate local police help & tenant safety',
  },
] as const;

export const INDIAN_REGULATIONS_CHECKLIST: readonly IndianRegulationSummary[] = [
  {
    id: 'dpdp-2023',
    act: 'Digital Personal Data Protection Act, 2023 (DPDP Act)',
    scope: 'Personal Data, Consent & User Rights',
    statusLabel: 'Active',
    summary:
      'Purpose-specific consent before sharing phone/booking details, self-service data export (JSON), erasure/consent withdrawal requests, minor guardian notice, and private PII separation.',
  },
  {
    id: 'it-rules-2021',
    act: 'IT Act, 2000 & Intermediary Guidelines Rules, 2021',
    scope: 'Platform Terms, Grievance Officer & Takedowns',
    statusLabel: 'Active',
    summary:
      'Published Terms, Privacy Policy, prohibited-content standards, Grievance Officer contact with 24-hour acknowledgement and 15-day resolution tracking, and 36-hour takedown workflow.',
  },
  {
    id: 'consumer-ecommerce-2020',
    act: 'Consumer Protection (E-Commerce) Rules, 2020',
    scope: 'Pricing Transparency, Refunds & Support',
    statusLabel: 'Active',
    summary:
      'Clear zero-brokerage disclosure, itemized monthly rent/maintenance/deposit breakdown, published cancellation & refund terms, and tracked consumer grievance tickets.',
  },
  {
    id: 'cert-in-2022',
    act: 'CERT-In Cyber Security Directions (April 2022)',
    scope: 'Audit Logging, Incident Readiness & Hardening',
    statusLabel: 'Active',
    summary:
      'UTC-timestamped structured security logs (no raw secrets/tokens), API rate limiting, same-origin CSRF checks, traversal blocking, strict CSP/HSTS headers, and 6-hour incident readiness guidance.',
  },
  {
    id: 'aadhaar-act-2016',
    act: 'Aadhaar Act, 2016 & UIDAI Data Minimization',
    scope: 'No Raw Aadhaar Storage',
    statusLabel: 'Active',
    summary:
      'INZO does not collect or store raw 12-digit Aadhaar numbers. Automated input checks warn and block accidental Aadhaar entry in profile IDs, booking notes, and grievance descriptions.',
  },
  {
    id: 'model-tenancy',
    act: 'Model Tenancy Act & State Police Tenant Verification',
    scope: 'Resident & Property Safety',
    statusLabel: 'Advisory',
    summary:
      'In-app checklists remind students, tenants, and owners to execute written rental agreements, obtain deposit receipts, complete local police tenant verification, and verify fire/safety amenities.',
  },
  {
    id: 'rbi-gst',
    act: 'RBI Payment Security & GST Rules',
    scope: 'Subscription Payments & Tax Records',
    statusLabel: 'Active',
    summary:
      'No card numbers, CVVs, or UPI PINs are stored on INZO servers. Live payment flows verify gateway HMAC signatures server-side with constant-time comparison, and owner GST/registration IDs are optional for invoicing.',
  },
] as const;

export const GRIEVANCE_CATEGORIES: readonly GrievanceCategory[] = [
  'Fake or Misleading Listing',
  'Safety or Harassment Concern',
  'Booking or Refund Dispute',
  'DPDP Data / Erasure Request',
  'Illegal or Prohibited Content',
  'Technical or Security Issue',
] as const;

export const GRIEVANCE_STATUSES: readonly GrievanceStatus[] = [
  'Submitted',
  'Acknowledged',
  'In Review',
  'Resolved',
  'Dismissed',
] as const;

/**
 * Detects potential raw 12-digit Indian Aadhaar numbers (starts with 2-9,
 * optionally separated by single spaces or hyphens) so users do not
 * accidentally store restricted UIDAI identifiers on the platform.
 */
export function containsPotentialAadhaarNumber(input: string): boolean {
  if (typeof input !== 'string' || input.trim().length < 12) return false;
  // Ignore common +91 / 91 prefixed 10-digit Indian mobile numbers (12 digits starting with 91[6-9])
  const withoutMobile = input.replace(/(?:\+?91[\s\-]?)[6-9]\d{9}\b/g, ' ');
  const candidateRe = /(?:^|[^\d])([2-9]\d{3}[\s\-]?\d{4}[\s\-]?\d{4})(?:[^\d]|$)/g;
  let match: RegExpExecArray | null;
  while ((match = candidateRe.exec(withoutMobile)) !== null) {
    const digits = match[1].replace(/\D/g, '');
    if (digits.length === 12) {
      return true;
    }
  }
  return false;
}

export interface GrievanceDraftInput {
  category: string;
  subject: string;
  description: string;
  contactEmail: string;
  contactPhone: string;
  targetListingId?: string;
}

export interface GrievanceValidationResult {
  valid: boolean;
  error?: string;
}

export function validateGrievanceDraft(input: GrievanceDraftInput): GrievanceValidationResult {
  const category = input.category as GrievanceCategory;
  if (!GRIEVANCE_CATEGORIES.includes(category)) {
    return { valid: false, error: 'Please select a valid grievance category.' };
  }
  const subject = stripControlChars(input.subject || '');
  if (subject.length < 5 || subject.length > 140) {
    return { valid: false, error: 'Subject must be between 5 and 140 characters.' };
  }
  const description = stripControlChars(input.description || '');
  if (description.length < 15 || description.length > 1500) {
    return { valid: false, error: 'Description must be between 15 and 1,500 characters.' };
  }
  const email = stripControlChars(input.contactEmail || '');
  if (!SAFE_EMAIL_RE.test(email) || email.length > 160) {
    return { valid: false, error: 'Please provide a valid contact email address.' };
  }
  const phone = stripControlChars(input.contactPhone || '');
  if (phone.length > 24) {
    return { valid: false, error: 'Contact phone number must be 24 characters or fewer.' };
  }
  if (
    containsPotentialAadhaarNumber(subject) ||
    containsPotentialAadhaarNumber(description) ||
    containsPotentialAadhaarNumber(phone)
  ) {
    return {
      valid: false,
      error:
        'For your safety under the Aadhaar Act & DPDP Act, please remove any 12-digit Aadhaar number before submitting.',
    };
  }
  return { valid: true };
}

export function generateGrievanceRef(now = new Date()): string {
  const stamp = now.toISOString().slice(0, 10).replace(/-/g, '');
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase().padEnd(4, 'X');
  return `GRV-${stamp}-${rand}`;
}

/**
 * Masks an email address for structured security logs (CERT-In readiness)
 * without leaking raw user PII.
 */
export function maskEmailForLog(email: string): string {
  const clean = stripControlChars(email || '').toLowerCase();
  const atIdx = clean.indexOf('@');
  if (atIdx <= 0) return '[redacted]';
  const local = clean.slice(0, atIdx);
  const domain = clean.slice(atIdx + 1);
  const visible = local.length <= 2 ? local[0] : local.slice(0, 2);
  return `${visible}***@${domain}`;
}

/**
 * Produces a UTC ISO-8601 timestamp string for CERT-In aligned audit logging.
 */
export function formatCertInAuditTimestamp(date = new Date()): string {
  return date.toISOString();
}

export function buildUserDataExportPayload(input: {
  uid: string;
  email: string;
  displayName: string;
  publicProfile: unknown;
  privateProfile: unknown;
  bookings: unknown[];
  loginLogs: unknown[];
  grievances: unknown[];
}): Record<string, unknown> {
  return {
    exportedAtUtc: new Date().toISOString(),
    regulation: 'Digital Personal Data Protection Act, 2023 (India) — Data Principal Access Export',
    policyVersion: INDIA_COMPLIANCE_VERSION,
    account: {
      uid: input.uid,
      email: input.email,
      displayName: input.displayName,
    },
    publicProfile: input.publicProfile,
    privateProfile: input.privateProfile,
    bookings: input.bookings,
    loginHistory: input.loginLogs,
    grievanceTickets: input.grievances,
  };
}
