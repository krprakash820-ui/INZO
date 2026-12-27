import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  clampNightlyRateINR,
  clampShortStayDays,
  computeCheckOutDateIso,
  computeHostelStayPricing,
  computeNightlyRateINR,
  formatHostelDurationLabel,
  formatShortStayLabel,
  getHostelBookingDueAmount,
  isShortStayBooking,
  resolveRoomNightlyRateINR,
  resolveStartingNightlyRateINR,
  type HostelBookingDurationLike,
} from './hostelStayDuration.ts';

describe('hostelStayDuration helpers', () => {
  it('computes rounded nightly rate with floor protection', () => {
    assert.equal(computeNightlyRateINR(9000), 380);
    assert.equal(computeNightlyRateINR(12000), 500);
    assert.equal(computeNightlyRateINR(15000), 630);
    assert.equal(computeNightlyRateINR(3000), 250);
    assert.equal(computeNightlyRateINR(0), 250);
    assert.equal(computeNightlyRateINR(5000000), 50000);
  });

  it('clamps short-stay days between 1 and 29', () => {
    assert.equal(clampShortStayDays(0), 1);
    assert.equal(clampShortStayDays(-5), 1);
    assert.equal(clampShortStayDays(1), 1);
    assert.equal(clampShortStayDays(3.6), 4);
    assert.equal(clampShortStayDays(45), 29);
    assert.equal(clampShortStayDays(Number.NaN), 1);
  });

  it('computes accurate 1-day and multi-day short-stay pricing with zero deposit', () => {
    const oneDay = computeHostelStayPricing({
      monthlyRent: 12000,
      securityDeposit: 12000,
      stayType: 'short_stay',
      durationDays: 1,
    });
    assert.equal(oneDay.stayType, 'short_stay');
    assert.equal(oneDay.durationMonths, 1);
    assert.equal(oneDay.durationDays, 1);
    assert.equal(oneDay.durationLabel, '1 Day');
    assert.equal(oneDay.nightlyRate, 500);
    assert.equal(oneDay.stayTotalINR, 500);
    assert.equal(oneDay.securityDepositApplied, 0);
    assert.equal(oneDay.dueAtMoveIn, 500);

    const week = computeHostelStayPricing({
      monthlyRent: 9000,
      securityDeposit: 10000,
      stayType: 'short_stay',
      durationDays: 7,
    });
    assert.equal(week.durationLabel, '7 Days · 1 Week');
    assert.equal(week.nightlyRate, 380);
    assert.equal(week.stayTotalINR, 2660);
    assert.equal(week.securityDepositApplied, 0);
    assert.equal(week.dueAtMoveIn, 2660);
  });

  it('preserves monthly stay pricing with refundable security deposit', () => {
    const monthly = computeHostelStayPricing({
      monthlyRent: 11500,
      securityDeposit: 15000,
      stayType: 'monthly',
      durationMonths: 6,
    });
    assert.equal(monthly.stayType, 'monthly');
    assert.equal(monthly.durationMonths, 6);
    assert.equal(monthly.durationDays, undefined);
    assert.equal(monthly.nightlyRate, undefined);
    assert.equal(monthly.durationLabel, '6 Months · Sem');
    assert.equal(monthly.stayTotalINR, 11500);
    assert.equal(monthly.securityDepositApplied, 15000);
    assert.equal(monthly.dueAtMoveIn, 26500);
  });

  it('computes UTC checkout dates without off-by-one drift', () => {
    assert.equal(computeCheckOutDateIso('2027-01-05', 1), '2027-01-06');
    assert.equal(computeCheckOutDateIso('2027-01-31', 1), '2027-02-01');
    assert.equal(computeCheckOutDateIso('2028-02-28', 2), '2028-03-01');
    assert.equal(computeCheckOutDateIso('invalid', 1), null);
    assert.equal(computeCheckOutDateIso('2027-02-30', 1), null);
  });

  it('formats short-stay labels and remains backward compatible with legacy bookings', () => {
    assert.equal(formatShortStayLabel(1), '1 Day');
    assert.equal(formatShortStayLabel(3), '3 Days');
    assert.equal(formatShortStayLabel(7), '7 Days · 1 Week');
    assert.equal(formatShortStayLabel(15), '15 Days');

    const legacyBooking: HostelBookingDurationLike = {
      durationMonths: 6,
      monthlyRent: 8000,
      securityDeposit: 8000,
    };
    assert.equal(isShortStayBooking(legacyBooking), false);
    assert.equal(formatHostelDurationLabel(legacyBooking), '6 Months');
    assert.equal(getHostelBookingDueAmount(legacyBooking), 16000);

    const shortBooking = {
      stayType: 'short_stay' as const,
      durationDays: 1,
      durationMonths: 1,
      durationLabel: '1 Day',
      monthlyRent: 12000,
      securityDeposit: 0,
      nightlyRate: 500,
      stayTotalINR: 500,
    };
    assert.equal(isShortStayBooking(shortBooking), true);
    assert.equal(formatHostelDurationLabel(shortBooking), '1 Day');
    assert.equal(getHostelBookingDueAmount(shortBooking), 500);
  });

  it('prefers owner custom nightly rates and clamps out-of-range inputs safely', () => {
    assert.equal(clampNightlyRateINR(50, 9000), 100);
    assert.equal(clampNightlyRateINR(499, 9000), 499);
    assert.equal(clampNightlyRateINR(99999, 9000), 50000);
    assert.equal(clampNightlyRateINR(0, 9000), 380);

    assert.equal(resolveRoomNightlyRateINR({ monthlyRent: 9000, nightlyRate: 449 }), 449);
    assert.equal(resolveRoomNightlyRateINR({ monthlyRent: 9000 }), 380);

    assert.equal(
      resolveStartingNightlyRateINR({
        startingPrice: 9000,
        rooms: [
          { monthlyRent: 9000, nightlyRate: 349 },
          { monthlyRent: 12000, nightlyRate: 499 },
        ],
      }),
      349
    );
    assert.equal(
      resolveStartingNightlyRateINR({
        startingPrice: 9000,
        startingNightlyPrice: 299,
        rooms: [{ monthlyRent: 9000, nightlyRate: 349 }],
      }),
      299
    );

    const customShort = computeHostelStayPricing({
      monthlyRent: 12000,
      securityDeposit: 10000,
      stayType: 'short_stay',
      durationDays: 3,
      nightlyRateOverride: 649,
    });
    assert.equal(customShort.nightlyRate, 649);
    assert.equal(customShort.stayTotalINR, 1947);
    assert.equal(customShort.dueAtMoveIn, 1947);
    assert.equal(customShort.securityDepositApplied, 0);
  });
});
