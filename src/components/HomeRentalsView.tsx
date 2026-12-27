import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Calendar,
  CheckCircle2,
  Home,
  Mail,
  MapPin,
  Navigation,
  Phone,
  Search,
  ShieldCheck,
  Star,
  Users,
  X,
} from 'lucide-react';
import { formatINR } from '../data/hostels';
import { RENTAL_CATEGORIES } from '../data/rentals';
import { containsPotentialAadhaarNumber } from '../lib/indiaCompliance';
import type { ComplianceTab } from './IndiaComplianceModal';
import type {
  AppAuthUser,
  FurnishingStatus,
  LoginRole,
  OwnerEmailDispatchResult,
  OwnerRentalContact,
  RentalBooking,
  RentalCategory,
  RentalListing,
} from '../types/campus';
import {
  IndiaDistrictForStateSelect,
  IndiaStateSelect,
} from './IndiaCitySelect';
import { SafeImage } from './SafeImage';
import rentalsHeroImg from '../assets/images/inzo_rentals_hero_1797748948107.jpg';
import { sanitizeMailtoUrlWithParams, sanitizeTelHref } from '../lib/securityGuards';

export interface CreateRentalBookingInput {
  rental: RentalListing;
  tenantName: string;
  tenantPhone: string;
  moveInDate: string;
  leaseMonths: number;
  occupantsCount: number;
  notes: string;
}

interface HomeRentalsViewProps {
  user: AppAuthUser | null;
  activeRole?: LoginRole | null;
  allRentals: RentalListing[];
  selectedState: string;
  selectedCity: string;
  onChangeState: (state: string) => void;
  onChangeCity: (city: string) => void;
  defaultTenantName: string;
  defaultTenantPhone: string;
  rentalBookings: RentalBooking[];
  ownerRentalContactsByRentalId?: Record<string, OwnerRentalContact>;
  initialRental?: RentalListing | null;
  onClearInitialRental?: () => void;
  allowNewBookings?: boolean;
  onSignIn: () => void;
  onSwitchToUserLogin?: () => void;
  onOpenOwnerDashboard?: () => void;
  onOpenCompliance?: (tab: ComplianceTab, listingId?: string, subject?: string) => void;
  onBookRental: (
    input: CreateRentalBookingInput
  ) => Promise<
    | RentalBooking
    | { booking: RentalBooking; notificationResult?: OwnerEmailDispatchResult | null }
    | void
  >;
  onCancelRentalBooking: (booking: RentalBooking) => Promise<void>;
  onViewAllBookings: () => void;
  onOpenStayRequest?: () => void;
}

type RentalSortOption = 'recommended' | 'rent_low' | 'rating_high';

