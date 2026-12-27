import { useMemo } from 'react';
import {
  ALL_INDIAN_CITIES_AND_DISTRICTS,
  INDIA_STATES_AND_DISTRICTS,
  getDistrictsForState,
} from '../data/indiaDistricts';

interface IndiaCitySelectProps {
  id?: string;
  value: string;
  onChange: (city: string) => void;
  ariaLabel: string;
  featuredCities?: readonly string[];
  allLabel?: string;
  className?: string;
}

export function IndiaCitySelect({
  id,
  value,
  onChange,
  ariaLabel,
  featuredCities = [],
  allLabel = `All India (${ALL_INDIAN_CITIES_AND_DISTRICTS.length}+ Districts)`,
  className = '',
}: IndiaCitySelectProps) {
  const normalizedFeatured = useMemo(
    () =>
      Array.from(
        new Set(featuredCities.filter((city) => city && city !== 'All Cities'))
      ),
    [featuredCities]
  );

  const customLiveCities = useMemo(() => {
    const knownSet = new Set(ALL_INDIAN_CITIES_AND_DISTRICTS.map((c) => c.toLowerCase()));
    const featuredSet = new Set(normalizedFeatured.map((c) => c.toLowerCase()));
    const extra: string[] = [];
    if (
      value &&
      value !== 'All Cities' &&
      !knownSet.has(value.toLowerCase()) &&
      !featuredSet.has(value.toLowerCase())
    ) {
      extra.push(value);
    }
    return extra;
  }, [normalizedFeatured, value]);

  return (
    <select
      id={id}
      aria-label={ariaLabel}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={className}
    >
      <option value="All Cities">{allLabel}</option>

      {normalizedFeatured.length > 0 && (
        <optgroup label="Featured Hubs with Active Listings">
          {normalizedFeatured.map((city) => (
            <option key={`feat-${city}`} value={city}>
              {city}
            </option>
          ))}
        </optgroup>
      )}

      {customLiveCities.length > 0 && (
        <optgroup label="Selected Location">
          {customLiveCities.map((city) => (
            <option key={`custom-${city}`} value={city}>
              {city}
            </option>
          ))}
        </optgroup>
      )}

      {INDIA_STATES_AND_DISTRICTS.map((group) => (
        <optgroup key={group.state} label={`${group.state} (${group.districts.length})`}>
          {group.districts.map((district) => (
            <option key={`${group.state}-${district}`} value={district}>
              {district}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}

const INDIAN_STATES_ONLY = INDIA_STATES_AND_DISTRICTS.filter((g) => g.type === 'State');
const INDIAN_UTS_ONLY = INDIA_STATES_AND_DISTRICTS.filter(
  (g) => g.type === 'Union Territory'
);

interface IndiaStateSelectProps {
  id?: string;
  value: string;
  onChange: (state: string) => void;
  ariaLabel?: string;
  allLabel?: string;
  includeAllOption?: boolean;
  className?: string;
}

export function IndiaStateSelect({
  id,
  value,
  onChange,
  ariaLabel = 'Select Indian State or Union Territory',
  allLabel = 'All States (36)',
  includeAllOption = true,
  className = '',
}: IndiaStateSelectProps) {
  return (
    <select
      id={id}
      aria-label={ariaLabel}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={className}
    >
      {includeAllOption && <option value="All States">{allLabel}</option>}
      <optgroup label="Indian States (28)">
        {INDIAN_STATES_ONLY.map((group) => (
          <option key={group.state} value={group.state}>
            {group.state}
          </option>
        ))}
      </optgroup>
      <optgroup label="Union Territories (8)">
        {INDIAN_UTS_ONLY.map((group) => (
          <option key={group.state} value={group.state}>
            {group.state}
          </option>
        ))}
      </optgroup>
    </select>
  );
}

interface IndiaDistrictForStateSelectProps {
  id?: string;
  selectedState: string;
  value: string;
  onChange: (city: string) => void;
  ariaLabel?: string;
  featuredCities?: readonly string[];
  includeAllOption?: boolean;
  allLabel?: string;
  placeholderLabel?: string;
  required?: boolean;
  className?: string;
}

export function IndiaDistrictForStateSelect({
  id,
  selectedState,
  value,
  onChange,
  ariaLabel = 'Select District or City',
  featuredCities = [],
  includeAllOption = true,
  allLabel,
  placeholderLabel,
  required = false,
  className = '',
}: IndiaDistrictForStateSelectProps) {
  const stateDistricts = useMemo(
    () => getDistrictsForState(selectedState),
    [selectedState]
  );

  const normalizedFeatured = useMemo(
    () =>
      Array.from(
        new Set(featuredCities.filter((city) => city && city !== 'All Cities'))
      ),
    [featuredCities]
  );

  const hasSelectedState =
    Boolean(selectedState) && selectedState !== 'All States' && stateDistricts.length > 0;

  const isCustomSelected = useMemo(() => {
    if (!value || value === 'All Cities') return false;
    const lower = value.toLowerCase();
    if (hasSelectedState) {
      return !stateDistricts.some((d) => d.toLowerCase() === lower);
    }
    return !normalizedFeatured.some((c) => c.toLowerCase() === lower);
  }, [value, hasSelectedState, stateDistricts, normalizedFeatured]);

  const defaultAllText = hasSelectedState
    ? allLabel || `All Districts (${stateDistricts.length})`
    : allLabel || 'All Districts';

  return (
    <select
      id={id}
      aria-label={ariaLabel}
      value={value}
      required={required}
      onChange={(e) => onChange(e.target.value)}
      className={className}
    >
      {includeAllOption ? (
        <option value="All Cities">{defaultAllText}</option>
      ) : (
        <option value="">
          {placeholderLabel ||
            (hasSelectedState
              ? `Select District in ${selectedState}...`
              : 'Select State first...')}
        </option>
      )}

      {isCustomSelected && (
        <option key={`custom-${value}`} value={value}>
          {value}
        </option>
      )}

      {hasSelectedState ? (
        <optgroup label={`${selectedState} (${stateDistricts.length} Districts)`}>
          {stateDistricts.map((district) => (
            <option key={`${selectedState}-${district}`} value={district}>
              {district}
            </option>
          ))}
        </optgroup>
      ) : (
        normalizedFeatured.length > 0 && (
          <optgroup label="Pick State First — or Quick Hubs">
            {normalizedFeatured.map((city) => (
              <option key={`feat-${city}`} value={city}>
                {city}
              </option>
            ))}
          </optgroup>
        )
      )}
    </select>
  );
}
