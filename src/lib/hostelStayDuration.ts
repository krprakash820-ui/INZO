export type StayDurationMode = 'short_stay' | 'monthly';

export const SHORT_STAY_DAY_OPTIONS = [1, 2, 3, 5, 7, 15] as const;
export const MONTHLY_STAY_OPTIONS = [1, 3, 6, 11] as const;

export const MIN_SHORT_STAY_DAYS = 1;
export const MAX_SHORT_STAY_DAYS = 29;
export const SHORT_STAY_RATE_MULTIPLIER = 1.25;
export const MIN_OWNER_NIGHTLY_RATE_INR = 100;
export const MIN_NIGHTLY_RATE_INR = 250;
export const MAX_NIGHTLY_RATE_INR = 50000;
export const MAX_SHORT_STAY_TOTAL_INR = 500000;

export interface HostelStayPricingInput {
  monthlyRent: number;
  securityDeposit: number;
  stayType: StayDurationMode;
  durationDays?: number;
  durationMonths?: number;
  /** Optional owner-configured custom nightly rate (₹100–₹50,000). */
  nightlyRateOverride?: number;
}

export interface HostelStayPricing {
  stayType: StayDurationMode;
  /** Always kept in [1, 24] for backward compatibility with legacy records and rules. */
  durationMonths: number;
  durationDays?: number;
  durationLabel: string;
  nightlyRate?: number;
  stayTotalINR: number;
  securityDepositApplied: number;
  dueAtMoveIn: number;
}

export interface HostelBookingDurationLike {
  stayType?: StayDurationMode;
  durationDays?: number;
  durationMonths: number;
  durationLabel?: string;
  monthlyRent: number;
  securityDeposit: number;
  nightlyRate?: number;
  stayTotalINR?: number;
}

export function clampShortStayDays(days: number): number {
  if (!Number.isFinite(days)) return MIN_SHORT_STAY_DAYS;
  return Math.min(MAX_SHORT_STAY_DAYS, Math.max(MIN_SHORT_STAY_DAYS, Math.round(days)));
}

export function clampMonthlyStayMonths(months: number): number {
  if (!Number.isFinite(months)) return 6;
  return Math.min(24, Math.max(1, Math.round(months)));
}

export function clampNightlyRateINR(rate: number, fallbackMonthlyRent = 0): number {
  if (!Number.isFinite(rate) || rate <= 0) {
    return computeNightlyRateINR(fallbackMonthlyRent);
  }
  return Math.min(MAX_NIGHTLY_RATE_INR, Math.max(MIN_OWNER_NIGHTLY_RATE_INR, Math.round(rate)));
}

/**
 * Computes a transparent nightly short-stay rate from a room's monthly rent.
 * Applies a modest 25% short-stay flexibility premium, rounded to the nearest ₹10.
 */
export function computeNightlyRateINR(monthlyRent: number): number {
  const safeMonthly = Number.isFinite(monthlyRent) ? Math.max(0, monthlyRent) : 0;
  const rawNightly = (safeMonthly / 30) * SHORT_STAY_RATE_MULTIPLIER;
  const rounded = Math.round(rawNightly / 10) * 10;
  return Math.min(MAX_NIGHTLY_RATE_INR, Math.max(MIN_NIGHTLY_RATE_INR, rounded));
}

export function resolveRoomNightlyRateINR(room: {
  monthlyRent: number;
  nightlyRate?: number;
}): number {
  if (
    typeof room.nightlyRate === 'number' &&
    Number.isFinite(room.nightlyRate) &&
    room.nightlyRate >= MIN_OWNER_NIGHTLY_RATE_INR
  ) {
    return Math.min(MAX_NIGHTLY_RATE_INR, Math.round(room.nightlyRate));
  }
  return computeNightlyRateINR(room.monthlyRent);
}

export function resolveStartingNightlyRateINR(hostel: {
  startingPrice: number;
  startingNightlyPrice?: number;
  rooms?: Array<{ monthlyRent: number; nightlyRate?: number }>;
}): number {
  if (
    typeof hostel.startingNightlyPrice === 'number' &&
    Number.isFinite(hostel.startingNightlyPrice) &&
    hostel.startingNightlyPrice >= MIN_OWNER_NIGHTLY_RATE_INR
  ) {
    return Math.min(MAX_NIGHTLY_RATE_INR, Math.round(hostel.startingNightlyPrice));
  }
  if (Array.isArray(hostel.rooms) && hostel.rooms.length > 0) {
    return Math.min(...hostel.rooms.map(resolveRoomNightlyRateINR));
  }
  return computeNightlyRateINR(hostel.startingPrice);
}