export function HomeRentalsView({
  user,
  activeRole = 'user',
  allRentals,
  selectedState,
  selectedCity,
  onChangeState,
  onChangeCity,
  defaultTenantName,
  defaultTenantPhone,
  rentalBookings,
  ownerRentalContactsByRentalId = {},
  initialRental = null,
  onClearInitialRental,
  allowNewBookings = true,
  onSignIn,
  onSwitchToUserLogin,
  onOpenCompliance,
  onBookRental,
  onCancelRentalBooking,
  onViewAllBookings,
  onOpenStayRequest,
}: HomeRentalsViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<'All Types' | RentalCategory>('All Types');
  const [furnishingFilter, setFurnishingFilter] = useState<'All' | FurnishingStatus>('All');
  const [maxRent, setMaxRent] = useState<number>(50000);
  const [sortBy, setSortBy] = useState<RentalSortOption>('recommended');
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const deferredMaxRent = useDeferredValue(maxRent);

  const [activeRental, setActiveRental] = useState<RentalListing | null>(null);
  const [activeGalleryImage, setActiveGalleryImage] = useState<string>('');
  const [tenantName, setTenantName] = useState<string>(defaultTenantName);
  const [tenantPhone, setTenantPhone] = useState<string>(defaultTenantPhone);
  const [moveInDate, setMoveInDate] = useState<string>('2027-01-05');
  const [leaseMonths, setLeaseMonths] = useState<number>(6);
  const [occupantsCount, setOccupantsCount] = useState<number>(1);
  const [notes, setNotes] = useState<string>('');
  const [dpdpConsent, setDpdpConsent] = useState<boolean>(false);
  const [bookingBusy, setBookingBusy] = useState(false);
  const [bookingError, setBookingError] = useState('');
  const [confirmedBooking, setConfirmedBooking] = useState<RentalBooking | null>(null);
  const [rentalNotificationResult, setRentalNotificationResult] =
    useState<OwnerEmailDispatchResult | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  useEffect(() => {
    if (initialRental) {
      setActiveRental(initialRental);
      setActiveGalleryImage(initialRental.image);
      setLeaseMonths(initialRental.minLeaseMonths);
      setOccupantsCount(initialRental.category === '2 BHK Flat' ? 2 : 1);
      setTenantName(defaultTenantName || user?.displayName || '');
      setTenantPhone(defaultTenantPhone || '');
      setNotes('');
      setDpdpConsent(false);
      setBookingError('');
      setConfirmedBooking(null);
      setRentalNotificationResult(null);
      onClearInitialRental?.();
    }
  }, [initialRental, defaultTenantName, defaultTenantPhone, user?.displayName, onClearInitialRental]);

  useEffect(() => {
    if (!activeRental) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !bookingBusy) {
        setActiveRental(null);
        setConfirmedBooking(null);
        setRentalNotificationResult(null);
        setBookingError('');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeRental, bookingBusy]);

  const featuredRentalCities = useMemo(
    () => Array.from(new Set(allRentals.map((item) => item.city))),
    [allRentals]
  );

  const effectiveCity = selectedCity || 'All Cities';

  const filteredRentals = useMemo(() => {
    const q = deferredSearchQuery.trim().toLowerCase();
    const list = allRentals.filter((item) => {
      if (
        selectedState !== 'All States' &&
        item.state.trim().toLowerCase() !== selectedState.trim().toLowerCase()
      ) {
        return false;
      }
      if (
        effectiveCity !== 'All Cities' &&
        item.city.trim().toLowerCase() !== effectiveCity.trim().toLowerCase()
      ) {
        return false;
      }
      if (selectedCategory !== 'All Types' && item.category !== selectedCategory) return false;
      if (furnishingFilter !== 'All' && item.furnishing !== furnishingFilter) return false;
      if (deferredMaxRent < 50000 && item.monthlyRent > deferredMaxRent) return false;
      if (q) {
        const haystack =
          `${item.title} ${item.category} ${item.city} ${item.state} ${item.area} ${item.nearbyLandmark} ${item.amenities.join(' ')}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });

    if (sortBy === 'rent_low') {
      return [...list].sort((a, b) => a.monthlyRent - b.monthlyRent);
    }
    if (sortBy === 'rating_high') {
      return [...list].sort((a, b) => b.rating - a.rating);
    }
    return list;
  }, [
    allRentals,
    selectedState,
    effectiveCity,
    selectedCategory,
    furnishingFilter,
    deferredMaxRent,
    deferredSearchQuery,
    sortBy,
  ]);

  const openRentalModal = (rental: RentalListing) => {
    setActiveRental(rental);
    setActiveGalleryImage(rental.image);
    setLeaseMonths(rental.minLeaseMonths);
    setOccupantsCount(rental.category === '2 BHK Flat' ? 2 : 1);
    setTenantName(defaultTenantName || user?.displayName || '');
    setTenantPhone(defaultTenantPhone || '');
    setNotes('');
    setDpdpConsent(false);
    setBookingError('');
    setConfirmedBooking(null);
    setRentalNotificationResult(null);
  };

  const closeRentalModal = () => {
    if (bookingBusy) return;
    setActiveRental(null);
    setConfirmedBooking(null);
    setRentalNotificationResult(null);
    setBookingError('');
  };

  const handleConfirmBooking = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeRental) return;
    if (!user || !activeRole) {
      onSignIn();
      return;
    }
    if (activeRole !== 'user') {
      if (onSwitchToUserLogin) {
        onSwitchToUserLogin();
      } else {
        setBookingError('Please sign out and sign in via User Login to book a home or room.');
      }
      return;
    }

    const cleanName = tenantName.trim();
    const cleanPhone = tenantPhone.trim();
    if (cleanName.length < 2) {
      setBookingError('Please enter your full name (at least 2 characters).');
      return;
    }
    if (cleanPhone.length < 7) {
      setBookingError('Please enter a valid mobile number so the homeowner can reach you.');
      return;
    }
    if (containsPotentialAadhaarNumber(notes)) {
      setBookingError('For your safety under the Aadhaar Act, please remove any 12-digit Aadhaar number from your note.');
      return;
    }
    if (!dpdpConsent) {
      setBookingError('Please confirm your consent to share contact details with this homeowner and accept the terms.');
      return;
    }

    setBookingBusy(true);
    setBookingError('');
    try {
      const result = await onBookRental({
        rental: activeRental,
        tenantName: cleanName,
        tenantPhone: cleanPhone,
        moveInDate,
        leaseMonths,
        occupantsCount,
        notes: notes.trim(),
      });
      if (result) {
        if ('booking' in result) {
          setConfirmedBooking(result.booking);
          setRentalNotificationResult(result.notificationResult ?? null);
        } else {
          setConfirmedBooking(result);
        }
      }
    } catch (err) {
      setBookingError(
        err instanceof Error ? err.message : 'Unable to confirm home or room booking right now.'
      );
    } finally {
      setBookingBusy(false);
    }
  };

  const handleCancelInline = async (booking: RentalBooking) => {
    setCancellingId(booking.id);
    try {
      await onCancelRentalBooking(booking);
    } finally {
      setCancellingId(null);
    }
  };

  const activeRentalBookings = rentalBookings.filter((b) => b.status === 'Confirmed');

  return (
    <div className="space-y-8">
      {/* Zostel-Inspired Dark Editorial Hero + Overlapping Search Bar */}
      <div className="relative">
        <section className="relative overflow-hidden rounded-3xl bg-slate-950 min-h-[340px] sm:min-h-[380px] flex items-center shadow-[0_24px_56px_-24px_rgba(9,9,11,0.42)]">
          <img
            src={rentalsHeroImg}
            alt=""
            aria-hidden="true"
            className="absolute inset-0 w-full h-full object-cover object-center pointer-events-none"
          />
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-r from-slate-950/92 via-slate-950/66 to-slate-950/15 pointer-events-none"
          />
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-t from-slate-950/60 via-transparent to-transparent pointer-events-none"
          />
          <div className="relative z-10 w-full px-6 sm:px-10 lg:px-12 pt-10 pb-20 sm:pt-12 sm:pb-24 flex flex-col lg:flex-row lg:items-end justify-between gap-6">
            <div className="space-y-3 max-w-xl">
              <p className="text-xs font-bold uppercase tracking-[0.14em] text-orange-300">
                Direct Owner Rentals · Zero Brokerage · Transparent Deposit
              </p>
              <h1
                className="font-display text-3xl sm:text-5xl font-extrabold tracking-tight text-white leading-[1.06]"
                style={{ textWrap: 'balance' }}
              >
                Furnished homes, 1&nbsp;BHKs &amp;{' '}
                <span className="text-orange-400">private rooms.</span>
              </h1>
              <p className="text-sm sm:text-base text-slate-100 leading-relaxed max-w-lg">
                Reserve independent apartments and lockable single rooms near campuses and transit
                corridors with upfront deposit terms and instant homeowner contact details.
              </p>
              {onOpenStayRequest && (
                <div className="pt-2">
                  <button
                    type="button"
                    onClick={onOpenStayRequest}
                    className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-bold text-white bg-blue-700 hover:bg-blue-800 rounded-xl shadow-[0_10px_28px_-8px_rgba(194,65,12,0.75)] transition-colors whitespace-nowrap"
                  >
                    <MapPin className="w-4 h-4" />
                    Request Room / Home at Your Location
                  </button>
                </div>
              )}
            </div>

            {user && (
              <div className="flex items-center gap-5 shrink-0 border-t lg:border-t-0 pt-4 lg:pt-0 border-white/15">
                <div>
                  <p className="font-mono text-3xl font-bold text-orange-400 tabular-nums">
                    {activeRentalBookings.length}
                  </p>
                  <p className="text-xs text-slate-200">Active home bookings</p>
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Overlapping Search & Filter Bar */}
        <div className="relative z-20 -mt-12 mx-2 sm:mx-6 lg:mx-8 bg-white rounded-2xl border border-slate-200/95 shadow-[0_18px_42px_-18px_rgba(24,24,27,0.22)] p-3.5 sm:p-4 space-y-3.5">
          <div className="flex flex-col md:flex-row md:flex-wrap gap-2.5">
            <div className="relative flex-1 min-w-[230px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search city, locality, metro, 1 BHK, studio, or room..."
                aria-label="Search homes and rooms for rent"
                className="w-full pl-10 pr-4 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700 focus:border-blue-700 transition-colors"
              />
            </div>

            <IndiaStateSelect
              ariaLabel="Filter rentals by Indian State or Union Territory"
              value={selectedState}
              onChange={onChangeState}
              className="px-3 py-2.5 text-sm font-semibold text-slate-900 bg-slate-50 hover:bg-white border border-slate-200 rounded-xl max-w-[190px] focus:outline-none focus:ring-2 focus:ring-blue-700 shrink-0"
            />

            <IndiaDistrictForStateSelect
              ariaLabel="Filter rentals by Indian district or city"
              selectedState={selectedState}
              value={effectiveCity}
              onChange={onChangeCity}
              featuredCities={featuredRentalCities}
              className="px-3 py-2.5 text-sm font-semibold text-slate-900 bg-slate-50 hover:bg-white border border-slate-200 rounded-xl max-w-[210px] focus:outline-none focus:ring-2 focus:ring-blue-700 shrink-0"
            />

            <select
              aria-label="Filter rentals by furnishing"
              value={furnishingFilter}
              onChange={(e) => setFurnishingFilter(e.target.value as 'All' | FurnishingStatus)}
              className="px-3 py-2.5 text-sm font-medium text-slate-800 bg-slate-50 hover:bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-700 shrink-0"
            >
              <option value="All">Any Furnishing</option>
              <option value="Fully Furnished">Fully Furnished</option>
              <option value="Semi-Furnished">Semi-Furnished</option>
            </select>

            <select
              aria-label="Filter rentals by maximum monthly rent"
              value={maxRent}
              onChange={(e) => setMaxRent(Number(e.target.value))}
              className="px-3 py-2.5 text-sm font-medium text-slate-800 bg-slate-50 hover:bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-700 shrink-0"
            >
              <option value={50000}>Any Rent</option>
              <option value={12000}>Up to ₹12,000/mo</option>
              <option value={20000}>Up to ₹20,000/mo</option>
              <option value={35000}>Up to ₹35,000/mo</option>
            </select>

            <select
              aria-label="Sort homes and rooms"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as RentalSortOption)}
              className="px-3 py-2.5 text-sm font-medium text-slate-800 bg-slate-50 hover:bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-700 shrink-0"
            >
              <option value="recommended">Sort: Recommended</option>
              <option value="rent_low">Sort: Lowest Rent</option>
              <option value="rating_high">Sort: Highest Rated</option>
            </select>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
            <div
              role="group"
              aria-label="Filter by property type"
              className="flex flex-wrap items-center gap-1.5"
            >
              {RENTAL_CATEGORIES.map((category) => {
                const active = selectedCategory === category;
                return (
                  <button
                    key={category}
                    type="button"
                    onClick={() => setSelectedCategory(category)}
                    className={`px-3.5 py-1.5 text-xs font-semibold rounded-xl transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700 ${
                      active
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    {category}
                  </button>
                );
              })}
            </div>

            <p className="text-xs font-medium text-slate-500 tabular-nums">
              Showing {filteredRentals.length} verified{' '}
              {filteredRentals.length === 1 ? 'rental' : 'rentals'}
            </p>
          </div>
        </div>
      </div>

      {/* Active Home & Room Rent Bookings Summary (if user has any) */}
      {user && rentalBookings.length > 0 && (
        <section
          aria-label="Your home and room rent bookings"
          className="campus-card rounded-2xl p-6 space-y-4"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-lg font-bold text-slate-900">
                Your Home &amp; Room Rent Bookings
              </h2>
              <p className="text-xs text-slate-600 tabular-nums">
                {activeRentalBookings.length} active · {rentalBookings.length} total reservations
              </p>
            </div>
            <button
              type="button"
              onClick={onViewAllBookings}
              className="px-3.5 py-2 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg transition-colors whitespace-nowrap shrink-0 self-start sm:self-auto"
            >
              Open Full Bookings Tab
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {rentalBookings.slice(0, 4).map((bk) => {
              const isConfirmed = bk.status === 'Confirmed';
              return (
                <article
                  key={bk.id}
                  className="bg-slate-50 border border-slate-200 rounded-xl p-4 flex flex-col justify-between gap-3"
                >
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span
                        className={`font-semibold ${
                          isConfirmed ? 'text-emerald-700' : 'text-slate-500'
                        }`}
                      >
                        {bk.status} · {bk.category}
                      </span>
                      <span className="font-mono text-slate-500">Ref #{bk.id.slice(-6)}</span>
                    </div>
                    <h3 className="font-display text-base font-bold text-slate-900">
                      {bk.rentalTitle}
                    </h3>
                    <p className="text-xs text-slate-600">
                      {bk.area}, {bk.city} · Move-in {bk.moveInDate} · {bk.leaseMonths} mo lease
                    </p>
                    {isConfirmed && (
                      <p className="text-xs text-slate-700 pt-1">
                        Owner:{' '}
                        <span className="font-semibold">
                          {ownerRentalContactsByRentalId[bk.rentalId]?.ownerName || bk.ownerName}
                        </span>{' '}
                        ·{' '}
                        <span className="font-mono">
                          {ownerRentalContactsByRentalId[bk.rentalId]?.ownerPhone || bk.ownerPhone}
                        </span>
                      </p>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-3 pt-2 border-t border-slate-200/80">
                    <p className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                      {formatINR(bk.monthlyRent)}/mo
                    </p>
                    {isConfirmed && (
                      <button
                        type="button"
                        disabled={cancellingId === bk.id}
                        onClick={() => void handleCancelInline(bk)}
                        className="px-3 py-1.5 text-xs font-medium text-red-700 bg-white border border-red-200 hover:bg-red-50 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
                      >
                        {cancellingId === bk.id ? 'Cancelling...' : 'Cancel Booking'}
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}

      {/* Home & Room Rent Listings Grid */}
      <section aria-label="Available homes and rooms for rent">
        {filteredRentals.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-2xl p-12 text-center">
            <Home className="w-8 h-8 text-slate-400 mx-auto mb-3" />
            <h2 className="font-display text-lg font-semibold text-slate-900">
              {effectiveCity !== 'All Cities'
                ? `No homes or rooms listed in ${effectiveCity} yet`
                : selectedState !== 'All States'
                ? `No homes or rooms listed in ${selectedState} yet`
                : 'No homes or rooms match those filters'}
            </h2>
            <p className="mt-1.5 text-sm text-slate-600 max-w-md mx-auto">
              {effectiveCity !== 'All Cities' || selectedState !== 'All States'
                ? 'Switch back to All States to explore nearby cities, or clear filters to browse all verified rentals.'
                : 'Try increasing your monthly rent cap, switching property type to All Types, or selecting All States.'}
            </p>
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setSelectedCategory('All Types');
                setFurnishingFilter('All');
                setMaxRent(50000);
                onChangeState('All States');
                onChangeCity('All Cities');
              }}
              className="mt-5 px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors"
            >
              Reset Rental Filters
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {filteredRentals.map((rental, idx) => (
              <article
                key={rental.id}
                onClick={() => openRentalModal(rental)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    openRentalModal(rental);
                  }
                }}
                tabIndex={0}
                role="button"
                className="group campus-card campus-card-perf rounded-2xl overflow-hidden flex flex-col text-left hover:-translate-y-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700 cursor-pointer"
              >
                <div className="relative aspect-[4/3] w-full overflow-hidden bg-slate-100">
                  <SafeImage
                    src={rental.image}
                    alt={`${rental.title} in ${rental.area}, ${rental.city}`}
                    className="w-full h-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.05]"
                    fallbackTitle={rental.title}
                    priority={idx < 3}
                  />
                  <div
                    aria-hidden="true"
                    className="absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-slate-950/80 via-slate-950/30 to-transparent pointer-events-none"
                  />
                  <div className="absolute inset-x-3.5 bottom-3 flex items-center justify-between gap-2 text-xs font-semibold text-white">
                    <span className="truncate drop-shadow-xs">
                      {rental.city} · {rental.area}
                    </span>
                    <span className="inline-flex items-center gap-1 font-mono tabular-nums shrink-0 drop-shadow-xs">
                      <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
                      {rental.rating.toFixed(1)}
                      <span className="font-sans text-slate-200 font-normal">
                        ({rental.reviewCount})
                      </span>
                    </span>
                  </div>
                </div>

                <div className="p-5 flex-1 flex flex-col justify-between">
                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-[0.06em] text-blue-700">
                      {rental.category} · {rental.furnishing}
                    </p>

                    <h3 className="mt-1 font-display text-[1.125rem] font-bold tracking-tight text-slate-900 group-hover:text-blue-700 transition-colors leading-snug">
                      {rental.title}
                    </h3>

                    <div className="mt-2 flex items-center gap-1.5 text-xs text-slate-600">
                      <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="truncate">{rental.nearbyLandmark}</span>
                    </div>

                    <p className="mt-2.5 text-xs text-slate-600 tabular-nums">
                      {rental.areaSqFt} sq ft · {rental.tenantPreference}
                    </p>

                    <p className="mt-2 text-xs text-slate-500 leading-relaxed line-clamp-2">
                      {rental.amenities.slice(0, 4).join(' · ')}
                    </p>
                  </div>

                  <div className="mt-5 pt-4 border-t border-slate-100 flex items-end justify-between gap-3">
                    <div>
                      <p className="text-[11px] font-medium text-slate-500 tabular-nums">
                        Deposit {formatINR(rental.securityDeposit)} · {rental.availableFrom}
                      </p>
                      <p className="mt-0.5 font-mono text-xl font-bold text-slate-900 tabular-nums leading-none">
                        {formatINR(rental.monthlyRent)}
                        <span className="font-sans text-xs font-normal text-slate-500">/mo</span>
                      </p>
                    </div>

                    <span className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs sm:text-sm font-bold text-white bg-blue-700 group-hover:bg-blue-800 rounded-xl shadow-sm transition-all whitespace-nowrap shrink-0">
                      <ShieldCheck className="w-4 h-4 text-orange-200 shrink-0" />
                      Book Rent
                      <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5 shrink-0" />
                    </span>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* Home & Room Rent Detail + Instant Booking Modal */}
      {activeRental && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] overflow-y-auto p-4 sm:p-6"
          role="dialog"
          aria-modal="true"
          aria-labelledby="rental-modal-title"
          onClick={closeRentalModal}
        >
          <div
            className="max-w-5xl mx-auto bg-white rounded-2xl border border-slate-200 overflow-hidden my-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sticky top-0 z-10 bg-white border-b border-slate-200 px-6 py-4 flex items-center justify-between gap-4">
              <div className="min-w-0">
                <p className="text-xs text-slate-500 truncate">
                  {activeRental.category} · {activeRental.city}, {activeRental.state} ·{' '}
                  {activeRental.furnishing}
                </p>
                <h2
                  id="rental-modal-title"
                  className="font-display text-xl sm:text-2xl font-bold text-slate-900 truncate"
                >
                  {activeRental.title}
                </h2>
              </div>

              <button
                type="button"
                onClick={closeRentalModal}
                aria-label="Close rental booking dialog"
                className="p-2 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 p-6 sm:p-8">
              {/* Left Column: Gallery, Specs, Amenities */}
              <div className="lg:col-span-7 space-y-6">
                <div className="space-y-3">
                  <div className="aspect-[16/10] w-full rounded-xl overflow-hidden bg-slate-100 border border-slate-200">
                    <SafeImage
                      src={activeGalleryImage || activeRental.image}
                      alt={activeRental.title}
                      className="w-full h-full object-cover"
                      fallbackTitle={activeRental.title}
                    />
                  </div>
                  <div className="grid grid-cols-3 gap-2.5">
                    {activeRental.gallery.map((imgUrl, idx) => (
                      <button
                        key={`${activeRental.id}-gal-${idx}`}
                        type="button"
                        onClick={() => setActiveGalleryImage(imgUrl)}
                        className={`aspect-[4/3] rounded-lg overflow-hidden border-2 transition-colors ${
                          (activeGalleryImage || activeRental.image) === imgUrl
                            ? 'border-blue-700'
                            : 'border-transparent hover:border-slate-300'
                        }`}
                      >
                        <SafeImage
                          src={imgUrl}
                          alt={`${activeRental.title} view ${idx + 1}`}
                          className="w-full h-full object-cover"
                        />
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-3 pb-5 border-b border-slate-200">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-slate-700">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900 tabular-nums">
                      <Star className="w-4 h-4 fill-amber-500 text-amber-500" />
                      {activeRental.rating.toFixed(1)} ({activeRental.reviewCount} reviews)
                    </span>
                    <span className="text-slate-300" aria-hidden="true">
                      ·
                    </span>
                    <span className="text-emerald-700 font-medium">Zero Brokerage</span>
                    <span className="text-slate-300" aria-hidden="true">
                      ·
                    </span>
                    <span>{activeRental.tenantPreference}</span>
                  </div>

                  <p className="text-sm text-slate-600 leading-relaxed">
                    {activeRental.description}
                  </p>

                  <p className="text-xs text-slate-600 flex items-start gap-1.5">
                    <MapPin className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                    <span>
                      {activeRental.address} ({activeRental.nearbyLandmark})
                    </span>
                  </p>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pb-5 border-b border-slate-200 text-sm">
                  <div>
                    <p className="text-xs text-slate-500">Configuration</p>
                    <p className="font-semibold text-slate-900 mt-0.5 tabular-nums">
                      {activeRental.bedrooms} Bed · {activeRental.bathrooms} Bath
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Floor Area</p>
                    <p className="font-semibold text-slate-900 mt-0.5 tabular-nums">
                      {activeRental.areaSqFt} sq ft
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Min Lease</p>
                    <p className="font-semibold text-slate-900 mt-0.5 tabular-nums">
                      {activeRental.minLeaseMonths} months
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Availability</p>
                    <p className="font-semibold text-slate-900 mt-0.5">
                      {activeRental.availableFrom}
                    </p>
                  </div>
                </div>

                <div className="space-y-2.5">
                  <h3 className="text-sm font-semibold text-slate-900">Included Home Amenities</h3>
                  <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-sm text-slate-700">
                    {activeRental.amenities.map((amenity) => (
                      <li key={amenity} className="flex items-center gap-2">
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                        <span>{amenity}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div>
                  <a
                    href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
                      `${activeRental.lat},${activeRental.lng}`
                    )}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700 hover:underline"
                  >
                    <Navigation className="w-3.5 h-3.5" />
                    Open exact neighborhood pin in Google Maps
                  </a>
                </div>
              </div>

              {/* Right Column: Contiguous Rent & Booking Module */}
              <div className="lg:col-span-5">
                <div className="bg-slate-50 border border-slate-200 rounded-2xl p-6 space-y-5 lg:sticky lg:top-24">
                  <div className="flex items-baseline justify-between gap-3 pb-4 border-b border-slate-200">
                    <div>
                      <p className="text-xs text-slate-500">Monthly Rent</p>
                      <p className="font-mono text-2xl font-bold text-slate-900 tabular-nums">
                        {formatINR(activeRental.monthlyRent)}
                        <span className="font-sans text-xs font-normal text-slate-500">/mo</span>
                      </p>
                    </div>
                    <div className="text-right text-xs text-slate-600 tabular-nums">
                      <p>Maintenance: {formatINR(activeRental.maintenanceMonthly)}/mo</p>
                      <p>Deposit: {formatINR(activeRental.securityDeposit)}</p>
                    </div>
                  </div>

                  {confirmedBooking ? (
                    <div className="space-y-4">
                      <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 space-y-2">
                        <p className="text-sm font-bold text-emerald-900 flex items-center gap-2">
                          <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                          Rent Booking Confirmed · Ref #{confirmedBooking.id.slice(-6)}
                        </p>
                        <p className="text-xs text-emerald-800">
                          Reserved for {confirmedBooking.leaseMonths} months starting{' '}
                          {confirmedBooking.moveInDate}. Direct homeowner contact is now unlocked.
                        </p>
                        <div className="pt-2 border-t border-emerald-200/80 text-[11px] text-emerald-950 space-y-1">
                          <p className="font-semibold">
                            Notifications Sent · Room Owner &amp; Customer
                          </p>
                          <p>
                            In-app booking alerts were sent to both the Room/Home Owner and your Customer Notifications inbox.
                            {rentalNotificationResult?.sent
                              ? ` Details emailed to ${rentalNotificationResult.ownerEmail}.`
                              : ''}
                          </p>
                          {rentalNotificationResult?.customerMessage && (
                            <p className="font-medium">{rentalNotificationResult.customerMessage}</p>
                          )}
                          {rentalNotificationResult &&
                            !rentalNotificationResult.sent &&
                            rentalNotificationResult.mailtoUrl && (
                              <a
                                href={sanitizeMailtoUrlWithParams(rentalNotificationResult.mailtoUrl)}
                                className="inline-flex items-center gap-1.5 mt-1 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors"
                              >
                                <Mail className="w-3.5 h-3.5" />
                                Email Room Owner Now
                              </a>
                            )}
                        </div>
                      </div>

                      {(() => {
                        const unlocked =
                          ownerRentalContactsByRentalId[confirmedBooking.rentalId];
                        const resolvedOwnerName =
                          unlocked?.ownerName || confirmedBooking.ownerName;
                        const resolvedOwnerPhone =
                          unlocked?.ownerPhone || confirmedBooking.ownerPhone;
                        const resolvedOwnerEmail =
                          unlocked?.ownerEmail || confirmedBooking.ownerEmail;
                        return (
                          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2 text-xs text-slate-700">
                            <p className="font-semibold text-slate-900">Homeowner Contact Details</p>
                            <p>
                              Owner:{' '}
                              <span className="font-semibold text-slate-900">
                                {resolvedOwnerName}
                              </span>
                            </p>
                            <p className="flex items-center gap-1.5">
                              <Phone className="w-3.5 h-3.5 text-blue-700 shrink-0" />
                              <a
                                href={sanitizeTelHref(resolvedOwnerPhone)}
                                className="font-mono font-semibold text-blue-700 hover:underline"
                              >
                                {resolvedOwnerPhone}
                              </a>
                            </p>
                            {resolvedOwnerEmail && (
                              <p className="flex items-center gap-1.5 break-all">
                                <Mail className="w-3.5 h-3.5 text-blue-700 shrink-0" />
                                <span>{resolvedOwnerEmail}</span>
                              </p>
                            )}
                            <p className="text-slate-500 pt-1">Address: {confirmedBooking.address}</p>
                          </div>
                        );
                      })()}

                      <div className="flex flex-col sm:flex-row gap-2.5">
                        <button
                          type="button"
                          onClick={() => {
                            closeRentalModal();
                            onViewAllBookings();
                          }}
                          className="flex-1 px-4 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-xl transition-colors"
                        >
                          View in My Bookings
                        </button>
                        <button
                          type="button"
                          onClick={closeRentalModal}
                          className="px-4 py-2.5 text-sm font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-xl transition-colors"
                        >
                          Done
                        </button>
                      </div>
                    </div>
                  ) : (
                    <form onSubmit={handleConfirmBooking} className="space-y-4">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label
                            htmlFor="rental-move-in"
                            className="block text-xs font-semibold text-slate-700 mb-1"
                          >
                            Move-in Date
                          </label>
                          <div className="relative">
                            <Calendar className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                              id="rental-move-in"
                              type="date"
                              required
                              value={moveInDate}
                              onChange={(e) => setMoveInDate(e.target.value)}
                              className="w-full pl-9 pr-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                            />
                          </div>
                        </div>

                        <div>
                          <label
                            htmlFor="rental-lease-months"
                            className="block text-xs font-semibold text-slate-700 mb-1"
                          >
                            Lease Duration
                          </label>
                          <select
                            id="rental-lease-months"
                            value={leaseMonths}
                            onChange={(e) => setLeaseMonths(Number(e.target.value))}
                            className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                          >
                            <option value={3}>3 Months</option>
                            <option value={6}>6 Months</option>
                            <option value={11}>11 Months</option>
                            <option value={12}>12 Months</option>
                            <option value={24}>24 Months</option>
                          </select>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label
                            htmlFor="rental-tenant-name"
                            className="block text-xs font-semibold text-slate-700 mb-1"
                          >
                            Full Name
                          </label>
                          <input
                            id="rental-tenant-name"
                            type="text"
                            required
                            maxLength={80}
                            value={tenantName}
                            onChange={(e) => setTenantName(e.target.value)}
                            placeholder="Your full name"
                            className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                          />
                        </div>

                        <div>
                          <label
                            htmlFor="rental-occupants"
                            className="block text-xs font-semibold text-slate-700 mb-1"
                          >
                            Occupants
                          </label>
                          <div className="relative">
                            <Users className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <select
                              id="rental-occupants"
                              value={occupantsCount}
                              onChange={(e) => setOccupantsCount(Number(e.target.value))}
                              className="w-full pl-9 pr-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                            >
                              <option value={1}>1 Person</option>
                              <option value={2}>2 People</option>
                              <option value={3}>3 People</option>
                              <option value={4}>4 People</option>
                            </select>
                          </div>
                        </div>
                      </div>

                      <div>
                        <label
                          htmlFor="rental-tenant-phone"
                          className="block text-xs font-semibold text-slate-700 mb-1"
                        >
                          Mobile Number (shared with owner)
                        </label>
                        <input
                          id="rental-tenant-phone"
                          type="tel"
                          required
                          maxLength={24}
                          value={tenantPhone}
                          onChange={(e) => setTenantPhone(e.target.value)}
                          placeholder="+91 98XXXXXXXX"
                          className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="rental-notes"
                          className="block text-xs font-semibold text-slate-700 mb-1"
                        >
                          Note for Owner (optional)
                        </label>
                        <textarea
                          id="rental-notes"
                          rows={2}
                          maxLength={240}
                          value={notes}
                          onChange={(e) => setNotes(e.target.value)}
                          placeholder="Occupation, college/company, preferred visit or key pickup time..."
                          className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                        />
                      </div>

                      <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-1.5 text-xs text-slate-600 tabular-nums">
                        <div className="flex justify-between">
                          <span>First Month Rent + Maintenance</span>
                          <span className="font-mono font-semibold text-slate-900">
                            {formatINR(activeRental.monthlyRent + activeRental.maintenanceMonthly)}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span>Refundable Security Deposit</span>
                          <span className="font-mono font-semibold text-slate-900">
                            {formatINR(activeRental.securityDeposit)}
                          </span>
                        </div>
                        <div className="flex justify-between pt-1.5 border-t border-slate-100 text-slate-900 font-semibold">
                          <span>Total Due at Move-In</span>
                          <span className="font-mono">
                            {formatINR(
                              activeRental.monthlyRent +
                                activeRental.maintenanceMonthly +
                                activeRental.securityDeposit
                            )}
                          </span>
                        </div>
                      </div>

                      {user && activeRole === 'user' && (
                        <label className="flex items-start gap-2.5 text-[11px] text-slate-600 cursor-pointer select-none bg-slate-50 border border-slate-200 rounded-lg p-3">
                          <input
                            type="checkbox"
                            checked={dpdpConsent}
                            onChange={(e) => setDpdpConsent(e.target.checked)}
                            className="mt-0.5 rounded border-slate-300 text-blue-700 focus:ring-blue-700"
                          />
                          <span>
                            I consent (under DPDP Act, 2023) to share my name, email, and mobile
                            number with this homeowner for move-in coordination, and acknowledge the{' '}
                            {onOpenCompliance ? (
                              <button
                                type="button"
                                onClick={() => onOpenCompliance('terms')}
                                className="text-blue-700 font-semibold underline"
                              >
                                Terms &amp; Cancellation Policy
                              </button>
                            ) : (
                              'Terms & Cancellation Policy'
                            )}
                            .
                          </span>
                        </label>
                      )}

                      {bookingError && (
                        <p className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                          {bookingError}
                        </p>
                      )}

                      {!allowNewBookings ? (
                        <p className="text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                          New bookings are temporarily paused by the platform administrator.
                        </p>
                      ) : user && activeRole && activeRole !== 'user' ? (
                        <div className="space-y-2.5 bg-amber-50 border border-amber-200 rounded-xl p-3.5">
                          <p className="text-xs text-amber-900">
                            Signed in with{' '}
                            <strong>{activeRole === 'owner' ? 'Owner Login' : 'Admin Login'}</strong>.
                            Booking a home or room requires a separate <strong>User Login</strong>.
                          </p>
                          {onSwitchToUserLogin && (
                            <button
                              type="button"
                              onClick={onSwitchToUserLogin}
                              className="w-full py-2.5 px-4 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors"
                            >
                              Sign Out &amp; Use User Login
                            </button>
                          )}
                        </div>
                      ) : (
                        <button
                          type="submit"
                          disabled={bookingBusy}
                          className="w-full py-3.5 px-5 text-sm font-bold tracking-wide text-white bg-gradient-to-r from-blue-700 to-blue-800 hover:from-blue-800 hover:to-blue-900 shadow-lg shadow-blue-700/30 hover:shadow-xl hover:shadow-blue-800/35 hover:-translate-y-0.5 disabled:opacity-60 disabled:hover:translate-y-0 rounded-xl ring-1 ring-inset ring-white/20 transition-all cursor-pointer"
                        >
                          {!user || !activeRole
                            ? 'User Login with Google to Book'
                            : bookingBusy
                            ? 'Confirming Reservation...'
                            : `Confirm ${activeRental.category} Booking`}
                        </button>
                      )}
                      {onOpenCompliance && (
                        <div className="flex items-center justify-center gap-3 pt-1 text-[11px]">
                          <button
                            type="button"
                            onClick={() => onOpenCompliance('safety')}
                            className="text-slate-500 hover:text-slate-800 underline"
                          >
                            Safety &amp; Helpline (112)
                          </button>
                          <span className="text-slate-300" aria-hidden="true">·</span>
                          <button
                            type="button"
                            onClick={() =>
                              onOpenCompliance(
                                'grievance',
                                activeRental.id,
                                `Report listing: ${activeRental.title}`
                              )
                            }
                            className="text-red-700 hover:text-red-900 underline"
                          >
                            Report Listing
                          </button>
                        </div>
                      )}
                    </form>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
