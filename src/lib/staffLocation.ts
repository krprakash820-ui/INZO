import {
  INDIA_STATES_AND_DISTRICTS,
  findIndianLocationMeta,
  getDistrictsForState,
  getStateMeta,
} from '../data/indiaDistricts';
import type { IndiaRegion } from '../types/campus';

export const ALL_INDIA_TERRITORY = 'All India';
export const ALL_DISTRICTS_OPTION = 'All Districts';

export const ALL_INDIAN_STATES_AND_UTS: readonly string[] = INDIA_STATES_AND_DISTRICTS.map(
  (group) => group.state
);

/**
 * Returns the region associated with a State/UT name, or 'All India'.
 */
export function resolveTerritoryRegion(stateValue: string): IndiaRegion {
  const cleaned = stateValue.trim();
  if (!cleaned || cleaned === ALL_INDIA_TERRITORY) {
    return 'All India';
  }
  const meta = getStateMeta(cleaned);
  return meta ? meta.region : 'All India';
}

/**
 * Returns districts/cities scoped to the selected State/UT.
 * Empty when 'All India' is selected.
 */
export function getTerritoryDistrictOptions(stateValue: string): readonly string[] {
  const cleaned = stateValue.trim();
  if (!cleaned || cleaned === ALL_INDIA_TERRITORY) {
    return [];
  }
  return getDistrictsForState(cleaned);
}

/**
 * Formats an assigned territory string that fits within Firestore's city field limit (60 chars).
 */
export function formatAssignedTerritory(
  stateValue: string,
  districtValue: string,
  maxLen = 60
): string {
  const state = stateValue.trim();
  const district = districtValue.trim();

  if (!state || state === ALL_INDIA_TERRITORY) {
    return ALL_INDIA_TERRITORY;
  }

  if (!district || district === ALL_DISTRICTS_OPTION) {
    return state.slice(0, maxLen).trim();
  }

  const combined = `${district}, ${state}`;
  if (combined.length <= maxLen) {
    return combined;
  }

  // Keep the full district name rather than truncating mid-state when names exceed 60 chars
  return district.slice(0, maxLen).trim();
}

/**
 * Avoids redundant display strings like "All India (All India)".
 */
export function formatTerritoryLabel(city: string, region: string): string {
  const c = city.trim();
  const r = region.trim();
  if (!c) return r || ALL_INDIA_TERRITORY;
  if (!r || c.toLowerCase() === r.toLowerCase()) {
    return c;
  }
  return `${c} (${r})`;
}

/**
 * Checks whether a staff member's stored city/region matches a territory filter selection.
 */
export function matchesTerritoryState(
  city: string,
  region: string,
  selectedState: string
): boolean {
  const filter = selectedState.trim();
  if (!filter || filter === 'all') return true;

  const cityTrimmed = city.trim();
  const cityLower = cityTrimmed.toLowerCase();

  if (filter === ALL_INDIA_TERRITORY) {
    return cityLower === 'all india' || region === 'All India';
  }

  const filterLower = filter.toLowerCase();
  if (cityLower === filterLower || cityLower.endsWith(`, ${filterLower}`)) {
    return true;
  }

  // Fallback for legacy single-city entries (e.g. "Bengaluru", "Kota")
  const meta = findIndianLocationMeta(cityTrimmed);
  return Boolean(meta && meta.state.toLowerCase() === filterLower);
}

/**
 * Parses an existing stored city value back into { state, district } for editing.
 */
export function parseAssignedTerritory(city: string): {
  state: string;
  district: string;
} {
  const trimmed = city.trim();
  if (!trimmed || trimmed.toLowerCase() === 'all india') {
    return { state: ALL_INDIA_TERRITORY, district: ALL_DISTRICTS_OPTION };
  }

  if (trimmed.includes(',')) {
    const parts = trimmed.split(',').map((p) => p.trim());
    const maybeState = parts[parts.length - 1];
    const maybeDistrict = parts.slice(0, -1).join(', ');
    if (getStateMeta(maybeState)) {
      return {
        state: maybeState,
        district: maybeDistrict || ALL_DISTRICTS_OPTION,
      };
    }
  }

  if (getStateMeta(trimmed)) {
    return { state: trimmed, district: ALL_DISTRICTS_OPTION };
  }

  const meta = findIndianLocationMeta(trimmed);
  if (meta) {
    return { state: meta.state, district: trimmed };
  }

  return { state: ALL_INDIA_TERRITORY, district: ALL_DISTRICTS_OPTION };
}
