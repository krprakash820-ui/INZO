import assert from 'node:assert/strict';
import test from 'node:test';
import {
  INDIA_EMERGENCY_HELPLINES,
  INDIA_GRIEVANCE_OFFICER,
  buildUserDataExportPayload,
  containsPotentialAadhaarNumber,
  generateGrievanceRef,
  maskEmailForLog,
  validateGrievanceDraft,
} from './indiaCompliance';

test('containsPotentialAadhaarNumber flags spaced, dashed, and raw 12-digit Aadhaar patterns', () => {
  assert.equal(containsPotentialAadhaarNumber('2345 6789 0123'), true);
  assert.equal(containsPotentialAadhaarNumber('4567-8901-2345'), true);
  assert.equal(containsPotentialAadhaarNumber('My ID is 987654321012 please check'), true);
});

test('containsPotentialAadhaarNumber ignores Indian mobile numbers, roll IDs, and short values', () => {
  assert.equal(containsPotentialAadhaarNumber('+919876543210'), false);
  assert.equal(containsPotentialAadhaarNumber('91 9876543210'), false);
  assert.equal(containsPotentialAadhaarNumber('9876543210'), false);
  assert.equal(containsPotentialAadhaarNumber('2025CSE104'), false);
  assert.equal(containsPotentialAadhaarNumber('1234 5678 9012'), false); // Aadhaar never starts with 0 or 1
});

test('validateGrievanceDraft enforces category, lengths, email format, and blocks Aadhaar numbers', () => {
  assert.equal(
    validateGrievanceDraft({
      category: 'Booking or Refund Dispute',
      subject: 'Deposit refund delay',
      description: 'My security deposit has not been refunded after vacating the room last week.',
      contactEmail: 'student@example.com',
      contactPhone: '+91 9876543210',
    }).valid,
    true
  );

  assert.equal(
    validateGrievanceDraft({
      category: 'Unknown',
      subject: 'Deposit refund delay',
      description: 'My security deposit has not been refunded after vacating the room last week.',
      contactEmail: 'student@example.com',
      contactPhone: '',
    }).valid,
    false
  );

  assert.equal(
    validateGrievanceDraft({
      category: 'DPDP Data / Erasure Request',
      subject: 'Delete my account data',
      description: 'Please erase my data linked to 3456 7890 1234 immediately.',
      contactEmail: 'student@example.com',
      contactPhone: '',
    }).valid,
    false
  );

  assert.equal(
    validateGrievanceDraft({
      category: 'Safety or Harassment Concern',
      subject: 'Safety issue',
      description: 'Detailed report of an urgent safety issue at the hostel gate.',
      contactEmail: 'not-an-email',
      contactPhone: '',
    }).valid,
    false
  );
});

test('generateGrievanceRef and maskEmailForLog format safe compliance identifiers', () => {
  const ref = generateGrievanceRef(new Date('2026-12-19T10:00:00.000Z'));
  assert.match(ref, /^GRV-20261219-[A-Z0-9]{4}$/);
  assert.equal(maskEmailForLog('Aarav.Sharma@gmail.com'), 'aa***@gmail.com');
  assert.equal(maskEmailForLog('invalid'), '[redacted]');
});

test('Indian helplines and grievance SLA constants match required statutory timelines', () => {
  assert.equal(INDIA_GRIEVANCE_OFFICER.acknowledgementSlaHours, 24);
  assert.equal(INDIA_GRIEVANCE_OFFICER.resolutionSlaDays, 15);
  assert.equal(INDIA_GRIEVANCE_OFFICER.certInReportingHours, 6);
  const numbers = INDIA_EMERGENCY_HELPLINES.map((h) => h.number);
  assert.ok(numbers.includes('112'));
  assert.ok(numbers.includes('181'));
  assert.ok(numbers.includes('1930'));
});

test('buildUserDataExportPayload includes DPDP metadata and user records', () => {
  const payload = buildUserDataExportPayload({
    uid: 'u1',
    email: 'u1@example.com',
    displayName: 'Test Student',
    publicProfile: { city: 'Pune' },
    privateProfile: { phone: '+91 9876543210' },
    bookings: [],
    loginLogs: [],
    grievances: [],
  });
  assert.equal(payload.regulation, 'Digital Personal Data Protection Act, 2023 (India) — Data Principal Access Export');
  assert.deepEqual(payload.account, { uid: 'u1', email: 'u1@example.com', displayName: 'Test Student' });
});
