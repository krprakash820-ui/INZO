import { useEffect, useState } from 'react';
import {
  Building2,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Lock,
  Mail,
  MapPin,
  Navigation,
  Phone,
  XCircle,
} from 'lucide-react';
import { formatINR, getCuratedHostelOwnerContact } from '../data/hostels';
import { sanitizeMailtoUrlWithParams, sanitizeTelHref } from '../lib/securityGuards';
import {
  computeCheckOutDateIso,
  formatHostelDurationLabel,
  getHostelBookingDueAmount,
  isShortStayBooking,
} from '../lib/hostelStayDuration';
import type {
  AppAuthUser,
  BookingNotification,
  HostelBooking,
  HostelListing,
  HostelOwnerContact,
  LoginRole,
  OwnerEmailDispatchResult,
  OwnerRentalContact,
  RentalBooking,
  StayRequest,
} from '../types/campus';
import {
  buildSafeMapsUrl,
  formatStayRequestBudget,
  isOpenStayRequest,
} from '../lib/stayRequests';
import {
  BookedHostelLocationMap,
  resolveLocationFromBooking,
} from './BookedHostelLocationMap';
import { BookingNotificationsPanel } from './NotificationBell';
import { UnlockedHostelContactCard } from './UnlockedHostelContactCard';

interface BookingsViewProps {
  user: AppAuthUser | null;
  activeRole?: LoginRole | null;
  bookings: HostelBooking[];
  rentalBookings?: RentalBooking[];
  allHostels: HostelListing[];
  ownerContactsByHostelId: Record<string, HostelOwnerContact>;
  ownerRentalContactsByRentalId?: Record<string, OwnerRentalContact>;
  onLoadOwnerContact: (
    hostelId: string,
    hostelHint?: HostelListing
  ) => Promise<HostelOwnerContact | null>;
  onLoadOwnerRentalContact?: (rentalId: string) => Promise<OwnerRentalContact | null>;
  onEmailOwnerForBooking?: (
    booking: HostelBooking,
    ownerContact: HostelOwnerContact
  ) => Promise<OwnerEmailDispatchResult>;
  loading: boolean;
  onCancelBooking: (booking: HostelBooking) => Promise<void>;
  onCancelRentalBooking?: (booking: RentalBooking) => Promise<void>;
  onSignIn: () => void;
  onSwitchToUserLogin?: () => void;
  onExploreHostels: () => void;
  onExploreRentals?: () => void;
  notifications?: BookingNotification[];
  onMarkNotificationRead?: (id: string) => void | Promise<void>;
  onMarkAllNotificationsRead?: () => void | Promise<void>;
  stayRequests?: StayRequest[];
  onCancelStayRequest?: (request: StayRequest) => Promise<void>;
  onOpenStayRequest?: () => void;
}

