import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildActivePartnerAccessPayload,
  filterPartnerActivations,
  getSuggestedPartnerPlanPrice,
  summarizePartnerActivations,
  validateManualPartnerActivationInput,
} from './partnerAuthorization.ts';
import type { OwnerSubscription } from '../types/campus.ts';

function makeSub(overrides: Partial<OwnerSubscription> = {}): OwnerSubscription {
  return {
    id: 'sub-1',
    ownerId: 'uid_partner_1',
    ownerName: 'Rahul Sharma',
    businessName: 'Sharma Campus Stays',
    email: 'Rahul@Example.com',
    phone: '+91 9876543210',
    gstOrRegNo: 'GST123',
    planTier: 'Growth',
    billingCycle: 'Monthly',
    amountINR: 1500,
    status: 'Active',
    renewalDate: '2027-01-24',
    ...overrides,
  };
}

test('buildActivePartnerAccessPayload normalizes email, name fallback, and active flag', () => {
  const activePayload = buildActivePartnerAccessPayload({
    subscriptionId: 'sub_abc',
    planTier: 'Campus Chain',
    partnerName: 'A',
    email: ' PARTNER@INZO.IN ',
    status: 'Active',
    renewalDate: '2027-12-31',
  });
  assert.equal(activePayload.subscriptionId, 'sub_abc');
  assert.equal(activePayload.planTier, 'Campus Chain');
  assert.equal(activePayload.partnerName, 'INZO Partner');
  assert.equal(activePayload.partnerEmailLower, 'partner@inzo.in');
  assert.equal(activePayload.active, true);
  assert.equal(activePayload.renewalDate, '2027-12-31');

  const suspendedPayload = buildActivePartnerAccessPayload({
    subscriptionId: 'sub_abc',
    planTier: 'Starter',
    partnerName: 'Neha Verma',
    email: 'neha@inzo.in',
    status: 'Cancelled',
    renewalDate: '2027-02-01',
  });
  assert.equal(suspendedPayload.active, false);
  assert.equal(suspendedPayload.partnerName, 'Neha Verma');
});

test('summarizePartnerActivations aggregates active revenue, counts, and tiers', () => {
  const summary = summarizePartnerActivations([
    makeSub({ status: 'Active', planTier: 'Starter', amountINR: 999 }),
    makeSub({ status: 'Active', planTier: 'Growth', amountINR: 1500 }),
    makeSub({ status: 'Active', planTier: 'Campus Chain', amountINR: 3500 }),
    makeSub({ status: 'Cancelled', planTier: 'Growth', amountINR: 1500 }),
  ]);
  assert.equal(summary.totalCount, 4);
  assert.equal(summary.activeCount, 3);
  assert.equal(summary.suspendedCount, 1);
  assert.equal(summary.totalActiveRevenueINR, 5999);
  assert.deepEqual(summary.byTier, {
    Starter: 1,
    Growth: 1,
    'Campus Chain': 1,
  });
});

test('validateManualPartnerActivationInput validates UID, names, phone, amount, and renewal', () => {
  assert.deepEqual(
    validateManualPartnerActivationInput({
      ownerId: 'uid_valid_123',
      ownerName: 'Amit Kumar',
      businessName: 'Patna Hostel Hub',
      phone: '+91 9876543210',
      email: 'amit@example.com',
      planTier: 'Growth',
      billingCycle: 'Monthly',
      amountINR: 1500,
      renewalDate: '2027-01-31',
    }),
    { ok: true }
  );

  const badUid = validateManualPartnerActivationInput({
    ownerId: 'bad uid / slash',
    ownerName: 'Amit Kumar',
    businessName: 'Patna Hostel Hub',
    phone: '+91 9876543210',
    email: 'amit@example.com',
    planTier: 'Starter',
    billingCycle: 'Monthly',
    amountINR: 999,
    renewalDate: '2027-01-31',
  });
  assert.equal(badUid.ok, false);

  const badAmount = validateManualPartnerActivationInput({
    ownerId: 'uid_1',
    ownerName: 'Amit Kumar',
    businessName: 'Patna Hostel Hub',
    phone: '+91 9876543210',
    email: 'amit@example.com',
    planTier: 'Starter',
    billingCycle: 'Monthly',
    amountINR: 50,
    renewalDate: '2027-01-31',
  });
  assert.equal(badAmount.ok, false);
});

test('filterPartnerActivations matches plan, status, and search query cleanly', () => {
  const rows = [
    makeSub({ id: '1', businessName: 'Alpha Hostels', planTier: 'Starter', status: 'Active' }),
    makeSub({ id: '2', businessName: 'Beta Suites', planTier: 'Growth', status: 'Cancelled' }),
    makeSub({ id: '3', businessName: 'Gamma Campus Chain', planTier: 'Campus Chain', status: 'Active' }),
  ];
  assert.equal(filterPartnerActivations(rows, { status: 'Active' }).length, 2);
  assert.equal(filterPartnerActivations(rows, { planTier: 'Growth' }).length, 1);
  assert.equal(filterPartnerActivations(rows, { query: 'gamma' })[0]?.id, '3');
});

test('getSuggestedPartnerPlanPrice computes monthly and discounted annual prices', () => {
  const prices = { starterMonthlyINR: 999, growthMonthlyINR: 1500, chainMonthlyINR: 3500 };
  assert.equal(getSuggestedPartnerPlanPrice('Starter', 'Monthly', prices, 20), 999);
  assert.equal(getSuggestedPartnerPlanPrice('Growth', 'Annual', prices, 20), 14400);
  assert.equal(getSuggestedPartnerPlanPrice('Campus Chain', 'Annual', prices, 10), 37800);
});
