import type {
  BillingCycle,
  OwnerPlanTier,
  OwnerSubscription,
} from '../types/campus';

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

function clamp(text: string | undefined | null, maxLen: number): string {
  return String(text ?? '').trim().slice(0, maxLen);
}

export interface PartnerAccessPayloadInput {
  subscriptionId: string;
  planTier: OwnerPlanTier;
  partnerName: string;
  email: string;
  status: OwnerSubscription['status'];
  renewalDate: string;
}

export interface PartnerAccessPayload {
  subscriptionId: string;
  planTier: OwnerPlanTier;
  partnerName: string;
  partnerEmailLower: string;
  active: boolean;
  renewalDate: string;
}

/**
 * Builds a schema-safe payload for `active_partner_access/{ownerId}` synced
 * alongside every Admin or Staff partner activation, plan switch, or suspension.
 */
export function buildActivePartnerAccessPayload(
  input: PartnerAccessPayloadInput
): PartnerAccessPayload {
  const rawName = clamp(input.partnerName, 80);
  const safeName = rawName.length >= 2 ? rawName : 'INZO Partner';
  const rawRenewal = clamp(input.renewalDate, 32);
  const safeRenewal =
    rawRenewal.length >= 4 ? rawRenewal : new Date().toISOString().slice(0, 10);

  return {
    subscriptionId: clamp(input.subscriptionId, 128),
    planTier: input.planTier,
    partnerName: safeName,
    partnerEmailLower: clamp(input.email, 160).toLowerCase(),
    active: input.status === 'Active',
    renewalDate: safeRenewal,
  };
}

export interface PartnerActivationSummary {
  totalCount: number;
  activeCount: number;
  suspendedCount: number;
  totalActiveRevenueINR: number;
  byTier: Record<OwnerPlanTier, number>;
}

export function summarizePartnerActivations(
  subscriptions: Pick<OwnerSubscription, 'status' | 'planTier' | 'amountINR'>[]
): PartnerActivationSummary {
  const byTier: Record<OwnerPlanTier, number> = {
    Starter: 0,
    Growth: 0,
    'Campus Chain': 0,
  };
  let activeCount = 0;
  let suspendedCount = 0;
  let totalActiveRevenueINR = 0;

  for (const sub of subscriptions) {
    if (sub.status === 'Active') {
      activeCount += 1;
      totalActiveRevenueINR += Math.max(0, Number(sub.amountINR) || 0);
      byTier[sub.planTier] = (byTier[sub.planTier] ?? 0) + 1;
    } else {
      suspendedCount += 1;
    }
  }

  return {
    totalCount: subscriptions.length,
    activeCount,
    suspendedCount,
    totalActiveRevenueINR: Math.round(totalActiveRevenueINR),
    byTier,
  };
}

export interface ManualPartnerActivationInput {
  ownerId: string;
  ownerName: string;
  businessName: string;
  phone: string;
  email: string;
  gstOrRegNo?: string;
  planTier: OwnerPlanTier;
  billingCycle: BillingCycle;
  amountINR: number;
  renewalDate: string;
}

export function validateManualPartnerActivationInput(
  input: ManualPartnerActivationInput
): { ok: true } | { ok: false; error: string } {
  const ownerId = clamp(input.ownerId, 128);
  if (!SAFE_ID_RE.test(ownerId)) {
    return {
      ok: false,
      error: 'Enter a valid partner Firebase UID (letters, numbers, _ or - only).',
    };
  }
  const ownerName = clamp(input.ownerName, 80);
  if (ownerName.length < 2) {
    return { ok: false, error: 'Partner full name must be at least 2 characters.' };
  }
  const businessName = clamp(input.businessName, 120);
  if (businessName.length < 2) {
    return { ok: false, error: 'Business / hostel group name must be at least 2 characters.' };
  }
  const phone = clamp(input.phone, 24);
  if (phone.length < 7) {
    return { ok: false, error: 'Enter a valid contact mobile number (at least 7 characters).' };
  }
  const amount = Math.round(Number(input.amountINR) || 0);
  if (amount < 99 || amount > 200000) {
    return { ok: false, error: 'Subscription amount must be between ₹99 and ₹2,00,000.' };
  }
  const renewal = clamp(input.renewalDate, 32);
  if (renewal.length < 4) {
    return { ok: false, error: 'Choose a valid renewal date.' };
  }
  return { ok: true };
}

export function filterPartnerActivations(
  subscriptions: OwnerSubscription[],
  filters: {
    query?: string;
    planTier?: 'all' | OwnerPlanTier;
    status?: 'all' | OwnerSubscription['status'];
  }
): OwnerSubscription[] {
  const q = clamp(filters.query, 120).toLowerCase();
  const planTier = filters.planTier ?? 'all';
  const status = filters.status ?? 'all';

  return subscriptions.filter((sub) => {
    if (planTier !== 'all' && sub.planTier !== planTier) return false;
    if (status !== 'all' && sub.status !== status) return false;
    if (!q) return true;
    return `${sub.businessName} ${sub.ownerName} ${sub.ownerId} ${sub.email} ${sub.phone} ${sub.gstOrRegNo || ''} ${sub.planTier}`
      .toLowerCase()
      .includes(q);
  });
}

export function getSuggestedPartnerPlanPrice(
  planTier: OwnerPlanTier,
  billingCycle: BillingCycle,
  prices: { starterMonthlyINR: number; growthMonthlyINR: number; chainMonthlyINR: number },
  annualDiscountPercent: number
): number {
  const monthly =
    planTier === 'Starter'
      ? prices.starterMonthlyINR
      : planTier === 'Growth'
      ? prices.growthMonthlyINR
      : prices.chainMonthlyINR;
  const safeMonthly = Math.max(99, Number(monthly) || 99);
  if (billingCycle === 'Monthly') return Math.round(safeMonthly);
  const discount = Math.min(60, Math.max(0, Number(annualDiscountPercent) || 0));
  return Math.max(99, Math.round(safeMonthly * 12 * (1 - discount / 100)));
}
