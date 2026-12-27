import type {
  AppSettings,
  BillingCycle,
  OwnerPlanTier,
} from '../types/campus';

export type OfferDiscountType = 'percent' | 'flat';

export interface SubscriptionPlanConfig {
  tier: OwnerPlanTier;
  enabled: boolean;
  label: string;
  audience: string;
  badge: string;
  recommended: boolean;
  monthlyPrice: number;
  maxHostels: number;
  maxRentals: number;
  maxBedsLabel: string;
  highlights: string[];
  offerEnabled: boolean;
  offerLabel: string;
  offerDiscountType: OfferDiscountType;
  offerDiscountValue: number;
  offerValidUntil: string; // '' or YYYY-MM-DD
}

export interface SubscriptionPromoCode {
  code: string;
  discountType: OfferDiscountType;
  discountValue: number;
  applicableTiers: OwnerPlanTier[];
  minBillingCycle: 'Any' | 'Annual';
  expiresAt: string; // '' or YYYY-MM-DD
  description: string;
  active: boolean;
}

export interface PlanPricingBreakdown {
  tier: OwnerPlanTier;
  billingCycle: BillingCycle;
  baseMonthlyINR: number;
  basePeriodINR: number;
  annualDiscountPercent: number;
  annualDiscountINR: number;
  offerDiscountINR: number;
  promoDiscountINR: number;
  totalDiscountINR: number;
  finalINR: number;
  appliedOfferLabel: string;
  appliedPromoCode: string;
  promoError: string;
}

export const ALL_OWNER_PLAN_TIERS: readonly OwnerPlanTier[] = [
  'Starter',
  'Growth',
  'Campus Chain',
] as const;

export const MIN_SUBSCRIPTION_CHARGE_INR = 99;
export const DEFAULT_ANNUAL_DISCOUNT_PERCENT = 20;
export const MAX_PROMO_CODES = 20;
export const MAX_PLAN_HIGHLIGHTS = 8;

const SAFE_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SAFE_CODE_RE = /^[A-Z0-9_-]{3,20}$/;

