import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type {
  AdminStaffMember,
  AdminTask,
  PartnerApplication,
  StayRequest,
} from '../types/campus';
import {
  buildStaffWorkSummaries,
  filterTasksForAdminReview,
  getEffectiveTaskReviewStatus,
  isTaskAwaitingAdminReview,
  isTaskOverdue,
  kycReviewBelongsToStaff,
  stayRequestBelongsToStaff,
  taskBelongsToStaff,
} from './staffWorkReview';

const STAFF_A: AdminStaffMember = {
  id: 'stf_1',
  name: 'Rohit Sharma',
  email: 'Rohit@Inzo.in',
  emailLower: 'rohit@inzo.in',
  phone: '+91 9876543210',
  role: 'City Manager',
  city: 'Jaipur',
  region: 'North',
  status: 'Active',
  authorizationStatus: 'Authorized',
  permissions: ['Hostels', 'Bookings'],
  createdBy: 'adm_1',
};

const STAFF_B: AdminStaffMember = {
  id: 'stf_2',
  name: 'Ananya Verma',
  email: 'ananya@inzo.in',
  emailLower: 'ananya@inzo.in',
  phone: '+91 9123456780',
  role: 'Verification Officer',
  city: 'Kota',
  region: 'North',
  status: 'Active',
  authorizationStatus: 'Authorized',
  permissions: ['Hostels'],
  createdBy: 'adm_1',
};

function makeTask(overrides: Partial<AdminTask>): AdminTask {
  return {
    id: 'tsk_1',
    title: 'Inspect Hostel Fire Safety',
    description: 'Check extinguishers and exit signs',
    category: 'Hostel Verification',
    priority: 'High',
    status: 'Pending',
    city: 'Jaipur',
    assignedStaffId: 'stf_1',
    assignedStaffName: 'Rohit Sharma',
    assignedStaffEmailLower: 'rohit@inzo.in',
    dueDate: '2026-12-28',
    createdBy: 'adm_1',
    ...overrides,
  };
}

function makeRequest(overrides: Partial<StayRequest>): StayRequest {
  return {
    id: 'req_1',
    requestRef: 'REQ-20261224-ABCD',
    userId: 'usr_1',
    requesterName: 'Amit Kumar',
    requesterPhone: '9876543210',
    requesterEmail: 'amit@example.com',
    propertyType: 'Hostel',
    stayDuration: 'Monthly (1-5 months)',
    state: 'Rajasthan',
    city: 'Jaipur',
    locality: 'Malviya Nagar',
    genderPreference: 'Boys Only',
    roomPreference: 'Twin Sharing',
    budgetMaxINR: 9000,
    occupantsCount: 1,
    moveInDate: '2027-01-05',
    facilities: ['WiFi'],
    notes: '',
    status: 'Reviewing',
    assignedStaffId: 'stf_1',
    assignedStaffName: 'Rohit Sharma',
    assignedStaffEmailLower: 'rohit@inzo.in',
    staffNote: 'Called 2 hostels near campus',
    ...overrides,
  };
}

function makeKyc(overrides: Partial<PartnerApplication>): PartnerApplication {
  return {
    uid: 'own_1',
    fullName: 'Vikram Singh',
    businessName: 'Vikram Residency',
    phone: '9811122233',
    email: 'vikram@example.com',
    state: 'Rajasthan',
    city: 'Kota',
    address: 'Plot 14, Vigyan Nagar',
    gstOrRegNo: '',
    aadhaarLast4: '1234',
    aadhaarFrontUrl: '',
    aadhaarBackUrl: '',
    planTier: 'Starter',
    billingCycle: 'Monthly',
    amountINR: 999,
    subscriptionId: 'sub_1',
    verificationStatus: 'Approved',
    reviewNote: 'Verified address & selfie',
    reviewedByEmail: 'ananya@inzo.in',
    reviewedAtIso: '2026-12-20T10:00:00.000Z',
    submittedAtIso: '2026-12-19T09:00:00.000Z',
    ...overrides,
  };
}

