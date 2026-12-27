import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ALL_DISTRICTS_OPTION,
  ALL_INDIA_TERRITORY,
  ALL_INDIAN_STATES_AND_UTS,
  formatAssignedTerritory,
  formatTerritoryLabel,
  getTerritoryDistrictOptions,
  matchesTerritoryState,
  parseAssignedTerritory,
  resolveTerritoryRegion,
} from './staffLocation';

test('exposes all 28 Indian states and 8 union territories', () => {
  assert.equal(ALL_INDIAN_STATES_AND_UTS.length, 36);
  assert.ok(ALL_INDIAN_STATES_AND_UTS.includes('Bihar'));
  assert.ok(ALL_INDIAN_STATES_AND_UTS.includes('Karnataka'));
  assert.ok(ALL_INDIAN_STATES_AND_UTS.includes('Delhi'));
});

test('resolves region scope and district options from state', () => {
  assert.equal(resolveTerritoryRegion(ALL_INDIA_TERRITORY), 'All India');
  assert.equal(resolveTerritoryRegion('Bihar'), 'East');
  assert.equal(resolveTerritoryRegion('Karnataka'), 'South');
  assert.equal(getTerritoryDistrictOptions(ALL_INDIA_TERRITORY).length, 0);
  const biharDistricts = getTerritoryDistrictOptions('Bihar');
  assert.ok(biharDistricts.includes('Patna'));
});

test('formats territory strings within Firestore 60-character city limit', () => {
  assert.equal(formatAssignedTerritory(ALL_INDIA_TERRITORY, ALL_DISTRICTS_OPTION), 'All India');
  assert.equal(formatAssignedTerritory('Maharashtra', ALL_DISTRICTS_OPTION), 'Maharashtra');
  assert.equal(formatAssignedTerritory('Bihar', 'Patna'), 'Patna, Bihar');

  const longResult = formatAssignedTerritory(
    'Dadra and Nagar Haveli and Daman and Diu',
    'Dadra and Nagar Haveli'
  );
  assert.ok(longResult.length <= 60);
  assert.equal(longResult, 'Dadra and Nagar Haveli');
});

test('formats display labels without duplicating All India', () => {
  assert.equal(formatTerritoryLabel('All India', 'All India'), 'All India');
  assert.equal(formatTerritoryLabel('Patna, Bihar', 'East'), 'Patna, Bihar (East)');
});

test('matches territory filters for All India, formatted pairs, and legacy cities', () => {
  assert.equal(matchesTerritoryState('All India', 'All India', 'all'), true);
  assert.equal(matchesTerritoryState('All India', 'All India', 'All India'), true);
  assert.equal(matchesTerritoryState('Patna, Bihar', 'East', 'Bihar'), true);
  assert.equal(matchesTerritoryState('Patna, Bihar', 'East', 'Karnataka'), false);
  assert.equal(matchesTerritoryState('Bengaluru', 'South', 'Karnataka'), true);
  assert.equal(matchesTerritoryState('Bihar', 'East', 'Bihar'), true);
});

test('parses stored territory values back into state and district', () => {
  assert.deepEqual(parseAssignedTerritory('All India'), {
    state: 'All India',
    district: 'All Districts',
  });
  assert.deepEqual(parseAssignedTerritory('Patna, Bihar'), {
    state: 'Bihar',
    district: 'Patna',
  });
  assert.deepEqual(parseAssignedTerritory('Maharashtra'), {
    state: 'Maharashtra',
    district: 'All Districts',
  });
  assert.deepEqual(parseAssignedTerritory('Bengaluru'), {
    state: 'Karnataka',
    district: 'Bengaluru',
  });
});