export function formatShortStayLabel(days: number): string {
  const safeDays = clampShortStayDays(days);
  if (safeDays === 1) return '1 Day';
  if (safeDays === 7) return '7 Days · 1 Week';
  if (safeDays === 14) return '14 Days · 2 Weeks';
  return `${safeDays} Days`;
}

export function formatShortStayChipLabel(days: number): string {
  const safeDays = clampShortStayDays(days);
  return safeDays === 1 ? '1 Day' : `${safeDays} Days`;
}

export function formatMonthlyStayLabel(months: number): string {
  const safeMonths = clampMonthlyStayMonths(months);
  if (safeMonths === 1) return '1 Month';
  if (safeMonths === 6) return '6 Months · Sem';
  if (safeMonths === 11) return '11 Months · Year';
  return `${safeMonths} Months`;
}

/**
 * Computes check-out ISO date (YYYY-MM-DD) in UTC to avoid local timezone drift.
 */
export function computeCheckOutDateIso(moveInDate: string, durationDays: number): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec((moveInDate || '').trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  dt.setUTCDate(dt.getUTCDate() + clampShortStayDays(durationDays));
  const outYear = String(dt.getUTCFullYear()).padStart(4, '0');
  const outMonth = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const outDay = String(dt.getUTCDate()).padStart(2, '0');
  return `${outYear}-${outMonth}-${outDay}`;
}

export function computeHostelStayPricing(input: HostelStayPricingInput): HostelStayPricing {
  const safeMonthly = Number.isFinite(input.monthlyRent) ? Math.max(0, Math.round(input.monthlyRent)) : 0;
  const safeDeposit = Number.isFinite(input.securityDeposit)
    ? Math.max(0, Math.round(input.securityDeposit))
    : 0;

  if (input.stayType === 'short_stay') {
    const durationDays = clampShortStayDays(input.durationDays ?? 1);
    const nightlyRate = resolveRoomNightlyRateINR({
      monthlyRent: safeMonthly,
      nightlyRate: input.nightlyRateOverride,
    });
    const stayTotalINR = Math.min(MAX_SHORT_STAY_TOTAL_INR, Math.max(100, nightlyRate * durationDays));
    return {
      stayType: 'short_stay',
      durationMonths: 1,
      durationDays,
      durationLabel: formatShortStayLabel(durationDays),
      nightlyRate,
      stayTotalINR,
      securityDepositApplied: 0,
      dueAtMoveIn: stayTotalINR,
    };
  }

  const durationMonths = clampMonthlyStayMonths(input.durationMonths ?? 6);
  return {
    stayType: 'monthly',
    durationMonths,
    durationLabel: formatMonthlyStayLabel(durationMonths),
    stayTotalINR: safeMonthly,
    securityDepositApplied: safeDeposit,
    dueAtMoveIn: safeMonthly + safeDeposit,
  };
}

export function isShortStayBooking(
  booking: Pick<HostelBookingDurationLike, 'stayType' | 'durationDays'>
): boolean {
  if (booking.stayType === 'short_stay') return true;
  return (
    typeof booking.durationDays === 'number' &&
    Number.isFinite(booking.durationDays) &&
    booking.durationDays >= MIN_SHORT_STAY_DAYS &&
    booking.durationDays <= MAX_SHORT_STAY_DAYS
  );
}

export function formatHostelDurationLabel(
  booking: Pick<HostelBookingDurationLike, 'stayType' | 'durationDays' | 'durationMonths' | 'durationLabel'>
): string {
  const explicit = typeof booking.durationLabel === 'string' ? booking.durationLabel.trim() : '';
  if (explicit) return explicit;
  if (isShortStayBooking(booking) && typeof booking.durationDays === 'number') {
    return formatShortStayLabel(booking.durationDays);
  }
  const months = clampMonthlyStayMonths(booking.durationMonths);
  return months === 1 ? '1 Month' : `${months} Months`;
}

export function getHostelBookingDueAmount(booking: HostelBookingDurationLike): number {
  if (isShortStayBooking(booking)) {
    if (typeof booking.stayTotalINR === 'number' && Number.isFinite(booking.stayTotalINR) && booking.stayTotalINR > 0) {
      return Math.round(booking.stayTotalINR);
    }
    const days = clampShortStayDays(booking.durationDays ?? 1);
    const rate =
      typeof booking.nightlyRate === 'number' && Number.isFinite(booking.nightlyRate) && booking.nightlyRate > 0
        ? booking.nightlyRate
        : computeNightlyRateINR(booking.monthlyRent);
    return Math.round(rate * days + Math.max(0, booking.securityDeposit || 0));
  }
  return Math.round(Math.max(0, booking.monthlyRent || 0) + Math.max(0, booking.securityDeposit || 0));
}
