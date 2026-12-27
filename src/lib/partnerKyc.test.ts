import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeAgeYears,
  computeVerificationSla,
  filterPartnerApplications,
  formatAadhaarInputDisplay,
  formatMaskedAadhaar,
  formatMaskedPan,
  isAdultDob,
  isSafeKycFileUrl,
  isValidAadhaarNumber,
  isValidPanNumber,
  isValidPinCode,
  maskAadhaarLast4,
  maskPanLast4,
  summarizePartnerApplications,
  validatePartnerApplicationForm,
} from './partnerKyc.ts';
import type { PartnerApplication } from '../types/campus.ts';

const VALID_FRONT_URL = '/api/partner-kyc/file/11111111-2222-3333-4444-555555555555.jpg';
const VALID_BACK_URL = '/api/partner-kyc/file/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.png';
const VALID_SELFIE_URL = '/api/partner-kyc/file/99999999-8888-7777-6666-555555555555.webp';
const NOW_DATE = new Date('2026-12-24T00:00:00.000Z');

function makeValidFormInput() {
  return {
    fullName: 'Rahul Sharma',
    fatherOrGuardianName: 'Ramesh Sharma',
    dob: '1995-06-15',
    partnerType: 'Hostel / PG Owner' as const,
    businessName: 'Sharma Stays',
    phone: '+91 9876543210',
    emergencyContactName: 'Sunita Sharma',
    emergencyContactPhone: '+91 9123456789',
    email: 'rahul@example.com',
    state: 'Bihar',
    city: 'Patna',
    pinCode: '800001',
    address: 'Boring Road, Patna, Bihar 800001',
    aadhaarNumber: '1234 5678 9012',
    panNumber: 'ABCDE1234F',
    aadhaarFrontUrl: VALID_FRONT_URL,
    aadhaarBackUrl: VALID_BACK_URL,
    selfieUrl: VALID_SELFIE_URL,
    consentAccepted: true,
    nowDate: NOW_DATE,
  };
}

function makeApp(overrides: Partial<PartnerApplication> = {}): PartnerApplication {
  return {
    uid: 'uid_1',
    fullName: 'Rahul Sharma',
    fatherOrGuardianName: 'Ramesh Sharma',
    dob: '1995-06-15',
    partnerType: 'Hostel / PG Owner',
    businessName: 'Sharma Hostels',
    phone: '+91 9876543210',
    emergencyContactName: 'Sunita Sharma',
    emergencyContactPhone: '+91 9123456789',
    email: 'rahul@example.com',
    state: 'Bihar',
    city: 'Patna',
    pinCode: '800001',
    address: 'Boring Road Crossing, Near Alankar Place, Patna',
    gstOrRegNo: '',
    aadhaarLast4: '4321',
    panLast4: '234F',
    aadhaarFrontUrl: VALID_FRONT_URL,
    aadhaarBackUrl: VALID_BACK_URL,
    selfieUrl: VALID_SELFIE_URL,
    safetyDeclarationAccepted: true,
    planTier: 'Growth',
    billingCycle: 'Monthly',
    amountINR: 1500,
    subscriptionId: 'sub_1',
    verificationStatus: 'Pending Verification',
    reviewNote: '',
    reviewedByEmail: '',
    reviewedAtIso: '',
    submittedAtIso: '2026-12-24T00:00:00.000Z',
    ...overrides,
  };
}

test('Aadhaar and PAN masking never leak full numbers', () => {
  assert.equal(isValidAadhaarNumber('1234 5678 9012'), true);
  assert.equal(isValidAadhaarNumber('12345'), false);
  assert.equal(maskAadhaarLast4('1234 5678 9012'), '9012');
  assert.equal(maskAadhaarLast4('999'), '');
  assert.equal(formatMaskedAadhaar('9012'), 'XXXX XXXX 9012');
  assert.equal(formatAadhaarInputDisplay('123456789012'), '1234 5678 9012');

  assert.equal(isValidPanNumber('abcde1234f'), true);
  assert.equal(isValidPanNumber('12345ABCDE'), false);
  assert.equal(maskPanLast4('abcde1234f'), '234F');
  assert.equal(maskPanLast4('INVALID'), '');
  assert.equal(formatMaskedPan('234F'), 'XXXXXX234F');
});

test('PIN code and 18+ DOB checks enforce valid Indian safety inputs', () => {
  assert.equal(isValidPinCode('800001'), true);
  assert.equal(isValidPinCode('012345'), false);
  assert.equal(isValidPinCode('80001'), false);

  assert.equal(computeAgeYears('1995-06-15', NOW_DATE), 31);
  assert.equal(isAdultDob('2008-12-24', NOW_DATE), true);
  assert.equal(isAdultDob('2008-12-25', NOW_DATE), false);
  assert.equal(isAdultDob('2012-01-01', NOW_DATE), false);
  assert.equal(isAdultDob('not-a-date', NOW_DATE), false);
});

