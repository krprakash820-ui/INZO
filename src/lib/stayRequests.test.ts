import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  STAY_REQUEST_REF_REGEX,
  buildSafeMapsUrl,
  formatStayRequestBudget,
  generateStayRequestRef,
  isOpenStayRequest,
  validateStayRequestInput,
} from './stayRequests.ts';

describe('stayRequests helpers', () => {
  it('generates valid REQ-YYYYMMDD-XXXX references', () => {
    const ref = generateStayRequestRef(new Date('2026-12-23T10:00:00Z'));
    assert.match(ref, STAY_REQUEST_REF_REGEX);
    assert.ok(ref.startsWith('REQ-20261223-'));
  });

  it('validates clean short-stay and monthly inputs', () => {
    assert.equal(
      validateStayRequestInput({
        requesterName: 'Amit Kumar',
        requesterPhone: '+91 9876543210',
        requesterEmail: 'amit@example.com',
        state: 'Bihar',
        city: 'Patna',
        locality: 'Boring Road near NIT Patna',
        stayDuration: 'Short Stay (1-29 days)',
        budgetMaxINR: 600,
        occupantsCount: 1,
        moveInDate: '2026-12-28',
        facilities: ['High-Speed Wi-Fi'],
        notes: 'Need quiet room for 3 days exam stay.',
      }),
      null
    );

    assert.equal(
      validateStayRequestInput({
        requesterName: 'Priya Sharma',
        requesterPhone: '9876543210',
        requesterEmail: 'priya@example.com',
        state: 'Karnataka',
        city: 'Bengaluru',
        locality: 'Koramangala 4th Block',
        stayDuration: 'Monthly (1-5 months)',
        budgetMaxINR: 12000,
        occupantsCount: 1,
        moveInDate: '2027-01-05',
        facilities: ['High-Speed Wi-Fi', 'Meals / Mess'],
        notes: '',
      }),
      null
    );
  });

  it('rejects invalid state, city, phone, budget, and excessive notes', () => {
    assert.ok(
      validateStayRequestInput({
        requesterName: 'A',
        requesterPhone: '9876543210',
        requesterEmail: 'a@b.com',
        state: 'Bihar',
        city: 'Patna',
        locality: 'Boring Road',
        stayDuration: 'Monthly (1-5 months)',
        budgetMaxINR: 9000,
        occupantsCount: 1,
        moveInDate: '2027-01-01',
        facilities: [],
        notes: '',
      })
    );
    assert.ok(
      validateStayRequestInput({
        requesterName: 'Rahul',
        requesterPhone: 'abc',
        requesterEmail: 'a@b.com',
        state: 'Bihar',
        city: 'Patna',
        locality: 'Boring Road',
        stayDuration: 'Monthly (1-5 months)',
        budgetMaxINR: 9000,
        occupantsCount: 1,
        moveInDate: '2027-01-01',
        facilities: [],
        notes: '',
      })
    );
    assert.ok(
      validateStayRequestInput({
        requesterName: 'Rahul',
        requesterPhone: '9876543210',
        requesterEmail: 'a@b.com',
        state: 'All States',
        city: 'Patna',
        locality: 'Boring Road',
        stayDuration: 'Monthly (1-5 months)',
        budgetMaxINR: 9000,
        occupantsCount: 1,
        moveInDate: '2027-01-01',
        facilities: [],
        notes: '',
      })
    );
    assert.ok(
      validateStayRequestInput({
        requesterName: 'Rahul',
        requesterPhone: '9876543210',
        requesterEmail: 'a@b.com',
        state: 'Bihar',
        city: 'Patna',
        locality: 'Boring Road',
        stayDuration: 'Monthly (1-5 months)',
        budgetMaxINR: 500,
        occupantsCount: 1,
        moveInDate: '2027-01-01',
        facilities: [],
        notes: '',
      })
    );
    assert.ok(
      validateStayRequestInput({
        requesterName: 'Rahul',
        requesterPhone: '9876543210',
        requesterEmail: 'a@b.com',
        state: 'Bihar',
        city: 'Patna',
        locality: 'Boring Road',
        stayDuration: 'Monthly (1-5 months)',
        budgetMaxINR: 9000,
        occupantsCount: 1,
        moveInDate: '2027-01-01',
        facilities: [],
        notes: 'x'.repeat(601),
      })
    );
  });

  it('builds safe Google Maps URLs only for valid finite coordinates', () => {
    assert.equal(
      buildSafeMapsUrl(25.6127, 85.1376),
      'https://www.google.com/maps?q=25.612700,85.137600'
    );
    assert.equal(buildSafeMapsUrl(undefined, 85.1), null);
    assert.equal(buildSafeMapsUrl(95, 85.1), null);
    assert.equal(buildSafeMapsUrl(25.6, 190), null);
    assert.equal(buildSafeMapsUrl(NaN, 85.1), null);
  });

  it('formats budget suffixes and identifies open statuses', () => {
    assert.match(formatStayRequestBudget(450, 'Short Stay (1-29 days)'), /\/night$/);
    assert.match(formatStayRequestBudget(9500, 'Monthly (1-5 months)'), /\/mo$/);
    assert.equal(isOpenStayRequest('New'), true);
    assert.equal(isOpenStayRequest('Matched'), true);
    assert.equal(isOpenStayRequest('Closed'), false);
    assert.equal(isOpenStayRequest('Cancelled'), false);
  });
});
