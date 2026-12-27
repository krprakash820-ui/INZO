import { lazy, Suspense, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  Compass,
  LayoutGrid,
  Map as MapIcon,
  MapPin,
  ShieldCheck,
  SlidersHorizontal,
  Star,
} from 'lucide-react';
import {
  ALL_FACILITIES,
  FEATURED_STUDENT_CITIES,
  formatINR,
} from '../data/hostels';
import type { GenderPolicy, HostelListing, HostelReview } from '../types/campus';
import { computeHostelsWithLiveMeta } from '../lib/listingPerformance';
import { resolveStartingNightlyRateINR } from '../lib/hostelStayDuration';
import {
  IndiaDistrictForStateSelect,
  IndiaStateSelect,
} from './IndiaCitySelect';
import { ExploreTopHubsStrip, type CityHubEntry } from './ExploreTopHubsStrip';
import { SafeImage } from './SafeImage';
import hostelHeroImg from '../assets/images/inzo_hostel_hero_1797748925638.jpg';

const CampusProximityMap = lazy(() =>
  import('./CampusProximityMap').then((m) => ({ default: m.CampusProximityMap }))
);

interface HostelsViewProps {
  allHostels: HostelListing[];
  selectedState: string;
  selectedCity: string;
  onChangeState: (state: string) => void;
  onChangeCity: (city: string, fallbackState?: string) => void;
  reviews: HostelReview[];
  hasActiveSubscription?: boolean;
  onOpenOwnerModal?: () => void;
  onOpenStayRequest?: () => void;
  onSelectHostel: (hostel: HostelListing) => void;
}

type SortOption = 'recommended' | 'price_low' | 'rating_high' | 'nearest';

