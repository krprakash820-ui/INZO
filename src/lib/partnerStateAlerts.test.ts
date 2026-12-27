import assert from 'node:assert/strict';
import test from 'node:test';
import {
  countOpenRequestsByState,
  detectNewSameStateRequests,
  filterPartnerStayRequests,
  isSameState,
  mergeSeenRequestIds,
  normalizeStateKey,
} from './partnerStateAlerts.ts';

const SAMPLE_REQUESTS = [
  {
    id: 'req_1',
    requestRef: 'REQ-20261224-0001',
    state: 'Bihar',
    city: 'Patna',
    locality: 'Boring Road',
    propertyType: 'Hostel' as const,
    requesterName: 'Amit Kumar',
    notes: 'Near coaching hub',
    partnerNote: '',
    status: 'New' as const,
    claimedPartnerId: '',
  },
  {
    id: 'req_2',
    requestRef: 'REQ-20261224-0002',
    state: 'Karnataka',
    city: 'Bengaluru',
    locality: 'Koramangala',
    propertyType: 'Private Room' as const,
    requesterName: 'Sneha Rao',
    notes: 'Attached washroom',
    partnerNote: '',
    status: 'Reviewing' as const,
    claimedPartnerId: 'partner_a',
  },
  {
    id: 'req_3',
    requestRef: 'REQ-20261224-0003',
    state: 'Bihar',
    city: 'Gaya',
    locality: 'Civil Lines',
    propertyType: 'Shared Room' as const,
    requesterName: 'Rohan Verma',
    notes: 'Wi-Fi required',
    partnerNote: '',
    status: 'Closed' as const,
    claimedPartnerId: '',
  },
  {
    id: 'req_4',
    requestRef: 'REQ-20261224-0004',
    state: 'bihar ',
    city: 'Patna',
    locality: 'Kankarbagh',
    propertyType: 'Hostel' as const,
    requesterName: 'Vikash Singh',
    notes: 'Meals included',
    partnerNote: '',
    status: 'Contacted' as const,
    claimedPartnerId: 'partner_b',
  },
];

test('normalizeStateKey and isSameState handle whitespace and casing safely', () => {
  assert.equal(normalizeStateKey('  Uttar   Pradesh '), 'uttar pradesh');
  assert.equal(isSameState('Bihar', ' bihar '), true);
  assert.equal(isSameState('Bihar', 'All'), false);
  assert.equal(isSameState('Bihar', ''), false);
  assert.equal(isSameState('Bihar', 'Karnataka'), false);
});

test('detectNewSameStateRequests returns only unseen open requests in preferred state', () => {
  const seen = new Set(['req_1']);
  const detected = detectNewSameStateRequests(seen, SAMPLE_REQUESTS, 'Bihar');
  assert.deepEqual(
    detected.map((r) => r.id),
    ['req_4']
  );

  // Empty preferred state produces no notifications
  assert.deepEqual(detectNewSameStateRequests(new Set(), SAMPLE_REQUESTS, ''), []);
});

test('countOpenRequestsByState ignores closed and cancelled requests', () => {
  const counts = countOpenRequestsByState(SAMPLE_REQUESTS);
  assert.equal(counts.bihar, 2);
  assert.equal(counts.karnataka, 1);
});

test('filterPartnerStayRequests filters accurately by state, city, scope, status, type, and search', () => {
  const byState = filterPartnerStayRequests(SAMPLE_REQUESTS, {
    partnerUid: 'partner_a',
    searchQuery: '',
    stateFilter: 'Bihar',
    cityFilter: 'All',
    scopeFilter: 'all',
    preferredState: 'Bihar',
    statusFilter: 'All',
    typeFilter: 'All',
  });
  assert.deepEqual(
    byState.map((r) => r.id),
    ['req_1', 'req_3', 'req_4']
  );

  const byStateAndCityUnclaimed = filterPartnerStayRequests(SAMPLE_REQUESTS, {
    partnerUid: 'partner_a',
    searchQuery: 'boring',
    stateFilter: 'Bihar',
    cityFilter: 'Patna',
    scopeFilter: 'same_state',
    preferredState: 'Bihar',
    statusFilter: 'New',
    typeFilter: 'Hostel',
  });
  assert.deepEqual(
    byStateAndCityUnclaimed.map((r) => r.id),
    ['req_1']
  );
});

test('mergeSeenRequestIds deduplicates and prioritizes new ids', () => {
  const merged = mergeSeenRequestIds(['a', 'b'], ['b', 'c']);
  assert.deepEqual(merged, ['b', 'c', 'a']);
});