test('isSafeKycFileUrl strictly permits private KYC route UUIDs', () => {
  assert.equal(isSafeKycFileUrl(VALID_FRONT_URL), true);
  assert.equal(isSafeKycFileUrl(VALID_SELFIE_URL), true);
  assert.equal(isSafeKycFileUrl('/uploads/hostel-media/11111111-2222-3333-4444-555555555555.jpg'), false);
  assert.equal(isSafeKycFileUrl('https://evil.example/aadhaar.jpg'), false);
  assert.equal(isSafeKycFileUrl('/api/partner-kyc/file/../secret.jpg'), false);
});

test('validatePartnerApplicationForm allows signup with NO Aadhaar or PAN while enforcing safety details and selfie', () => {
  const noIdValid = validatePartnerApplicationForm({
    ...makeValidFormInput(),
    aadhaarNumber: '',
    panNumber: '',
    aadhaarFrontUrl: '',
    aadhaarBackUrl: '',
  });
  assert.deepEqual(noIdValid, { ok: true, aadhaarLast4: '', panLast4: '', pinCode: '800001' });

  const sameEmergencyPhone = validatePartnerApplicationForm({
    ...makeValidFormInput(),
    aadhaarNumber: '',
    panNumber: '',
    emergencyContactPhone: '9876543210',
  });
  assert.equal(sameEmergencyPhone.ok, false);

  const minorDob = validatePartnerApplicationForm({
    ...makeValidFormInput(),
    aadhaarNumber: '',
    panNumber: '',
    dob: '2012-05-01',
  });
  assert.equal(minorDob.ok, false);

  const missingSelfie = validatePartnerApplicationForm({
    ...makeValidFormInput(),
    aadhaarNumber: '',
    panNumber: '',
    selfieUrl: '',
  });
  assert.equal(missingSelfie.ok, false);

  const invalidPin = validatePartnerApplicationForm({
    ...makeValidFormInput(),
    aadhaarNumber: '',
    panNumber: '',
    pinCode: '000123',
  });
  assert.equal(invalidPin.ok, false);

  const reuseMasked = validatePartnerApplicationForm({
    ...makeValidFormInput(),
    aadhaarNumber: '',
    panNumber: '',
    reuseExistingMaskedAadhaar: '9012',
    reuseExistingMaskedPan: '234F',
  });
  assert.deepEqual(reuseMasked, { ok: true, aadhaarLast4: '9012', panLast4: '234F', pinCode: '800001' });
});

test('computeVerificationSla computes remaining hours and overdue status accurately', () => {
  const submitted = '2026-12-24T00:00:00.000Z';
  const after4h = Date.parse('2026-12-24T04:30:00.000Z');
  const sla1 = computeVerificationSla(submitted, after4h);
  assert.equal(sla1.isOverdue, false);
  assert.equal(sla1.remainingHours, 19);
  assert.equal(sla1.remainingMinutes, 30);

  const after26h = Date.parse('2026-12-25T02:00:00.000Z');
  const sla2 = computeVerificationSla(submitted, after26h);
  assert.equal(sla2.isOverdue, true);
  assert.match(sla2.label, /Overdue/i);
});

test('filterPartnerApplications and summarizePartnerApplications handle queues cleanly', () => {
  const now = Date.parse('2026-12-25T02:00:00.000Z');
  const rows = [
    makeApp({ uid: '1', state: 'Bihar', pinCode: '800001', verificationStatus: 'Pending Verification', submittedAtIso: '2026-12-24T00:00:00.000Z' }),
    makeApp({ uid: '2', state: 'Karnataka', pinCode: '560034', verificationStatus: 'Approved', submittedAtIso: '2026-12-24T12:00:00.000Z' }),
    makeApp({ uid: '3', state: 'Bihar', pinCode: '800020', verificationStatus: 'Rejected', submittedAtIso: '2026-12-24T18:00:00.000Z' }),
  ];

  assert.equal(filterPartnerApplications(rows, { status: 'Pending Verification' }).length, 1);
  assert.equal(filterPartnerApplications(rows, { state: 'Bihar' }).length, 2);
  assert.equal(filterPartnerApplications(rows, { query: '560034' }).length, 1);
  assert.equal(filterPartnerApplications(rows, { query: '234F' }).length, 3);
  assert.deepEqual(summarizePartnerApplications(rows, now), {
    total: 3,
    pending: 1,
    approved: 1,
    rejected: 1,
    overdue: 1,
  });
});
