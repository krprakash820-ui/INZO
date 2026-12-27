import { useEffect, useMemo, useState } from 'react';
import {
  Building2,
  Calendar,
  Camera,
  Check,
  CheckCircle2,
  Copy,
  Film,
  GraduationCap,
  Loader2,
  Lock,
  Mail,
  Pause,
  Phone,
  Play,
  Plus,
  RefreshCw,
  ShieldCheck,
  Star,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import {
  ALL_FACILITIES,
  INDIA_REGIONS,
  formatINR,
} from '../data/hostels';
import {
  getDistrictsForState,
  getStateMeta,
} from '../data/indiaDistricts';
import {
  IndiaDistrictForStateSelect,
  IndiaStateSelect,
} from './IndiaCitySelect';
import { sanitizeMailtoHref, sanitizeTelHref } from '../lib/securityGuards';
import {
  clampNightlyRateINR,
  computeCheckOutDateIso,
  formatHostelDurationLabel,
  getHostelBookingDueAmount,
  isShortStayBooking,
  resolveRoomNightlyRateINR,
} from '../lib/hostelStayDuration';
import type {
  AppAuthUser,
  AppSettings,
  BillingCycle,
  GenderPolicy,
  HostelBooking,
  IndiaRegion,
  LoginRole,
  OwnerHostelRecord,
  OwnerPlanTier,
  OwnerSubscription,
  PaymentVerificationResult,
} from '../types/campus';
import { SafeImage } from './SafeImage';
import { SubscriptionPaymentModal } from './SubscriptionPaymentModal';
import {
  DEFAULT_ANNUAL_DISCOUNT_PERCENT,
  clampAnnualDiscountPercent,
  computePlanPricingBreakdown,
  formatOfferBadgeText,
  isPlanOfferActive,
  parsePlansConfigList,
} from '../lib/subscriptionPlans';

export interface OwnerPlanSpec {
  tier: OwnerPlanTier;
  label?: string;
  badge?: string;
  enabled?: boolean;
  audience: string;
  monthlyPrice: number;
  annualPrice: number;
  baseMonthlyPrice?: number;
  baseAnnualPrice?: number;
  offerActive?: boolean;
  offerLabel?: string;
  maxHostels: number;
  maxRentals: number;
  maxBedsLabel: string;
  highlights: string[];
  recommended?: boolean;
}

export const OWNER_PLANS: OwnerPlanSpec[] = [
  {
    tier: 'Starter',
    audience: 'For single hostel, home & room owners',
    monthlyPrice: 999,
    annualPrice: 9590,
    maxHostels: 1,
    maxRentals: 2,
    maxBedsLabel: 'Up to 30 hostel beds · 2 homes/rooms',
    highlights: [
      '1 verified hostel + up to 2 homes or private rooms',
      '0% commission on student & tenant bookings',
      'Direct verified booking & tenant contact unlock',
      'Included in All-India hostel & rental search',
    ],
  },
  {
    tier: 'Growth',
    audience: 'For multi-wing hostels & landlords',
    monthlyPrice: 2499,
    annualPrice: 23990,
    maxHostels: 3,
    maxRentals: 8,
    maxBedsLabel: 'Unlimited beds · 8 homes/rooms',
    recommended: true,
    highlights: [
      'Up to 3 hostels + 8 homes, 1 BHKs, or rooms',
      '0% commission on every monthly booking',
      'Priority placement in city & neighborhood search',
      'Instant tenant details & inline rent management',
    ],
  },
  {
    tier: 'Campus Chain',
    audience: 'For All-India operators & agencies',
    monthlyPrice: 5999,
    annualPrice: 57590,
    maxHostels: 50,
    maxRentals: 50,
    maxBedsLabel: 'Unlimited beds · 50 homes/rooms',
    highlights: [
      'Up to 50 hostels + 50 homes/rooms across India',
      '0% commission on every booking nationwide',
      'Featured regional placement across all cities',
      'Multi-city hostel & rental portfolio control',
    ],
  },
];

const ACTIVE_REGIONS = INDIA_REGIONS.filter(
  (r): r is Exclude<IndiaRegion, 'All India'> => r !== 'All India'
);

const DEFAULT_FACILITIES = [
  'High-Speed Wi-Fi',
  '3x Homely Meals',
  '24/7 Biometric Entry',
  'Power Backup',
  'CCTV Surveillance',
  'RO Drinking Water',
];

export interface OwnerRegistrationInput {
  planTier: OwnerPlanTier;
  billingCycle: BillingCycle;
  amountINR: number;
  ownerName: string;
  businessName: string;
  phone: string;
  gstOrRegNo: string;
  payment?: PaymentVerificationResult;
  hostel: {
    name: string;
    city: string;
    state: string;
    region: Exclude<IndiaRegion, 'All India'>;
    area: string;
    address: string;
    nearbyCampus: string;
    distanceToCampusKm: number;
    genderPolicy: GenderPolicy;
    triplePrice: number;
    twinPrice: number;
    singlePrice: number;
    shortStayTriplePrice?: number;
    shortStayTwinPrice?: number;
    shortStaySinglePrice?: number;
    securityDeposit: number;
    availableBeds: number;
    curfew: string;
    wardenName: string;
    wardenPhone: string;
    checkInInstructions: string;
    description: string;
    facilities: string[];
    photoUrls: string[];
    videoUrl: string;
  };
}

const ALLOWED_PHOTO_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const ALLOWED_VIDEO_TYPES = new Set(['video/mp4', 'video/webm', 'video/quicktime']);
const MAX_PHOTO_BYTES = 8 * 1024 * 1024;
const MAX_VIDEO_BYTES = 35 * 1024 * 1024;
const MAX_PHOTOS_COUNT = 6;

interface HostelOwnerModalProps {
  user: AppAuthUser | null;
  activeRole?: LoginRole | null;
  activeSubscription: OwnerSubscription | null;
  myHostels: OwnerHostelRecord[];
  ownerBookings: HostelBooking[];
  loadingOwnerBookings?: boolean;
  onRefreshOwnerBookings?: () => void;
  appSettings?: AppSettings;
  onClose: () => void;
  onSignIn: () => void;
  onSwitchToOwnerLogin?: () => void;
  onRegisterOwnerHostel: (
    input: OwnerRegistrationInput,
    reuseExistingSubscription: boolean
  ) => Promise<void>;
  onChangeSubscriptionPlan: (
    subscription: OwnerSubscription,
    planTier: OwnerPlanTier,
    billingCycle: BillingCycle,
    amountINR: number,
    payment?: PaymentVerificationResult
  ) => Promise<void>;
  onCancelSubscription: (subscription: OwnerSubscription) => Promise<void>;
  onToggleHostelActive: (hostel: OwnerHostelRecord) => Promise<void>;
  onDeleteOwnerHostel: (hostelId: string) => Promise<void>;
}

export function HostelOwnerModal({
  user,
  activeRole,
  activeSubscription,
  myHostels,
  ownerBookings,
  loadingOwnerBookings = false,
  onRefreshOwnerBookings,
  appSettings,
  onClose,
  onSignIn,
  onSwitchToOwnerLogin,
  onRegisterOwnerHostel,
  onChangeSubscriptionPlan,
  onCancelSubscription,
  onToggleHostelActive,
  onDeleteOwnerHostel,
}: HostelOwnerModalProps) {
  const canManageOwnerModal = Boolean(
    user && (activeRole === 'owner' || activeRole === 'admin')
  );
  const annualDiscountPct = appSettings
    ? clampAnnualDiscountPercent(appSettings.annualDiscountPercent)
    : DEFAULT_ANNUAL_DISCOUNT_PERCENT;

  const effectivePlans = useMemo<OwnerPlanSpec[]>(() => {
    if (!appSettings) return OWNER_PLANS;
    return parsePlansConfigList(appSettings).map((cfg) => {
      const monthlyBreak = computePlanPricingBreakdown({
        plan: cfg,
        billingCycle: 'Monthly',
        annualDiscountPercent: annualDiscountPct,
      });
      const annualBreak = computePlanPricingBreakdown({
        plan: cfg,
        billingCycle: 'Annual',
        annualDiscountPercent: annualDiscountPct,
      });
      const offerActive = isPlanOfferActive(cfg);
      return {
        tier: cfg.tier,
        label: cfg.label,
        badge: cfg.badge,
        enabled: cfg.enabled,
        audience: cfg.audience,
        monthlyPrice: monthlyBreak.finalINR,
        annualPrice: annualBreak.finalINR,
        baseMonthlyPrice: monthlyBreak.basePeriodINR,
        baseAnnualPrice: annualBreak.basePeriodINR,
        offerActive,
        offerLabel: offerActive ? formatOfferBadgeText(cfg) : '',
        maxHostels: cfg.maxHostels,
        maxRentals: cfg.maxRentals,
        maxBedsLabel: cfg.maxBedsLabel,
        highlights: cfg.highlights,
        recommended: cfg.recommended,
      };
    });
  }, [appSettings, annualDiscountPct]);

  const selectablePlans = useMemo(
    () => effectivePlans.filter((p) => p.enabled !== false),
    [effectivePlans]
  );

  const visibleManagePlans = useMemo(
    () =>
      effectivePlans.filter(
        (p) => p.enabled !== false || activeSubscription?.planTier === p.tier
      ),
    [effectivePlans, activeSubscription?.planTier]
  );

  const ownerSignupsPaused = appSettings?.allowOwnerRegistrations === false && !activeSubscription;

  const [modalTab, setModalTab] = useState<'register' | 'manage' | 'bookings'>(
    activeSubscription && myHostels.length > 0 ? 'manage' : 'register'
  );
  const [copiedBookingPhoneId, setCopiedBookingPhoneId] = useState<string | null>(null);
  const [billingCycle, setBillingCycle] = useState<BillingCycle>(
    activeSubscription?.billingCycle ?? 'Monthly'
  );
  const [selectedTier, setSelectedTier] = useState<OwnerPlanTier>(
    activeSubscription?.planTier ?? 'Growth'
  );

  // Owner private fields
  const [ownerName, setOwnerName] = useState(
    activeSubscription?.ownerName || user?.displayName || ''
  );
  const [businessName, setBusinessName] = useState(activeSubscription?.businessName || '');
  const [phone, setPhone] = useState(activeSubscription?.phone || '');
  const [gstOrRegNo, setGstOrRegNo] = useState(activeSubscription?.gstOrRegNo || '');

  // Hostel listing fields
  const [hostelName, setHostelName] = useState('');
  const [city, setCity] = useState('Bengaluru');
  const [stateName, setStateName] = useState('Karnataka');
  const [region, setRegion] = useState<Exclude<IndiaRegion, 'All India'>>('South');
  const [area, setArea] = useState('');
  const [address, setAddress] = useState('');
  const [nearbyCampus, setNearbyCampus] = useState('');
  const [distanceKm, setDistanceKm] = useState<number>(0.6);
  const [genderPolicy, setGenderPolicy] = useState<GenderPolicy>('Co-ed');
  const [triplePrice, setTriplePrice] = useState<number>(7500);
  const [twinPrice, setTwinPrice] = useState<number>(9800);
  const [singlePrice, setSinglePrice] = useState<number>(13800);
  const [shortStayTriplePrice, setShortStayTriplePrice] = useState<number>(310);
  const [shortStayTwinPrice, setShortStayTwinPrice] = useState<number>(410);
  const [shortStaySinglePrice, setShortStaySinglePrice] = useState<number>(580);
  const [securityDeposit, setSecurityDeposit] = useState<number>(9000);
  const [availableBeds, setAvailableBeds] = useState<number>(12);
  const [curfew, setCurfew] = useState('11:00 PM standard (Biometric gate)');
  const [wardenName, setWardenName] = useState('');
  const [wardenPhone, setWardenPhone] = useState('');
  const [checkInInstructions, setCheckInInstructions] = useState(
    'Bring College ID / Admission Letter and Aadhaar for biometric gate registration at reception.'
  );
  const [description, setDescription] = useState('');
  const [facilities, setFacilities] = useState<string[]>(DEFAULT_FACILITIES);
  const [photoUrls, setPhotoUrls] = useState<string[]>([]);
  const [videoUrl, setVideoUrl] = useState<string>('');
  const [uploadingPhotos, setUploadingPhotos] = useState(false);
  const [uploadingVideo, setUploadingVideo] = useState(false);
  const [mediaError, setMediaError] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);
  const [paymentCheckout, setPaymentCheckout] = useState<
    | null
    | {
        purpose: 'new_subscription';
        pendingInput: OwnerRegistrationInput;
      }
    | {
        purpose: 'plan_switch';
        subscription: OwnerSubscription;
        planTier: OwnerPlanTier;
        billingCycle: BillingCycle;
        amountINR: number;
      }
  >(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !paymentCheckout && !submitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [paymentCheckout, submitting, onClose]);

  const selectedPlanSpec = useMemo(
    () =>
      selectablePlans.find((p) => p.tier === selectedTier) ??
      selectablePlans[0] ??
      effectivePlans[1] ??
      effectivePlans[0],
    [selectablePlans, effectivePlans, selectedTier]
  );

  const activePlanSpec = useMemo(
    () =>
      activeSubscription
        ? effectivePlans.find((p) => p.tier === activeSubscription.planTier) ?? effectivePlans[0]
        : null,
    [activeSubscription, effectivePlans]
  );

  const currentPriceINR =
    billingCycle === 'Monthly' ? selectedPlanSpec.monthlyPrice : selectedPlanSpec.annualPrice;

  const isAtListingLimit =
    Boolean(activeSubscription && activePlanSpec) &&
    myHostels.length >= (activePlanSpec?.maxHostels ?? 1);

  const handleStateChange = (nextState: string) => {
    setStateName(nextState);
    const meta = getStateMeta(nextState);
    if (meta) {
      setRegion(meta.region);
    }
    const districts = getDistrictsForState(nextState);
    if (!districts.some((d) => d.toLowerCase() === city.toLowerCase())) {
      setCity('');
    }
  };

  const toggleFacility = (fac: string) => {
    setFacilities((prev) => {
      if (prev.includes(fac)) {
        return prev.length > 1 ? prev.filter((item) => item !== fac) : prev;
      }
      return [...prev, fac];
    });
  };

  const uploadMediaFile = async (
    file: File,
    expectedKind: 'photo' | 'video'
  ): Promise<string> => {
    if (!user) {
      throw new Error('Please sign in first to upload hostel photos or videos.');
    }
    const token = await user.getIdToken();
    const res = await fetch('/api/media/upload', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': file.type || 'application/octet-stream',
      },
      body: file,
    });

    const data = (await res.json().catch(() => ({}))) as {
      url?: string;
      kind?: string;
      error?: string;
    };

    if (!res.ok) {
      throw new Error(data.error || 'Upload failed. Please try a supported file.');
    }

    if (
      typeof data.url !== 'string' ||
      !data.url.startsWith('/uploads/hostel-media/') ||
      data.kind !== expectedKind
    ) {
      throw new Error('Unexpected media upload response.');
    }

    return data.url;
  };

  const handlePhotoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (fileList.length === 0) return;

    if (!user) {
      setMediaError('Sign in with Google to upload hostel photos.');
      return;
    }

    const remainingSlots = MAX_PHOTOS_COUNT - photoUrls.length;
    if (remainingSlots <= 0) {
      setMediaError(`You can upload up to ${MAX_PHOTOS_COUNT} photos per hostel.`);
      return;
    }

    const toUpload = fileList.slice(0, remainingSlots);
    setMediaError('');
    setUploadingPhotos(true);

    try {
      const uploaded: string[] = [];
      for (const file of toUpload) {
        if (!ALLOWED_PHOTO_TYPES.has(file.type)) {
          throw new Error(`"${file.name}" is not a supported image. Use JPG, PNG, or WebP.`);
        }
        if (file.size > MAX_PHOTO_BYTES) {
          throw new Error(`"${file.name}" exceeds the 8 MB photo size limit.`);
        }
        const url = await uploadMediaFile(file, 'photo');
        uploaded.push(url);
      }
      setPhotoUrls((prev) => [...prev, ...uploaded].slice(0, MAX_PHOTOS_COUNT));
    } catch (err) {
      setMediaError(err instanceof Error ? err.message : 'Unable to upload photos.');
    } finally {
      setUploadingPhotos(false);
    }
  };

  const handleVideoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (!user) {
      setMediaError('Sign in with Google to upload a walkthrough video.');
      return;
    }

    if (!ALLOWED_VIDEO_TYPES.has(file.type)) {
      setMediaError('Please select an MP4, WebM, or MOV video file.');
      return;
    }
    if (file.size > MAX_VIDEO_BYTES) {
      setMediaError('Walkthrough videos must be 35 MB or smaller.');
      return;
    }

    setMediaError('');
    setUploadingVideo(true);
    try {
      const url = await uploadMediaFile(file, 'video');
      setVideoUrl(url);
    } catch (err) {
      setMediaError(err instanceof Error ? err.message : 'Unable to upload video.');
    } finally {
      setUploadingVideo(false);
    }
  };

  const promotePhotoToCover = (index: number) => {
    if (index <= 0 || index >= photoUrls.length) return;
    setPhotoUrls((prev) => {
      const next = [...prev];
      const [chosen] = next.splice(index, 1);
      return [chosen, ...next];
    });
  };

  const removePhotoAt = (index: number) => {
    setPhotoUrls((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      onSignIn();
      return;
    }
    if (!canManageOwnerModal) {
      if (onSwitchToOwnerLogin) {
        onSwitchToOwnerLogin();
      } else {
        setErrorMsg(
          'Hostel registration requires a separate Owner Login. Please sign out from your User session and use Owner Login.'
        );
      }
      return;
    }

    if (isAtListingLimit && activeSubscription) {
      setErrorMsg(
        `Your ${activeSubscription.planTier} plan allows up to ${activePlanSpec?.maxHostels} hostel listing(s). Switch to Growth or Campus Chain in My Subscription to add more.`
      );
      return;
    }

    if (!activeSubscription) {
      if (ownerSignupsPaused) {
        setErrorMsg('New owner registrations are currently paused by the administrator.');
        return;
      }
      if (selectablePlans.length === 0) {
        setErrorMsg('All subscription plans are currently paused. Please check back soon.');
        return;
      }
      if (ownerName.trim().length < 2 || businessName.trim().length < 2) {
        setErrorMsg('Please enter your owner name and hostel / business name.');
        return;
      }
      if (phone.trim().length < 7) {
        setErrorMsg('Please provide a valid contact phone number.');
        return;
      }
    }

    if (
      hostelName.trim().length < 2 ||
      city.trim().length < 2 ||
      stateName.trim().length < 2 ||
      area.trim().length < 2 ||
      address.trim().length < 5 ||
      nearbyCampus.trim().length < 2 ||
      wardenName.trim().length < 2 ||
      description.trim().length < 10
    ) {
      setErrorMsg(
        'Please complete all hostel details (including address, warden name, and a description of at least 10 characters).'
      );
      return;
    }

    const registrationPayload: OwnerRegistrationInput = {
      planTier: activeSubscription ? activeSubscription.planTier : selectedPlanSpec.tier,
      billingCycle: activeSubscription ? activeSubscription.billingCycle : billingCycle,
      amountINR: activeSubscription ? activeSubscription.amountINR : currentPriceINR,
      ownerName: ownerName.trim() || user.displayName || 'Hostel Owner',
      businessName: businessName.trim() || hostelName.trim(),
      phone: phone.trim(),
      gstOrRegNo: gstOrRegNo.trim(),
      hostel: {
        name: hostelName.trim(),
        city: city.trim(),
        state: stateName.trim(),
        region,
        area: area.trim(),
        address: address.trim(),
        nearbyCampus: nearbyCampus.trim(),
        distanceToCampusKm: Math.min(30, Math.max(0.1, Number(distanceKm) || 0.5)),
        genderPolicy,
        triplePrice: Math.min(100000, Math.max(2000, Number(triplePrice) || 7500)),
        twinPrice: Math.min(120000, Math.max(2000, Number(twinPrice) || 9800)),
        singlePrice: Math.min(150000, Math.max(2000, Number(singlePrice) || 13800)),
        shortStayTriplePrice: clampNightlyRateINR(Number(shortStayTriplePrice), triplePrice),
        shortStayTwinPrice: clampNightlyRateINR(Number(shortStayTwinPrice), twinPrice),
        shortStaySinglePrice: clampNightlyRateINR(Number(shortStaySinglePrice), singlePrice),
        securityDeposit: Math.min(300000, Math.max(0, Number(securityDeposit) || 8000)),
        availableBeds: Math.min(500, Math.max(1, Number(availableBeds) || 10)),
        curfew: curfew.trim(),
        wardenName: wardenName.trim(),
        wardenPhone: wardenPhone.trim() || phone.trim() || activeSubscription?.phone || '',
        checkInInstructions: checkInInstructions.trim(),
        description: description.trim(),
        facilities,
        photoUrls,
        videoUrl,
      },
    };

    if (!activeSubscription) {
      setErrorMsg('');
      setSuccessMsg('');
      setPaymentCheckout({
        purpose: 'new_subscription',
        pendingInput: registrationPayload,
      });
      return;
    }

    setSubmitting(true);
    setErrorMsg('');
    setSuccessMsg('');

    try {
      await onRegisterOwnerHostel(registrationPayload, true);

      setHostelName('');
      setArea('');
      setAddress('');
      setNearbyCampus('');
      setWardenPhone('');
      setDescription('');
      setPhotoUrls([]);
      setVideoUrl('');
      setMediaError('');
      setSuccessMsg(
        'Your hostel is now live across INZO All-India search and side-by-side comparison.'
      );
      setModalTab('manage');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to register hostel right now.');
    } finally {
      setSubmitting(false);
    }
  };

  const handlePlanSwitch = (plan: OwnerPlanSpec) => {
    if (!activeSubscription) return;
    const price = billingCycle === 'Monthly' ? plan.monthlyPrice : plan.annualPrice;
    if (
      activeSubscription.planTier === plan.tier &&
      activeSubscription.billingCycle === billingCycle
    ) {
      return;
    }
    setErrorMsg('');
    setPaymentCheckout({
      purpose: 'plan_switch',
      subscription: activeSubscription,
      planTier: plan.tier,
      billingCycle,
      amountINR: price,
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] overflow-y-auto p-4 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="owner-modal-title"
      onClick={() => {
        if (!paymentCheckout && !submitting) onClose();
      }}
    >
      <div
        className="max-w-5xl mx-auto bg-white rounded-2xl border border-slate-200 overflow-hidden my-4"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Sticky Modal Header */}
        <div className="sticky top-0 z-10 bg-white border-b border-slate-200 px-6 py-4 flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-xs font-medium text-blue-700">
              All-India Hostel Partner Program · 0% Booking Commission
            </p>
            <h2
              id="owner-modal-title"
              className="font-display text-xl sm:text-2xl font-bold text-slate-900"
            >
              Hostel Owner Registration &amp; Subscription
            </h2>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setModalTab('register')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  modalTab === 'register'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {activeSubscription ? 'Add Hostel' : 'Plans & Register'}
              </button>
              <button
                type="button"
                onClick={() => setModalTab('manage')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  modalTab === 'manage'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                My Listings{myHostels.length > 0 ? ` (${myHostels.length})` : ''}
              </button>
              <button
                type="button"
                onClick={() => setModalTab('bookings')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  modalTab === 'bookings'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Student Bookings{ownerBookings.length > 0 ? ` (${ownerBookings.length})` : ''}
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close hostel owner modal"
              className="p-2 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors shrink-0"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="p-6 sm:p-8 space-y-8">
          {successMsg && (
            <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 text-sm px-4 py-3 rounded-xl flex items-center justify-between gap-3">
              <span className="inline-flex items-center gap-2 font-medium">
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                {successMsg}
              </span>
              <button
                type="button"
                onClick={() => setSuccessMsg('')}
                className="text-xs font-semibold underline shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}

          {user && !canManageOwnerModal && (
            <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="text-xs text-amber-900">
                <p className="font-semibold">Separate Owner Login Required</p>
                <p className="mt-0.5 text-amber-800">
                  You are currently in a User Login session. User, Owner, and Admin logins are kept
                  strictly separate and cannot be merged.
                </p>
              </div>
              {onSwitchToOwnerLogin && (
                <button
                  type="button"
                  onClick={onSwitchToOwnerLogin}
                  className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0 self-start sm:self-auto"
                >
                  Sign Out &amp; Open Owner Login
                </button>
              )}
            </div>
          )}

          {errorMsg && (
            <div className="bg-red-50 border border-red-200 text-red-800 text-sm px-4 py-3 rounded-xl">
              {errorMsg}
            </div>
          )}

          {modalTab === 'register' ? (
            <form onSubmit={handleSubmit} className="space-y-8">
              {/* Step 1: Subscription Plan Selection (shown if no active subscription yet) */}
              {!activeSubscription ? (
                <section className="space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <h3 className="font-display text-lg font-semibold text-slate-900">
                        01. Choose Your Subscription Plan
                      </h3>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Flat subscription pricing with zero commission on student bed bookings.
                      </p>
                    </div>

                    <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start sm:self-auto">
                      <button
                        type="button"
                        onClick={() => setBillingCycle('Monthly')}
                        className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                          billingCycle === 'Monthly'
                            ? 'bg-white text-slate-900 shadow-sm'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Monthly
                      </button>
                      <button
                        type="button"
                        onClick={() => setBillingCycle('Annual')}
                        className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                          billingCycle === 'Annual'
                            ? 'bg-white text-slate-900 shadow-sm'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {annualDiscountPct > 0 ? `Annual · Save ${annualDiscountPct}%` : 'Annual'}
                      </button>
                    </div>
                  </div>

                  {appSettings?.offersBannerText && (
                    <div className="rounded-xl bg-orange-50 border border-orange-200 px-4 py-2.5 text-xs font-semibold text-blue-900">
                      {appSettings.offersBannerText}
                    </div>
                  )}

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    {selectablePlans.map((plan) => {
                      const selected = selectedPlanSpec.tier === plan.tier;
                      const price =
                        billingCycle === 'Monthly' ? plan.monthlyPrice : plan.annualPrice;
                      const basePrice =
                        billingCycle === 'Monthly'
                          ? plan.baseMonthlyPrice ?? plan.monthlyPrice
                          : plan.baseAnnualPrice ?? plan.annualPrice;
                      const displayLabel = plan.label || plan.tier;
                      return (
                        <button
                          key={plan.tier}
                          type="button"
                          onClick={() => setSelectedTier(plan.tier)}
                          className={`text-left p-5 rounded-xl border transition-colors flex flex-col justify-between ${
                            selected
                              ? 'bg-blue-50/40 border-blue-700 ring-1 ring-blue-700'
                              : 'bg-white border-slate-200 hover:border-slate-300'
                          }`}
                        >
                          <div>
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-xs font-medium text-slate-500">
                                {plan.audience}
                              </span>
                              {(plan.badge || plan.recommended) && (
                                <span className="text-xs font-semibold text-blue-700">
                                  {plan.badge || 'Recommended'}
                                </span>
                              )}
                            </div>

                            <div className="mt-1 flex flex-wrap items-center gap-2">
                              <h4 className="font-display text-lg font-bold text-slate-900">
                                {displayLabel}
                              </h4>
                              {plan.offerActive && plan.offerLabel && (
                                <span className="px-1.5 py-0.5 text-[10px] font-bold bg-orange-100 text-blue-800 rounded">
                                  {plan.offerLabel}
                                </span>
                              )}
                            </div>

                            <div className="mt-2 flex items-baseline flex-wrap gap-2">
                              <p className="font-mono text-2xl font-bold text-slate-900 tabular-nums">
                                {formatINR(price)}
                                <span className="font-sans text-xs font-normal text-slate-500">
                                  {billingCycle === 'Monthly' ? ' / month' : ' / year'}
                                </span>
                              </p>
                              {basePrice > price && (
                                <span className="font-mono text-xs text-slate-400 line-through tabular-nums">
                                  {formatINR(basePrice)}
                                </span>
                              )}
                            </div>

                            <ul className="mt-4 pt-4 border-t border-slate-100 space-y-2 text-xs text-slate-700">
                              {plan.highlights.map((item) => (
                                <li key={item} className="flex items-start gap-2">
                                  <Check className="w-3.5 h-3.5 text-emerald-700 shrink-0 mt-0.5" />
                                  <span>{item}</span>
                                </li>
                              ))}
                            </ul>
                          </div>

                          <div className="mt-4 pt-3 border-t border-slate-100 text-xs font-semibold text-blue-700">
                            {selected ? 'Selected Plan' : `Select ${displayLabel}`}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </section>
              ) : (
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold text-emerald-700">
                      Active Subscription: {activeSubscription.planTier} ({activeSubscription.billingCycle})
                    </p>
                    <p className="text-xs text-slate-600 mt-0.5 tabular-nums">
                      Using {myHostels.length} of {activePlanSpec?.maxHostels ?? 1} hostel slot(s) ·
                      Renews {activeSubscription.renewalDate}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setModalTab('manage')}
                    className="text-xs font-semibold text-blue-700 hover:underline"
                  >
                    Manage Subscription
                  </button>
                </div>
              )}

              {/* Step 2: Owner Account Info (private PII — only shown on first subscription) */}
              {!activeSubscription && (
                <section className="space-y-4 pt-6 border-t border-slate-200">
                  <div>
                    <div className="flex items-center gap-2">
                      <Lock className="w-4 h-4 text-emerald-700" />
                      <h3 className="font-display text-lg font-semibold text-slate-900">
                        02. Owner Verification &amp; Billing Details
                      </h3>
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Kept hidden from public search — your mobile number unlocks exclusively for
                      verified students after they confirm a bed booking.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label htmlFor="own-name" className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Owner Full Name *
                      </label>
                      <input
                        id="own-name"
                        type="text"
                        required
                        minLength={2}
                        maxLength={80}
                        value={ownerName}
                        onChange={(e) => setOwnerName(e.target.value)}
                        placeholder="e.g., Suresh Agarwal"
                        className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                      />
                    </div>

                    <div>
                      <label htmlFor="own-biz" className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Hostel Group / Business Name *
                      </label>
                      <input
                        id="own-biz"
                        type="text"
                        required
                        minLength={2}
                        maxLength={120}
                        value={businessName}
                        onChange={(e) => setBusinessName(e.target.value)}
                        placeholder="e.g., Vidya Student Residences Pvt Ltd"
                        className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                      />
                    </div>

                    <div>
                      <label htmlFor="own-phone" className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Owner Mobile Number *
                      </label>
                      <input
                        id="own-phone"
                        type="tel"
                        required
                        minLength={7}
                        maxLength={24}
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="+91 98765 43210"
                        className="w-full px-3.5 py-2.5 text-sm font-mono text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                      />
                    </div>

                    <div>
                      <label htmlFor="own-gst" className="block text-xs font-semibold text-slate-700 mb-1.5">
                        GSTIN / Trade License (Optional)
                      </label>
                      <input
                        id="own-gst"
                        type="text"
                        maxLength={40}
                        value={gstOrRegNo}
                        onChange={(e) => setGstOrRegNo(e.target.value)}
                        placeholder="e.g., 29ABCDE1234F1Z5"
                        className="w-full px-3.5 py-2.5 text-sm font-mono text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                      />
                    </div>
                  </div>
                </section>
              )}

              {/* Step 3: Property Listing Details */}
              <section className="space-y-4 pt-6 border-t border-slate-200">
                <div>
                  <h3 className="font-display text-lg font-semibold text-slate-900">
                    {activeSubscription ? 'Publish a New Hostel' : '03. Hostel Property & Facilities'}
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Published immediately to INZO All-India search, filters, and side-by-side comparison.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  <div className="sm:col-span-2 lg:col-span-1">
                    <label htmlFor="h-name" className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Hostel Name *
                    </label>
                    <input
                      id="h-name"
                      type="text"
                      required
                      minLength={2}
                      maxLength={120}
                      value={hostelName}
                      onChange={(e) => setHostelName(e.target.value)}
                      placeholder="e.g., Sunrise Scholars Hostel"
                      className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                    />
                  </div>

                  <div>
                    <label htmlFor="h-state" className="block text-xs font-semibold text-slate-700 mb-1.5">
                      1. State / UT *
                    </label>
                    <IndiaStateSelect
                      id="h-state"
                      ariaLabel="Hostel State or Union Territory"
                      value={stateName}
                      includeAllOption={false}
                      onChange={handleStateChange}
                      className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                    />
                  </div>

                  <div>
                    <label htmlFor="h-city" className="block text-xs font-semibold text-slate-700 mb-1.5">
                      2. District / City *
                    </label>
                    <IndiaDistrictForStateSelect
                      id="h-city"
                      ariaLabel="Hostel District or City"
                      selectedState={stateName}
                      value={city}
                      includeAllOption={false}
                      required
                      onChange={setCity}
                      className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                    />
                  </div>

                  <div>
                    <label htmlFor="h-region" className="block text-xs font-semibold text-slate-700 mb-1.5">
                      India Region *
                    </label>
                    <select
                      id="h-region"
                      value={region}
                      onChange={(e) =>
                        setRegion(e.target.value as Exclude<IndiaRegion, 'All India'>)
                      }
                      className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                    >
                      {ACTIVE_REGIONS.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="h-area" className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Locality / Area *
                    </label>
                    <input
                      id="h-area"
                      type="text"
                      required
                      minLength={2}
                      maxLength={80}
                      value={area}
                      onChange={(e) => setArea(e.target.value)}
                      placeholder="e.g., Kunhadi, Koramangala"
                      className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                    />
                  </div>

                  <div>
                    <label htmlFor="h-policy" className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Resident Policy *
                    </label>
                    <select
                      id="h-policy"
                      value={genderPolicy}
                      onChange={(e) => setGenderPolicy(e.target.value as GenderPolicy)}
                      className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                    >
                      <option value="Co-ed">Co-ed (Separate Wings)</option>
                      <option value="Girls Only">Girls Only</option>
                      <option value="Boys Only">Boys Only</option>
                    </select>
                  </div>

                  <div className="sm:col-span-2">
                    <label htmlFor="h-address" className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Full Street Address *
                    </label>
                    <input
                      id="h-address"
                      type="text"
                      required
                      minLength={5}
                      maxLength={200}
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      placeholder="Plot number, road, landmark, city"
                      className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                    />
                  </div>

                  <div>
                    <label htmlFor="h-warden" className="block text-xs font-semibold text-slate-700 mb-1.5">
                      On-site Warden Name *
                    </label>
                    <input
                      id="h-warden"
                      type="text"
                      required
                      minLength={2}
                      maxLength={80}
                      value={wardenName}
                      onChange={(e) => setWardenName(e.target.value)}
                      placeholder="e.g., Ramesh Sharma"
                      className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                    />
                  </div>

                  <div>
                    <label htmlFor="h-campus" className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Nearest College / Coaching *
                    </label>
                    <input
                      id="h-campus"
                      type="text"
                      required
                      minLength={2}
                      maxLength={120}
                      value={nearbyCampus}
                      onChange={(e) => setNearbyCampus(e.target.value)}
                      placeholder="e.g., IIT Gate / Allen Campus"
                      className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                    />
                  </div>

                  <div>
                    <label htmlFor="h-dist" className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Distance to Campus (km)
                    </label>
                    <input
                      id="h-dist"
                      type="number"
                      step="0.1"
                      min={0.1}
                      max={30}
                      value={distanceKm}
                      onChange={(e) => setDistanceKm(Number(e.target.value))}
                      className="w-full px-3.5 py-2.5 text-sm font-mono tabular-nums text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                    />
                  </div>

                  <div>
                    <label htmlFor="h-curfew" className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Curfew &amp; Access Policy *
                    </label>
                    <input
                      id="h-curfew"
                      type="text"
                      required
                      minLength={2}
                      maxLength={100}
                      value={curfew}
                      onChange={(e) => setCurfew(e.target.value)}
                      className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                    />
                  </div>

                  <div>
                    <label htmlFor="h-warden-phone" className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Warden / Desk Mobile (Unlocked After Booking)
                    </label>
                    <input
                      id="h-warden-phone"
                      type="tel"
                      maxLength={24}
                      value={wardenPhone}
                      onChange={(e) => setWardenPhone(e.target.value)}
                      placeholder="+91 98765 43210 (defaults to owner mobile)"
                      className="w-full px-3.5 py-2.5 text-sm font-mono text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label htmlFor="h-checkin" className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Post-Booking Move-In Instructions
                    </label>
                    <input
                      id="h-checkin"
                      type="text"
                      maxLength={400}
                      value={checkInInstructions}
                      onChange={(e) => setCheckInInstructions(e.target.value)}
                      placeholder="Documents required at check-in, gate timings, reception landmark..."
                      className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                    />
                  </div>
                </div>

                {/* Room Pricing & Beds */}
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 pt-2">
                  <div>
                    <label htmlFor="h-triple" className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Triple / mo (₹)
                    </label>
                    <input
                      id="h-triple"
                      type="number"
                      min={2000}
                      max={100000}
                      step={100}
                      value={triplePrice}
                      onChange={(e) => setTriplePrice(Number(e.target.value))}
                      className="w-full px-3 py-2 text-sm font-mono tabular-nums text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                    />
                  </div>
                  <div>
                    <label htmlFor="h-twin" className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Twin / mo (₹)
                    </label>
                    <input
                      id="h-twin"
                      type="number"
                      min={2000}
                      max={120000}
                      step={100}
                      value={twinPrice}
                      onChange={(e) => setTwinPrice(Number(e.target.value))}
                      className="w-full px-3 py-2 text-sm font-mono tabular-nums text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                    />
                  </div>
                  <div>
                    <label htmlFor="h-single" className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Single / mo (₹)
                    </label>
                    <input
                      id="h-single"
                      type="number"
                      min={2000}
                      max={150000}
                      step={100}
                      value={singlePrice}
                      onChange={(e) => setSinglePrice(Number(e.target.value))}
                      className="w-full px-3 py-2 text-sm font-mono tabular-nums text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                    />
                  </div>
                  <div>
                    <label htmlFor="h-deposit" className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Deposit (₹)
                    </label>
                    <input
                      id="h-deposit"
                      type="number"
                      min={0}
                      max={300000}
                      step={500}
                      value={securityDeposit}
                      onChange={(e) => setSecurityDeposit(Number(e.target.value))}
                      className="w-full px-3 py-2 text-sm font-mono tabular-nums text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                    />
                  </div>
                  <div className="col-span-2 sm:col-span-1">
                    <label htmlFor="h-beds" className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Open Beds
                    </label>
                    <input
                      id="h-beds"
                      type="number"
                      min={1}
                      max={500}
                      value={availableBeds}
                      onChange={(e) => setAvailableBeds(Number(e.target.value))}
                      className="w-full px-3 py-2 text-sm font-mono tabular-nums text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                    />
                  </div>
                </div>

                {/* Short Stay Per-Night Rates */}
                <div className="rounded-xl border border-orange-200/80 bg-orange-50/40 p-4 space-y-2.5">
                  <div>
                    <p className="text-xs font-extrabold uppercase tracking-[0.06em] text-blue-700">
                      Short Stay Rates (Per Night / 1-Day Stay)
                    </p>
                    <p className="text-[11px] text-slate-600">
                      Set your custom nightly rate for 1–29 day stays (₹100–₹50,000/night). Security deposit is ₹0.
                    </p>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label htmlFor="h-short-triple" className="block text-xs font-semibold text-slate-700 mb-1">
                        Triple / night (₹)
                      </label>
                      <input
                        id="h-short-triple"
                        type="number"
                        min={100}
                        max={50000}
                        step={10}
                        value={shortStayTriplePrice}
                        onChange={(e) => setShortStayTriplePrice(Number(e.target.value))}
                        className="w-full px-3 py-2 text-sm font-mono font-bold tabular-nums text-slate-900 bg-white border border-orange-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-700"
                      />
                    </div>
                    <div>
                      <label htmlFor="h-short-twin" className="block text-xs font-semibold text-slate-700 mb-1">
                        Twin / night (₹)
                      </label>
                      <input
                        id="h-short-twin"
                        type="number"
                        min={100}
                        max={50000}
                        step={10}
                        value={shortStayTwinPrice}
                        onChange={(e) => setShortStayTwinPrice(Number(e.target.value))}
                        className="w-full px-3 py-2 text-sm font-mono font-bold tabular-nums text-slate-900 bg-white border border-orange-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-700"
                      />
                    </div>
                    <div>
                      <label htmlFor="h-short-single" className="block text-xs font-semibold text-slate-700 mb-1">
                        Single / night (₹)
                      </label>
                      <input
                        id="h-short-single"
                        type="number"
                        min={100}
                        max={50000}
                        step={10}
                        value={shortStaySinglePrice}
                        onChange={(e) => setShortStaySinglePrice(Number(e.target.value))}
                        className="w-full px-3 py-2 text-sm font-mono font-bold tabular-nums text-slate-900 bg-white border border-orange-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-700"
                      />
                    </div>
                  </div>
                </div>

                {/* Facilities */}
                <div>
                  <span className="block text-xs font-semibold text-slate-700 mb-2">
                    Included Facilities ({facilities.length} selected)
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {ALL_FACILITIES.map((fac) => {
                      const active = facilities.includes(fac);
                      return (
                        <button
                          key={fac}
                          type="button"
                          onClick={() => toggleFacility(fac)}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                            active
                              ? 'bg-blue-700 text-white border-blue-700'
                              : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          {active && <Check className="w-3.5 h-3.5" />}
                          {fac}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Hostel Photos & Walkthrough Video Uploader */}
                <div className="pt-2 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="block text-xs font-semibold text-slate-700">
                        Hostel Photos &amp; Walkthrough Video
                      </span>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Upload real room, dining, and exterior photos (up to 6 · 8 MB each) and an
                        optional walkthrough video (MP4/WebM/MOV · up to 35 MB).
                      </p>
                    </div>
                    {!user ? (
                      <button
                        type="button"
                        onClick={onSignIn}
                        className="text-xs font-semibold text-blue-700 hover:underline shrink-0"
                      >
                        Owner Login to upload media
                      </button>
                    ) : !canManageOwnerModal && onSwitchToOwnerLogin ? (
                      <button
                        type="button"
                        onClick={onSwitchToOwnerLogin}
                        className="text-xs font-semibold text-blue-700 hover:underline shrink-0"
                      >
                        Switch to Owner Login
                      </button>
                    ) : null}
                  </div>

                  {mediaError && (
                    <div className="bg-red-50 border border-red-200 text-red-800 text-xs px-3.5 py-2.5 rounded-xl">
                      {mediaError}
                    </div>
                  )}

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {/* Photos Dropzone & Preview Grid */}
                    <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                          <Camera className="w-4 h-4 text-blue-700" />
                          Photos ({photoUrls.length}/{MAX_PHOTOS_COUNT})
                        </span>

                        <label
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                            uploadingPhotos || photoUrls.length >= MAX_PHOTOS_COUNT
                              ? 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed'
                              : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-100 cursor-pointer'
                          }`}
                        >
                          {uploadingPhotos ? (
                            <>
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              Uploading...
                            </>
                          ) : (
                            <>
                              <Upload className="w-3.5 h-3.5" />
                              Add Photos
                            </>
                          )}
                          <input
                            type="file"
                            accept="image/jpeg,image/png,image/webp"
                            multiple
                            disabled={uploadingPhotos || photoUrls.length >= MAX_PHOTOS_COUNT}
                            onChange={(e) => void handlePhotoSelect(e)}
                            className="sr-only"
                          />
                        </label>
                      </div>

                      {photoUrls.length === 0 ? (
                        <div className="border border-dashed border-slate-300 rounded-lg p-5 text-center bg-white">
                          <p className="text-xs font-medium text-slate-700">
                            No hostel photos uploaded yet
                          </p>
                          <p className="text-[11px] text-slate-500 mt-1">
                            JPG, PNG, or WebP · First photo appears as your main listing cover.
                          </p>
                        </div>
                      ) : (
                        <div className="grid grid-cols-3 gap-2">
                          {photoUrls.map((url, idx) => (
                            <div
                              key={url}
                              className="relative aspect-[4/3] rounded-lg overflow-hidden border border-slate-200 bg-white group"
                            >
                              <SafeImage
                                src={url}
                                alt={`Uploaded hostel view ${idx + 1}`}
                                compact
                                className="w-full h-full object-cover"
                              />
                              <div className="absolute inset-x-1 top-1 flex items-center justify-between gap-1">
                                {idx === 0 ? (
                                  <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-semibold bg-slate-900/85 text-white rounded">
                                    <Star className="w-2.5 h-2.5 fill-amber-400 text-amber-400" />
                                    Cover
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => promotePhotoToCover(idx)}
                                    className="px-1.5 py-0.5 text-[10px] font-semibold bg-white/95 text-slate-800 hover:text-blue-700 rounded border border-slate-200"
                                  >
                                    Set Cover
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => removePhotoAt(idx)}
                                  aria-label={`Remove photo ${idx + 1}`}
                                  className="p-1 rounded bg-white/95 text-slate-700 hover:text-red-700 border border-slate-200"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Walkthrough Video Uploader & Preview */}
                    <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                          <Film className="w-4 h-4 text-blue-700" />
                          Walkthrough Video {videoUrl ? '(1/1)' : '(Optional)'}
                        </span>

                        <div className="flex items-center gap-2 shrink-0">
                          {videoUrl && (
                            <button
                              type="button"
                              onClick={() => setVideoUrl('')}
                              className="text-xs font-medium text-red-700 hover:underline"
                            >
                              Remove
                            </button>
                          )}
                          <label
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                              uploadingVideo
                                ? 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed'
                                : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-100 cursor-pointer'
                            }`}
                          >
                            {uploadingVideo ? (
                              <>
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                Uploading...
                              </>
                            ) : (
                              <>
                                <Upload className="w-3.5 h-3.5" />
                                {videoUrl ? 'Replace Video' : 'Add Video'}
                              </>
                            )}
                            <input
                              type="file"
                              accept="video/mp4,video/webm,video/quicktime"
                              disabled={uploadingVideo}
                              onChange={(e) => void handleVideoSelect(e)}
                              className="sr-only"
                            />
                          </label>
                        </div>
                      </div>

                      {videoUrl ? (
                        <div className="rounded-lg overflow-hidden border border-slate-200 bg-slate-950">
                          <video
                            src={videoUrl}
                            controls
                            playsInline
                            preload="metadata"
                            className="w-full max-h-48 object-contain"
                          />
                        </div>
                      ) : (
                        <div className="border border-dashed border-slate-300 rounded-lg p-5 text-center bg-white">
                          <p className="text-xs font-medium text-slate-700">
                            Show students a quick 30–60 sec room &amp; hallway tour
                          </p>
                          <p className="text-[11px] text-slate-500 mt-1">
                            MP4, WebM, or MOV up to 35 MB · Plays directly on your hostel page.
                          </p>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                <div>
                  <label htmlFor="h-desc" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Hostel Description *
                  </label>
                  <textarea
                    id="h-desc"
                    required
                    minLength={10}
                    maxLength={500}
                    rows={3}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Describe room ventilation, meal menu, study atmosphere, transport access, and safety features..."
                    className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                  />
                </div>
              </section>

              {/* Footer Checkout Bar */}
              <div className="pt-6 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  {activeSubscription ? (
                    <p className="text-sm font-medium text-slate-700">
                      Included in your active{' '}
                      <strong className="text-slate-900">{activeSubscription.planTier}</strong>{' '}
                      subscription
                    </p>
                  ) : (
                    <>
                      <p className="text-xs text-slate-500">
                        {selectedPlanSpec.tier} Plan · {billingCycle} Subscription · Cancel anytime
                      </p>
                      <p className="font-mono text-xl font-bold text-slate-900 tabular-nums">
                        {formatINR(currentPriceINR)}
                        <span className="font-sans text-xs font-normal text-slate-500">
                          {billingCycle === 'Monthly' ? ' / month' : ' / year'}
                        </span>
                      </p>
                    </>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={
                    submitting ||
                    isAtListingLimit ||
                    uploadingPhotos ||
                    uploadingVideo ||
                    ownerSignupsPaused
                  }
                  className="inline-flex items-center justify-center gap-2 px-6 py-3 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-xl transition-colors whitespace-nowrap shrink-0"
                >
                  <Building2 className="w-4 h-4" />
                  {ownerSignupsPaused
                    ? 'Registrations Paused by Admin'
                    : submitting
                    ? 'Publishing Hostel...'
                    : uploadingPhotos || uploadingVideo
                    ? 'Waiting for Media Upload...'
                    : !user
                    ? 'Owner Login to Subscribe & Publish'
                    : !canManageOwnerModal
                    ? 'Switch to Owner Login & Publish'
                    : activeSubscription
                    ? 'Publish Hostel Listing'
                    : `Proceed to Pay ${formatINR(currentPriceINR)} & Publish`}
                </button>
              </div>
            </form>
          ) : modalTab === 'manage' ? (
            /* Tab 2: Manage Subscription & Listed Hostels */
            <div className="space-y-8">
              {!user ? (
                <div className="py-10 text-center space-y-3">
                  <ShieldCheck className="w-8 h-8 text-blue-700 mx-auto" />
                  <h3 className="font-display text-lg font-semibold text-slate-900">
                    Owner Login required to manage your subscription
                  </h3>
                  <p className="text-sm text-slate-600 max-w-md mx-auto">
                    View your active plan, upgrade tiers, or pause and update your listed hostels.
                  </p>
                  <button
                    type="button"
                    onClick={onSignIn}
                    className="mt-2 px-5 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-xl transition-colors"
                  >
                    Owner Login with Google
                  </button>
                </div>
              ) : !canManageOwnerModal ? (
                <div className="py-10 text-center space-y-3">
                  <ShieldCheck className="w-8 h-8 text-amber-700 mx-auto" />
                  <h3 className="font-display text-lg font-semibold text-slate-900">
                    Separate Owner Login Required
                  </h3>
                  <p className="text-sm text-slate-600 max-w-md mx-auto">
                    You are signed in as a User. Sign out and sign in with Owner Login to manage
                    hostel subscriptions and listings.
                  </p>
                  {onSwitchToOwnerLogin && (
                    <button
                      type="button"
                      onClick={onSwitchToOwnerLogin}
                      className="mt-2 px-5 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-xl transition-colors"
                    >
                      Sign Out &amp; Open Owner Login
                    </button>
                  )}
                </div>
              ) : (
                <>
                  {/* Subscription Status Card */}
                  <section className="bg-slate-50 border border-slate-200 rounded-2xl p-6 space-y-5">
                    {activeSubscription ? (
                      <>
                        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                          <div>
                            <p className="text-xs font-semibold text-emerald-700">
                              Active Owner Subscription · 0% Commission
                            </p>
                            <h3 className="mt-1 font-display text-xl font-bold text-slate-900">
                              {activeSubscription.businessName} — {activeSubscription.planTier} Plan
                            </h3>
                            <p className="mt-1 text-xs text-slate-600 tabular-nums">
                              {formatINR(activeSubscription.amountINR)} /{' '}
                              {activeSubscription.billingCycle === 'Monthly' ? 'month' : 'year'} ·
                              Next renewal {activeSubscription.renewalDate}
                              {activeSubscription.gstOrRegNo
                                ? ` · Reg: ${activeSubscription.gstOrRegNo}`
                                : ''}
                            </p>
                          </div>

                          <button
                            type="button"
                            disabled={actionBusyId === 'cancel_sub'}
                            onClick={async () => {
                              setActionBusyId('cancel_sub');
                              try {
                                await onCancelSubscription(activeSubscription);
                                setSuccessMsg('Your subscription has been cancelled.');
                              } finally {
                                setActionBusyId(null);
                              }
                            }}
                            className="px-3.5 py-2 text-xs font-medium text-red-700 bg-white border border-red-200 hover:bg-red-50 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 self-start"
                          >
                            {actionBusyId === 'cancel_sub'
                              ? 'Cancelling...'
                              : 'Cancel Subscription'}
                          </button>
                        </div>

                        {/* Quick Plan Upgrade / Switch Bar */}
                        <div className="pt-4 border-t border-slate-200 space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-slate-700">
                              Switch or upgrade subscription tier
                            </span>
                            <div className="inline-flex items-center gap-1 p-0.5 bg-white border border-slate-200 rounded-lg">
                              <button
                                type="button"
                                onClick={() => setBillingCycle('Monthly')}
                                className={`px-2.5 py-1 text-xs font-medium rounded-md ${
                                  billingCycle === 'Monthly'
                                    ? 'bg-slate-900 text-white'
                                    : 'text-slate-600'
                                }`}
                              >
                                Monthly
                              </button>
                              <button
                                type="button"
                                onClick={() => setBillingCycle('Annual')}
                                className={`px-2.5 py-1 text-xs font-medium rounded-md ${
                                  billingCycle === 'Annual'
                                    ? 'bg-slate-900 text-white'
                                    : 'text-slate-600'
                                }`}
                              >
                                Annual
                              </button>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            {visibleManagePlans.map((plan) => {
                              const isCurrent =
                                activeSubscription.planTier === plan.tier &&
                                activeSubscription.billingCycle === billingCycle;
                              const price =
                                billingCycle === 'Monthly'
                                  ? plan.monthlyPrice
                                  : plan.annualPrice;
                              const displayLabel = plan.label || plan.tier;
                              return (
                                <button
                                  key={plan.tier}
                                  type="button"
                                  disabled={
                                    isCurrent ||
                                    plan.enabled === false ||
                                    actionBusyId === `plan_${plan.tier}`
                                  }
                                  onClick={() => handlePlanSwitch(plan)}
                                  className={`p-3.5 rounded-xl border text-left transition-colors ${
                                    isCurrent
                                      ? 'bg-white border-blue-700 ring-1 ring-blue-700'
                                      : 'bg-white border-slate-200 hover:border-slate-300'
                                  }`}
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-1">
                                    <p className="text-sm font-semibold text-slate-900">
                                      {displayLabel}
                                    </p>
                                    {plan.offerActive && plan.offerLabel && (
                                      <span className="px-1.5 py-0.5 text-[10px] font-bold bg-orange-100 text-blue-800 rounded">
                                        {plan.offerLabel}
                                      </span>
                                    )}
                                  </div>
                                  <p className="font-mono text-xs text-slate-600 tabular-nums mt-0.5">
                                    {formatINR(price)}/{billingCycle === 'Monthly' ? 'mo' : 'yr'} ·{' '}
                                    {plan.maxHostels === 1
                                      ? '1 hostel'
                                      : `Up to ${plan.maxHostels} hostels`}
                                  </p>
                                  <p className="mt-2 text-xs font-semibold text-blue-700">
                                    {isCurrent
                                      ? 'Current Plan'
                                      : plan.enabled === false
                                      ? 'Paused by Admin'
                                      : actionBusyId === `plan_${plan.tier}`
                                      ? 'Updating...'
                                      : `Pay & Switch to ${displayLabel}`}
                                  </p>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </>
                    ) : (
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                        <div>
                          <h3 className="font-display text-lg font-semibold text-slate-900">
                            No active owner subscription yet
                          </h3>
                          <p className="text-xs text-slate-600 mt-0.5">
                            Pick a flat-rate subscription plan to list your hostels to students
                            across India with zero booking commission.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setModalTab('register')}
                          className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0 self-start sm:self-auto"
                        >
                          <Plus className="w-4 h-4" />
                          View Plans &amp; Register
                        </button>
                      </div>
                    )}
                  </section>

                  {/* Owner's Published Hostels */}
                  <section className="space-y-4">
                    <div className="flex items-center justify-between gap-3">
                      <h3 className="font-display text-lg font-semibold text-slate-900">
                        Your Registered Hostels ({myHostels.length})
                      </h3>
                      {activeSubscription && !isAtListingLimit && (
                        <button
                          type="button"
                          onClick={() => setModalTab('register')}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Add Hostel
                        </button>
                      )}
                    </div>

                    {myHostels.length === 0 ? (
                      <div className="border border-slate-200 rounded-2xl p-8 text-center">
                        <p className="text-sm font-medium text-slate-700">
                          You have not published any hostels yet.
                        </p>
                        <p className="text-xs text-slate-500 mt-1">
                          Register a property under a subscription plan to start receiving direct
                          verified student bookings.
                        </p>
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-200 border border-slate-200 rounded-2xl overflow-hidden">
                        {myHostels.map((h) => (
                          <div
                            key={h.id}
                            className="p-4 sm:p-5 bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                          >
                            <div className="space-y-1">
                              <div className="flex flex-wrap items-center gap-2 text-xs">
                                <span
                                  className={`font-semibold ${
                                    h.active ? 'text-emerald-700' : 'text-amber-700'
                                  }`}
                                >
                                  {h.active ? 'Live in All-India Search' : 'Paused'}
                                </span>
                                <span className="text-slate-300" aria-hidden="true">
                                  ·
                                </span>
                                <span className="text-slate-500">
                                  {h.city}, {h.state} ({h.region})
                                </span>
                                <span className="text-slate-300" aria-hidden="true">
                                  ·
                                </span>
                                <span className="text-slate-500">{h.genderPolicy}</span>
                              </div>

                              <h4 className="font-display text-base font-bold text-slate-900">
                                {h.name}
                              </h4>

                              <p className="text-xs text-slate-600 font-mono tabular-nums">
                                <span className="font-bold text-blue-700">
                                  {formatINR(
                                    Math.min(
                                      resolveRoomNightlyRateINR({
                                        monthlyRent: h.triplePrice,
                                        nightlyRate: h.shortStayTriplePrice,
                                      }),
                                      resolveRoomNightlyRateINR({
                                        monthlyRent: h.twinPrice,
                                        nightlyRate: h.shortStayTwinPrice,
                                      }),
                                      resolveRoomNightlyRateINR({
                                        monthlyRent: h.singlePrice,
                                        nightlyRate: h.shortStaySinglePrice,
                                      })
                                    )
                                  )}
                                  /night
                                </span>{' '}
                                ·{' '}
                                <span className="font-bold text-slate-900">
                                  {formatINR(Math.min(h.triplePrice, h.twinPrice, h.singlePrice))}/mo
                                </span>{' '}
                                · {h.availableBeds} beds open · {h.facilities.length} facilities
                                {h.photoUrls && h.photoUrls.length > 0
                                  ? ` · ${h.photoUrls.length} ${h.photoUrls.length === 1 ? 'photo' : 'photos'}`
                                  : ''}
                                {h.videoUrl ? ' · Video tour' : ''}
                              </p>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                disabled={actionBusyId === h.id}
                                onClick={async () => {
                                  setActionBusyId(h.id);
                                  try {
                                    await onToggleHostelActive(h);
                                  } finally {
                                    setActionBusyId(null);
                                  }
                                }}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
                              >
                                {h.active ? (
                                  <>
                                    <Pause className="w-3.5 h-3.5" />
                                    Pause
                                  </>
                                ) : (
                                  <>
                                    <Play className="w-3.5 h-3.5" />
                                    Activate
                                  </>
                                )}
                              </button>

                              <button
                                type="button"
                                disabled={actionBusyId === `del_${h.id}`}
                                onClick={async () => {
                                  setActionBusyId(`del_${h.id}`);
                                  try {
                                    await onDeleteOwnerHostel(h.id);
                                  } finally {
                                    setActionBusyId(null);
                                  }
                                }}
                                aria-label={`Delete ${h.name}`}
                                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-red-700 bg-white border border-red-200 hover:bg-red-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                Remove
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>
                </>
              )}
            </div>
          ) : (
            /* Tab 3: Student Bookings for Owner's Hostels */
            <div className="space-y-6">
              {!user ? (
                <div className="py-10 text-center space-y-3">
                  <ShieldCheck className="w-8 h-8 text-blue-700 mx-auto" />
                  <h3 className="font-display text-lg font-semibold text-slate-900">
                    Owner Login required for incoming student bookings
                  </h3>
                  <p className="text-sm text-slate-600 max-w-md mx-auto">
                    Access verified student names, mobile numbers, move-in dates, and room
                    selections for every confirmed reservation at your hostels.
                  </p>
                  <button
                    type="button"
                    onClick={onSignIn}
                    className="mt-2 px-5 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-xl transition-colors"
                  >
                    Owner Login with Google
                  </button>
                </div>
              ) : !canManageOwnerModal ? (
                <div className="py-10 text-center space-y-3">
                  <ShieldCheck className="w-8 h-8 text-amber-700 mx-auto" />
                  <h3 className="font-display text-lg font-semibold text-slate-900">
                    Separate Owner Login Required
                  </h3>
                  <p className="text-sm text-slate-600 max-w-md mx-auto">
                    Incoming student booking leads are only accessible from an Owner Login session.
                  </p>
                  {onSwitchToOwnerLogin && (
                    <button
                      type="button"
                      onClick={onSwitchToOwnerLogin}
                      className="mt-2 px-5 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-xl transition-colors"
                    >
                      Sign Out &amp; Open Owner Login
                    </button>
                  )}
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="font-display text-lg font-bold text-slate-900">
                        Student Bookings &amp; Contact Details ({ownerBookings.length})
                      </h3>
                      <p className="text-xs text-slate-500">
                        All verified student reservations across your listed properties, including
                        mobile numbers and move-in details.
                      </p>
                    </div>
                    {onRefreshOwnerBookings && (
                      <button
                        type="button"
                        onClick={onRefreshOwnerBookings}
                        disabled={loadingOwnerBookings}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-50 rounded-lg transition-colors"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${loadingOwnerBookings ? 'animate-spin' : ''}`}
                        />
                        Refresh
                      </button>
                    )}
                  </div>

                  {/* Summary KPI Strip */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="bg-slate-50 border border-slate-200 rounded-xl p-4">
                      <p className="text-xs text-slate-500">Confirmed Beds</p>
                      <p className="mt-1 font-mono text-xl font-bold text-emerald-700 tabular-nums">
                        {ownerBookings.filter((b) => b.status === 'Confirmed').length}
                      </p>
                    </div>
                    <div className="bg-slate-50 border border-slate-200 rounded-xl p-4">
                      <p className="text-xs text-slate-500">Monthly Rent Pipeline</p>
                      <p className="mt-1 font-mono text-xl font-bold text-slate-900 tabular-nums">
                        {formatINR(
                          ownerBookings
                            .filter((b) => b.status === 'Confirmed')
                            .reduce((sum, b) => sum + b.monthlyRent, 0)
                        )}
                      </p>
                    </div>
                    <div className="bg-slate-50 border border-slate-200 rounded-xl p-4">
                      <p className="text-xs text-slate-500">Total Move-In Collections</p>
                      <p className="mt-1 font-mono text-xl font-bold text-blue-700 tabular-nums">
                        {formatINR(
                          ownerBookings
                            .filter((b) => b.status === 'Confirmed')
                            .reduce((sum, b) => sum + b.monthlyRent + b.securityDeposit, 0)
                        )}
                      </p>
                    </div>
                  </div>

                  {loadingOwnerBookings ? (
                    <div className="space-y-3">
                      <div className="h-28 bg-slate-100 rounded-xl animate-pulse" />
                      <div className="h-28 bg-slate-100 rounded-xl animate-pulse" />
                    </div>
                  ) : ownerBookings.length === 0 ? (
                    <div className="border border-slate-200 rounded-2xl p-10 text-center space-y-2">
                      <Calendar className="w-7 h-7 text-slate-400 mx-auto" />
                      <p className="text-sm font-semibold text-slate-800">
                        No student bookings received yet
                      </p>
                      <p className="text-xs text-slate-500 max-w-md mx-auto">
                        When a student books a bed at any of your published hostels, their full
                        booking details, mobile number, and move-in schedule will appear here
                        automatically.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {ownerBookings.map((bk) => {
                        const isConfirmed = bk.status === 'Confirmed';
                        const isShortStay = isShortStayBooking(bk);
                        const durationText = formatHostelDurationLabel(bk);
                        const totalDue = getHostelBookingDueAmount(bk);
                        const checkOutDate =
                          isShortStay && typeof bk.durationDays === 'number'
                            ? computeCheckOutDateIso(bk.moveInDate, bk.durationDays)
                            : null;
                        const safeTelHref = sanitizeTelHref(bk.studentPhone || '');

                        return (
                          <div
                            key={bk.id}
                            className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3"
                          >
                            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                              <div className="space-y-1">
                                <div className="flex flex-wrap items-center gap-2 text-xs">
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
                                    {bk.status}
                                  </span>
                                  <span className="text-slate-300">·</span>
                                  <span className="font-mono text-slate-500">
                                    Ref #{bk.id.slice(-6)}
                                  </span>
                                  <span className="text-slate-300">·</span>
                                  <span className="font-semibold text-slate-800">
                                    {bk.hostelName}
                                  </span>
                                </div>

                                <h4 className="font-display text-base font-bold text-slate-900">
                                  {bk.studentName}
                                </h4>

                                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                                  <span>{bk.roomType}</span>
                                  <span className="tabular-nums">
                                    {isShortStay ? (
                                      <>
                                        Check-in {bk.moveInDate}
                                        {checkOutDate ? ` → ${checkOutDate}` : ''} · {durationText}
                                      </>
                                    ) : (
                                      <>
                                        Move-in {bk.moveInDate} · {durationText}
                                      </>
                                    )}
                                  </span>
                                  {bk.studentCollege && (
                                    <span className="inline-flex items-center gap-1">
                                      <GraduationCap className="w-3.5 h-3.5 text-slate-400" />
                                      {bk.studentCollege}
                                    </span>
                                  )}
                                </div>
                              </div>

                              <div className="sm:text-right shrink-0">
                                {isShortStay ? (
                                  <>
                                    <p className="font-mono text-base font-bold text-slate-900 tabular-nums">
                                      {formatINR(totalDue)}
                                      <span className="font-sans text-xs font-normal text-slate-500">
                                        {' '}total
                                      </span>
                                    </p>
                                    <p className="font-mono text-[11px] text-slate-500 tabular-nums">
                                      {bk.nightlyRate ? `${formatINR(bk.nightlyRate)}/night · ` : ''}
                                      Deposit {formatINR(bk.securityDeposit)}
                                    </p>
                                  </>
                                ) : (
                                  <>
                                    <p className="font-mono text-base font-bold text-slate-900 tabular-nums">
                                      {formatINR(bk.monthlyRent)}
                                      <span className="font-sans text-xs font-normal text-slate-500">
                                        /mo
                                      </span>
                                    </p>
                                    <p className="font-mono text-[11px] text-slate-500 tabular-nums">
                                      Deposit {formatINR(bk.securityDeposit)} · Move-in{' '}
                                      {formatINR(totalDue)}
                                    </p>
                                  </>
                                )}
                              </div>
                            </div>

                            {/* Student Mobile & Email Contact Strip */}
                            <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-2">
                                {bk.studentPhone ? (
                                  <>
                                    <a
                                      href={safeTelHref}
                                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors tabular-nums"
                                    >
                                      <Phone className="w-3.5 h-3.5" />
                                      {bk.studentPhone}
                                    </a>
                                    <button
                                      type="button"
                                      onClick={async () => {
                                        try {
                                          await navigator.clipboard.writeText(bk.studentPhone || '');
                                          setCopiedBookingPhoneId(bk.id);
                                          window.setTimeout(() => setCopiedBookingPhoneId(null), 1800);
                                        } catch {
                                          // Clipboard unavailable
                                        }
                                      }}
                                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 hover:bg-slate-100 rounded-lg transition-colors"
                                    >
                                      {copiedBookingPhoneId === bk.id ? (
                                        <Check className="w-3.5 h-3.5 text-emerald-700" />
                                      ) : (
                                        <Copy className="w-3.5 h-3.5" />
                                      )}
                                      {copiedBookingPhoneId === bk.id ? 'Copied' : 'Copy Mobile'}
                                    </button>
                                  </>
                                ) : (
                                  <span className="text-xs text-slate-500">
                                    Mobile not provided on legacy booking
                                  </span>
                                )}

                                {bk.studentEmail && (
                                  <a
                                    href={sanitizeMailtoHref(bk.studentEmail)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-blue-700 bg-blue-50/70 border border-blue-200/80 hover:bg-blue-50 rounded-lg transition-colors"
                                  >
                                    <Mail className="w-3.5 h-3.5" />
                                    {bk.studentEmail}
                                  </a>
                                )}
                              </div>

                              {bk.roommateNote && (
                                <p className="text-xs text-slate-600">
                                  Preference: <span className="text-slate-900">{bk.roommateNote}</span>
                                </p>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {paymentCheckout && user && (
        <SubscriptionPaymentModal
          open={true}
          user={user}
          planTier={
            paymentCheckout.purpose === 'new_subscription'
              ? paymentCheckout.pendingInput.planTier
              : paymentCheckout.planTier
          }
          billingCycle={
            paymentCheckout.purpose === 'new_subscription'
              ? paymentCheckout.pendingInput.billingCycle
              : paymentCheckout.billingCycle
          }
          amountINR={
            paymentCheckout.purpose === 'new_subscription'
              ? paymentCheckout.pendingInput.amountINR
              : paymentCheckout.amountINR
          }
          originalAmountINR={(() => {
            const tier =
              paymentCheckout.purpose === 'new_subscription'
                ? paymentCheckout.pendingInput.planTier
                : paymentCheckout.planTier;
            const cycle =
              paymentCheckout.purpose === 'new_subscription'
                ? paymentCheckout.pendingInput.billingCycle
                : paymentCheckout.billingCycle;
            const spec = effectivePlans.find((p) => p.tier === tier);
            return cycle === 'Annual' ? spec?.baseAnnualPrice : spec?.baseMonthlyPrice;
          })()}
          offerLabel={(() => {
            const tier =
              paymentCheckout.purpose === 'new_subscription'
                ? paymentCheckout.pendingInput.planTier
                : paymentCheckout.planTier;
            const spec = effectivePlans.find((p) => p.tier === tier);
            return spec?.offerActive ? spec.offerLabel : undefined;
          })()}
          annualDiscountPercent={annualDiscountPct}
          ownerName={
            paymentCheckout.purpose === 'new_subscription'
              ? paymentCheckout.pendingInput.ownerName
              : paymentCheckout.subscription.ownerName
          }
          businessName={
            paymentCheckout.purpose === 'new_subscription'
              ? paymentCheckout.pendingInput.businessName
              : paymentCheckout.subscription.businessName
          }
          phone={
            paymentCheckout.purpose === 'new_subscription'
              ? paymentCheckout.pendingInput.phone
              : paymentCheckout.subscription.phone
          }
          gstOrRegNo={
            paymentCheckout.purpose === 'new_subscription'
              ? paymentCheckout.pendingInput.gstOrRegNo
              : paymentCheckout.subscription.gstOrRegNo
          }
          purpose={paymentCheckout.purpose}
          onClose={() => setPaymentCheckout(null)}
          onPaymentVerified={async (result) => {
            if (paymentCheckout.purpose === 'new_subscription') {
              setSubmitting(true);
              try {
                await onRegisterOwnerHostel(
                  {
                    ...paymentCheckout.pendingInput,
                    planTier: result.planTier,
                    billingCycle: result.billingCycle,
                    amountINR: result.amountINR,
                    payment: result,
                  },
                  false
                );
                setHostelName('');
                setArea('');
                setAddress('');
                setNearbyCampus('');
                setWardenPhone('');
                setDescription('');
                setPhotoUrls([]);
                setVideoUrl('');
                setMediaError('');
                setSuccessMsg(
                  `Payment verified (${result.receiptNo}) and your hostel is now live across INZO!`
                );
                setModalTab('manage');
              } finally {
                setSubmitting(false);
              }
            } else {
              setActionBusyId(`plan_${result.planTier}`);
              try {
                await onChangeSubscriptionPlan(
                  paymentCheckout.subscription,
                  result.planTier,
                  result.billingCycle,
                  result.amountINR,
                  result
                );
                setSuccessMsg(
                  `Subscription switched to ${result.planTier} (${result.billingCycle}) · Receipt ${result.receiptNo}.`
                );
              } finally {
                setActionBusyId(null);
              }
            }
          }}
        />
      )}
    </div>
  );
}
