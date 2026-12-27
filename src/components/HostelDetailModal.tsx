import { useEffect, useState } from 'react';
import {
  Camera,
  Check,
  Clock,
  Film,
  Mail,
  MapPin,
  ShieldCheck,
  Star,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import { formatINR, getCuratedHostelOwnerContact, isSafeHostelMediaUrl } from '../data/hostels';
import {
  MAX_SHORT_STAY_DAYS,
  MIN_SHORT_STAY_DAYS,
  MONTHLY_STAY_OPTIONS,
  SHORT_STAY_DAY_OPTIONS,
  clampShortStayDays,
  computeCheckOutDateIso,
  computeHostelStayPricing,
  formatMonthlyStayLabel,
  formatShortStayChipLabel,
  resolveRoomNightlyRateINR,
  type StayDurationMode,
} from '../lib/hostelStayDuration';
import { containsPotentialAadhaarNumber } from '../lib/indiaCompliance';
import { sanitizeMailtoUrlWithParams } from '../lib/securityGuards';
import type { ComplianceTab } from './IndiaComplianceModal';
import type {
  AppAuthUser,
  HostelListing,
  HostelOwnerContact,
  HostelReview,
  LoginRole,
  OwnerEmailDispatchResult,
  RoomType,
  RoommateProfile,
} from '../types/campus';
import { BookedHostelLocationMap, resolveLocationFromHostel } from './BookedHostelLocationMap';
import { SafeImage } from './SafeImage';
import { UnlockedHostelContactCard } from './UnlockedHostelContactCard';

interface HostelDetailModalProps {
  hostel: HostelListing;
  user: AppAuthUser | null;
  activeRole?: LoginRole | null;
  myProfile: RoommateProfile | null;
  defaultStudentPhone?: string;
  reviews: HostelReview[];
  onClose: () => void;
  onViewMyBookings?: () => void;
  onSignIn: () => void;
  onSwitchToUserLogin?: () => void;
  allowNewBookings?: boolean;
  allowReviews?: boolean;
  onOpenCompliance?: (tab: ComplianceTab, listingId?: string, subject?: string) => void;
  onBookHostel: (payload: {
    hostel: HostelListing;
    roomType: RoomType;
    monthlyRent: number;
    durationMonths: number;
    stayType: StayDurationMode;
    durationDays?: number;
    durationLabel: string;
    nightlyRate?: number;
    stayTotalINR?: number;
    securityDepositOverride?: number;
    moveInDate: string;
    studentPhone: string;
    roommateNote: string;
  }) => Promise<{
    bookingId: string;
    ownerContact: HostelOwnerContact | null;
    ownerEmailNotification?: OwnerEmailDispatchResult | null;
  } | void>;
  onSubmitReview: (payload: {
    hostelId: string;
    rating: number;
    comment: string;
  }) => Promise<void>;
  onDeleteReview: (reviewId: string) => Promise<void>;
}

export function HostelDetailModal({
  hostel,
  user,
  activeRole = 'user',
  myProfile,
  defaultStudentPhone = '',
  reviews,
  onClose,
  onViewMyBookings,
  onSignIn,
  onSwitchToUserLogin,
  allowNewBookings = true,
  allowReviews = true,
  onOpenCompliance,
  onBookHostel,
  onSubmitReview,
  onDeleteReview,
}: HostelDetailModalProps) {
  const [activeImage, setActiveImage] = useState(hostel.image);
  const [mediaMode, setMediaMode] = useState<'photos' | 'video'>('photos');
  const safeVideoUrl = isSafeHostelMediaUrl(hostel.videoUrl) ? hostel.videoUrl : null;
  const safeFallbackRoom = {
    type: 'Twin Sharing' as RoomType,
    monthlyRent: hostel.startingPrice || 0,
    availableBeds: 0,
  };
  const [selectedRoomType, setSelectedRoomType] = useState<RoomType>(
    hostel.rooms[1]?.type ?? hostel.rooms[0]?.type ?? safeFallbackRoom.type
  );
  const [stayType, setStayType] = useState<StayDurationMode>('short_stay');
  const [durationDays, setDurationDays] = useState<number>(1);
  const [durationMonths, setDurationMonths] = useState<number>(6);
  const [moveInDate, setMoveInDate] = useState<string>('2027-01-05');
  const [studentPhone, setStudentPhone] = useState<string>(defaultStudentPhone);
  const [roommateNote, setRoommateNote] = useState<string>('');
  const [dpdpConsent, setDpdpConsent] = useState<boolean>(false);
  const [bookingBusy, setBookingBusy] = useState(false);
  const [bookingSuccess, setBookingSuccess] = useState(false);
  const [confirmedBookingRef, setConfirmedBookingRef] = useState<string>('');
  const [unlockedContact, setUnlockedContact] = useState<HostelOwnerContact | null>(null);
  const [ownerEmailResult, setOwnerEmailResult] = useState<OwnerEmailDispatchResult | null>(null);
  const [bookingError, setBookingError] = useState('');

  const [reviewRating, setReviewRating] = useState<number>(5);
  const [reviewComment, setReviewComment] = useState<string>('');
  const [reviewBusy, setReviewBusy] = useState(false);
  const [reviewError, setReviewError] = useState('');

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  useEffect(() => {
    setActiveImage(hostel.image);
    setMediaMode('photos');
    setSelectedRoomType(hostel.rooms[1]?.type ?? hostel.rooms[0]?.type ?? 'Twin Sharing');
    setDpdpConsent(false);
    setBookingSuccess(false);
    setConfirmedBookingRef('');
    setUnlockedContact(null);
    setOwnerEmailResult(null);
    setBookingError('');
  }, [hostel.id, hostel.image, hostel.rooms]);

  const activeRoom =
    hostel.rooms.find((r) => r.type === selectedRoomType) ??
    hostel.rooms[0] ??
    safeFallbackRoom;

  const hostelReviews = reviews.filter((r) => r.hostelId === hostel.id);
  const totalCount = hostel.reviewCount + hostelReviews.length;
  const avgRating =
    hostelReviews.length > 0
      ? Math.round(
          ((hostel.rating * hostel.reviewCount +
            hostelReviews.reduce((acc, r) => acc + r.rating, 0)) /
            totalCount) *
            10
        ) / 10
      : hostel.rating;

  const pricing = computeHostelStayPricing({
    monthlyRent: activeRoom.monthlyRent,
    securityDeposit: hostel.securityDeposit,
    stayType,
    durationDays,
    durationMonths,
    nightlyRateOverride: activeRoom.nightlyRate,
  });
  const isShortStay = pricing.stayType === 'short_stay';
  const checkOutDate = isShortStay
    ? computeCheckOutDateIso(moveInDate, pricing.durationDays ?? 1)
    : null;
  const dueAtMoveIn = pricing.dueAtMoveIn;

  const handleConfirmBooking = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !activeRole) {
      onSignIn();
      return;
    }
    if (activeRole !== 'user') {
      if (onSwitchToUserLogin) {
        onSwitchToUserLogin();
      } else {
        setBookingError('Please sign out and sign in via User Login to book a hostel bed.');
      }
      return;
    }
    const cleanPhone = studentPhone.trim();
    if (cleanPhone.length < 7) {
      setBookingError('Please enter your mobile number so the hostel owner can coordinate check-in.');
      return;
    }
    if (containsPotentialAadhaarNumber(cleanPhone)) {
      setBookingError('For your safety under the Aadhaar Act, please enter a valid mobile number rather than a 12-digit Aadhaar number.');
      return;
    }
    if (containsPotentialAadhaarNumber(roommateNote)) {
      setBookingError('For your safety under the Aadhaar Act, please remove any 12-digit Aadhaar number from your note.');
      return;
    }
    if (!dpdpConsent) {
      setBookingError('Please confirm your consent to share contact details with this hostel owner and accept the terms.');
      return;
    }
    setBookingBusy(true);
    setBookingError('');
    try {
      const result = await onBookHostel({
        hostel,
        roomType: activeRoom.type,
        monthlyRent: activeRoom.monthlyRent,
        durationMonths: pricing.durationMonths,
        stayType: pricing.stayType,
        durationDays: pricing.durationDays,
        durationLabel: pricing.durationLabel,
        nightlyRate: pricing.nightlyRate,
        stayTotalINR: pricing.stayTotalINR,
        securityDepositOverride: pricing.securityDepositApplied,
        moveInDate,
        studentPhone: cleanPhone,
        roommateNote,
      });
      if (result && result.bookingId) {
        setConfirmedBookingRef(result.bookingId.slice(-6));
      }
      setUnlockedContact(result?.ownerContact ?? getCuratedHostelOwnerContact(hostel));
      setOwnerEmailResult(result?.ownerEmailNotification ?? null);
      setBookingSuccess(true);
    } catch (err) {
      setBookingError(
        err instanceof Error ? err.message : 'Unable to complete booking right now.'
      );
    } finally {
      setBookingBusy(false);
    }
  };

  const handleReviewSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !activeRole) {
      onSignIn();
      return;
    }
    if (activeRole !== 'user') {
      if (onSwitchToUserLogin) {
        onSwitchToUserLogin();
      } else {
        setReviewError('Please sign out and sign in via User Login to post a student review.');
      }
      return;
    }
    if (reviewComment.trim().length < 5) {
      setReviewError('Please write at least 5 characters about your stay or visit.');
      return;
    }
    if (containsPotentialAadhaarNumber(reviewComment)) {
      setReviewError('For your safety under the Aadhaar Act, please remove any 12-digit Aadhaar number from your review.');
      return;
    }
    setReviewBusy(true);
    setReviewError('');
    try {
      await onSubmitReview({
        hostelId: hostel.id,
        rating: reviewRating,
        comment: reviewComment.trim(),
      });
      setReviewComment('');
      setReviewRating(5);
    } catch (err) {
      setReviewError(
        err instanceof Error ? err.message : 'Could not publish your review.'
      );
    } finally {
      setReviewBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] overflow-y-auto p-4 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="hostel-modal-title"
      onClick={onClose}
    >
      <div
        className="max-w-6xl mx-auto bg-white rounded-2xl border border-slate-200 overflow-hidden my-4"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Sticky modal header */}
        <div className="sticky top-0 z-10 bg-white border-b border-slate-200 px-6 py-4 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <p className="text-xs text-slate-500 truncate">
              {hostel.city}, {hostel.state} · {hostel.area} · {hostel.genderPolicy}
            </p>
            <h2
              id="hostel-modal-title"
              className="font-display text-xl sm:text-2xl font-bold text-slate-900 truncate"
            >
              {hostel.name}
            </h2>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              aria-label="Close hostel details"
              className="p-2 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors shrink-0"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 p-6 sm:p-8">
          {/* Left column: Gallery, Facilities, Details, Reviews */}
          <div className="lg:col-span-7 space-y-8">
            <div className="space-y-3">
              {safeVideoUrl && (
                <div className="flex items-center justify-between gap-3">
                  <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                    <button
                      type="button"
                      onClick={() => setMediaMode('photos')}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                        mediaMode === 'photos'
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Camera className="w-3.5 h-3.5" />
                      Photos ({hostel.gallery.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setMediaMode('video')}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                        mediaMode === 'video'
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Film className="w-3.5 h-3.5" />
                      Video Tour
                    </button>
                  </div>
                  <span className="text-xs text-slate-500">
                    Owner-uploaded property media
                  </span>
                </div>
              )}

              <div className="aspect-[16/10] w-full rounded-xl overflow-hidden bg-slate-100 border border-slate-200">
                {mediaMode === 'video' && safeVideoUrl ? (
                  <video
                    src={safeVideoUrl}
                    controls
                    playsInline
                    preload="metadata"
                    className="w-full h-full object-contain bg-slate-950"
                  />
                ) : (
                  <SafeImage
                    src={activeImage}
                    alt={hostel.name}
                    className="w-full h-full object-cover"
                    fallbackTitle={hostel.name}
                  />
                )}
              </div>

              <div
                className={`grid gap-2.5 ${
                  hostel.gallery.length > 4 ? 'grid-cols-3 sm:grid-cols-6' : 'grid-cols-4'
                }`}
              >
                {hostel.gallery.map((imgUrl, idx) => (
                  <button
                    key={`${hostel.id}-gal-${idx}`}
                    type="button"
                    onClick={() => {
                      setActiveImage(imgUrl);
                      setMediaMode('photos');
                    }}
                    className={`aspect-[4/3] rounded-lg overflow-hidden border-2 transition-colors ${
                      mediaMode === 'photos' && activeImage === imgUrl
                        ? 'border-blue-700'
                        : 'border-transparent hover:border-slate-300'
                    }`}
                  >
                    <SafeImage
                      src={imgUrl}
                      alt={`${hostel.name} view ${idx + 1}`}
                      className="w-full h-full object-cover"
                    />
                  </button>
                ))}
              </div>
            </div>

            {/* Key Facts */}
            <div className="space-y-3 pb-6 border-b border-slate-200">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-slate-700">
                <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900 tabular-nums">
                  <Star className="w-4 h-4 fill-amber-500 text-amber-500" />
                  {avgRating.toFixed(1)} ({totalCount} ratings)
                </span>
                <span className="text-slate-300" aria-hidden="true">
                  ·
                </span>
                <span className="inline-flex items-center gap-1.5 text-emerald-700 font-medium">
                  <ShieldCheck className="w-4 h-4" />
                  Verified Residence
                </span>
                <span className="text-slate-300" aria-hidden="true">
                  ·
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <MapPin className="w-4 h-4 text-slate-400" />
                  {hostel.distanceToCampusKm} km to {hostel.nearbyCampus}
                </span>
              </div>

              <p className="text-sm text-slate-600 leading-relaxed">{hostel.description}</p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 text-xs text-slate-600">
                <div className="flex items-start gap-2">
                  <MapPin className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                  <span>{hostel.address}</span>
                </div>
                <div className="flex items-start gap-2">
                  <Clock className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                  <span>{hostel.curfew}</span>
                </div>
                <div className="flex items-start gap-2">
                  <UserCheck className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                  <span>On-site Warden: {hostel.wardenName}</span>
                </div>
              </div>
            </div>

            {/* All Facilities */}
            <div className="pb-6 border-b border-slate-200">
              <h3 className="font-display text-lg font-semibold text-slate-900 mb-4">
                Included Facilities ({hostel.facilities.length})
              </h3>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-y-3 gap-x-4">
                {hostel.facilities.map((facility) => (
                  <div
                    key={facility}
                    className="flex items-center gap-2 text-sm text-slate-700"
                  >
                    <Check className="w-4 h-4 text-emerald-700 shrink-0" />
                    <span>{facility}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Student Reviews & Rating Submission */}
            <div className="space-y-6">
              <div>
                <h3 className="font-display text-lg font-semibold text-slate-900">
                  Student Ratings &amp; Reviews
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Feedback from verified students living at or visiting {hostel.name}.
                </p>
              </div>

              {/* Write Review Form */}
              {!allowReviews ? (
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 text-xs text-slate-600">
                  New student review submissions are temporarily paused by INZO administration.
                </div>
              ) : (
                <form
                  onSubmit={handleReviewSubmit}
                  className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-slate-800">
                      Share your experience
                    </label>
                    <div className="flex items-center gap-1" role="radiogroup" aria-label="Star rating">
                      {[1, 2, 3, 4, 5].map((star) => (
                        <button
                          key={star}
                          type="button"
                          onClick={() => setReviewRating(star)}
                          aria-label={`Rate ${star} out of 5`}
                          className="p-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700 rounded"
                        >
                          <Star
                            className={`w-4 h-4 ${
                              star <= reviewRating
                                ? 'fill-amber-500 text-amber-500'
                                : 'text-slate-300'
                            }`}
                          />
                        </button>
                      ))}
                    </div>
                  </div>
                  <textarea
                    value={reviewComment}
                    onChange={(e) => setReviewComment(e.target.value)}
                    maxLength={500}
                    rows={2}
                    placeholder="How were the rooms, Wi-Fi speed, food quality, and security?"
                    className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                  />
                  {reviewError && <p className="text-xs text-red-700">{reviewError}</p>}
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs text-slate-500">
                      {!user || !activeRole
                        ? 'User Login with Google to post a verified review'
                        : activeRole !== 'user'
                        ? 'Posting reviews requires a separate User Login'
                        : `Posting as ${myProfile?.displayName || user.displayName || 'Verified Student'}`}
                    </span>
                    <button
                      type="submit"
                      disabled={reviewBusy}
                      className="px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
                    >
                      {reviewBusy
                        ? 'Publishing...'
                        : !user || !activeRole
                        ? 'User Login to Review'
                        : activeRole !== 'user'
                        ? 'Switch to User Login'
                        : 'Post Review'}
                    </button>
                  </div>
                </form>
              )}

              {/* Combined Review Feed */}
              <div className="divide-y divide-slate-100">
                {hostelReviews.map((rev) => (
                  <div key={rev.id} className="py-4 first:pt-0">
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-sm">
                        <span className="font-semibold text-slate-900">{rev.authorName}</span>
                        {rev.authorCollege && (
                          <span className="text-slate-500"> · {rev.authorCollege}</span>
                        )}
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-900 tabular-nums">
                          <Star className="w-3.5 h-3.5 fill-amber-500 text-amber-500" />
                          {rev.rating.toFixed(1)}
                        </span>
                        {user?.uid === rev.userId && (
                          <button
                            type="button"
                            onClick={() => void onDeleteReview(rev.id)}
                            aria-label="Delete your review"
                            className="text-slate-400 hover:text-red-700 transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                    <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">{rev.comment}</p>
                    <p className="mt-1 text-xs text-emerald-700 font-medium">
                      Verified Student Account · Live Review
                    </p>
                  </div>
                ))}

                {hostel.baseReviews.map((rev) => (
                  <div key={rev.id} className="py-4">
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-sm">
                        <span className="font-semibold text-slate-900">{rev.authorName}</span>
                        <span className="text-slate-500"> · {rev.authorCollege}</span>
                      </div>
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-900 tabular-nums shrink-0">
                        <Star className="w-3.5 h-3.5 fill-amber-500 text-amber-500" />
                        {rev.rating.toFixed(1)}
                      </span>
                    </div>
                    <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">{rev.comment}</p>
                    <p className="mt-1 text-xs text-slate-500">
                      Verified Stay · {rev.dateLabel}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Right column: Contiguous Booking Module */}
          <div className="lg:col-span-5">
            <div className="sticky top-24 bg-slate-50 border border-slate-200 rounded-2xl p-4 sm:p-6 space-y-6">
              <div className="rounded-xl p-3 sm:p-4 border bg-gradient-to-br from-orange-50/80 via-white to-white border-orange-200/90 shadow-xs overflow-hidden">
                <p className="text-[10px] font-extrabold uppercase tracking-[0.06em] sm:tracking-[0.08em] text-emerald-700 mb-2.5 leading-snug break-words">
                  {isShortStay
                    ? 'Short Stay Selected · ₹0 Security Deposit'
                    : 'Monthly Stay Selected · Zero Brokerage'}
                </p>
                <div className="grid grid-cols-2 gap-2.5 sm:gap-3 items-end">
                  <div className="min-w-0">
                    <p
                      className={`text-[10px] font-bold uppercase tracking-[0.06em] sm:tracking-[0.08em] truncate ${
                        isShortStay ? 'text-blue-700' : 'text-slate-500'
                      }`}
                    >
                      Short stay
                    </p>
                    <p className="mt-0.5 flex flex-wrap items-baseline gap-x-0.5 leading-tight max-w-full">
                      <span
                        className={`font-display text-[1.05rem] sm:text-2xl lg:text-[1.4rem] xl:text-[1.65rem] font-extrabold tracking-tight tabular-nums max-w-full break-all sm:break-normal ${
                          isShortStay ? 'text-blue-700' : 'text-slate-900'
                        }`}
                      >
                        {formatINR(resolveRoomNightlyRateINR(activeRoom))}
                      </span>
                      <span className="text-[10px] sm:text-xs font-bold text-slate-600 whitespace-nowrap shrink-0">
                        /night
                      </span>
                    </p>
                  </div>

                  <div className="min-w-0 border-l border-slate-200 pl-2.5 sm:pl-3">
                    <p
                      className={`text-[10px] font-bold uppercase tracking-[0.06em] sm:tracking-[0.08em] truncate ${
                        !isShortStay ? 'text-blue-700' : 'text-slate-500'
                      }`}
                    >
                      Monthly stay
                    </p>
                    <p className="mt-0.5 flex flex-wrap items-baseline gap-x-0.5 leading-tight max-w-full">
                      <span
                        className={`font-display text-[1.05rem] sm:text-2xl lg:text-[1.4rem] xl:text-[1.65rem] font-extrabold tracking-tight tabular-nums max-w-full break-all sm:break-normal ${
                          !isShortStay ? 'text-blue-700' : 'text-slate-900'
                        }`}
                      >
                        {formatINR(activeRoom.monthlyRent)}
                      </span>
                      <span className="text-[10px] sm:text-xs font-bold text-slate-600 whitespace-nowrap shrink-0">
                        /mo
                      </span>
                    </p>
                  </div>
                </div>
              </div>

              {bookingSuccess ? (
                <div className="bg-white border border-emerald-200 rounded-xl p-5 space-y-4">
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2 text-emerald-700 font-semibold text-sm">
                      <ShieldCheck className="w-5 h-5" />
                      Booking Confirmed — Owner Contact &amp; Location Unlocked
                    </div>
                    <p className="text-sm text-slate-600 leading-relaxed">
                      Your <strong>{activeRoom.type}</strong> bed at{' '}
                      <strong>{hostel.name}</strong> starting <strong>{moveInDate}</strong>
                      {checkOutDate ? (
                        <>
                          {' '}to <strong>{checkOutDate}</strong>
                        </>
                      ) : null}{' '}
                      ({pricing.durationLabel}) is saved in My Bookings.
                    </p>
                  </div>

                  <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 text-xs space-y-2 text-emerald-950">
                    <div className="flex items-start gap-2">
                      <Mail className="w-4 h-4 shrink-0 mt-0.5 text-emerald-700" />
                      <div className="space-y-1 min-w-0">
                        <p className="font-semibold">
                          Notifications Sent · Hostel Owner &amp; Customer
                        </p>
                        <p className="text-[11px] opacity-90 leading-relaxed">
                          In-app booking alerts were delivered to both your Notifications inbox and the hostel owner&apos;s dashboard.
                          {ownerEmailResult?.sent
                            ? ` Complete details were emailed to ${ownerEmailResult.ownerEmail}${
                                ownerEmailResult.providerLabel
                                  ? ` via ${ownerEmailResult.providerLabel}`
                                  : ''
                              }.`
                            : ownerEmailResult?.ownerEmail
                            ? ` Owner email: ${ownerEmailResult.ownerEmail}.`
                            : ''}
                        </p>
                        {ownerEmailResult?.customerMessage && (
                          <p className="text-[11px] text-emerald-900 font-medium">
                            Customer Alert: {ownerEmailResult.customerMessage}
                          </p>
                        )}
                      </div>
                    </div>
                    {ownerEmailResult && !ownerEmailResult.sent && ownerEmailResult.mailtoUrl && (
                      <a
                        href={sanitizeMailtoUrlWithParams(ownerEmailResult.mailtoUrl)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors"
                      >
                        <Mail className="w-3.5 h-3.5" />
                        Email Hostel Owner Now
                      </a>
                    )}
                  </div>

                  <UnlockedHostelContactCard
                    contact={unlockedContact ?? getCuratedHostelOwnerContact(hostel)}
                    bookingRef={confirmedBookingRef || undefined}
                    studentPhoneShared={studentPhone.trim()}
                    compact
                  />

                  <BookedHostelLocationMap
                    location={resolveLocationFromHostel(hostel)}
                    roomType={activeRoom.type}
                    moveInDate={moveInDate}
                    compact
                  />

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {onViewMyBookings && (
                      <button
                        type="button"
                        onClick={onViewMyBookings}
                        className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors"
                      >
                        Open My Bookings
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={onClose}
                      className={`w-full py-2.5 px-4 text-sm font-medium rounded-lg transition-colors ${
                        onViewMyBookings
                          ? 'text-slate-700 bg-white border border-slate-200 hover:bg-slate-50'
                          : 'text-white bg-blue-700 hover:bg-blue-800 sm:col-span-2'
                      }`}
                    >
                      Done
                    </button>
                  </div>
                </div>
              ) : (
                <form onSubmit={handleConfirmBooking} className="space-y-5">
                  {/* Stay Mode Switch: Short Stay (Days) vs Monthly Stay */}
                  <div
                    role="group"
                    aria-label="Stay duration mode"
                    className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-xl border border-slate-200"
                  >
                    <button
                      type="button"
                      onClick={() => setStayType('short_stay')}
                      className={`py-2 px-3 rounded-lg text-xs font-semibold transition-all whitespace-nowrap ${
                        isShortStay
                          ? 'bg-blue-700 text-white shadow-sm'
                          : 'text-slate-700 hover:text-slate-900 hover:bg-white/70'
                      }`}
                    >
                      Short Stay (Days)
                    </button>
                    <button
                      type="button"
                      onClick={() => setStayType('monthly')}
                      className={`py-2 px-3 rounded-lg text-xs font-semibold transition-all whitespace-nowrap ${
                        !isShortStay
                          ? 'bg-blue-700 text-white shadow-sm'
                          : 'text-slate-700 hover:text-slate-900 hover:bg-white/70'
                      }`}
                    >
                      Monthly Stay
                    </button>
                  </div>

                  {/* Room Type Selector */}
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-2">
                      Select Room Occupancy
                    </label>
                    <div className="space-y-2">
                      {hostel.rooms.map((room) => {
                        const selected = room.type === selectedRoomType;
                        const roomNightly = resolveRoomNightlyRateINR(room);
                        return (
                          <button
                            key={room.type}
                            type="button"
                            onClick={() => setSelectedRoomType(room.type)}
                            className={`w-full text-left p-3.5 rounded-xl border transition-colors flex items-center justify-between gap-3 ${
                              selected
                                ? 'bg-white border-blue-700 ring-1 ring-blue-700'
                                : 'bg-white border-slate-200 hover:border-slate-300'
                            }`}
                          >
                            <div>
                              <p className="text-sm font-semibold text-slate-900">{room.type}</p>
                              <p className="text-xs text-slate-500 tabular-nums">
                                {room.sizeSqFt} sq ft · {room.availableBeds} beds available
                              </p>
                            </div>
                            <div className="text-right shrink-0 space-y-0.5">
                              <p
                                className={`font-display text-sm sm:text-base font-extrabold tabular-nums leading-tight ${
                                  selected && isShortStay
                                    ? 'text-blue-700'
                                    : isShortStay
                                    ? 'text-slate-900'
                                    : 'text-slate-700'
                                }`}
                              >
                                {formatINR(roomNightly)}
                                <span className="font-sans text-[11px] font-bold text-slate-500">
                                  /night
                                </span>
                              </p>
                              <p
                                className={`font-display text-sm sm:text-base font-extrabold tabular-nums leading-tight ${
                                  selected && !isShortStay
                                    ? 'text-blue-700'
                                    : !isShortStay
                                    ? 'text-slate-900'
                                    : 'text-slate-800'
                                }`}
                              >
                                {formatINR(room.monthlyRent)}
                                <span className="font-sans text-[11px] font-bold text-slate-500">
                                  /mo
                                </span>
                              </p>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Check-in date & duration */}
                  {isShortStay ? (
                    <div className="space-y-3">
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label
                            htmlFor="booking-movein"
                            className="block text-xs font-semibold text-slate-700 mb-1.5"
                          >
                            Check-in Date
                          </label>
                          <input
                            id="booking-movein"
                            type="date"
                            required
                            value={moveInDate}
                            onChange={(e) => setMoveInDate(e.target.value)}
                            className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                          />
                        </div>
                        <div>
                          <label
                            htmlFor="booking-custom-days"
                            className="block text-xs font-semibold text-slate-700 mb-1.5"
                          >
                            Custom Days ({MIN_SHORT_STAY_DAYS}–{MAX_SHORT_STAY_DAYS})
                          </label>
                          <input
                            id="booking-custom-days"
                            type="number"
                            min={MIN_SHORT_STAY_DAYS}
                            max={MAX_SHORT_STAY_DAYS}
                            value={durationDays}
                            onChange={(e) => setDurationDays(clampShortStayDays(Number(e.target.value)))}
                            className="w-full px-3 py-2 text-sm font-mono tabular-nums text-slate-900 bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                          />
                        </div>
                      </div>

                      <div>
                        <p className="text-xs font-semibold text-slate-700 mb-1.5">
                          Quick Stay Duration
                        </p>
                        <div className="grid grid-cols-3 gap-2">
                          {SHORT_STAY_DAY_OPTIONS.map((days) => {
                            const active = durationDays === days;
                            return (
                              <button
                                key={days}
                                type="button"
                                onClick={() => setDurationDays(days)}
                                className={`py-2 px-2 rounded-lg text-xs font-semibold border transition-colors tabular-nums ${
                                  active
                                    ? 'bg-blue-700 text-white border-blue-700 shadow-xs'
                                    : 'bg-white text-slate-700 border-slate-200 hover:border-blue-300 hover:text-blue-700'
                                }`}
                              >
                                {formatShortStayChipLabel(days)}
                              </button>
                            );
                          })}
                        </div>
                        {checkOutDate && (
                          <p className="mt-2 text-[11px] text-slate-600 tabular-nums">
                            Check-in <strong className="text-slate-900">{moveInDate}</strong> · Check-out{' '}
                            <strong className="text-slate-900">{checkOutDate}</strong> ({pricing.durationLabel})
                          </p>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label
                          htmlFor="booking-movein"
                          className="block text-xs font-semibold text-slate-700 mb-1.5"
                        >
                          Move-in Date
                        </label>
                        <input
                          id="booking-movein"
                          type="date"
                          required
                          value={moveInDate}
                          onChange={(e) => setMoveInDate(e.target.value)}
                          className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="booking-duration"
                          className="block text-xs font-semibold text-slate-700 mb-1.5"
                        >
                          Stay Duration
                        </label>
                        <select
                          id="booking-duration"
                          value={durationMonths}
                          onChange={(e) => setDurationMonths(Number(e.target.value))}
                          className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                        >
                          {MONTHLY_STAY_OPTIONS.map((months) => (
                            <option key={months} value={months}>
                              {formatMonthlyStayLabel(months)}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  )}

                  <div>
                    <label
                      htmlFor="booking-phone"
                      className="block text-xs font-semibold text-slate-700 mb-1.5"
                    >
                      Your Mobile Number (Shared with Hostel Owner) *
                    </label>
                    <input
                      id="booking-phone"
                      type="tel"
                      required
                      minLength={7}
                      maxLength={24}
                      value={studentPhone}
                      onChange={(e) => setStudentPhone(e.target.value)}
                      placeholder="+91 98765 43210"
                      className="w-full px-3 py-2 text-sm font-mono text-slate-900 bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="booking-note"
                      className="block text-xs font-semibold text-slate-700 mb-1.5"
                    >
                      Roommate / Floor Preference (Optional)
                    </label>
                    <input
                      id="booking-note"
                      type="text"
                      maxLength={240}
                      value={roommateNote}
                      onChange={(e) => setRoommateNote(e.target.value)}
                      placeholder="e.g., Quiet study floor, vegetarian roommate preferred"
                      className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                    />
                  </div>

                  {/* Cost Breakdown */}
                  <div className="pt-4 border-t border-slate-200 space-y-2 text-sm">
                    {isShortStay ? (
                      <>
                        <div className="flex items-center justify-between text-slate-600">
                          <span>
                            {formatINR(pricing.nightlyRate ?? 0)} × {pricing.durationDays ?? 1}{' '}
                            {(pricing.durationDays ?? 1) === 1 ? 'night' : 'nights'} ({activeRoom.type})
                          </span>
                          <span className="font-mono tabular-nums">
                            {formatINR(pricing.stayTotalINR)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between text-slate-600">
                          <span>Security deposit (short stay)</span>
                          <span className="font-mono text-emerald-700 font-medium">₹0</span>
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="flex items-center justify-between text-slate-600">
                          <span>First month rent ({activeRoom.type})</span>
                          <span className="font-mono tabular-nums">
                            {formatINR(activeRoom.monthlyRent)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between text-slate-600">
                          <span>Refundable security deposit</span>
                          <span className="font-mono tabular-nums">
                            {formatINR(hostel.securityDeposit)}
                          </span>
                        </div>
                      </>
                    )}
                    <div className="flex items-center justify-between text-slate-600">
                      <span>Brokerage &amp; platform fee</span>
                      <span className="font-mono text-emerald-700 font-medium">₹0</span>
                    </div>
                    <div className="pt-2.5 border-t border-slate-200 flex items-baseline justify-between font-bold text-slate-900">
                      <span>{isShortStay ? 'Total stay payable' : 'Total due at move-in'}</span>
                      <span
                        className={`font-display font-extrabold tracking-tight tabular-nums ${
                          isShortStay ? 'text-2xl text-blue-700' : 'text-lg text-slate-900'
                        }`}
                      >
                        {formatINR(dueAtMoveIn)}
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
                        I consent (under DPDP Act, 2023) to share my name, email, and mobile number
                        with this hostel owner for booking coordination, and acknowledge the{' '}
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

                  {bookingError && <p className="text-xs text-red-700">{bookingError}</p>}

                  {!allowNewBookings && (
                    <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                      New bed reservations are temporarily paused by INZO administration.
                    </p>
                  )}

                  {user && activeRole && activeRole !== 'user' ? (
                    <div className="space-y-2.5 bg-amber-50 border border-amber-200 rounded-xl p-3.5">
                      <p className="text-xs text-amber-900">
                        Signed in with{' '}
                        <strong>{activeRole === 'owner' ? 'Owner Login' : 'Admin Login'}</strong>.
                        Booking a hostel bed requires a separate <strong>User Login</strong>.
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
                      disabled={bookingBusy || !allowNewBookings}
                      className="w-full py-3.5 px-5 text-sm font-bold tracking-wide text-white bg-gradient-to-r from-blue-700 to-blue-800 hover:from-blue-800 hover:to-blue-900 shadow-lg shadow-blue-700/30 hover:shadow-xl hover:shadow-blue-800/35 hover:-translate-y-0.5 disabled:opacity-50 disabled:hover:translate-y-0 rounded-xl ring-1 ring-inset ring-white/20 transition-all cursor-pointer"
                    >
                      {!allowNewBookings
                        ? 'Bookings Temporarily Paused'
                        : bookingBusy
                        ? 'Confirming Reservation...'
                        : user && activeRole === 'user'
                        ? 'Confirm Hostel Booking'
                        : 'User Login to Book Bed'}
                    </button>
                  )}
                  <p className="text-[11px] text-slate-500 text-center">
                    Hostel owner mobile number, warden phone, and exact Google Map unlock right
                    after booking confirmation.
                  </p>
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
                          onOpenCompliance('grievance', hostel.id, `Report listing: ${hostel.name}`)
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
  );
}