describe('staffWorkReview helpers', () => {
  it('detects overdue tasks accurately while ignoring completed tasks', () => {
    assert.equal(isTaskOverdue({ dueDate: '2026-12-20', status: 'Pending' }, '2026-12-24'), true);
    assert.equal(isTaskOverdue({ dueDate: '2026-12-24', status: 'In Progress' }, '2026-12-24'), false);
    assert.equal(isTaskOverdue({ dueDate: '2026-12-10', status: 'Completed' }, '2026-12-24'), false);
    assert.equal(isTaskOverdue({ dueDate: 'invalid', status: 'Pending' }, '2026-12-24'), false);
  });

  it('matches tasks, stay requests, and KYC reviews by id or normalized email', () => {
    assert.equal(taskBelongsToStaff(makeTask({ assignedStaffId: '', assignedStaffEmailLower: 'ROHIT@inzo.in' }), STAFF_A), true);
    assert.equal(stayRequestBelongsToStaff(makeRequest({ assignedStaffId: 'other', assignedStaffEmailLower: 'rohit@inzo.in' }), STAFF_A), true);
    assert.equal(kycReviewBelongsToStaff(makeKyc({ reviewedByEmail: 'Ananya@Inzo.in' }), STAFF_B), true);
    assert.equal(kycReviewBelongsToStaff(makeKyc({ verificationStatus: 'Pending Verification' }), STAFF_B), false);
  });

  it('computes effective review status and awaiting-review queue flag', () => {
    assert.equal(getEffectiveTaskReviewStatus({ status: 'Completed' }), 'Approved');
    assert.equal(getEffectiveTaskReviewStatus({ status: 'Review' }), 'Pending Review');
    assert.equal(isTaskAwaitingAdminReview({ status: 'Review' }), true);
    assert.equal(isTaskAwaitingAdminReview({ status: 'Completed', adminReviewStatus: 'Pending Review' }), true);
    assert.equal(isTaskAwaitingAdminReview({ status: 'Completed', adminReviewStatus: 'Approved' }), false);
  });

  it('builds sorted per-staff work summaries across tasks, requests, and KYC reviews', () => {
    const summaries = buildStaffWorkSummaries({
      staff: [STAFF_B, STAFF_A],
      todayIso: '2026-12-24',
      tasks: [
        makeTask({ id: 't1', status: 'Review', staffWorkNote: 'Photos uploaded' }),
        makeTask({ id: 't2', status: 'In Progress', dueDate: '2026-12-20' }),
        makeTask({ id: 't3', status: 'Completed', adminReviewStatus: 'Approved' }),
        makeTask({
          id: 't4',
          assignedStaffId: 'stf_2',
          assignedStaffEmailLower: 'ananya@inzo.in',
          status: 'Completed',
          adminReviewStatus: 'Approved',
        }),
      ],
      stayRequests: [
        makeRequest({ id: 'r1', status: 'Reviewing' }),
        makeRequest({ id: 'r2', status: 'Closed' }),
      ],
      partnerApplications: [
        makeKyc({ uid: 'o1', verificationStatus: 'Approved' }),
        makeKyc({ uid: 'o2', verificationStatus: 'Rejected' }),
      ],
    });

    assert.equal(summaries[0].staff.id, 'stf_1');
    assert.equal(summaries[0].totalTasks, 3);
    assert.equal(summaries[0].awaitingReviewTasks, 1);
    assert.equal(summaries[0].overdueTasks, 1);
    assert.equal(summaries[0].approvedTasks, 1);
    assert.equal(summaries[0].completionRate, 33);
    assert.equal(summaries[0].totalRequests, 2);
    assert.equal(summaries[0].openRequests, 1);
    assert.equal(summaries[0].resolvedRequests, 1);

    assert.equal(summaries[1].staff.id, 'stf_2');
    assert.equal(summaries[1].totalKycReviews, 2);
    assert.equal(summaries[1].approvedKyc, 1);
    assert.equal(summaries[1].rejectedKyc, 1);
  });

  it('filters and prioritizes awaiting-review and overdue tasks first', () => {
    const tasks = [
      makeTask({ id: 'later', status: 'Pending', dueDate: '2026-12-30' }),
      makeTask({ id: 'over', status: 'In Progress', dueDate: '2026-12-15' }),
      makeTask({ id: 'rev', status: 'Review', dueDate: '2026-12-28', staffWorkNote: 'Ready for check' }),
    ];

    const allSorted = filterTasksForAdminReview({
      tasks,
      staffMember: STAFF_A,
      filter: 'all',
      todayIso: '2026-12-24',
    });
    assert.deepEqual(allSorted.map((t) => t.id), ['rev', 'over', 'later']);

    const onlyRev = filterTasksForAdminReview({
      tasks,
      staffMember: STAFF_A,
      filter: 'awaiting_review',
      todayIso: '2026-12-24',
    });
    assert.deepEqual(onlyRev.map((t) => t.id), ['rev']);

    const searched = filterTasksForAdminReview({
      tasks,
      staffMember: null,
      filter: 'all',
      query: 'ready for check',
      todayIso: '2026-12-24',
    });
    assert.deepEqual(searched.map((t) => t.id), ['rev']);
  });
});