export function BookingsView({
  user,
  activeRole = 'user',
  bookings,
  rentalBookings = [],
  allHostels,
  ownerContactsByHostelId,
  ownerRentalContactsByRentalId = {},
  onLoadOwnerContact,
  onLoadOwnerRentalContact,
  onEmailOwnerForBooking,
  loading,
  onCancelBooking,
  onCancelRentalBooking,
  onSignIn,
  onSwitchToUserLogin,
  onExploreHostels,
  onExploreRentals,
  notifications = [],
  onMarkNotificationRead,
  onMarkAllNotificationsRead,
  stayRequests = [],
  onCancelStayRequest,
  onOpenStayRequest,
}: BookingsViewProps) {
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [bookingFilter, setBookingFilter] = useState<'all' | 'hostels' | 'rentals'>('all');
  const [openDetailsIds, setOpenDetailsIds] = useState<Record<string, boolean>>({});
  const [loadingContactIds, setLoadingContactIds] = useState<Record<string, boolean>>({});
  const [emailingBookingId, setEmailingBookingId] = useState<string | null>(null);
  const [emailResultsByBookingId, setEmailResultsByBookingId] = useState<
    Record<string, OwnerEmailDispatchResult>
  >({});

  // Auto-open owner details & map for the most recent confirmed booking
  const latestConfirmedBooking = bookings.find((b) => b.status === 'Confirmed') ?? null;
  const latestConfirmedId = latestConfirmedBooking?.id ?? null;

  useEffect(() => {
    if (!latestConfirmedId || !latestConfirmedBooking) return;
    setOpenDetailsIds((prev) => {
      if (latestConfirmedId in prev) return prev;
      return { ...prev, [latestConfirmedId]: true };
    });

    const hostelId = latestConfirmedBooking.hostelId;
    if (!(hostelId in ownerContactsByHostelId)) {
      const matchedHostel = allHostels.find((h) => h.id === hostelId);
      setLoadingContactIds((prev) => ({ ...prev, [hostelId]: true }));
      void onLoadOwnerContact(hostelId, matchedHostel).finally(() => {
        setLoadingContactIds((prev) => ({ ...prev, [hostelId]: false }));
      });
    }
  }, [
    latestConfirmedId,
    latestConfirmedBooking,
    ownerContactsByHostelId,
    allHostels,
    onLoadOwnerContact,
  ]);

  useEffect(() => {
    if (!onLoadOwnerRentalContact) return;
    for (const rb of rentalBookings) {
      if (
        rb.status === 'Confirmed' &&
        rb.rentalId.startsWith('or_') &&
        !(rb.rentalId in ownerRentalContactsByRentalId)
      ) {
        void onLoadOwnerRentalContact(rb.rentalId);
      }
    }
  }, [rentalBookings, ownerRentalContactsByRentalId, onLoadOwnerRentalContact]);

  const toggleBookingDetails = (booking: HostelBooking) => {
    const nextOpen = !openDetailsIds[booking.id];
    setOpenDetailsIds((prev) => ({
      ...prev,
      [booking.id]: nextOpen,
    }));

    if (
      nextOpen &&
      booking.status === 'Confirmed' &&
      !(booking.hostelId in ownerContactsByHostelId)
    ) {
      const matchedHostel = allHostels.find((h) => h.id === booking.hostelId);
      setLoadingContactIds((prev) => ({ ...prev, [booking.hostelId]: true }));
      void onLoadOwnerContact(booking.hostelId, matchedHostel).finally(() => {
        setLoadingContactIds((prev) => ({ ...prev, [booking.hostelId]: false }));
      });
    }
  };

  const resolveContactForBooking = (booking: HostelBooking): HostelOwnerContact | null => {
    if (booking.status !== 'Confirmed') return null;
    const cached = ownerContactsByHostelId[booking.hostelId];
    if (cached) return cached;

    const matchedHostel = allHostels.find((h) => h.id === booking.hostelId);
    if (matchedHostel) {
      return getCuratedHostelOwnerContact(matchedHostel);
    }

    return {
      hostelId: booking.hostelId,
      ownerId: booking.ownerId || 'campusnest_verified',
      ownerName: booking.wardenName ? `${booking.wardenName} (Hostel Desk)` : 'Hostel Property Desk',
      businessName: `${booking.hostelName} Management`,
      ownerPhone: '+91 98100 42190',
      ownerEmail: 'support@inzo.in',
      wardenName: booking.wardenName || 'On-Site Hostel Warden',
      wardenPhone: '+91 97110 53280',
      address: booking.hostelAddress || `${booking.area}, ${booking.city}`,
      curfew: 'Biometric gate access (confirm timing with warden at check-in)',
      checkInInstructions:
        'Carry any valid Government Photo ID for biometric gate registration (College ID optional).',
    };
  };

  if (!user || !activeRole) {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl p-12 text-center max-w-2xl mx-auto my-8">
        <Building2 className="w-8 h-8 text-blue-700 mx-auto mb-3" />
        <h1 className="font-display text-2xl font-bold text-slate-900">
          User Login Required for Bookings
        </h1>
        <p className="mt-2 text-sm text-slate-600 max-w-md mx-auto">
          Sign in via <strong className="text-slate-900">User Login</strong> (Gmail) to view your
          confirmed beds, home &amp; room bookings, unlocked owner numbers, and live maps.
        </p>
        <button
          type="button"
          onClick={onSignIn}
          className="mt-6 px-5 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-xl transition-colors"
        >
          User Login with Google
        </button>
      </div>
    );
  }

  if (activeRole !== 'user') {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl p-12 text-center max-w-2xl mx-auto my-8 space-y-4">
        <Lock className="w-8 h-8 text-amber-700 mx-auto" />
        <h1 className="font-display text-2xl font-bold text-slate-900">
          Separate User Login Required
        </h1>
        <p className="text-sm text-slate-600 max-w-md mx-auto">
          You are currently signed in with{' '}
          <strong className="text-slate-900">
            {activeRole === 'owner' ? 'Owner Login' : 'Admin Login'}
          </strong>{' '}
          ({user.email}). Student/tenant bookings use a separate{' '}
          <strong className="text-slate-900">User Login</strong> and are not merged.
        </p>
        {onSwitchToUserLogin && (
          <button
            type="button"
            onClick={onSwitchToUserLogin}
            className="px-5 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-xl transition-colors"
          >
            Sign Out &amp; Open User Login
          </button>
        )}
      </div>
    );
  }

  const handleCancel = async (booking: HostelBooking) => {
    setCancellingId(booking.id);
    try {
      await onCancelBooking(booking);
    } finally {
      setCancellingId(null);
    }
  };

  const handleCancelRental = async (booking: RentalBooking) => {
    if (!onCancelRentalBooking) return;
    setCancellingId(booking.id);
    try {
      await onCancelRentalBooking(booking);
    } finally {
      setCancellingId(null);
    }
  };

  const totalCount = bookings.length + rentalBookings.length;
  const showHostels = bookingFilter === 'all' || bookingFilter === 'hostels';
  const showRentals = bookingFilter === 'all' || bookingFilter === 'rentals';

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            My Hostel &amp; Home Rent Bookings
          </h1>
          <p className="text-sm text-slate-600 tabular-nums">
            {totalCount} {totalCount === 1 ? 'reservation' : 'reservations'} linked to {user.email}{' '}
            · Owner mobile numbers &amp; locations unlocked on confirmed stays
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          {onExploreRentals && (
            <button
              type="button"
              onClick={onExploreRentals}
              className="px-4 py-2 text-sm font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              Browse Homes &amp; Rooms
            </button>
          )}
          <button
            type="button"
            onClick={onExploreHostels}
            className="px-4 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            Browse Hostels
          </button>
        </div>
      </div>

      <BookingNotificationsPanel
        heading="Customer Booking Notifications"
        subtitle="Instant confirmation & cancellation alerts for your hostel and home/room bookings"
        notifications={notifications}
        onMarkRead={(id) => onMarkNotificationRead?.(id)}
        onMarkAllRead={() => onMarkAllNotificationsRead?.()}
      />

      {totalCount > 0 && (
        <div
          role="group"
          aria-label="Filter bookings by property type"
          className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200/80"
        >
          <button
            type="button"
            onClick={() => setBookingFilter('all')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              bookingFilter === 'all'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            All ({totalCount})
          </button>
          <button
            type="button"
            onClick={() => setBookingFilter('hostels')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              bookingFilter === 'hostels'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Hostels ({bookings.length})
          </button>
          <button
            type="button"
            onClick={() => setBookingFilter('rentals')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              bookingFilter === 'rentals'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Home &amp; Room Rent ({rentalBookings.length})
          </button>
        </div>
      )}

      {loading ? (
        <div className="space-y-4">
          <div className="h-36 bg-white border border-slate-200 rounded-2xl animate-pulse" />
          <div className="h-36 bg-white border border-slate-200 rounded-2xl animate-pulse" />
        </div>
      ) : totalCount === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-12 text-center">
          <Calendar className="w-8 h-8 text-slate-400 mx-auto mb-3" />
          <h2 className="font-display text-lg font-semibold text-slate-900">
            No bookings yet
          </h2>
          <p className="mt-1.5 text-sm text-slate-600 max-w-md mx-auto">
            Explore verified student hostels or furnished homes &amp; private rooms across India to
            book directly with zero brokerage.
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={onExploreHostels}
              className="px-5 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-xl transition-colors"
            >
              Explore Verified Hostels
            </button>
            {onExploreRentals && (
              <button
                type="button"
                onClick={onExploreRentals}
                className="px-5 py-2.5 text-sm font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-xl transition-colors"
              >
                Explore Homes &amp; Rooms
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          {showRentals &&
            rentalBookings.map((rb) => {
              const isConfirmed = rb.status === 'Confirmed';
              const dueMoveIn = rb.monthlyRent + rb.maintenanceMonthly + rb.securityDeposit;
              return (
                <article
                  key={rb.id}
                  className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4"
                >
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                        <span
                          className={`inline-flex items-center gap-1 font-semibold ${
                            isConfirmed ? 'text-emerald-700' : 'text-slate-500'
                          }`}
                        >
                          {isConfirmed ? (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          ) : (
                            <XCircle className="w-3.5 h-3.5" />
                          )}
                          {rb.status}
                        </span>
                        <span className="text-slate-300" aria-hidden="true">
                          ·
                        </span>
                        <span className="font-mono text-slate-500">Ref #{rb.id.slice(-6)}</span>
                        <span className="text-slate-300" aria-hidden="true">
                          ·
                        </span>
                        <span className="text-blue-700 font-semibold">{rb.category}</span>
                      </div>

                      <h2 className="font-display text-xl font-bold text-slate-900">
                        {rb.rentalTitle}
                      </h2>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-600">
                        <span className="inline-flex items-center gap-1.5">
                          <MapPin className="w-4 h-4 text-slate-400" />
                          {rb.area}, {rb.city}
                        </span>
                        <span className="inline-flex items-center gap-1.5 tabular-nums">
                          <Calendar className="w-4 h-4 text-slate-400" />
                          Move-in {rb.moveInDate} · {rb.leaseMonths} months · {rb.occupantsCount}{' '}
                          {rb.occupantsCount === 1 ? 'occupant' : 'occupants'}
                        </span>
                      </div>

                      {rb.notes && <p className="text-xs text-slate-500 pt-1">Note: {rb.notes}</p>}
                    </div>

                    <div className="flex flex-col sm:flex-row lg:flex-col items-start sm:items-center lg:items-end justify-between gap-3 pt-4 lg:pt-0 border-t lg:border-t-0 border-slate-100 shrink-0">
                      <div className="lg:text-right">
                        <p className="font-mono text-lg font-bold text-slate-900 tabular-nums">
                          {formatINR(rb.monthlyRent)}
                          <span className="font-sans text-xs font-normal text-slate-500">/mo</span>
                        </p>
                        <p className="text-xs text-slate-500 font-mono tabular-nums">
                          Maint. {formatINR(rb.maintenanceMonthly)} · Deposit{' '}
                          {formatINR(rb.securityDeposit)} · Move-in {formatINR(dueMoveIn)}
                        </p>
                      </div>

                      {isConfirmed && onCancelRentalBooking && (
                        <button
                          type="button"
                          disabled={cancellingId === rb.id}
                          onClick={() => void handleCancelRental(rb)}
                          className="px-3.5 py-2 text-xs font-medium text-red-700 bg-white border border-red-200 hover:bg-red-50 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
                        >
                          {cancellingId === rb.id ? 'Cancelling...' : 'Cancel Booking'}
                        </button>
                      )}
                    </div>
                  </div>

                  {isConfirmed && (() => {
                    const unlocked = ownerRentalContactsByRentalId[rb.rentalId];
                    const resolvedOwnerName = unlocked?.ownerName || rb.ownerName;
                    const resolvedOwnerPhone = unlocked?.ownerPhone || rb.ownerPhone;
                    const resolvedOwnerEmail = unlocked?.ownerEmail || rb.ownerEmail;
                    return (
                      <div className="pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-700">
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                          <span>
                            Owner: <span className="font-semibold text-slate-900">{resolvedOwnerName}</span>
                          </span>
                          <a
                            href={sanitizeTelHref(resolvedOwnerPhone)}
                            className="inline-flex items-center gap-1 font-mono font-semibold text-blue-700 hover:underline"
                          >
                            <Phone className="w-3.5 h-3.5" />
                            {resolvedOwnerPhone}
                          </a>
                          {resolvedOwnerEmail && (
                            <span className="inline-flex items-center gap-1 text-slate-600">
                              <Mail className="w-3.5 h-3.5" />
                              {resolvedOwnerEmail}
                            </span>
                          )}
                        </div>
                        <span className="text-slate-500">{rb.address}</span>
                      </div>
                    );
                  })()}
                </article>
              );
            })}

          {showHostels &&
            bookings.map((booking) => {
            const isConfirmed = booking.status === 'Confirmed';
            const isShortStay = isShortStayBooking(booking);
            const durationText = formatHostelDurationLabel(booking);
            const dueMoveIn = getHostelBookingDueAmount(booking);
            const checkOutDate =
              isShortStay && typeof booking.durationDays === 'number'
                ? computeCheckOutDateIso(booking.moveInDate, booking.durationDays)
                : null;
            const resolvedLocation = resolveLocationFromBooking(booking, allHostels);
            const isDetailsOpen = Boolean(openDetailsIds[booking.id]);
            const contact = resolveContactForBooking(booking);
            const isContactLoading = Boolean(loadingContactIds[booking.hostelId]);
            const directionsHref = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(
              `${resolvedLocation.lat},${resolvedLocation.lng}`
            )}`;

            return (
              <article
                key={booking.id}
                className="bg-white border border-slate-200 rounded-2xl p-6 space-y-5"
              >
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                      <span
                        className={`inline-flex items-center gap-1 font-semibold ${
                          isConfirmed ? 'text-emerald-700' : 'text-slate-500'
                        }`}
                      >
                        {isConfirmed ? (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        ) : (
                          <XCircle className="w-3.5 h-3.5" />
                        )}
                        {booking.status}
                      </span>
                      <span className="text-slate-300" aria-hidden="true">
                        ·
                      </span>
                      <span className="font-mono text-slate-500">Ref #{booking.id.slice(-6)}</span>
                      <span className="text-slate-300" aria-hidden="true">
                        ·
                      </span>
                      <span className="text-slate-600">{booking.roomType}</span>
                    </div>

                    <h2 className="font-display text-xl font-bold text-slate-900">
                      {booking.hostelName}
                    </h2>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-600">
                      <span className="inline-flex items-center gap-1.5">
                        <MapPin className="w-4 h-4 text-slate-400" />
                        {booking.area}, {booking.city}
                      </span>
                      <span className="inline-flex items-center gap-1.5 tabular-nums">
                        <Calendar className="w-4 h-4 text-slate-400" />
                        {isShortStay ? (
                          <>
                            Check-in {booking.moveInDate}
                            {checkOutDate ? ` → ${checkOutDate}` : ''} · {durationText}
                          </>
                        ) : (
                          <>
                            Move-in {booking.moveInDate} · {durationText}
                          </>
                        )}
                      </span>
                    </div>

                    {booking.roommateNote && (
                      <p className="text-xs text-slate-500 pt-1">
                        Note: {booking.roommateNote}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-col sm:flex-row lg:flex-col items-start sm:items-center lg:items-end justify-between gap-3 pt-4 lg:pt-0 border-t lg:border-t-0 border-slate-100 shrink-0">
                    <div className="lg:text-right">
                      {isShortStay ? (
                        <>
                          <p className="font-mono text-lg font-bold text-slate-900 tabular-nums">
                            {formatINR(dueMoveIn)}
                            <span className="font-sans text-xs font-normal text-slate-500"> total</span>
                          </p>
                          <p className="text-xs text-slate-500 font-mono tabular-nums">
                            {booking.nightlyRate
                              ? `${formatINR(booking.nightlyRate)}/night · `
                              : ''}
                            Deposit {formatINR(booking.securityDeposit)}
                          </p>
                        </>
                      ) : (
                        <>
                          <p className="font-mono text-lg font-bold text-slate-900 tabular-nums">
                            {formatINR(booking.monthlyRent)}
                            <span className="font-sans text-xs font-normal text-slate-500">/mo</span>
                          </p>
                          <p className="text-xs text-slate-500 font-mono tabular-nums">
                            Deposit {formatINR(booking.securityDeposit)} · Move-in{' '}
                            {formatINR(dueMoveIn)}
                          </p>
                        </>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => toggleBookingDetails(booking)}
                        className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap ${
                          isDetailsOpen
                            ? 'bg-blue-50 text-blue-700 border-blue-200'
                            : 'bg-white text-slate-800 border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        <Phone className="w-3.5 h-3.5" />
                        {isDetailsOpen
                          ? 'Hide Contact & Map'
                          : isConfirmed
                          ? 'Owner Contact & Map'
                          : 'Show Location Map'}
                        {isDetailsOpen ? (
                          <ChevronUp className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" />
                        )}
                      </button>

                      <a
                        href={directionsHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap"
                      >
                        <Navigation className="w-3.5 h-3.5" />
                        Directions
                      </a>

                      {isConfirmed && (
                        <button
                          type="button"
                          disabled={cancellingId === booking.id}
                          onClick={() => void handleCancel(booking)}
                          className="px-3.5 py-2 text-xs font-medium text-red-700 bg-white border border-red-200 hover:bg-red-50 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
                        >
                          {cancellingId === booking.id ? 'Cancelling...' : 'Cancel Booking'}
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {isDetailsOpen && (
                  <div className="pt-4 border-t border-slate-100 space-y-4">
                    {isConfirmed ? (
                      <>
                        <UnlockedHostelContactCard
                          contact={contact}
                          loading={isContactLoading && !ownerContactsByHostelId[booking.hostelId]}
                          bookingRef={booking.id.slice(-6)}
                          studentPhoneShared={booking.studentPhone}
                        />

                        {contact?.ownerEmail && onEmailOwnerForBooking && (
                          <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                            <div className="space-y-1 min-w-0">
                              <p className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                                <Mail className="w-3.5 h-3.5 text-blue-700 shrink-0" />
                                Send Complete Student Details to Hostel Owner Email
                              </p>
                              <p className="text-xs text-slate-600 break-all">
                                Owner Email ID:{' '}
                                <span className="font-mono font-semibold text-slate-800">
                                  {contact.ownerEmail}
                                </span>
                              </p>
                              {emailResultsByBookingId[booking.id] && (
                                <p
                                  className={`text-xs font-medium ${
                                    emailResultsByBookingId[booking.id].sent
                                      ? 'text-emerald-700'
                                      : 'text-blue-800'
                                  }`}
                                >
                                  {emailResultsByBookingId[booking.id].sent
                                    ? emailResultsByBookingId[booking.id].message ||
                                      `Emailed all student details to ${contact.ownerEmail}.`
                                    : emailResultsByBookingId[booking.id].error ||
                                      emailResultsByBookingId[booking.id].message}
                                </p>
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-2 shrink-0">
                              <button
                                type="button"
                                disabled={emailingBookingId === booking.id}
                                onClick={async () => {
                                  setEmailingBookingId(booking.id);
                                  try {
                                    const result = await onEmailOwnerForBooking(booking, contact);
                                    setEmailResultsByBookingId((prev) => ({
                                      ...prev,
                                      [booking.id]: result,
                                    }));
                                  } finally {
                                    setEmailingBookingId(null);
                                  }
                                }}
                                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0"
                              >
                                <Mail className="w-3.5 h-3.5" />
                                {emailingBookingId === booking.id
                                  ? 'Sending Email...'
                                  : emailResultsByBookingId[booking.id]?.sent
                                  ? 'Resend to Owner Email'
                                  : 'Email Student Details'}
                              </button>
                              {emailResultsByBookingId[booking.id]?.mailtoUrl &&
                                !emailResultsByBookingId[booking.id]?.sent && (
                                  <a
                                    href={sanitizeMailtoUrlWithParams(emailResultsByBookingId[booking.id]?.mailtoUrl ?? '')}
                                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-blue-700 bg-white border border-blue-200 hover:bg-blue-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
                                  >
                                    Open Email App
                                  </a>
                                )}
                            </div>
                          </div>
                        )}
                      </>
                    ) : (
                      <div className="flex items-center gap-2 text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-xl px-4 py-3">
                        <Lock className="w-4 h-4 text-slate-400 shrink-0" />
                        Direct hostel owner mobile number is only active for Confirmed bookings.
                      </div>
                    )}

                    <BookedHostelLocationMap
                      location={resolvedLocation}
                      roomType={booking.roomType}
                      moveInDate={booking.moveInDate}
                    />
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {/* User's Submitted Room & Hostel Requirement Requests */}
      <section
        aria-label="My room and hostel requirement requests"
        className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-bold text-slate-900">
              My Room &amp; Hostel Requests ({stayRequests.length})
            </h2>
            <p className="text-xs text-slate-600">
              Requests shared with INZO Admin &amp; Staff with your location details and live follow-up updates.
            </p>
          </div>
          {onOpenStayRequest && (
            <button
              type="button"
              onClick={onOpenStayRequest}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-xl transition-colors whitespace-nowrap shrink-0 self-start sm:self-auto"
            >
              <MapPin className="w-3.5 h-3.5" />
              New Room / Hostel Request
            </button>
          )}
        </div>

        {stayRequests.length === 0 ? (
          <p className="text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-xl px-4 py-5 text-center">
            No custom room or hostel requests placed yet. Click &ldquo;New Room / Hostel Request&rdquo; to share your desired location with Admin &amp; Staff.
          </p>
        ) : (
          <div className="space-y-3">
            {stayRequests.map((reqItem) => {
              const mapsUrl = buildSafeMapsUrl(reqItem.locationLat, reqItem.locationLng);
              const isOpen = isOpenStayRequest(reqItem.status);
              return (
                <article
                  key={reqItem.id}
                  className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-2 text-xs"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-bold text-slate-900">
                          {reqItem.requestRef}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full font-semibold border ${
                            reqItem.status === 'Matched'
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : reqItem.status === 'Cancelled'
                              ? 'bg-red-50 text-red-700 border-red-200'
                              : 'bg-blue-50 text-blue-800 border-blue-200'
                          }`}
                        >
                          {reqItem.status}
                        </span>
                        <span className="font-semibold text-slate-700">
                          {reqItem.propertyType}
                        </span>
                      </div>
                      <p className="text-sm font-bold text-slate-900">
                        {reqItem.city}, {reqItem.state} — {reqItem.locality}
                      </p>
                      <p className="text-slate-600">
                        Budget:{' '}
                        <strong className="text-slate-900">
                          {formatStayRequestBudget(reqItem.budgetMaxINR, reqItem.stayDuration)}
                        </strong>{' '}
                        · {reqItem.roomPreference} · Move-in {reqItem.moveInDate}
                        {mapsUrl && (
                          <>
                            {' · '}
                            <a
                              href={mapsUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-blue-700 font-semibold hover:underline"
                            >
                              GPS Pin
                            </a>
                          </>
                        )}
                      </p>
                    </div>

                    {isOpen && onCancelStayRequest && (
                      <button
                        type="button"
                        onClick={() => void onCancelStayRequest(reqItem)}
                        className="px-3 py-1.5 text-[11px] font-semibold text-red-700 bg-white border border-red-200 hover:bg-red-50 rounded-lg transition-colors"
                      >
                        Cancel Request
                      </button>
                    )}
                  </div>

                  {(reqItem.assignedStaffName || reqItem.staffNote) && (
                    <div className="bg-white border border-slate-200 rounded-lg px-3 py-2 text-slate-700">
                      {reqItem.assignedStaffName && (
                        <p>
                          <span className="font-semibold text-slate-900">Handled by:</span>{' '}
                          {reqItem.assignedStaffName}
                        </p>
                      )}
                      {reqItem.staffNote && (
                        <p className="mt-0.5">
                          <span className="font-semibold text-slate-900">Admin/Staff Update:</span>{' '}
                          {reqItem.staffNote}
                        </p>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
