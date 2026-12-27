import assert from 'node:assert/strict';
import test from 'node:test';
import type { AdminStaffMember, AdminTask } from '../types/campus.ts';
import {
  filterTasksForStaff,
  findStaffDuplicateByEmail,
  getEffectiveAuthorizationStatus,
  isAllowedStaffTaskStatus,
  isValidStaffEmail,
  normalizeStaffEmail,
  resolveStaffAccessState,
} from './staffAccess.ts';

function makeStaff(overrides: Partial<AdminStaffMember> = {}): AdminStaffMember {
  return {
    id: 'stf_1',
    name: 'Rohit Sharma',
    email: 'Rohit@INZO.in',
    emailLower: 'rohit@inzo.in',
    phone: '+91 98765 43210',
    role: 'City Manager',
    city: 'Bengaluru',
    region: 'South',
    status: 'Active',
    authorizationStatus: 'Authorized',
    permissions: ['Hostels', 'Bookings'],
    createdBy: 'admin_1',
    ...overrides,
  };
}

function makeTask(overrides: Partial<AdminTask> = {}): AdminTask {
  return {
    id: 'tsk_1',
    title: 'Verify Koramangala Hostel',
    description: 'Check fire safety photos',
    category: 'Hostel Verification',
    priority: 'High',
    status: 'Pending',
    city: 'Bengaluru',
    assignedStaffId: 'stf_1',
    assignedStaffName: 'Rohit Sharma',
    assignedStaffEmailLower: 'rohit@inzo.in',
    dueDate: '2026-12-25',
    createdBy: 'admin_1',
    ...overrides,
  };
}

test('normalizeStaffEmail and isValidStaffEmail validate work emails cleanly', () => {
  assert.equal(normalizeStaffEmail('  Rohit@INZO.IN '), 'rohit@inzo.in');
  assert.equal(isValidStaffEmail('rohit@inzo.in'), true);
  assert.equal(isValidStaffEmail('bad-email'), false);
  assert.equal(isValidStaffEmail(''), false);
});

test('getEffectiveAuthorizationStatus defaults legacy records to Pending Approval', () => {
  assert.equal(getEffectiveAuthorizationStatus({ authorizationStatus: undefined }), 'Pending Approval');
  assert.equal(getEffectiveAuthorizationStatus({ authorizationStatus: 'Authorized' }), 'Authorized');
  assert.equal(getEffectiveAuthorizationStatus({ authorizationStatus: 'Suspended' }), 'Suspended');
});

test('resolveStaffAccessState enforces verified email, registration, authorization, and active status', () => {
  assert.equal(
    resolveStaffAccessState({
      emailVerified: false,
      signedInEmail: 'rohit@inzo.in',
      staffMember: makeStaff(),
    }).state,
    'unverified'
  );

  assert.equal(
    resolveStaffAccessState({
      emailVerified: true,
      signedInEmail: 'stranger@example.com',
      staffMember: null,
    }).state,
    'unregistered'
  );

  const pending = resolveStaffAccessState({
    emailVerified: true,
    signedInEmail: 'rohit@inzo.in',
    staffMember: makeStaff({ authorizationStatus: 'Pending Approval' }),
  });
  assert.equal(pending.state, 'pending_approval');
  assert.equal(pending.canWork, false);

  const suspended = resolveStaffAccessState({
    emailVerified: true,
    signedInEmail: 'rohit@inzo.in',
    staffMember: makeStaff({ authorizationStatus: 'Suspended' }),
  });
  assert.equal(suspended.state, 'suspended');
  assert.equal(suspended.canWork, false);

  const inactive = resolveStaffAccessState({
    emailVerified: true,
    signedInEmail: 'rohit@inzo.in',
    staffMember: makeStaff({ authorizationStatus: 'Authorized', status: 'On Leave' }),
  });
  assert.equal(inactive.state, 'inactive');
  assert.equal(inactive.canWork, false);

  const authorized = resolveStaffAccessState({
    emailVerified: true,
    signedInEmail: 'ROHIT@INZO.IN',
    staffMember: makeStaff({ authorizationStatus: 'Authorized', status: 'Active' }),
  });
  assert.equal(authorized.state, 'authorized');
  assert.equal(authorized.canWork, true);
});

test('findStaffDuplicateByEmail catches case-insensitive duplicates', () => {
  const list = [makeStaff({ email: 'Staff@Inzo.in', emailLower: 'staff@inzo.in' })];
  assert.ok(findStaffDuplicateByEmail(list, 'STAFF@inzo.in'));
  assert.equal(findStaffDuplicateByEmail(list, 'other@inzo.in'), null);
});

test('filterTasksForStaff scopes tasks strictly to staff id or normalized email', () => {
  const tasks = [
    makeTask({ id: 't1', assignedStaffId: 'stf_1', assignedStaffEmailLower: 'rohit@inzo.in' }),
    makeTask({ id: 't2', assignedStaffId: 'stf_2', assignedStaffEmailLower: 'rohit@inzo.in' }),
    makeTask({ id: 't3', assignedStaffId: 'stf_9', assignedStaffEmailLower: 'other@inzo.in' }),
  ];
  assert.deepEqual(
    filterTasksForStaff(tasks, 'stf_1', 'ROHIT@inzo.in').map((t) => t.id),
    ['t1', 't2']
  );
  assert.equal(isAllowedStaffTaskStatus('Review'), true);
  assert.equal(isAllowedStaffTaskStatus('Deleted'), false);
});
