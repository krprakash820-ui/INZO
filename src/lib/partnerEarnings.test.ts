import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateMonthlyPartnerProjection,
  calculatePartnerEarningINR,
  estimateStayRequestBookingValueINR,
  getPartnerCommissionPercent,
  isClaimableStayRequest,
  summarizePartnerEarnings,
  validatePartnerEarningSubmission,
} from './partnerEarnings';

test('commission rates scale properly by subscription tier', () => {
  assert.equal(getPartnerCommissionPercent('Starter'), 8);
  assert.equal(getPartnerCommissionPercent('Growth'), 12);
  assert.equal(getPartnerCommissionPercent('Campus Chain'), 15);
});

test('calculatePartnerEarningINR computes rounded tier commission safely', () => {
  assert.equal(calculatePartnerEarningINR(10000, 'Starter'), 800);
  assert.equal(calculatePartnerEarningINR(10000, 'Growth'), 1200);
  assert.equal(calculatePartnerEarningINR(10000, 'Campus Chain'), 1500);
  assert.equal(calculatePartnerEarningINR(-500, 'Growth'), 0);
  assert.equal(calculatePartnerEarningINR(9999999, 'Campus Chain'), 75000);
});

test('estimateStayRequestBookingValueINR handles short stay and monthly requests', () => {
  assert.equal(
    estimateStayRequestBookingValueINR({
      budgetMaxINR: 1000,
      stayDuration: 'Short Stay (1-29 days)',
      occupantsCount: 2,
    }),
    10000
  );
  assert.equal(
    estimateStayRequestBookingValueINR({
      budgetMaxINR: 12000,
      stayDuration: 'Monthly (1-5 months)',
      occupantsCount: 1,
    }),
    12000
  );
});

test('calculateMonthlyPartnerProjection computes net profit and break-even deals', () => {
  const proj = calculateMonthlyPartnerProjection({
    requestsClosedPerMonth: 5,
    avgBookingValueINR: 10000,
    planTier: 'Growth',
    monthlySubscriptionINR: 2499,
  });
  assert.equal(proj.commissionPercent, 12);
  assert.equal(proj.perDealEarningINR, 1200);
  assert.equal(proj.grossMonthlyEarningINR, 6000);
  assert.equal(proj.netMonthlyProfitINR, 3501);
  assert.equal(proj.breakEvenDeals, 3);
});

test('summarizePartnerEarnings groups statuses and amounts accurately', () => {
  const summary = summarizePartnerEarnings([
    { status: 'Pending Review', earningAmountINR: 1200 },
    { status: 'Approved', earningAmountINR: 1500 },
    { status: 'Paid', earningAmountINR: 800 },
    { status: 'Rejected', earningAmountINR: 500 },
  ]);
  assert.equal(summary.totalClaims, 4);
  assert.equal(summary.pendingCount, 1);
  assert.equal(summary.approvedCount, 1);
  assert.equal(summary.paidCount, 1);
  assert.equal(summary.rejectedCount, 1);
  assert.equal(summary.pendingAmountINR, 1200);
  assert.equal(summary.approvedAmountINR, 1500);
  assert.equal(summary.paidAmountINR, 800);
  assert.equal(summary.totalConfirmedEarningsINR, 2300);
});

test('validatePartnerEarningSubmission rejects invalid values and accepts valid proof note', () => {
  assert.match(
    validatePartnerEarningSubmission({
      bookingValueINR: 500,
      planTier: 'Starter',
      partnerNote: 'Booked room',
      stayDuration: 'Monthly (1-5 months)',
    }) ?? '',
    /1,000/
  );
  assert.match(
    validatePartnerEarningSubmission({
      bookingValueINR: 10000,
      planTier: 'Growth',
      partnerNote: 'ok',
      stayDuration: 'Monthly (1-5 months)',
    }) ?? '',
    /5 characters/
  );
  assert.equal(
    validatePartnerEarningSubmission({
      bookingValueINR: 10000,
      planTier: 'Growth',
      partnerNote: 'Confirmed move-in at Sunrise Hostel Koramangala.',
      stayDuration: 'Monthly (1-5 months)',
    }),
    null
  );
});

test('isClaimableStayRequest respects open status and partner ownership', () => {
  assert.equal(isClaimableStayRequest({ status: 'New', claimedPartnerId: '' }, 'p1'), true);
  assert.equal(isClaimableStayRequest({ status: 'Reviewing', claimedPartnerId: 'p1' }, 'p1'), true);
  assert.equal(isClaimableStayRequest({ status: 'Reviewing', claimedPartnerId: 'p2' }, 'p1'), false);
  assert.equal(isClaimableStayRequest({ status: 'Closed', claimedPartnerId: 'p1' }, 'p1'), false);
  assert.equal(isClaimableStayRequest({ status: 'Cancelled', claimedPartnerId: '' }, 'p1'), false);
});
