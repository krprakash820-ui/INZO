import type {
  OwnerPlanTier,
  PartnerEarningRecord,
  PartnerEarningStatus,
  StayRequest,
  StayRequestDuration,
} from '../types/campus';
import { isShortStayDuration } from './stayRequests';

export const PARTNER_COMMISSION_RATE_BY_TIER: Record<OwnerPlanTier, number> = {
  Starter: 8,
  Growth: 12,
  'Campus Chain': 15,
};

export const PARTNER_EARNING_STATUSES: PartnerEarningStatus[] = [
  'Pending Review',
  'Approved',
  'Paid',
  'Rejected',
];

export const DEFAULT_SHORT_STAY_EST_NIGHTS = 5;

export function getPartnerCommissionPercent(planTier: OwnerPlanTier): number {
  return PARTNER_COMMISSION_RATE_BY_TIER[planTier] ?? PARTNER_COMMISSION_RATE_BY_TIER.Starter;
}

export function estimateStayRequestBookingValueINR(
  request: Pick<StayRequest, 'budgetMaxINR' | 'stayDuration' | 'occupantsCount'>
): number {
  const budget = Number.isFinite(request.budgetMaxINR) ? Math.max(0, request.budgetMaxINR) : 0;
  const occupants = Number.isFinite(request.occupantsCount)
    ? Math.min(8, Math.max(1, Math.round(request.occupantsCount)))
    : 1;
  if (isShortStayDuration(request.stayDuration)) {
    return Math.min(500000, Math.round(budget * DEFAULT_SHORT_STAY_EST_NIGHTS * Math.min(occupants, 4)));
  }
  return Math.min(500000, Math.round(budget));
}

export function calculatePartnerEarningINR(
  bookingValueINR: number,
  planTier: OwnerPlanTier
): number {
  const safeVal = Number.isFinite(bookingValueINR) ? Math.max(0, Math.min(500000, bookingValueINR)) : 0;
  const pct = getPartnerCommissionPercent(planTier);
  return Math.round((safeVal * pct) / 100);
}

export function calculateMonthlyPartnerProjection(input: {
  requestsClosedPerMonth: number;
  avgBookingValueINR: number;
  planTier: OwnerPlanTier;
  monthlySubscriptionINR: number;
}): {
  commissionPercent: number;
  perDealEarningINR: number;
  grossMonthlyEarningINR: number;
  netMonthlyProfitINR: number;
  breakEvenDeals: number;
} {
  const closed = Math.max(0, Math.min(200, Math.round(input.requestsClosedPerMonth || 0)));
  const avgVal = Math.max(500, Math.min(500000, Math.round(input.avgBookingValueINR || 0)));
  const subCost = Math.max(0, Math.round(input.monthlySubscriptionINR || 0));
  const commissionPercent = getPartnerCommissionPercent(input.planTier);
  const perDealEarningINR = Math.round((avgVal * commissionPercent) / 100);
  const grossMonthlyEarningINR = perDealEarningINR * closed;
  const netMonthlyProfitINR = grossMonthlyEarningINR - subCost;
  const breakEvenDeals = perDealEarningINR > 0 ? Math.max(1, Math.ceil(subCost / perDealEarningINR)) : 0;

  return {
    commissionPercent,
    perDealEarningINR,
    grossMonthlyEarningINR,
    netMonthlyProfitINR,
    breakEvenDeals,
  };
}

export interface PartnerEarningsSummary {
  totalClaims: number;
  pendingCount: number;
  approvedCount: number;
  paidCount: number;
  rejectedCount: number;
  pendingAmountINR: number;
  approvedAmountINR: number;
  paidAmountINR: number;
  totalConfirmedEarningsINR: number;
}

export function summarizePartnerEarnings(
  records: Pick<PartnerEarningRecord, 'status' | 'earningAmountINR'>[]
): PartnerEarningsSummary {
  let pendingCount = 0;
  let approvedCount = 0;
  let paidCount = 0;
  let rejectedCount = 0;
  let pendingAmountINR = 0;
  let approvedAmountINR = 0;
  let paidAmountINR = 0;

  for (const r of records) {
    const amount = Number.isFinite(r.earningAmountINR) ? Math.max(0, Math.round(r.earningAmountINR)) : 0;
    if (r.status === 'Pending Review') {
      pendingCount += 1;
      pendingAmountINR += amount;
    } else if (r.status === 'Approved') {
      approvedCount += 1;
      approvedAmountINR += amount;
    } else if (r.status === 'Paid') {
      paidCount += 1;
      paidAmountINR += amount;
    } else if (r.status === 'Rejected') {
      rejectedCount += 1;
    }
  }

  return {
    totalClaims: records.length,
    pendingCount,
    approvedCount,
    paidCount,
    rejectedCount,
    pendingAmountINR,
    approvedAmountINR,
    paidAmountINR,
    totalConfirmedEarningsINR: approvedAmountINR + paidAmountINR,
  };
}

export function validatePartnerEarningSubmission(input: {
  bookingValueINR: number;
  planTier: OwnerPlanTier;
  partnerNote: string;
  stayDuration: StayRequestDuration;
}): string | null {
  const minBooking = isShortStayDuration(input.stayDuration) ? 100 : 1000;
  if (!Number.isFinite(input.bookingValueINR) || input.bookingValueINR < minBooking || input.bookingValueINR > 500000) {
    return `Enter a valid booking value between ₹${minBooking.toLocaleString('en-IN')} and ₹5,00,000.`;
  }
  const earning = calculatePartnerEarningINR(input.bookingValueINR, input.planTier);
  if (earning < 10 || earning > 100000) {
    return 'Calculated partner earning must be between ₹10 and ₹1,00,000.';
  }
  if (input.partnerNote.trim().length < 5) {
    return 'Please add a short proof or booking note (at least 5 characters) for Admin/Staff verification.';
  }
  if (input.partnerNote.trim().length > 400) {
    return 'Partner note must be 400 characters or fewer.';
  }
  return null;
}

export function isClaimableStayRequest(
  request: Pick<StayRequest, 'status' | 'claimedPartnerId'>,
  partnerUid: string
): boolean {
  if (request.status === 'Closed' || request.status === 'Cancelled') return false;
  return !request.claimedPartnerId || request.claimedPartnerId === partnerUid;
}
