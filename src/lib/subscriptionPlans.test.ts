import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_PLAN_CONFIGS,
  computePlanPricingBreakdown,
  extendRenewalDateIso,
  isPlanOfferActive,
  parsePlansConfigMap,
  parsePromoCodes,
  serializePlansConfigMap,
  serializePromoCodes,
  validatePromoCodeForPlan,
} from './subscriptionPlans';

test('parsePlansConfigMap merges legacy monthly prices with defaults safely', () => {
  const map = parsePlansConfigMap({
    starterMonthlyINR: 1299,
    growthMonthlyINR: 2999,
    chainMonthlyINR: 6999,
    plansConfigJson: '{invalid json',
  });
  assert.equal(map.Starter.monthlyPrice, 1299);
  assert.equal(map.Growth.monthlyPrice, 2999);
  assert.equal(map['Campus Chain'].monthlyPrice, 6999);
  assert.equal(map.Growth.recommended, true);
  assert.equal(map.Starter.enabled, true);
});

test('serializePlansConfigMap preserves custom highlights, limits, and offers', () => {
  const custom = {
    ...DEFAULT_PLAN_CONFIGS,
    Growth: {
      ...DEFAULT_PLAN_CONFIGS.Growth,
      monthlyPrice: 2499,
      maxHostels: 5,
      maxRentals: 12,
      highlights: ['Custom feature A', 'Custom feature B'],
      offerEnabled: true,
      offerLabel: 'FESTIVE 25%',
      offerDiscountType: 'percent' as const,
      offerDiscountValue: 25,
      offerValidUntil: '2027-01-31',
    },
  };
  const json = serializePlansConfigMap(custom);
  const parsed = parsePlansConfigMap({
    starterMonthlyINR: 999,
    growthMonthlyINR: 1999, // stale legacy value should NOT overwrite explicit plansConfigJson price
    chainMonthlyINR: 5999,
    plansConfigJson: json,
  });
  assert.equal(parsed.Growth.monthlyPrice, 2499);
  assert.equal(parsed.Growth.maxHostels, 5);
  assert.equal(parsed.Growth.maxRentals, 12);
  assert.deepEqual(parsed.Growth.highlights, ['Custom feature A', 'Custom feature B']);
  assert.equal(parsed.Growth.offerLabel, 'FESTIVE 25%');
  assert.equal(isPlanOfferActive(parsed.Growth, '2026-12-20'), true);
  assert.equal(isPlanOfferActive(parsed.Growth, '2027-02-01'), false);
});

test('computePlanPricingBreakdown stacks annual discount, plan offer, and promo safely with Rs 99 floor', () => {
  const plan = {
    ...DEFAULT_PLAN_CONFIGS.Growth,
    monthlyPrice: 2500,
    offerEnabled: true,
    offerLabel: 'LAUNCH10',
    offerDiscountType: 'percent' as const,
    offerDiscountValue: 10,
    offerValidUntil: '2027-12-31',
  };
  const promos = parsePromoCodes(
    serializePromoCodes([
      {
        code: 'save500',
        discountType: 'flat',
        discountValue: 500,
        applicableTiers: ['Growth', 'Campus Chain'],
        minBillingCycle: 'Annual',
        expiresAt: '2027-06-30',
        description: 'Annual partner bonus',
        active: true,
      },
    ])
  );
  // Annual base: 2500 * 12 = 30000; 25% annual off = 7500 -> 22500;
  // 10% offer off = 2250 -> 20250; flat 500 promo -> 19750
  const result = computePlanPricingBreakdown({
    plan,
    billingCycle: 'Annual',
    annualDiscountPercent: 25,
    promoCodes: promos,
    promoCodeInput: 'SAVE500',
    todayIso: '2026-12-20',
  });
  assert.equal(result.basePeriodINR, 30000);
  assert.equal(result.annualDiscountINR, 7500);
  assert.equal(result.offerDiscountINR, 2250);
  assert.equal(result.promoDiscountINR, 500);
  assert.equal(result.finalINR, 19750);
  assert.equal(result.appliedPromoCode, 'SAVE500');
  assert.equal(result.promoError, '');

  // Starter plan rejects Growth/Campus Chain promo
  const starterCheck = validatePromoCodeForPlan(
    promos,
    'SAVE500',
    'Starter',
    'Annual',
    '2026-12-20'
  );
  assert.equal(starterCheck.promo, null);
  assert.match(starterCheck.error, /Growth, Campus Chain/);

  // Extreme flat discount respects ₹99 minimum floor
  const floorResult = computePlanPricingBreakdown({
    plan: {
      ...DEFAULT_PLAN_CONFIGS.Starter,
      monthlyPrice: 500,
      offerEnabled: true,
      offerDiscountType: 'flat',
      offerDiscountValue: 9000,
      offerValidUntil: '',
    },
    billingCycle: 'Monthly',
    annualDiscountPercent: 20,
    todayIso: '2026-12-20',
  });
  assert.equal(floorResult.finalINR, 99);
});

test('extendRenewalDateIso extends safely from future or expired dates with month-end clamping', () => {
  // Active future month-end date rolls over safely without overflowing to March
  assert.equal(extendRenewalDateIso('2027-01-31', 1, '2026-12-24'), '2027-02-28');
  // Leap year February clamping
  assert.equal(extendRenewalDateIso('2028-01-31', 1, '2026-12-24'), '2028-02-29');
  // Expired date extends from today instead of stale past date
  assert.equal(extendRenewalDateIso('2025-05-10', 1, '2026-12-24'), '2027-01-24');
  // Invalid date extends from today cleanly
  assert.equal(extendRenewalDateIso('', 12, '2026-12-24'), '2027-12-24');
});