export function todayDateIso(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Safely extends a YYYY-MM-DD renewal date by a given number of months,
 * starting from today if the existing date is missing, invalid, or expired,
 * and clamping month-end days (e.g. Jan 31 + 1 month -> Feb 28/29).
 */
export function extendRenewalDateIso(
  currentIso: string | undefined | null,
  monthsToAdd: number,
  todayIso = todayDateIso()
): string {
  const safeMonths = Number.isFinite(monthsToAdd) ? Math.max(0, Math.round(monthsToAdd)) : 0;
  const trimmed = String(currentIso ?? '').trim();
  const baseIso =
    SAFE_DATE_RE.test(trimmed) && trimmed >= todayIso
      ? trimmed
      : SAFE_DATE_RE.test(todayIso)
      ? todayIso
      : todayDateIso();

  const [yStr, mStr, dStr] = baseIso.split('-');
  const year = Number(yStr);
  const monthIdx = Number(mStr) - 1;
  const day = Number(dStr);
  if (!Number.isFinite(year) || !Number.isFinite(monthIdx) || !Number.isFinite(day)) {
    return todayDateIso();
  }

  const targetTotalMonths = year * 12 + monthIdx + safeMonths;
  const targetYear = Math.floor(targetTotalMonths / 12);
  const targetMonthIdx = targetTotalMonths % 12;
  const maxDayInTargetMonth = new Date(Date.UTC(targetYear, targetMonthIdx + 1, 0)).getUTCDate();
  const clampedDay = Math.min(day, maxDayInTargetMonth);

  return `${targetYear}-${String(targetMonthIdx + 1).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}

export const DEFAULT_PLAN_CONFIGS: Record<OwnerPlanTier, SubscriptionPlanConfig> = {
  Starter: {
    tier: 'Starter',
    enabled: true,
    label: 'Starter',
    audience: 'For single hostel, home & room owners',
    badge: '',
    recommended: false,
    monthlyPrice: 999,
    maxHostels: 1,
    maxRentals: 2,
    maxBedsLabel: 'Up to 30 hostel beds · 2 homes/rooms',
    highlights: [
      '1 verified hostel + up to 2 homes or private rooms',
      '0% commission on student & tenant bookings',
      'Direct verified booking & tenant contact unlock',
      'Included in All-India hostel & rental search',
    ],
    offerEnabled: false,
    offerLabel: '',
    offerDiscountType: 'percent',
    offerDiscountValue: 0,
    offerValidUntil: '',
  },
  Growth: {
    tier: 'Growth',
    enabled: true,
    label: 'Growth',
    audience: 'For multi-wing hostels & landlords',
    badge: 'Most Popular',
    recommended: true,
    monthlyPrice: 2499,
    maxHostels: 3,
    maxRentals: 8,
    maxBedsLabel: 'Unlimited beds · 8 homes/rooms',
    highlights: [
      'Up to 3 hostels + 8 homes, 1 BHKs, or rooms',
      '0% commission on every monthly booking',
      'Priority placement in city & neighborhood search',
      'Instant tenant details & inline rent management',
    ],
    offerEnabled: false,
    offerLabel: '',
    offerDiscountType: 'percent',
    offerDiscountValue: 0,
    offerValidUntil: '',
  },
  'Campus Chain': {
    tier: 'Campus Chain',
    enabled: true,
    label: 'Campus Chain',
    audience: 'For All-India operators & agencies',
    badge: 'Best Value',
    recommended: false,
    monthlyPrice: 5999,
    maxHostels: 50,
    maxRentals: 50,
    maxBedsLabel: 'Unlimited beds · 50 homes/rooms',
    highlights: [
      'Up to 50 hostels + 50 homes/rooms across India',
      '0% commission on every booking nationwide',
      'Featured regional placement across all cities',
      'Multi-city hostel & rental portfolio control',
    ],
    offerEnabled: false,
    offerLabel: '',
    offerDiscountType: 'percent',
    offerDiscountValue: 0,
    offerValidUntil: '',
  },
};

function cleanString(value: unknown, maxLen: number, fallback = ''): string {
  if (typeof value !== 'string') return fallback;
  return value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, maxLen);
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

export function clampAnnualDiscountPercent(value: unknown): number {
  return clampNumber(value, 0, 60, DEFAULT_ANNUAL_DISCOUNT_PERCENT);
}

export function normalizePromoCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 20);
}

export function maxMonthlyPriceForTier(tier: OwnerPlanTier): number {
  if (tier === 'Starter') return 50000;
  if (tier === 'Growth') return 100000;
  return 200000;
}

export function sanitizePlanConfig(
  tier: OwnerPlanTier,
  raw: unknown,
  fallbackPrice?: number
): SubscriptionPlanConfig {
  const def = DEFAULT_PLAN_CONFIGS[tier];
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const maxPrice = maxMonthlyPriceForTier(tier);
  const priceFallback =
    typeof fallbackPrice === 'number' && Number.isFinite(fallbackPrice) && fallbackPrice >= MIN_SUBSCRIPTION_CHARGE_INR
      ? clampNumber(fallbackPrice, MIN_SUBSCRIPTION_CHARGE_INR, maxPrice, def.monthlyPrice)
      : def.monthlyPrice;

  const rawHighlights = Array.isArray(src.highlights) ? src.highlights : def.highlights;
  const highlights = rawHighlights
    .map((h) => cleanString(h, 120))
    .filter(Boolean)
    .slice(0, MAX_PLAN_HIGHLIGHTS);

  const offerType: OfferDiscountType = src.offerDiscountType === 'flat' ? 'flat' : 'percent';
  const rawValidUntil = cleanString(src.offerValidUntil, 10);

  return {
    tier,
    enabled: typeof src.enabled === 'boolean' ? src.enabled : def.enabled,
    label: cleanString(src.label, 40, def.label) || def.label,
    audience: cleanString(src.audience, 90, def.audience) || def.audience,
    badge: cleanString(src.badge, 32, def.badge),
    recommended: typeof src.recommended === 'boolean' ? src.recommended : def.recommended,
    monthlyPrice:
      src.monthlyPrice !== undefined && src.monthlyPrice !== null && src.monthlyPrice !== '' && Number.isFinite(Number(src.monthlyPrice))
        ? clampNumber(src.monthlyPrice, MIN_SUBSCRIPTION_CHARGE_INR, maxPrice, priceFallback)
        : priceFallback,
    maxHostels: clampNumber(src.maxHostels, 1, 500, def.maxHostels),
    maxRentals: clampNumber(src.maxRentals, 0, 500, def.maxRentals),
    maxBedsLabel: cleanString(src.maxBedsLabel, 80, def.maxBedsLabel) || def.maxBedsLabel,
    highlights: highlights.length > 0 ? highlights : [...def.highlights],
    offerEnabled: typeof src.offerEnabled === 'boolean' ? src.offerEnabled : def.offerEnabled,
    offerLabel: cleanString(src.offerLabel, 40, def.offerLabel),
    offerDiscountType: offerType,
    offerDiscountValue:
      offerType === 'percent'
        ? clampNumber(src.offerDiscountValue, 0, 90, 0)
        : clampNumber(src.offerDiscountValue, 0, 100000, 0),
    offerValidUntil: SAFE_DATE_RE.test(rawValidUntil) ? rawValidUntil : '',
  };
}

export function sanitizePromoCodeRecord(raw: unknown): SubscriptionPromoCode | null {
  if (!raw || typeof raw !== 'object') return null;
  const src = raw as Record<string, unknown>;
  const code = normalizePromoCode(typeof src.code === 'string' ? src.code : '');
  if (!SAFE_CODE_RE.test(code)) return null;

  const discountType: OfferDiscountType = src.discountType === 'flat' ? 'flat' : 'percent';
  const discountValue =
    discountType === 'percent'
      ? clampNumber(src.discountValue, 1, 90, 10)
      : clampNumber(src.discountValue, 1, 100000, 100);

  const rawTiers = Array.isArray(src.applicableTiers) ? src.applicableTiers : ALL_OWNER_PLAN_TIERS;
  const applicableTiers = ALL_OWNER_PLAN_TIERS.filter((t) => rawTiers.includes(t));
  const rawExpires = cleanString(src.expiresAt, 10);

  return {
    code,
    discountType,
    discountValue,
    applicableTiers: applicableTiers.length > 0 ? applicableTiers : [...ALL_OWNER_PLAN_TIERS],
    minBillingCycle: src.minBillingCycle === 'Annual' ? 'Annual' : 'Any',
    expiresAt: SAFE_DATE_RE.test(rawExpires) ? rawExpires : '',
    description: cleanString(src.description, 80),
    active: typeof src.active === 'boolean' ? src.active : true,
  };
}

export function parsePlansConfigMap(settings?: Partial<AppSettings> | null): Record<OwnerPlanTier, SubscriptionPlanConfig> {
  let parsed: Record<string, unknown> = {};
  if (settings?.plansConfigJson && typeof settings.plansConfigJson === 'string') {
    try {
      const json = JSON.parse(settings.plansConfigJson);
      if (json && typeof json === 'object' && !Array.isArray(json)) {
        parsed = json as Record<string, unknown>;
      }
    } catch {
      parsed = {};
    }
  }

  return {
    Starter: sanitizePlanConfig('Starter', parsed.Starter, settings?.starterMonthlyINR),
    Growth: sanitizePlanConfig('Growth', parsed.Growth, settings?.growthMonthlyINR),
    'Campus Chain': sanitizePlanConfig(
      'Campus Chain',
      parsed['Campus Chain'],
      settings?.chainMonthlyINR
    ),
  };
}

export function parsePlansConfigList(settings?: Partial<AppSettings> | null): SubscriptionPlanConfig[] {
  const map = parsePlansConfigMap(settings);
  return ALL_OWNER_PLAN_TIERS.map((tier) => map[tier]);
}

export function serializePlansConfigMap(
  plans: Record<OwnerPlanTier, SubscriptionPlanConfig>
): string {
  const sanitized: Record<OwnerPlanTier, SubscriptionPlanConfig> = {
    Starter: sanitizePlanConfig('Starter', plans.Starter),
    Growth: sanitizePlanConfig('Growth', plans.Growth),
    'Campus Chain': sanitizePlanConfig('Campus Chain', plans['Campus Chain']),
  };
  const json = JSON.stringify(sanitized);
  if (json.length > 8000) {
    throw new Error('Plan configuration exceeds the maximum supported size (8,000 characters). Shorten feature highlights.');
  }
  return json;
}

export function parsePromoCodes(rawJson?: string | null): SubscriptionPromoCode[] {
  if (!rawJson || typeof rawJson !== 'string') return [];
  try {
    const parsed = JSON.parse(rawJson);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const out: SubscriptionPromoCode[] = [];
    for (const item of parsed) {
      if (out.length >= MAX_PROMO_CODES) break;
      const clean = sanitizePromoCodeRecord(item);
      if (clean && !seen.has(clean.code)) {
        seen.add(clean.code);
        out.push(clean);
      }
    }
    return out;
  } catch {
    return [];
  }
}

export function serializePromoCodes(codes: SubscriptionPromoCode[]): string {
  const seen = new Set<string>();
  const out: SubscriptionPromoCode[] = [];
  for (const item of codes) {
    if (out.length >= MAX_PROMO_CODES) break;
    const clean = sanitizePromoCodeRecord(item);
    if (clean && !seen.has(clean.code)) {
      const candidate = JSON.stringify([...out, clean]);
      if (candidate.length > 6000) break;
      seen.add(clean.code);
      out.push(clean);
    }
  }
  return JSON.stringify(out);
}

export function isPlanOfferActive(
  plan: Pick<SubscriptionPlanConfig, 'offerEnabled' | 'offerDiscountValue' | 'offerValidUntil'>,
  todayIso = todayDateIso()
): boolean {
  if (!plan.offerEnabled || !Number.isFinite(plan.offerDiscountValue) || plan.offerDiscountValue <= 0) {
    return false;
  }
  if (plan.offerValidUntil && SAFE_DATE_RE.test(plan.offerValidUntil)) {
    return plan.offerValidUntil >= todayIso;
  }
  return true;
}

export function formatOfferBadgeText(
  plan: Pick<SubscriptionPlanConfig, 'offerLabel' | 'offerDiscountType' | 'offerDiscountValue'>
): string {
  if (plan.offerLabel.trim()) return plan.offerLabel.trim();
  return plan.offerDiscountType === 'percent'
    ? `${plan.offerDiscountValue}% OFF`
    : `₹${plan.offerDiscountValue.toLocaleString('en-IN')} OFF`;
}

export function validatePromoCodeForPlan(
  promoCodes: SubscriptionPromoCode[],
  rawCode: string,
  tier: OwnerPlanTier,
  billingCycle: BillingCycle,
  todayIso = todayDateIso()
): { promo: SubscriptionPromoCode | null; error: string } {
  const normalized = normalizePromoCode(rawCode);
  if (!normalized) return { promo: null, error: '' };
  const match = promoCodes.find((p) => p.code === normalized);
  if (!match) {
    return { promo: null, error: `Promo code "${normalized}" was not found.` };
  }
  if (!match.active) {
    return { promo: null, error: `Promo code "${normalized}" is currently paused.` };
  }
  if (match.expiresAt && SAFE_DATE_RE.test(match.expiresAt) && match.expiresAt < todayIso) {
    return { promo: null, error: `Promo code "${normalized}" expired on ${match.expiresAt}.` };
  }
  if (!match.applicableTiers.includes(tier)) {
    return {
      promo: null,
      error: `Promo code "${normalized}" applies to ${match.applicableTiers.join(', ')} only.`,
    };
  }
  if (match.minBillingCycle === 'Annual' && billingCycle !== 'Annual') {
    return {
      promo: null,
      error: `Promo code "${normalized}" is valid on Annual billing only.`,
    };
  }
  return { promo: match, error: '' };
}

function computeDiscountAmount(
  amount: number,
  discountType: OfferDiscountType,
  discountValue: number
): number {
  if (amount <= 0 || discountValue <= 0) return 0;
  if (discountType === 'percent') {
    return Math.round((amount * Math.min(90, discountValue)) / 100);
  }
  return Math.round(Math.min(amount, discountValue));
}

export function computePlanPricingBreakdown(input: {
  plan: SubscriptionPlanConfig;
  billingCycle: BillingCycle;
  annualDiscountPercent?: number;
  promoCodes?: SubscriptionPromoCode[];
  promoCodeInput?: string;
  todayIso?: string;
}): PlanPricingBreakdown {
  const todayIso = input.todayIso || todayDateIso();
  const annualPct = clampAnnualDiscountPercent(input.annualDiscountPercent);
  const baseMonthlyINR = Math.max(MIN_SUBSCRIPTION_CHARGE_INR, Math.round(input.plan.monthlyPrice));
  const basePeriodINR = input.billingCycle === 'Annual' ? baseMonthlyINR * 12 : baseMonthlyINR;

  const annualDiscountINR =
    input.billingCycle === 'Annual' && annualPct > 0
      ? Math.round((basePeriodINR * annualPct) / 100)
      : 0;
  const afterAnnual = Math.max(MIN_SUBSCRIPTION_CHARGE_INR, basePeriodINR - annualDiscountINR);

  const offerActive = isPlanOfferActive(input.plan, todayIso);
  const rawOfferDiscount = offerActive
    ? computeDiscountAmount(
        afterAnnual,
        input.plan.offerDiscountType,
        input.plan.offerDiscountValue
      )
    : 0;
  const offerDiscountINR = Math.max(
    0,
    Math.min(Math.max(0, afterAnnual - MIN_SUBSCRIPTION_CHARGE_INR), rawOfferDiscount)
  );
  const afterOffer = Math.max(MIN_SUBSCRIPTION_CHARGE_INR, afterAnnual - offerDiscountINR);

  let appliedPromoCode = '';
  let promoDiscountINR = 0;
  let promoError = '';

  const rawCode = (input.promoCodeInput || '').trim();
  if (rawCode) {
    const check = validatePromoCodeForPlan(
      input.promoCodes || [],
      rawCode,
      input.plan.tier,
      input.billingCycle,
      todayIso
    );
    if (check.promo) {
      const rawPromo = computeDiscountAmount(
        afterOffer,
        check.promo.discountType,
        check.promo.discountValue
      );
      promoDiscountINR = Math.max(
        0,
        Math.min(Math.max(0, afterOffer - MIN_SUBSCRIPTION_CHARGE_INR), rawPromo)
      );
      appliedPromoCode = check.promo.code;
    } else {
      promoError = check.error;
    }
  }

  const finalINR = Math.max(MIN_SUBSCRIPTION_CHARGE_INR, afterOffer - promoDiscountINR);
  const totalDiscountINR = Math.max(0, basePeriodINR - finalINR);

  return {
    tier: input.plan.tier,
    billingCycle: input.billingCycle,
    baseMonthlyINR,
    basePeriodINR,
    annualDiscountPercent: annualPct,
    annualDiscountINR,
    offerDiscountINR,
    promoDiscountINR,
    totalDiscountINR,
    finalINR,
    appliedOfferLabel: offerActive ? formatOfferBadgeText(input.plan) : '',
    appliedPromoCode,
    promoError,
  };
}