export function HostelsView({
  allHostels,
  selectedState,
  selectedCity,
  onChangeState,
  onChangeCity,
  reviews,
  onOpenStayRequest,
  onSelectHostel,
}: HostelsViewProps) {
  const [genderFilter, setGenderFilter] = useState<'All' | GenderPolicy>('All');
  const [maxPrice, setMaxPrice] = useState<number>(25000);
  const [minRating, setMinRating] = useState<number>(0);
  const [selectedFacilities, setSelectedFacilities] = useState<string[]>([]);
  const [sortBy, setSortBy] = useState<SortOption>('recommended');
  const [showAllFilters, setShowAllFilters] = useState(false);
  const [viewMode, setViewMode] = useState<'grid' | 'map'>('grid');
  const catalogSectionRef = useRef<HTMLElement | null>(null);

  const citiesForRegion = useMemo(() => {
    const baseCities = Array.from(
      new Set([...FEATURED_STUDENT_CITIES.slice(1), ...allHostels.map((h) => h.city)])
    );
    return ['All Cities', ...baseCities];
  }, [allHostels]);

  const featuredHostelCities = useMemo(
    () => Array.from(new Set(allHostels.map((h) => h.city))),
    [allHostels]
  );

  const cityHubCounts = useMemo<CityHubEntry[]>(() => {
    const map = new Map<string, CityHubEntry>();
    for (const h of allHostels) {
      const cleanCity = h.city.trim();
      const key = cleanCity.toLowerCase();
      if (!key) continue;
      const existing = map.get(key);
      if (existing) {
        existing.count += 1;
      } else {
        map.set(key, { city: cleanCity, state: h.state.trim(), count: 1 });
      }
    }
    return Array.from(map.values()).sort(
      (a, b) => b.count - a.count || a.city.localeCompare(b.city)
    );
  }, [allHostels]);

  const totalCitiesCount = cityHubCounts.length;

  const toggleFacility = (facility: string) => {
    setSelectedFacilities((prev) =>
      prev.includes(facility) ? prev.filter((item) => item !== facility) : [...prev, facility]
    );
  };

  const hostelsWithLiveMeta = useMemo(
    () => computeHostelsWithLiveMeta(allHostels, reviews),
    [allHostels, reviews]
  );

  const filteredHostels = useMemo(() => {
    return hostelsWithLiveMeta
      .filter(({ hostel, liveRating }) => {
        if (
          selectedState !== 'All States' &&
          hostel.state.trim().toLowerCase() !== selectedState.trim().toLowerCase()
        ) {
          return false;
        }
        if (
          selectedCity !== 'All Cities' &&
          hostel.city.trim().toLowerCase() !== selectedCity.trim().toLowerCase()
        ) {
          return false;
        }
        if (genderFilter !== 'All' && hostel.genderPolicy !== genderFilter) return false;
        if (hostel.startingPrice > maxPrice) return false;
        if (liveRating < minRating) return false;
        if (
          selectedFacilities.length > 0 &&
          !selectedFacilities.every((f) => hostel.facilities.includes(f))
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (sortBy === 'price_low') {
          return a.hostel.startingPrice - b.hostel.startingPrice;
        }
        if (sortBy === 'rating_high') {
          return b.liveRating - a.liveRating;
        }
        if (sortBy === 'nearest') {
          return a.hostel.distanceToCampusKm - b.hostel.distanceToCampusKm;
        }
        const ratingDiff = b.liveRating * 10 - a.liveRating * 10;
        if (Math.abs(ratingDiff) > 0.001) return ratingDiff;
        const reviewDiff = b.liveReviewCount - a.liveReviewCount;
        if (reviewDiff !== 0) return reviewDiff;
        return a.hostel.name.localeCompare(b.hostel.name);
      });
  }, [
    hostelsWithLiveMeta,
    selectedState,
    selectedCity,
    genderFilter,
    maxPrice,
    minRating,
    selectedFacilities,
    sortBy,
  ]);

  const clearAllFilters = () => {
    onChangeState('All States');
    onChangeCity('All Cities');
    setGenderFilter('All');
    setMaxPrice(25000);
    setMinRating(0);
    setSelectedFacilities([]);
    setSortBy('recommended');
  };

  const hasActiveFilters =
    selectedState !== 'All States' ||
    selectedCity !== 'All Cities' ||
    genderFilter !== 'All' ||
    maxPrice < 25000 ||
    minRating > 0 ||
    selectedFacilities.length > 0;

  return (
    <div className="space-y-8">
      {/* Zostel-Inspired Full-Bleed Dark Hero + Overlapping Discovery Search Bar */}
      <div className="relative">
        <section className="relative overflow-hidden rounded-3xl bg-slate-950 min-h-[380px] sm:min-h-[430px] flex items-center shadow-[0_24px_56px_-24px_rgba(9,9,11,0.45)]">
          <img
            src={hostelHeroImg}
            alt=""
            aria-hidden="true"
            className="absolute inset-0 w-full h-full object-cover object-center pointer-events-none"
          />
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-r from-slate-950/92 via-slate-950/68 to-slate-950/15 pointer-events-none"
          />
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-t from-slate-950/65 via-transparent to-transparent pointer-events-none"
          />

          <div className="relative z-10 w-full px-6 sm:px-10 lg:px-12 pt-10 pb-20 sm:pt-14 sm:pb-24">
            <div className="max-w-xl">
              <p className="text-xs font-bold uppercase tracking-[0.14em] text-orange-300 mb-3">
                All-India Student Stays · {totalCitiesCount} Cities · Zero Brokerage
              </p>
              <h1
                className="font-display text-3xl sm:text-5xl font-extrabold tracking-tight text-white leading-[1.06]"
                style={{ textWrap: 'balance' }}
              >
                Stay close to campus.{' '}
                <span className="text-orange-400">Live like home.</span>
              </h1>
              <p className="mt-4 text-sm sm:text-base text-slate-100 leading-relaxed max-w-lg">
                Verified hostels and community residences across Delhi, Kota, Bengaluru, Pune,
                Hyderabad, Jaipur, Kolkata, and beyond — transparent rent, direct booking, and
                secure owner chat.
              </p>

              <div className="mt-6 flex flex-wrap items-center gap-4">
                <button
                  type="button"
                  onClick={() =>
                    catalogSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                  }
                  className="inline-flex items-center gap-2 px-6 py-3 text-sm font-bold text-white bg-blue-700 hover:bg-blue-800 rounded-xl shadow-[0_10px_28px_-8px_rgba(194,65,12,0.8)] transition-all hover:-translate-y-0.5 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-300"
                >
                  <Compass className="w-4 h-4" />
                  Explore Hostels
                  <ArrowRight className="w-4 h-4" />
                </button>

                {onOpenStayRequest && (
                  <button
                    type="button"
                    onClick={onOpenStayRequest}
                    className="inline-flex items-center gap-2 px-5 py-3 text-sm font-bold text-white bg-white/15 hover:bg-white/25 border border-white/30 backdrop-blur-xs rounded-xl transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-300"
                  >
                    <MapPin className="w-4 h-4 text-orange-300" />
                    Request Room / Hostel
                  </button>
                )}

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs sm:text-sm font-medium text-slate-200">
                  <span className="tabular-nums whitespace-nowrap">{allHostels.length} verified stays</span>
                  <span className="whitespace-nowrap">Stays from 1 day</span>
                  <span className="whitespace-nowrap">Direct owner pricing</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Overlapping Unified Discovery Bar */}
        <div className="relative z-20 -mt-12 mx-2 sm:mx-6 lg:mx-8 bg-white rounded-2xl border border-slate-200/95 shadow-[0_18px_42px_-18px_rgba(24,24,27,0.22)] p-3.5 sm:p-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5 items-center">
            <div className="lg:col-span-2">
              <IndiaStateSelect
                ariaLabel="Filter by Indian State or Union Territory"
                value={selectedState}
                onChange={onChangeState}
                className="w-full px-3 py-2.5 text-sm font-semibold text-slate-900 bg-slate-50 hover:bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-700 focus:bg-white transition-colors"
              />
            </div>

            <div className="lg:col-span-3">
              <IndiaDistrictForStateSelect
                ariaLabel="Filter by Indian district or city"
                selectedState={selectedState}
                value={selectedCity}
                onChange={onChangeCity}
                featuredCities={featuredHostelCities}
                className="w-full px-3 py-2.5 text-sm font-semibold text-slate-900 bg-slate-50 hover:bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-700 focus:bg-white transition-colors"
              />
            </div>

            <div className="lg:col-span-2">
              <select
                aria-label="Filter by resident policy"
                value={genderFilter}
                onChange={(e) => setGenderFilter(e.target.value as 'All' | GenderPolicy)}
                className="w-full px-3 py-2.5 text-sm font-medium text-slate-800 bg-slate-50 hover:bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-700 focus:bg-white transition-colors"
              >
                <option value="All">All Policies</option>
                <option value="Co-ed">Co-ed (Separate Wings)</option>
                <option value="Girls Only">Girls Only</option>
                <option value="Boys Only">Boys Only</option>
              </select>
            </div>

            <div className="lg:col-span-2">
              <select
                aria-label="Filter by maximum monthly rent"
                value={maxPrice}
                onChange={(e) => setMaxPrice(Number(e.target.value))}
                className="w-full px-3 py-2.5 text-sm font-medium text-slate-800 bg-slate-50 hover:bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-700 focus:bg-white transition-colors"
              >
                <option value={25000}>Any Budget</option>
                <option value={9500}>Up to ₹9,500/mo</option>
                <option value={12000}>Up to ₹12,000/mo</option>
                <option value={15000}>Up to ₹15,000/mo</option>
              </select>
            </div>

            <div className="lg:col-span-3 flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowAllFilters((prev) => !prev)}
                className={`flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2.5 text-sm font-semibold rounded-xl border transition-colors whitespace-nowrap shrink-0 ${
                  showAllFilters || selectedFacilities.length > 0
                    ? 'bg-blue-50 text-blue-800 border-blue-200'
                    : 'bg-white text-slate-800 border-slate-200 hover:bg-slate-50'
                }`}
              >
                <SlidersHorizontal className="w-4 h-4" />
                Filters{selectedFacilities.length > 0 ? ` (${selectedFacilities.length})` : ''}
              </button>

              <div
                role="group"
                aria-label="Choose hostel view layout"
                className="inline-flex items-center p-1 bg-slate-100 rounded-xl border border-slate-200/80 shrink-0"
              >
                <button
                  type="button"
                  onClick={() => setViewMode('grid')}
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                    viewMode === 'grid'
                      ? 'bg-slate-900 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                  Grid
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('map')}
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                    viewMode === 'map'
                      ? 'bg-blue-700 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <MapIcon className="w-3.5 h-3.5" />
                  Map
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Famous-Landmark Top Hubs Destination Strip */}
      <ExploreTopHubsStrip
        hubs={cityHubCounts}
        totalHostels={allHostels.length}
        selectedState={selectedState}
        selectedCity={selectedCity}
        hasActiveFilters={hasActiveFilters}
        onSelectAllIndia={() => {
          onChangeState('All States');
          onChangeCity('All Cities');
        }}
        onSelectCity={(city, state) => {
          onChangeState('All States');
          onChangeCity(city, state);
        }}
        onResetAllFilters={clearAllFilters}
      />

      {/* Catalog Section Header + Secondary Controls */}
      <section ref={catalogSectionRef} aria-label="Hostel filters" className="space-y-5 scroll-mt-20">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="min-w-0">
            <h2 className="font-display text-2xl sm:text-[1.75rem] font-extrabold tracking-tight text-slate-900">
              {selectedCity !== 'All Cities'
                ? `Hostels in ${selectedCity}`
                : selectedState !== 'All States'
                ? `Hostels in ${selectedState}`
                : 'Trending Hostels Across India'}
            </h2>
            <p className="text-sm text-slate-600 mt-0.5 tabular-nums">
              {filteredHostels.length} verified{' '}
              {filteredHostels.length === 1 ? 'residence' : 'residences'} ready to book
            </p>
          </div>

          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2.5 shrink-0">
            <select
              aria-label="Filter by minimum rating"
              value={minRating}
              onChange={(e) => setMinRating(Number(e.target.value))}
              className="px-3.5 py-2 text-sm font-medium text-slate-800 bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-700 whitespace-nowrap"
            >
              <option value={0}>Any Rating</option>
              <option value={4.5}>4.5+ Rated</option>
              <option value={4.7}>4.7+ Rated</option>
              <option value={4.8}>4.8+ Top Rated</option>
            </select>

            <select
              aria-label="Sort hostels"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortOption)}
              className="px-3.5 py-2 text-sm font-medium text-slate-800 bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-700 whitespace-nowrap"
            >
              <option value="recommended">Sort: Recommended</option>
              <option value="price_low">Sort: Lowest Price</option>
              <option value="rating_high">Sort: Highest Rating</option>
              <option value="nearest">Sort: Nearest Campus</option>
            </select>
          </div>
        </div>

        {/* Facility Filter Bar */}
        {showAllFilters && (
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex items-center justify-between mb-3">
              <span className="text-xs font-semibold text-slate-700">
                Filter by required facilities
              </span>
              {selectedFacilities.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedFacilities([])}
                  className="text-xs font-medium text-blue-700 hover:underline"
                >
                  Clear facilities
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {ALL_FACILITIES.map((facility) => {
                const active = selectedFacilities.includes(facility);
                return (
                  <button
                    key={facility}
                    type="button"
                    onClick={() => toggleFacility(facility)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-blue-700 text-white border-blue-700'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {active && <Check className="w-3.5 h-3.5" />}
                    {facility}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Interactive Campus Proximity Map OR Hostel Cards Grid */}
        {viewMode === 'map' ? (
          <Suspense
            fallback={
              <div className="bg-white border border-slate-200 rounded-2xl p-12 text-center text-sm text-slate-500">
                Loading interactive campus map...
              </div>
            }
          >
            <CampusProximityMap
              hostels={filteredHostels}
              allHostelsCount={allHostels.length}
              selectedState={selectedState}
              selectedCity={selectedCity}
              availableCities={citiesForRegion}
              onChangeState={onChangeState}
              onChangeCity={onChangeCity}
              onSelectHostel={onSelectHostel}
            />
          </Suspense>
        ) : filteredHostels.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-2xl p-12 text-center">
            <p className="font-display text-lg font-semibold text-slate-900">
              {selectedCity !== 'All Cities'
                ? `No hostels listed in ${selectedCity} matching these filters yet`
                : selectedState !== 'All States'
                ? `No hostels listed in ${selectedState} matching these filters yet`
                : 'No hostels match those exact filters'}
            </p>
            <p className="mt-1.5 text-sm text-slate-600 max-w-md mx-auto">
              {selectedCity !== 'All Cities' || selectedState !== 'All States'
                ? `Switch back to All States to browse nearby hubs, or list your own hostel in ${
                    selectedCity !== 'All Cities' ? selectedCity : selectedState
                  } via the Owner Portal.`
                : 'Try raising your monthly budget cap, removing a facility requirement, or switching to All States.'}
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
              {onOpenStayRequest && (
                <button
                  type="button"
                  onClick={onOpenStayRequest}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors"
                >
                  <MapPin className="w-4 h-4" />
                  Request a Stay Here
                </button>
              )}
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={clearAllFilters}
                  className="px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors"
                >
                  Reset All Filters
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {filteredHostels.map(
              ({ hostel, liveRating, liveReviewCount, distanceFromUserKm }, idx) => {
                const totalBeds = hostel.rooms.reduce((sum, r) => sum + r.availableBeds, 0);
                return (
                  <article
                    key={hostel.id}
                    onClick={() => onSelectHostel(hostel)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onSelectHostel(hostel);
                      }
                    }}
                    tabIndex={0}
                    role="button"
                    className="group campus-card campus-card-perf rounded-2xl overflow-hidden flex flex-col text-left hover:-translate-y-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700 cursor-pointer"
                  >
                    <div className="relative aspect-[4/3] w-full overflow-hidden bg-slate-100">
                      <SafeImage
                        src={hostel.image}
                        alt={`${hostel.name} in ${hostel.area}, ${hostel.city}`}
                        className="w-full h-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.05]"
                        fallbackTitle={hostel.name}
                        priority={idx < 3}
                      />
                      <div
                        aria-hidden="true"
                        className="absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-slate-950/80 via-slate-950/30 to-transparent pointer-events-none"
                      />
                      <div className="absolute inset-x-3.5 bottom-3 flex items-center justify-between gap-2 text-xs font-semibold text-white">
                        <span className="truncate drop-shadow-xs">
                          {hostel.city} · {hostel.area}
                        </span>
                        <span className="inline-flex items-center gap-1 font-mono tabular-nums shrink-0 drop-shadow-xs">
                          <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
                          {liveRating.toFixed(1)}
                          <span className="font-sans text-slate-200 font-normal">
                            ({liveReviewCount})
                          </span>
                        </span>
                      </div>
                    </div>

                    <div className="p-5 flex-1 flex flex-col justify-between">
                      <div>
                        <p className="text-[11px] font-bold uppercase tracking-[0.06em] text-blue-700">
                          {hostel.genderPolicy} · {totalBeds} beds open
                        </p>

                        <h3 className="mt-1 font-display text-[1.125rem] font-bold tracking-tight text-slate-900 group-hover:text-blue-700 transition-colors leading-snug">
                          {hostel.name}
                        </h3>

                        <div className="mt-2 flex items-center gap-1.5 text-xs text-slate-600">
                          <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          <span className="truncate">
                            {hostel.distanceToCampusKm} km from {hostel.nearbyCampus}
                            {distanceFromUserKm !== null
                              ? ` · ${distanceFromUserKm} km away`
                              : ''}
                          </span>
                        </div>

                        {/* Clean unboxed metadata list */}
                        <p className="mt-3 text-xs text-slate-500 leading-relaxed line-clamp-2">
                          {hostel.facilities.slice(0, 4).join(' · ')}
                          {hostel.facilities.length > 4
                            ? ` · +${hostel.facilities.length - 4} more`
                            : ''}
                        </p>
                      </div>

                      <div className="mt-5 pt-4 border-t border-slate-100 space-y-3">
                        <div className="grid grid-cols-2 gap-3 items-end">
                          <div className="min-w-0">
                            <p className="text-[10px] font-bold uppercase tracking-[0.08em] text-blue-700">
                              Short stay · 1 day+
                            </p>
                            <p className="mt-0.5 flex items-baseline gap-0.5 leading-none">
                              <span className="font-display text-[1.4rem] sm:text-[1.5rem] font-extrabold tracking-tight text-blue-700 tabular-nums">
                                {formatINR(resolveStartingNightlyRateINR(hostel))}
                              </span>
                              <span className="text-xs font-bold text-slate-600">/night</span>
                            </p>
                          </div>

                          <div className="min-w-0 border-l border-slate-200 pl-3">
                            <p className="text-[10px] font-bold uppercase tracking-[0.08em] text-slate-500">
                              Monthly stay
                            </p>
                            <p className="mt-0.5 flex items-baseline gap-0.5 leading-none">
                              <span className="font-display text-[1.4rem] sm:text-[1.5rem] font-extrabold tracking-tight text-slate-900 tabular-nums">
                                {formatINR(hostel.startingPrice)}
                              </span>
                              <span className="text-xs font-bold text-slate-600">/mo</span>
                            </p>
                          </div>
                        </div>

                        <span className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-sm font-bold text-white bg-blue-700 group-hover:bg-blue-800 rounded-xl shadow-sm transition-all whitespace-nowrap">
                          <ShieldCheck className="w-4 h-4 text-orange-200 shrink-0" />
                          Book Now
                          <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5 shrink-0" />
                        </span>
                      </div>
                    </div>
                  </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
