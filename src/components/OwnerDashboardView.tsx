import { useEffect, useMemo, useState } from 'react';
import {
  Building2,
  Calendar,
  Camera,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  Download,
  ExternalLink,
  Film,
  GraduationCap,
  Home,
  Loader2,
  Lock,
  Mail,
  Pause,
  Pencil,
  Phone,
  Play,
  Plus,
  Receipt,
  RefreshCw,
  ShieldCheck,
  Star,
  Trash2,
  Upload,
  X,
  XCircle,
  ArrowRight,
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
import { RENTAL_AMENITIES } from '../data/rentals';
import { sanitizeMailtoHref, sanitizeTelHref } from '../lib/securityGuards';
import {
  clampNightlyRateINR,
  computeCheckOutDateIso,
  computeNightlyRateINR,
  formatHostelDurationLabel,
  getHostelBookingDueAmount,
  isShortStayBooking,
  resolveRoomNightlyRateINR,
} from '../lib/hostelStayDuration';
import type {
  AppAuthUser,
  AppSettings,
  BillingCycle,
  BookingNotification,
  FurnishingStatus,
  GenderPolicy,
  HostelBooking,
  IndiaRegion,
  LoginRole,
  OwnerHostelRecord,
  OwnerPlanTier,
  OwnerRentalRecord,
  OwnerSubscription,
  PaymentVerificationResult,
  PendingRazorpayMePayment,
  RentalBooking,
  RentalCategory,
  SubscriptionPaymentRecord,
} from '../types/campus';
import { countUnreadNotifications } from '../lib/bookingNotifications';
import {
  OWNER_PLANS,
  type OwnerPlanSpec,
  type OwnerRegistrationInput,
} from './HostelOwnerModal';
import { BookingNotificationsPanel } from './NotificationBell';
import { SafeImage } from './SafeImage';
import {
  SubscriptionPaymentModal,
  downloadPaymentReceiptFile,
} from './SubscriptionPaymentModal';
import {
  DEFAULT_ANNUAL_DISCOUNT_PERCENT,
  clampAnnualDiscountPercent,
  computePlanPricingBreakdown,
  formatOfferBadgeText,
  isPlanOfferActive,
  parsePlansConfigList,
} from '../lib/subscriptionPlans';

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

const ALLOWED_PHOTO_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const ALLOWED_VIDEO_TYPES = new Set(['video/mp4', 'video/webm', 'video/quicktime']);
const MAX_PHOTO_BYTES = 8 * 1024 * 1024;
const MAX_VIDEO_BYTES = 35 * 1024 * 1024;
const MAX_PHOTOS_COUNT = 6;

export interface OwnerSubscribeInput {
  planTier: OwnerPlanTier;
  billingCycle: BillingCycle;
  amountINR: number;
  ownerName: string;
  businessName: string;
  phone: string;
  gstOrRegNo: string;
  payment?: PaymentVerificationResult;
  pendingPayment?: PendingRazorpayMePayment;
}

export interface OwnerRentalInput {
  title: string;
  category: RentalCategory;
  city: string;
  state: string;
  region: Exclude<IndiaRegion, 'All India'>;
  area: string;
  address: string;
  nearbyLandmark: string;
  furnishing: FurnishingStatus;
  tenantPreference:
    | 'Students & Working'
    | 'Families & Students'
    | 'Bachelors Only'
    | 'Girls Only'
    | 'Boys Only';
  bedrooms: number;
  bathrooms: number;
  areaSqFt: number;
  monthlyRent: number;
  securityDeposit: number;
  maintenanceMonthly: number;
  minLeaseMonths: number;
  availableFrom: string;
  amenities: string[];
  photoUrls: string[];
  description: string;
  checkInInstructions: string;
}

const DEFAULT_RENTAL_AMENITIES = [
  'Attached Washroom',
  'High-Speed Fiber Wi-Fi',
  'Power Backup',
  '24/7 Water Supply',
  'Gated Security / CCTV',
];

const RENTAL_CATEGORY_OPTIONS: RentalCategory[] = [
  'Private Room',
  'Studio Apartment',
  '1 BHK Home',
  '2 BHK Flat',
  'Shared Apartment Room',
];

interface OwnerDashboardViewProps {
  user: AppAuthUser | null;
  activeRole?: LoginRole | null;
  activeSubscription: OwnerSubscription | null;
  paymentHistory?: SubscriptionPaymentRecord[];
  myHostels: OwnerHostelRecord[];
  myRentals: OwnerRentalRecord[];
  ownerBookings: HostelBooking[];
  ownerRentalBookings: RentalBooking[];
  loadingOwnerBookings?: boolean;
  defaultPhone?: string;
  appSettings?: AppSettings;
  onSignIn: () => Promise<AppAuthUser | null> | void;
  onSwitchToOwnerLogin?: () => void;
  onRefreshOwnerBookings?: () => void;
  onActivateSubscription: (input: OwnerSubscribeInput) => Promise<void>;
  onRegisterOwnerHostel: (
    input: OwnerRegistrationInput,
    reuseExistingSubscription: boolean
  ) => Promise<void>;
  onRegisterOwnerRental: (input: OwnerRentalInput) => Promise<void>;
  onChangeSubscriptionPlan: (
    subscription: OwnerSubscription,
    planTier: OwnerPlanTier,
    billingCycle: BillingCycle,
    amountINR: number,
    payment?: PaymentVerificationResult
  ) => Promise<void>;
  onCancelSubscription: (subscription: OwnerSubscription) => Promise<void>;
  onToggleHostelActive: (hostel: OwnerHostelRecord) => Promise<void>;
  onToggleRentalActive: (rental: OwnerRentalRecord) => Promise<void>;
  onUpdateHostelRates: (
    hostelId: string,
    updates: {
      availableBeds: number;
      triplePrice: number;
      twinPrice: number;
      singlePrice: number;
      shortStayTriplePrice?: number;
      shortStayTwinPrice?: number;
      shortStaySinglePrice?: number;
    }
  ) => Promise<void>;
  onUpdateRentalRates: (
    rentalId: string,
    updates: {
      monthlyRent: number;
      securityDeposit: number;
      maintenanceMonthly: number;
      availableFrom: string;
    }
  ) => Promise<void>;
  onDeleteOwnerHostel: (hostelId: string) => Promise<void>;
  onDeleteOwnerRental: (rentalId: string) => Promise<void>;
  onViewHostelOnSite: (hostel: OwnerHostelRecord) => void;
  onViewRentalOnSite: (rental: OwnerRentalRecord) => void;
  onExploreSite: () => void;
  onExploreRentals?: () => void;
  notifications?: BookingNotification[];
  onMarkNotificationRead?: (id: string) => void | Promise<void>;
  onMarkAllNotificationsRead?: () => void | Promise<void>;
  openBookingsTabSignal?: number;
}

export function OwnerDashboardView({
  user,
  activeRole = 'owner',
  activeSubscription,
  paymentHistory = [],
  myHostels,
  myRentals,
  ownerBookings,
  ownerRentalBookings,
  loadingOwnerBookings = false,
  defaultPhone = '',
  appSettings,
  onSignIn,
  onSwitchToOwnerLogin,
  onRefreshOwnerBookings,
  onActivateSubscription,
  onRegisterOwnerHostel,
  onRegisterOwnerRental,
  onChangeSubscriptionPlan,
  onCancelSubscription,
  onToggleHostelActive,
  onToggleRentalActive,
  onUpdateHostelRates,
  onUpdateRentalRates,
  onDeleteOwnerHostel,
  onDeleteOwnerRental,
  onViewHostelOnSite,
  onViewRentalOnSite,
  onExploreSite,
  onExploreRentals,
  notifications = [],
  onMarkNotificationRead,
  onMarkAllNotificationsRead,
  openBookingsTabSignal = 0,
}: OwnerDashboardViewProps) {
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

  const ownerSignupsPaused =
    appSettings?.allowOwnerRegistrations === false && !activeSubscription;

  const [dashboardTab, setDashboardTab] = useState<
    'hostels' | 'rentals' | 'upload' | 'upload_rental' | 'bookings' | 'subscription'
  >(() =>
    activeSubscription && myHostels.length === 0 && myRentals.length === 0
      ? 'upload_rental'
      : myRentals.length > 0 && myHostels.length === 0
      ? 'rentals'
      : 'hostels'
  );

  useEffect(() => {
    if (openBookingsTabSignal > 0) {
      setDashboardTab('bookings');
    }
  }, [openBookingsTabSignal]);

  const [billingCycle, setBillingCycle] = useState<BillingCycle>(
    activeSubscription?.billingCycle ?? 'Monthly'
  );
  const [selectedTier, setSelectedTier] = useState<OwnerPlanTier>(
    activeSubscription?.planTier ?? 'Growth'
  );

  useEffect(() => {
    if (
      selectablePlans.length > 0 &&
      !selectablePlans.some((p) => p.tier === selectedTier)
    ) {
      setSelectedTier(selectablePlans[0].tier);
    }
  }, [selectablePlans, selectedTier]);

  // Step 2: Owner Subscription form state
  const [ownerName, setOwnerName] = useState(
    activeSubscription?.ownerName || user?.displayName || ''
  );
  const [businessName, setBusinessName] = useState(activeSubscription?.businessName || '');
  const [phone, setPhone] = useState(
    activeSubscription?.phone || defaultPhone || ''
  );
  const [gstOrRegNo, setGstOrRegNo] = useState(activeSubscription?.gstOrRegNo || '');
  const [subscribing, setSubscribing] = useState(false);
  const [paymentCheckout, setPaymentCheckout] = useState<
    | null
    | {
        purpose: 'new_subscription';
        planTier: OwnerPlanTier;
        billingCycle: BillingCycle;
        amountINR: number;
        ownerName: string;
        businessName: string;
        phone: string;
        gstOrRegNo: string;
      }
    | {
        purpose: 'plan_switch';
        subscription: OwnerSubscription;
        planTier: OwnerPlanTier;
        billingCycle: BillingCycle;
        amountINR: number;
        ownerName: string;
        businessName: string;
        phone: string;
      }
  >(null);

  useEffect(() => {
    if (!ownerName && (activeSubscription?.ownerName || user?.displayName)) {
      setOwnerName(activeSubscription?.ownerName || user?.displayName || '');
    }
  }, [activeSubscription?.ownerName, user?.displayName, ownerName]);

  useEffect(() => {
    if (!phone && (activeSubscription?.phone || defaultPhone)) {
      setPhone(activeSubscription?.phone || defaultPhone || '');
    }
  }, [activeSubscription?.phone, defaultPhone, phone]);

  // Step 3: Upload New Hostel form state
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

  // Inline quick-edit beds & rates state (Hostels)
  const [editingHostelId, setEditingHostelId] = useState<string | null>(null);
  const [editBeds, setEditBeds] = useState<number>(10);
  const [editTriple, setEditTriple] = useState<number>(7500);
  const [editTwin, setEditTwin] = useState<number>(9800);
  const [editSingle, setEditSingle] = useState<number>(13800);
  const [editShortTriple, setEditShortTriple] = useState<number>(310);
  const [editShortTwin, setEditShortTwin] = useState<number>(410);
  const [editShortSingle, setEditShortSingle] = useState<number>(580);

  // Step 3B: Upload Home / Private Room form state
  const [rentalTitle, setRentalTitle] = useState('');
  const [rentalCategory, setRentalCategory] = useState<RentalCategory>('Private Room');
  const [rentalCity, setRentalCity] = useState('Bengaluru');
  const [rentalState, setRentalState] = useState('Karnataka');
  const [rentalRegion, setRentalRegion] = useState<Exclude<IndiaRegion, 'All India'>>('South');
  const [rentalArea, setRentalArea] = useState('');
  const [rentalAddress, setRentalAddress] = useState('');
  const [rentalLandmark, setRentalLandmark] = useState('');
  const [rentalFurnishing, setRentalFurnishing] = useState<FurnishingStatus>('Fully Furnished');
  const [rentalTenantPref, setRentalTenantPref] = useState<
    'Students & Working' | 'Families & Students' | 'Bachelors Only' | 'Girls Only' | 'Boys Only'
  >('Students & Working');
  const [rentalBedrooms, setRentalBedrooms] = useState<number>(1);
  const [rentalBathrooms, setRentalBathrooms] = useState<number>(1);
  const [rentalAreaSqFt, setRentalAreaSqFt] = useState<number>(280);
  const [rentalMonthlyRent, setRentalMonthlyRent] = useState<number>(14500);
  const [rentalDeposit, setRentalDeposit] = useState<number>(25000);
  const [rentalMaintenance, setRentalMaintenance] = useState<number>(1000);
  const [rentalMinLease, setRentalMinLease] = useState<number>(6);
  const [rentalAvailableFrom, setRentalAvailableFrom] = useState('Immediate Move-In');
  const [rentalAmenities, setRentalAmenities] = useState<string[]>(DEFAULT_RENTAL_AMENITIES);
  const [rentalPhotoUrls, setRentalPhotoUrls] = useState<string[]>([]);
  const [uploadingRentalPhotos, setUploadingRentalPhotos] = useState(false);
  const [rentalMediaError, setRentalMediaError] = useState('');
  const [rentalCheckInNotes, setRentalCheckInNotes] = useState(
    'Carry a valid Government Photo ID (masked/offline ID, Driving License, or Passport) and college/employment ID for agreement & key handover.'
  );
  const [rentalDescription, setRentalDescription] = useState('');
  const [submittingRental, setSubmittingRental] = useState(false);

  // Inline quick-edit rent & terms state (Homes & Rooms)
  const [editingRentalId, setEditingRentalId] = useState<string | null>(null);
  const [editRentalRent, setEditRentalRent] = useState<number>(14500);
  const [editRentalDeposit, setEditRentalDeposit] = useState<number>(25000);
  const [editRentalMaint, setEditRentalMaint] = useState<number>(1000);
  const [editRentalAvail, setEditRentalAvail] = useState('Immediate Move-In');

  const [submittingHostel, setSubmittingHostel] = useState(false);
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);
  const [copiedBookingPhoneId, setCopiedBookingPhoneId] = useState<string | null>(null);
  const [bookingSubTab, setBookingSubTab] = useState<'all' | 'hostels' | 'rentals'>('all');
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [lastUploadedKind, setLastUploadedKind] = useState<'hostel' | 'rental' | null>(null);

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

  const isAtRentalLimit =
    Boolean(activeSubscription && activePlanSpec) &&
    myRentals.length >= (activePlanSpec?.maxRentals ?? 2);

  const confirmedBookings = useMemo(
    () => ownerBookings.filter((b) => b.status === 'Confirmed'),
    [ownerBookings]
  );

  const confirmedRentalBookings = useMemo(
    () => ownerRentalBookings.filter((b) => b.status === 'Confirmed'),
    [ownerRentalBookings]
  );

  const totalPipelineINR = useMemo(
    () =>
      confirmedBookings.reduce((sum, b) => sum + b.monthlyRent + b.securityDeposit, 0) +
      confirmedRentalBookings.reduce(
        (sum, b) => sum + b.monthlyRent + b.maintenanceMonthly + b.securityDeposit,
        0
      ),
    [confirmedBookings, confirmedRentalBookings]
  );

  const resetNewHostelForm = () => {
    setHostelName('');
    setArea('');
    setAddress('');
    setNearbyCampus('');
    setWardenName('');
    setWardenPhone('');
    setDescription('');
    setPhotoUrls([]);
    setVideoUrl('');
    setShortStayTriplePrice(computeNightlyRateINR(triplePrice));
    setShortStayTwinPrice(computeNightlyRateINR(twinPrice));
    setShortStaySinglePrice(computeNightlyRateINR(singlePrice));
    setMediaError('');
    setErrorMsg('');
  };

  const resetNewRentalForm = () => {
    setRentalTitle('');
    setRentalArea('');
    setRentalAddress('');
    setRentalLandmark('');
    setRentalDescription('');
    setRentalPhotoUrls([]);
    setRentalMediaError('');
    setErrorMsg('');
  };

  const openNewHostelUploadTab = () => {
    setErrorMsg('');
    setSuccessMsg('');
    setDashboardTab('upload');
  };

  const openNewRentalUploadTab = () => {
    setErrorMsg('');
    setSuccessMsg('');
    setDashboardTab('upload_rental');
  };

  const handleHostelStateChange = (nextState: string) => {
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

  const handleRentalStateChange = (nextState: string) => {
    setRentalState(nextState);
    const meta = getStateMeta(nextState);
    if (meta) {
      setRentalRegion(meta.region);
    }
    const districts = getDistrictsForState(nextState);
    if (!districts.some((d) => d.toLowerCase() === rentalCity.toLowerCase())) {
      setRentalCity('');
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

  // Subscribe Owner Plan first (Step 2 -> opens Payment Gateway Checkout)
  const handleSubscribeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      await onSignIn();
      return;
    }
    if (ownerSignupsPaused) {
      setErrorMsg('New owner registrations are currently paused by Admin.');
      return;
    }
    if (selectablePlans.length === 0) {
      setErrorMsg('All subscription plans are currently paused. Please check back soon.');
      return;
    }
    if (ownerName.trim().length < 2 || businessName.trim().length < 2) {
      setErrorMsg('Please enter your owner full name and hostel / business name.');
      return;
    }
    if (phone.trim().length < 7) {
      setErrorMsg('Please provide a valid mobile number (unlocked for students after booking).');
      return;
    }

    setErrorMsg('');
    setSuccessMsg('');
    setPaymentCheckout({
      purpose: 'new_subscription',
      planTier: selectedPlanSpec.tier,
      billingCycle,
      amountINR: currentPriceINR,
      ownerName: ownerName.trim(),
      businessName: businessName.trim(),
      phone: phone.trim(),
      gstOrRegNo: gstOrRegNo.trim(),
    });
  };

  const toggleRentalAmenity = (amenity: string) => {
    setRentalAmenities((prev) => {
      if (prev.includes(amenity)) {
        return prev.length > 1 ? prev.filter((item) => item !== amenity) : prev;
      }
      return [...prev, amenity];
    });
  };

  const handleRentalPhotoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (fileList.length === 0) return;

    const remainingSlots = MAX_PHOTOS_COUNT - rentalPhotoUrls.length;
    if (remainingSlots <= 0) {
      setRentalMediaError(`You can upload up to ${MAX_PHOTOS_COUNT} photos per home or room.`);
      return;
    }

    const toUpload = fileList.slice(0, remainingSlots);
    setRentalMediaError('');
    setUploadingRentalPhotos(true);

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
      setRentalPhotoUrls((prev) => [...prev, ...uploaded].slice(0, MAX_PHOTOS_COUNT));
    } catch (err) {
      setRentalMediaError(err instanceof Error ? err.message : 'Unable to upload photos.');
    } finally {
      setUploadingRentalPhotos(false);
    }
  };

  const handleUploadRentalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      await onSignIn();
      return;
    }
    if (!activeSubscription) {
      setErrorMsg('Please activate an owner subscription plan first to publish on the site.');
      return;
    }
    if (isAtRentalLimit) {
      setErrorMsg(
        `Your ${activeSubscription.planTier} plan allows up to ${activePlanSpec?.maxRentals} homes/rooms. Upgrade your plan in Subscription & Plans to publish another home or room.`
      );
      return;
    }
    if (
      rentalTitle.trim().length < 2 ||
      rentalCity.trim().length < 2 ||
      rentalState.trim().length < 2 ||
      rentalArea.trim().length < 2 ||
      rentalAddress.trim().length < 5 ||
      rentalLandmark.trim().length < 2 ||
      rentalDescription.trim().length < 10
    ) {
      setErrorMsg(
        'Please complete all required home/room details (including full address, landmark, and a description of at least 10 characters).'
      );
      return;
    }

    setSubmittingRental(true);
    setErrorMsg('');
    setSuccessMsg('');
    const publishedTitle = rentalTitle.trim();

    try {
      await onRegisterOwnerRental({
        title: publishedTitle,
        category: rentalCategory,
        city: rentalCity.trim(),
        state: rentalState.trim(),
        region: rentalRegion,
        area: rentalArea.trim(),
        address: rentalAddress.trim(),
        nearbyLandmark: rentalLandmark.trim(),
        furnishing: rentalFurnishing,
        tenantPreference: rentalTenantPref,
        bedrooms: Math.min(10, Math.max(1, Number(rentalBedrooms) || 1)),
        bathrooms: Math.min(10, Math.max(1, Number(rentalBathrooms) || 1)),
        areaSqFt: Math.min(10000, Math.max(80, Number(rentalAreaSqFt) || 250)),
        monthlyRent: Math.min(250000, Math.max(1000, Number(rentalMonthlyRent) || 12000)),
        securityDeposit: Math.min(500000, Math.max(0, Number(rentalDeposit) || 20000)),
        maintenanceMonthly: Math.min(50000, Math.max(0, Number(rentalMaintenance) || 0)),
        minLeaseMonths: Math.min(36, Math.max(1, Number(rentalMinLease) || 6)),
        availableFrom: rentalAvailableFrom.trim() || 'Immediate Move-In',
        amenities: rentalAmenities.length > 0 ? rentalAmenities : ['High-Speed Fiber Wi-Fi'],
        photoUrls: rentalPhotoUrls,
        description: rentalDescription.trim(),
        checkInInstructions: rentalCheckInNotes.trim(),
      });

      resetNewRentalForm();
      setLastUploadedKind('rental');
      setSuccessMsg(
        `"${publishedTitle}" is now live in Home & Room Rent! Tenants can book directly with zero brokerage.`
      );
      setDashboardTab('rentals');
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to upload home or room listing right now.'
      );
    } finally {
      setSubmittingRental(false);
    }
  };

  // Upload Hostel to Site (First or Additional New Hostel)
  const handleUploadHostelSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      await onSignIn();
      return;
    }
    if (!activeSubscription) {
      setErrorMsg('Please activate an owner subscription plan first to publish on the site.');
      return;
    }
    if (isAtListingLimit) {
      setErrorMsg(
        `Your ${activeSubscription.planTier} plan allows up to ${activePlanSpec?.maxHostels} hostel(s). Upgrade your plan in Subscription & Plans to upload another hostel.`
      );
      return;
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
        'Please fill in all required hostel fields (including full address, warden name, and description of at least 10 characters).'
      );
      return;
    }

    setSubmittingHostel(true);
    setErrorMsg('');
    setSuccessMsg('');
    const publishedTitle = hostelName.trim();

    try {
      await onRegisterOwnerHostel(
        {
          planTier: activeSubscription.planTier,
          billingCycle: activeSubscription.billingCycle,
          amountINR: activeSubscription.amountINR,
          ownerName: activeSubscription.ownerName || ownerName.trim() || user.displayName || 'Hostel Owner',
          businessName: activeSubscription.businessName || businessName.trim() || publishedTitle,
          phone: activeSubscription.phone || phone.trim(),
          gstOrRegNo: activeSubscription.gstOrRegNo || gstOrRegNo.trim(),
          hostel: {
            name: publishedTitle,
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
            wardenPhone: wardenPhone.trim() || activeSubscription.phone || phone.trim() || '',
            checkInInstructions: checkInInstructions.trim(),
            description: description.trim(),
            facilities,
            photoUrls,
            videoUrl,
          },
        },
        true
      );

      resetNewHostelForm();
      setLastUploadedKind('hostel');
      setSuccessMsg(
        `"${publishedTitle}" has been uploaded to the live INZO site! Students across India can search, compare, and book beds right now.`
      );
      setDashboardTab('hostels');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to upload hostel right now.');
    } finally {
      setSubmittingHostel(false);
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
      ownerName: activeSubscription.ownerName,
      businessName: activeSubscription.businessName,
      phone: activeSubscription.phone,
    });
  };

  const startInlineEdit = (h: OwnerHostelRecord) => {
    setEditingHostelId(h.id);
    setEditBeds(h.availableBeds);
    setEditTriple(h.triplePrice);
    setEditTwin(h.twinPrice);
    setEditSingle(h.singlePrice);
    setEditShortTriple(
      resolveRoomNightlyRateINR({ monthlyRent: h.triplePrice, nightlyRate: h.shortStayTriplePrice })
    );
    setEditShortTwin(
      resolveRoomNightlyRateINR({ monthlyRent: h.twinPrice, nightlyRate: h.shortStayTwinPrice })
    );
    setEditShortSingle(
      resolveRoomNightlyRateINR({ monthlyRent: h.singlePrice, nightlyRate: h.shortStaySinglePrice })
    );
  };

  const saveInlineEdit = async (hostelId: string) => {
    setActionBusyId(`edit_${hostelId}`);
    setErrorMsg('');
    try {
      const nextTriple = Math.min(100000, Math.max(2000, Number(editTriple) || 2000));
      const nextTwin = Math.min(120000, Math.max(2000, Number(editTwin) || 2000));
      const nextSingle = Math.min(150000, Math.max(2000, Number(editSingle) || 2000));
      await onUpdateHostelRates(hostelId, {
        availableBeds: Math.min(500, Math.max(1, Number(editBeds) || 1)),
        triplePrice: nextTriple,
        twinPrice: nextTwin,
        singlePrice: nextSingle,
        shortStayTriplePrice: clampNightlyRateINR(Number(editShortTriple), nextTriple),
        shortStayTwinPrice: clampNightlyRateINR(Number(editShortTwin), nextTwin),
        shortStaySinglePrice: clampNightlyRateINR(Number(editShortSingle), nextSingle),
      });
      setEditingHostelId(null);
      setSuccessMsg('Short-stay nightly rates, monthly rent, and open beds updated live.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not update hostel details.');
    } finally {
      setActionBusyId(null);
    }
  };

  const startRentalInlineEdit = (r: OwnerRentalRecord) => {
    setEditingRentalId(r.id);
    setEditRentalRent(r.monthlyRent);
    setEditRentalDeposit(r.securityDeposit);
    setEditRentalMaint(r.maintenanceMonthly);
    setEditRentalAvail(r.availableFrom);
  };

  const saveRentalInlineEdit = async (rentalId: string) => {
    setActionBusyId(`edit_rent_${rentalId}`);
    setErrorMsg('');
    try {
      await onUpdateRentalRates(rentalId, {
        monthlyRent: Math.min(250000, Math.max(1000, Number(editRentalRent) || 1000)),
        securityDeposit: Math.min(500000, Math.max(0, Number(editRentalDeposit) || 0)),
        maintenanceMonthly: Math.min(50000, Math.max(0, Number(editRentalMaint) || 0)),
        availableFrom: editRentalAvail.trim() || 'Immediate Move-In',
      });
      setEditingRentalId(null);
      setSuccessMsg('Home/room monthly rent and availability updated on the live site.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not update home/room details.');
    } finally {
      setActionBusyId(null);
    }
  };

  const maxHostelSlots = activePlanSpec?.maxHostels ?? 1;
  const maxRentalSlots = activePlanSpec?.maxRentals ?? 2;
  const totalBookingsCount = ownerBookings.length + ownerRentalBookings.length;
  const totalConfirmedCount = confirmedBookings.length + confirmedRentalBookings.length;
  const unreadNotifCount = countUnreadNotifications(notifications);

  let mainContent: React.ReactNode;

  // =========================================================================
  // STATE 1: OWNER NOT LOGGED IN — Dedicated Hostel Owner Login Dashboard
  // =========================================================================
  if (!user || !activeRole) {
    mainContent = (
      <div className="space-y-8">
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          <div className="lg:col-span-7 campus-card rounded-2xl p-8 sm:p-10 flex flex-col justify-between space-y-6">
            <div className="space-y-4">
                <div className="inline-flex items-center gap-2 text-xs font-semibold text-blue-700">
                  <Building2 className="w-4 h-4" />
                  Hostel, Home &amp; Room Owner Login
                </div>
                <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 leading-tight">
                  Sign in to subscribe and list hostels, homes, and private rooms.
                </h1>
                <p className="text-sm sm:text-base text-slate-600 leading-relaxed max-w-xl">
                  Manage student hostels, 1 BHKs, studios, and private rooms across India with zero
                  booking commission. Pick one subscription plan, upload your properties, and receive
                  verified student &amp; tenant bookings directly.
                </p>

                {/* 3-Step Visual Workflow */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
                  <div className="p-3.5 rounded-xl bg-blue-50/70 border border-blue-200/80">
                    <p className="text-[11px] font-mono font-bold text-blue-700">STEP 01</p>
                    <p className="mt-1 text-sm font-semibold text-slate-900">Owner Login</p>
                    <p className="mt-0.5 text-xs text-slate-600">
                      Sign in directly with your Gmail / Google account
                    </p>
                  </div>
                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                    <p className="text-[11px] font-mono font-bold text-slate-500">STEP 02</p>
                    <p className="mt-1 text-sm font-semibold text-slate-900">Subscribe &amp; Pay</p>
                    <p className="mt-0.5 text-xs text-slate-600">
                      Pay via UPI, Card, or NetBanking for your partner plan
                    </p>
                  </div>
                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                    <p className="text-[11px] font-mono font-bold text-slate-500">STEP 03</p>
                    <p className="mt-1 text-sm font-semibold text-slate-900">Upload Properties</p>
                    <p className="mt-0.5 text-xs text-slate-600">
                      Publish hostels, homes &amp; private rooms live anytime
                    </p>
                  </div>
                </div>
              </div>

              <div className="pt-4 border-t border-slate-100 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => void onSignIn()}
                  className="inline-flex items-center gap-2 px-6 py-3 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-xl shadow-[0_2px_10px_-2px_rgba(15,118,110,0.45)] transition-colors whitespace-nowrap shrink-0"
                >
                  <ShieldCheck className="w-4 h-4" />
                  Owner Login with Google
                </button>
              </div>
            </div>

            <div className="lg:col-span-5 campus-card rounded-2xl p-6 sm:p-7 flex flex-col justify-between space-y-5 bg-slate-50/70">
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900">
                  Hostel &amp; Home Owner Subscription Plans
                </h2>
                <p className="text-xs text-slate-600 mt-1">
                  Covers both student hostels and homes / private rooms · 0% booking commission
                </p>

                {appSettings?.offersBannerText && (
                  <div className="mt-3 rounded-lg bg-orange-50 border border-orange-200 px-3 py-2 text-[11px] font-semibold text-blue-900">
                    {appSettings.offersBannerText}
                  </div>
                )}

                <div className="mt-4 space-y-3">
                  {selectablePlans.map((plan) => {
                    const baseMonthly = plan.baseMonthlyPrice ?? plan.monthlyPrice;
                    return (
                      <div
                        key={plan.tier}
                        className={`p-4 rounded-xl border bg-white ${
                          plan.recommended ? 'border-blue-700 ring-1 ring-blue-700/20' : 'border-slate-200'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <h3 className="font-display text-sm font-bold text-slate-900">
                                {plan.label || plan.tier}
                              </h3>
                              {plan.offerActive && plan.offerLabel && (
                                <span className="px-1.5 py-0.5 text-[10px] font-bold bg-orange-100 text-blue-800 rounded">
                                  {plan.offerLabel}
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-slate-500">{plan.audience}</p>
                          </div>
                          <div className="text-right shrink-0">
                            <p className="font-mono text-base font-bold text-slate-900 tabular-nums">
                              {formatINR(plan.monthlyPrice)}
                              <span className="font-sans text-[11px] font-normal text-slate-500">/mo</span>
                            </p>
                            {baseMonthly > plan.monthlyPrice && (
                              <p className="font-mono text-[10px] text-slate-400 line-through tabular-nums">
                                {formatINR(baseMonthly)}/mo
                              </p>
                            )}
                          </div>
                        </div>
                        <p className="mt-2 text-xs text-slate-600">
                          {plan.maxHostels === 1 ? '1 hostel' : `Up to ${plan.maxHostels} hostels`} +{' '}
                          {plan.maxRentals} homes/rooms · 0% commission
                        </p>
                      </div>
                    );
                  })}
                </div>
              </div>

              <p className="text-xs text-slate-500 leading-relaxed">
                Owner phone &amp; email stay hidden from public search and unlock automatically for
                students and tenants only after they confirm a booking.
              </p>
            </div>
        </section>
      </div>
    );
  } else if (activeRole !== 'owner') {
    mainContent = (
      <div className="bg-white border border-slate-200 rounded-2xl p-12 text-center max-w-2xl mx-auto my-8 space-y-4">
        <Lock className="w-8 h-8 text-amber-700 mx-auto" />
        <h1 className="font-display text-2xl font-bold text-slate-900">
          Separate Owner Login Required
        </h1>
        <p className="text-sm text-slate-600 max-w-md mx-auto">
          You are currently signed in with{' '}
          <strong className="text-slate-900">
            {activeRole === 'user' ? 'User Login' : 'Admin Login'}
          </strong>{' '}
          ({user.email}). Hostel &amp; Home Owner subscriptions and property uploads use a separate{' '}
          <strong className="text-slate-900">Owner Login</strong> and are not merged.
        </p>
        {onSwitchToOwnerLogin && (
          <button
            type="button"
            onClick={onSwitchToOwnerLogin}
            className="px-5 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-xl transition-colors"
          >
            Sign Out &amp; Open Owner Login
          </button>
        )}
      </div>
    );
  } else if (!activeSubscription) {
    // =========================================================================
    // STATE 2: LOGGED IN, NOT SUBSCRIBED YET — Subscribe & Pay via Payment Gateway
    // =========================================================================
    mainContent = (
      <div className="space-y-8">
        {/* Top Progress Header */}
        <section className="campus-card rounded-2xl p-6 sm:p-8 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                <CheckCircle2 className="w-3.5 h-3.5" />
                Owner Logged In: {user.email || user.displayName}
              </span>
            </div>
            <h1 className="mt-1.5 font-display text-2xl sm:text-3xl font-bold text-slate-900">
              Subscribe to Activate Your Hostel &amp; Home / Room Owner Dashboard
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              Step 2 of 3: Choose a subscription plan and enter your owner contact details to
              upload hostels, independent homes, studios, and private rooms live onto INZO.
            </p>
          </div>
        </section>

        {errorMsg && (
          <div className="bg-red-50 border border-red-200 text-red-800 text-sm px-4 py-3 rounded-xl">
            {errorMsg}
          </div>
        )}

        <form onSubmit={handleSubscribeSubmit} className="space-y-8">
          {/* Plan Selection */}
          <section className="campus-card rounded-2xl p-6 sm:p-8 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900">
                  01. Choose Your Owner Subscription Plan
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Flat subscription pricing · 0% commission on every student booking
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
                        <h3 className="font-display text-lg font-bold text-slate-900">
                          {displayLabel}
                        </h3>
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

          {/* Owner Verification & Billing Info */}
          <section className="campus-card rounded-2xl p-6 sm:p-8 space-y-5">
            <div>
              <div className="flex items-center gap-2">
                <Lock className="w-4 h-4 text-emerald-700" />
                <h2 className="font-display text-lg font-bold text-slate-900">
                  02. Owner Details &amp; Activate Subscription
                </h2>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Your mobile number stays private from public browsing and unlocks automatically for
                students after they confirm a hostel booking.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="dash-own-name" className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Owner Full Name *
                </label>
                <input
                  id="dash-own-name"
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
                <label htmlFor="dash-own-biz" className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Hostel Group / Property Owner Business Name *
                </label>
                <input
                  id="dash-own-biz"
                  type="text"
                  required
                  minLength={2}
                  maxLength={120}
                  value={businessName}
                  onChange={(e) => setBusinessName(e.target.value)}
                  placeholder="e.g., Vidya Residences or Sharma Homes"
                  className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                />
              </div>

              <div>
                <label htmlFor="dash-own-phone" className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Owner Mobile Number *
                </label>
                <input
                  id="dash-own-phone"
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
                <label htmlFor="dash-own-gst" className="block text-xs font-semibold text-slate-700 mb-1.5">
                  GSTIN / Trade License (Optional)
                </label>
                <input
                  id="dash-own-gst"
                  type="text"
                  maxLength={40}
                  value={gstOrRegNo}
                  onChange={(e) => setGstOrRegNo(e.target.value)}
                  placeholder="e.g., 29ABCDE1234F1Z5"
                  className="w-full px-3.5 py-2.5 text-sm font-mono text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                />
              </div>
            </div>

            <div className="pt-4 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <p className="text-xs text-slate-500">
                  {selectedPlanSpec.tier} Plan · {billingCycle} · Up to {selectedPlanSpec.maxHostels}{' '}
                  {selectedPlanSpec.maxHostels === 1 ? 'hostel' : 'hostels'} &amp;{' '}
                  {selectedPlanSpec.maxRentals} homes/rooms on site
                </p>
                <p className="font-mono text-xl font-bold text-slate-900 tabular-nums">
                  {formatINR(currentPriceINR)}
                  <span className="font-sans text-xs font-normal text-slate-500">
                    {billingCycle === 'Monthly' ? ' / month' : ' / year'}
                  </span>
                </p>
              </div>

              <button
                type="submit"
                disabled={subscribing || ownerSignupsPaused}
                className="inline-flex items-center justify-center gap-2 px-6 py-3 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-xl transition-colors whitespace-nowrap shrink-0"
              >
                <CreditCard className="w-4 h-4" />
                {ownerSignupsPaused
                  ? 'Registrations Paused by Admin'
                  : subscribing
                  ? 'Activating Plan...'
                  : `Proceed to Pay ${formatINR(currentPriceINR)} & Activate`}
              </button>
            </div>
          </section>
        </form>
      </div>
    );
  } else {
    // =========================================================================
    // STATE 3: LOGGED IN + SUBSCRIBED — Full Hostel Owner Dashboard
    // =========================================================================
    mainContent = (
    <div className="space-y-6">
      {/* Owner Dashboard Top Banner */}
      <section className="campus-card rounded-2xl p-6 sm:p-8 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
              <ShieldCheck className="w-3.5 h-3.5" />
              {activeSubscription.businessName}
            </span>
            <span className="text-slate-300">·</span>
            <span className="font-semibold text-blue-700">
              {activeSubscription.planTier} Plan ({activeSubscription.billingCycle})
            </span>
            <span className="text-slate-300">·</span>
            <span className="text-slate-600 tabular-nums">
              {myHostels.length}/{maxHostelSlots} hostels · {myRentals.length}/{maxRentalSlots} homes/rooms
            </span>
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900">
            Hostel &amp; Home / Room Owner Dashboard
          </h1>
          <p className="text-sm text-slate-600">
            Upload student hostels, independent homes, studios &amp; private rooms live to INZO,
            update monthly rents, and track incoming bookings.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onExploreSite}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-xl transition-colors whitespace-nowrap shrink-0"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            View Live Site
          </button>
          <button
            type="button"
            onClick={openNewRentalUploadTab}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-slate-900 bg-emerald-50 border border-emerald-300 hover:bg-emerald-100 rounded-xl transition-colors whitespace-nowrap shrink-0"
          >
            <Home className="w-4 h-4 text-emerald-700" />
            + Upload Home / Room
          </button>
          <button
            type="button"
            onClick={openNewHostelUploadTab}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-xl shadow-[0_2px_10px_-2px_rgba(15,118,110,0.45)] transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            Upload Hostel
          </button>
        </div>
      </section>

      {/* Owner KPI Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="campus-card rounded-xl p-4">
          <p className="text-xs text-slate-500">Hostels on Site</p>
          <p className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums">
            {myHostels.filter((h) => h.active).length}
            <span className="text-xs font-sans font-normal text-slate-500">
              {' '}
              / {maxHostelSlots} slots
            </span>
          </p>
        </div>
        <div className="campus-card rounded-xl p-4">
          <p className="text-xs text-slate-500">Homes &amp; Rooms on Site</p>
          <p className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums">
            {myRentals.filter((r) => r.active).length}
            <span className="text-xs font-sans font-normal text-slate-500">
              {' '}
              / {maxRentalSlots} slots
            </span>
          </p>
        </div>
        <div className="campus-card rounded-xl p-4">
          <p className="text-xs text-slate-500">Active Subscription</p>
          <p className="mt-1 font-display text-xl font-bold text-blue-700">
            {activeSubscription.planTier}
          </p>
          <p className="text-[11px] text-slate-500 tabular-nums">
            Renews {activeSubscription.renewalDate}
          </p>
        </div>
        <div className="campus-card rounded-xl p-4">
          <p className="text-xs text-slate-500">Confirmed Bookings</p>
          <p className="mt-1 font-mono text-2xl font-bold text-emerald-700 tabular-nums">
            {totalConfirmedCount}
          </p>
          <p className="text-[11px] text-slate-500 font-mono tabular-nums">
            {formatINR(totalPipelineINR)} move-in value
          </p>
        </div>
      </section>

      {/* Dashboard Navigation Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3">
        {(
          [
            { id: 'hostels', label: `My Hostels (${myHostels.length})` },
            { id: 'rentals', label: `My Homes & Rooms (${myRentals.length})` },
            { id: 'upload', label: '+ Upload Hostel' },
            { id: 'upload_rental', label: '+ Upload Home / Room' },
            { id: 'bookings', label: `Bookings (${totalBookingsCount})` },
            { id: 'subscription', label: 'Subscription & Plans' },
          ] as const
        ).map((tab) => {
          const active = dashboardTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setErrorMsg('');
                setDashboardTab(tab.id);
              }}
              className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl transition-colors whitespace-nowrap shrink-0 ${
                active
                  ? 'bg-slate-900 text-white'
                  : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-50'
              }`}
            >
              <span>{tab.label}</span>
              {tab.id === 'bookings' && unreadNotifCount > 0 && (
                <span
                  className={`px-1.5 py-0.5 text-[10px] font-mono font-bold rounded tabular-nums ${
                    active ? 'bg-blue-500 text-white' : 'bg-blue-700 text-white'
                  }`}
                >
                  {unreadNotifCount} new
                </span>
              )}
            </button>
          );
        })}
      </div>

      {successMsg && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 text-sm px-4 py-3.5 rounded-xl flex flex-wrap items-center justify-between gap-3">
          <span className="inline-flex items-center gap-2 font-medium">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
            {successMsg}
          </span>
          <div className="flex items-center gap-3 shrink-0">
            {lastUploadedKind === 'rental' && onExploreRentals ? (
              <button
                type="button"
                onClick={onExploreRentals}
                className="text-xs font-semibold text-emerald-800 underline"
              >
                Open Home &amp; Room Rent
              </button>
            ) : lastUploadedKind === 'hostel' ? (
              <button
                type="button"
                onClick={onExploreSite}
                className="text-xs font-semibold text-emerald-800 underline"
              >
                Open Live Hostels
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => setSuccessMsg('')}
              className="text-xs font-semibold text-slate-600 underline"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {errorMsg && (
        <div className="bg-red-50 border border-red-200 text-red-800 text-sm px-4 py-3 rounded-xl">
          {errorMsg}
        </div>
      )}

      {/* TAB 1: MY HOSTELS ON SITE */}
      {dashboardTab === 'hostels' && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-lg font-bold text-slate-900">
                Your Uploaded Hostels ({myHostels.length})
              </h2>
              <p className="text-xs text-slate-500">
                Active listings appear immediately across INZO All-India search and Campus Map.
              </p>
            </div>
            {!isAtListingLimit ? (
              <button
                type="button"
                onClick={openNewHostelUploadTab}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-xl transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                Upload New Hostel
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setDashboardTab('subscription')}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-xl transition-colors whitespace-nowrap shrink-0"
              >
                Upgrade Plan for More Slots
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {myHostels.length === 0 ? (
            <div className="campus-card rounded-2xl p-10 text-center space-y-3">
              <Building2 className="w-9 h-9 text-blue-700 mx-auto" />
              <h3 className="font-display text-lg font-bold text-slate-900">
                Your subscription is active — upload your first hostel to the site
              </h3>
              <p className="text-sm text-slate-600 max-w-md mx-auto">
                Add room rates, photos, walkthrough video, and facilities. Your hostel goes live on
                INZO right away.
              </p>
              <button
                type="button"
                onClick={openNewHostelUploadTab}
                className="mt-2 inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-xl transition-colors"
              >
                <Upload className="w-4 h-4" />
                Upload Hostel to Site
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {myHostels.map((h) => {
                const isEditing = editingHostelId === h.id;
                const coverThumb =
                  Array.isArray(h.photoUrls) && h.photoUrls.length > 0 ? h.photoUrls[0] : null;

                return (
                  <div
                    key={h.id}
                    className="campus-card rounded-2xl p-4 sm:p-5 space-y-4"
                  >
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                      <div className="flex items-start gap-4 min-w-0">
                        <div className="w-20 h-16 rounded-xl bg-slate-100 border border-slate-200 overflow-hidden shrink-0 flex items-center justify-center">
                          {coverThumb ? (
                            <SafeImage
                              src={coverThumb}
                              alt={h.name}
                              compact
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <Building2 className="w-6 h-6 text-slate-400" />
                          )}
                        </div>

                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span
                              className={`font-semibold ${
                                h.active ? 'text-emerald-700' : 'text-amber-700'
                              }`}
                            >
                              {h.active ? 'Live on Site' : 'Paused'}
                            </span>
                            <span className="text-slate-300">·</span>
                            <span className="text-slate-500">
                              {h.area}, {h.city}, {h.state}
                            </span>
                            <span className="text-slate-300">·</span>
                            <span className="text-slate-500">{h.genderPolicy}</span>
                          </div>

                          <h3 className="font-display text-base font-bold text-slate-900 truncate">
                            {h.name}
                          </h3>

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
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => onViewHostelOnSite(h)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-lg transition-colors whitespace-nowrap"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          View on Site
                        </button>

                        <button
                          type="button"
                          onClick={() => (isEditing ? setEditingHostelId(null) : startInlineEdit(h))}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          {isEditing ? 'Close Edit' : 'Beds & Rent'}
                        </button>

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
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap"
                        >
                          {h.active ? (
                            <>
                              <Pause className="w-3.5 h-3.5" />
                              Pause
                            </>
                          ) : (
                            <>
                              <Play className="w-3.5 h-3.5" />
                              Publish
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
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-red-700 bg-white border border-red-200 hover:bg-red-50 rounded-lg transition-colors whitespace-nowrap"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Remove
                        </button>
                      </div>
                    </div>

                    {isEditing && (
                      <div className="pt-4 border-t border-slate-100 bg-slate-50/70 rounded-xl p-4 space-y-4">
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 items-end">
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                              Open Beds
                            </label>
                            <input
                              type="number"
                              min={1}
                              max={500}
                              value={editBeds}
                              onChange={(e) => setEditBeds(Number(e.target.value))}
                              className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-200 rounded-lg"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                              Triple / mo (₹)
                            </label>
                            <input
                              type="number"
                              min={2000}
                              max={100000}
                              step={100}
                              value={editTriple}
                              onChange={(e) => setEditTriple(Number(e.target.value))}
                              className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-200 rounded-lg"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                              Twin / mo (₹)
                            </label>
                            <input
                              type="number"
                              min={2000}
                              max={120000}
                              step={100}
                              value={editTwin}
                              onChange={(e) => setEditTwin(Number(e.target.value))}
                              className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-200 rounded-lg"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                              Single / mo (₹)
                            </label>
                            <input
                              type="number"
                              min={2000}
                              max={150000}
                              step={100}
                              value={editSingle}
                              onChange={(e) => setEditSingle(Number(e.target.value))}
                              className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-200 rounded-lg"
                            />
                          </div>
                        </div>

                        <div className="pt-3 border-t border-slate-200/80 grid grid-cols-2 sm:grid-cols-4 gap-3 items-end">
                          <div>
                            <label className="block text-[11px] font-bold text-blue-700 mb-1">
                              Short Stay Triple / night (₹)
                            </label>
                            <input
                              type="number"
                              min={100}
                              max={50000}
                              step={10}
                              value={editShortTriple}
                              onChange={(e) => setEditShortTriple(Number(e.target.value))}
                              className="w-full px-3 py-2 text-xs font-mono font-bold text-slate-900 bg-white border border-orange-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-bold text-blue-700 mb-1">
                              Short Stay Twin / night (₹)
                            </label>
                            <input
                              type="number"
                              min={100}
                              max={50000}
                              step={10}
                              value={editShortTwin}
                              onChange={(e) => setEditShortTwin(Number(e.target.value))}
                              className="w-full px-3 py-2 text-xs font-mono font-bold text-slate-900 bg-white border border-orange-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-bold text-blue-700 mb-1">
                              Short Stay Single / night (₹)
                            </label>
                            <input
                              type="number"
                              min={100}
                              max={50000}
                              step={10}
                              value={editShortSingle}
                              onChange={(e) => setEditShortSingle(Number(e.target.value))}
                              className="w-full px-3 py-2 text-xs font-mono font-bold text-slate-900 bg-white border border-orange-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                            />
                          </div>
                          <button
                            type="button"
                            disabled={actionBusyId === `edit_${h.id}`}
                            onClick={() => void saveInlineEdit(h.id)}
                            className="col-span-2 sm:col-span-1 px-4 py-2 text-xs font-bold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg transition-colors"
                          >
                            {actionBusyId === `edit_${h.id}` ? 'Saving...' : 'Save Live'}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* TAB 1B: MY HOMES & PRIVATE ROOMS ON SITE */}
      {dashboardTab === 'rentals' && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-lg font-bold text-slate-900">
                Your Uploaded Homes &amp; Private Rooms ({myRentals.length})
              </h2>
              <p className="text-xs text-slate-500">
                Active properties appear live inside the Home &amp; Room Rent booking directory.
              </p>
            </div>
            {!isAtRentalLimit ? (
              <button
                type="button"
                onClick={openNewRentalUploadTab}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-xl transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                Upload Home / Room
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setDashboardTab('subscription')}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-xl transition-colors whitespace-nowrap shrink-0"
              >
                Upgrade Plan for More Slots
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {myRentals.length === 0 ? (
            <div className="campus-card rounded-2xl p-10 text-center space-y-3">
              <Home className="w-9 h-9 text-blue-700 mx-auto" />
              <h3 className="font-display text-lg font-bold text-slate-900">
                List a Private Room, Studio, 1 BHK, or 2 BHK Home
              </h3>
              <p className="text-sm text-slate-600 max-w-md mx-auto">
                Your {activeSubscription.planTier} plan includes up to {maxRentalSlots} home &amp;
                private room slots with 0% tenant booking commission.
              </p>
              <button
                type="button"
                onClick={openNewRentalUploadTab}
                className="mt-2 inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-xl transition-colors"
              >
                <Upload className="w-4 h-4" />
                Upload Home or Private Room
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {myRentals.map((r) => {
                const isEditing = editingRentalId === r.id;
                const coverThumb =
                  Array.isArray(r.photoUrls) && r.photoUrls.length > 0 ? r.photoUrls[0] : null;

                return (
                  <div key={r.id} className="campus-card rounded-2xl p-4 sm:p-5 space-y-4">
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                      <div className="flex items-start gap-4 min-w-0">
                        <div className="w-20 h-16 rounded-xl bg-slate-100 border border-slate-200 overflow-hidden shrink-0 flex items-center justify-center">
                          {coverThumb ? (
                            <SafeImage
                              src={coverThumb}
                              alt={r.title}
                              compact
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <Home className="w-6 h-6 text-slate-400" />
                          )}
                        </div>

                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span
                              className={`font-semibold ${
                                r.active ? 'text-emerald-700' : 'text-amber-700'
                              }`}
                            >
                              {r.active ? 'Live on Site' : 'Paused'}
                            </span>
                            <span className="text-slate-300">·</span>
                            <span className="font-semibold text-blue-700">{r.category}</span>
                            <span className="text-slate-300">·</span>
                            <span className="text-slate-500">
                              {r.area}, {r.city}, {r.state}
                            </span>
                          </div>

                          <h3 className="font-display text-base font-bold text-slate-900 truncate">
                            {r.title}
                          </h3>

                          <p className="text-xs text-slate-600 font-mono tabular-nums">
                            {formatINR(r.monthlyRent)}/mo · Deposit {formatINR(r.securityDeposit)} ·
                            Maint. {formatINR(r.maintenanceMonthly)} · {r.availableFrom}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => onViewRentalOnSite(r)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-lg transition-colors whitespace-nowrap"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          View on Site
                        </button>

                        <button
                          type="button"
                          onClick={() =>
                            isEditing ? setEditingRentalId(null) : startRentalInlineEdit(r)
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          {isEditing ? 'Close Edit' : 'Rent & Terms'}
                        </button>

                        <button
                          type="button"
                          disabled={actionBusyId === r.id}
                          onClick={async () => {
                            setActionBusyId(r.id);
                            try {
                              await onToggleRentalActive(r);
                            } finally {
                              setActionBusyId(null);
                            }
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap"
                        >
                          {r.active ? (
                            <>
                              <Pause className="w-3.5 h-3.5" />
                              Pause
                            </>
                          ) : (
                            <>
                              <Play className="w-3.5 h-3.5" />
                              Publish
                            </>
                          )}
                        </button>

                        <button
                          type="button"
                          disabled={actionBusyId === `del_rent_${r.id}`}
                          onClick={async () => {
                            setActionBusyId(`del_rent_${r.id}`);
                            try {
                              await onDeleteOwnerRental(r.id);
                            } finally {
                              setActionBusyId(null);
                            }
                          }}
                          aria-label={`Delete ${r.title}`}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-red-700 bg-white border border-red-200 hover:bg-red-50 rounded-lg transition-colors whitespace-nowrap"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Remove
                        </button>
                      </div>
                    </div>

                    {isEditing && (
                      <div className="pt-4 border-t border-slate-100 bg-slate-50/70 rounded-xl p-4 grid grid-cols-2 sm:grid-cols-5 gap-3 items-end">
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                            Monthly Rent (₹)
                          </label>
                          <input
                            type="number"
                            min={1000}
                            max={250000}
                            step={500}
                            value={editRentalRent}
                            onChange={(e) => setEditRentalRent(Number(e.target.value))}
                            className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-200 rounded-lg"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                            Deposit (₹)
                          </label>
                          <input
                            type="number"
                            min={0}
                            max={500000}
                            step={500}
                            value={editRentalDeposit}
                            onChange={(e) => setEditRentalDeposit(Number(e.target.value))}
                            className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-200 rounded-lg"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                            Maintenance (₹)
                          </label>
                          <input
                            type="number"
                            min={0}
                            max={50000}
                            step={100}
                            value={editRentalMaint}
                            onChange={(e) => setEditRentalMaint(Number(e.target.value))}
                            className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-200 rounded-lg"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                            Availability
                          </label>
                          <input
                            type="text"
                            maxLength={60}
                            value={editRentalAvail}
                            onChange={(e) => setEditRentalAvail(e.target.value)}
                            className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
                          />
                        </div>
                        <button
                          type="button"
                          disabled={actionBusyId === `edit_rent_${r.id}`}
                          onClick={() => void saveRentalInlineEdit(r.id)}
                          className="col-span-2 sm:col-span-1 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg transition-colors"
                        >
                          {actionBusyId === `edit_rent_${r.id}` ? 'Saving...' : 'Save Live'}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* TAB 2: UPLOAD NEW HOSTEL TO SITE */}
      {dashboardTab === 'upload' && (
        <form onSubmit={handleUploadHostelSubmit} className="campus-card rounded-2xl p-6 sm:p-8 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-xl font-bold text-slate-900">
                Upload New Hostel to Site
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Published live to INZO All-India search, Campus Map, and side-by-side comparison.
                ({myHostels.length} of {maxHostelSlots} plan slots used)
              </p>
            </div>
            {isAtListingLimit && (
              <button
                type="button"
                onClick={() => setDashboardTab('subscription')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-lg"
              >
                Plan Limit Reached — Upgrade Plan
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div className="sm:col-span-2 lg:col-span-1">
              <label htmlFor="dash-h-name" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Hostel Name *
              </label>
              <input
                id="dash-h-name"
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
              <label htmlFor="dash-h-state" className="block text-xs font-semibold text-slate-700 mb-1.5">
                1. State / UT *
              </label>
              <IndiaStateSelect
                id="dash-h-state"
                ariaLabel="Hostel State or Union Territory"
                value={stateName}
                includeAllOption={false}
                onChange={handleHostelStateChange}
                className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
            </div>

            <div>
              <label htmlFor="dash-h-city" className="block text-xs font-semibold text-slate-700 mb-1.5">
                2. District / City *
              </label>
              <IndiaDistrictForStateSelect
                id="dash-h-city"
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
              <label htmlFor="dash-h-region" className="block text-xs font-semibold text-slate-700 mb-1.5">
                India Region *
              </label>
              <select
                id="dash-h-region"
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
              <label htmlFor="dash-h-area" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Locality / Area *
              </label>
              <input
                id="dash-h-area"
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
              <label htmlFor="dash-h-policy" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Resident Policy *
              </label>
              <select
                id="dash-h-policy"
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
              <label htmlFor="dash-h-address" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Full Street Address *
              </label>
              <input
                id="dash-h-address"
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
              <label htmlFor="dash-h-warden" className="block text-xs font-semibold text-slate-700 mb-1.5">
                On-site Warden Name *
              </label>
              <input
                id="dash-h-warden"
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
              <label htmlFor="dash-h-campus" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Nearest College / Coaching *
              </label>
              <input
                id="dash-h-campus"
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
              <label htmlFor="dash-h-dist" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Distance to Campus (km)
              </label>
              <input
                id="dash-h-dist"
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
              <label htmlFor="dash-h-curfew" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Curfew &amp; Access Policy *
              </label>
              <input
                id="dash-h-curfew"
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
              <label htmlFor="dash-h-warden-phone" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Warden / Desk Mobile (Unlocked After Booking)
              </label>
              <input
                id="dash-h-warden-phone"
                type="tel"
                maxLength={24}
                value={wardenPhone}
                onChange={(e) => setWardenPhone(e.target.value)}
                placeholder="+91 98765 43210 (defaults to owner mobile)"
                className="w-full px-3.5 py-2.5 text-sm font-mono text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="dash-h-checkin" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Post-Booking Move-In Instructions
              </label>
              <input
                id="dash-h-checkin"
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
              <label htmlFor="dash-h-triple" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Triple / mo (₹)
              </label>
              <input
                id="dash-h-triple"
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
              <label htmlFor="dash-h-twin" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Twin / mo (₹)
              </label>
              <input
                id="dash-h-twin"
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
              <label htmlFor="dash-h-single" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Single / mo (₹)
              </label>
              <input
                id="dash-h-single"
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
              <label htmlFor="dash-h-deposit" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Deposit (₹)
              </label>
              <input
                id="dash-h-deposit"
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
              <label htmlFor="dash-h-beds" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Open Beds
              </label>
              <input
                id="dash-h-beds"
                type="number"
                min={1}
                max={500}
                value={availableBeds}
                onChange={(e) => setAvailableBeds(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
            </div>
          </div>

          {/* Short Stay (Per-Night / 1-Day) Rates */}
          <div className="rounded-xl border border-orange-200/80 bg-orange-50/40 p-4 space-y-2.5">
            <div>
              <p className="text-xs font-extrabold uppercase tracking-[0.06em] text-blue-700">
                Short Stay Rates (Per Night / 1-Day Stay)
              </p>
              <p className="text-[11px] text-slate-600">
                Set your custom nightly rate for 1–29 day stays (₹100–₹50,000/night). Security deposit is ₹0 for short stays.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label htmlFor="dash-h-short-triple" className="block text-xs font-semibold text-slate-700 mb-1">
                  Triple / night (₹)
                </label>
                <input
                  id="dash-h-short-triple"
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
                <label htmlFor="dash-h-short-twin" className="block text-xs font-semibold text-slate-700 mb-1">
                  Twin / night (₹)
                </label>
                <input
                  id="dash-h-short-twin"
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
                <label htmlFor="dash-h-short-single" className="block text-xs font-semibold text-slate-700 mb-1">
                  Single / night (₹)
                </label>
                <input
                  id="dash-h-short-single"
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

          {/* Photos & Walkthrough Video */}
          <div className="pt-2 space-y-4">
            <div>
              <span className="block text-xs font-semibold text-slate-700">
                Hostel Photos &amp; Walkthrough Video
              </span>
              <p className="text-xs text-slate-500 mt-0.5">
                Upload up to 6 room/exterior photos (JPG, PNG, WebP · 8 MB each) and an optional
                walkthrough video (MP4/WebM/MOV · up to 35 MB).
              </p>
            </div>

            {mediaError && (
              <div className="bg-red-50 border border-red-200 text-red-800 text-xs px-3.5 py-2.5 rounded-xl">
                {mediaError}
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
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
                      First photo appears as your hostel cover card on the live site.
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
            <label htmlFor="dash-h-desc" className="block text-xs font-semibold text-slate-700 mb-1.5">
              Hostel Description *
            </label>
            <textarea
              id="dash-h-desc"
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

          <div className="pt-4 border-t border-slate-200 flex flex-wrap items-center justify-between gap-4">
            <p className="text-xs text-slate-600">
              Publishing under active <strong className="text-slate-900">{activeSubscription.planTier}</strong>{' '}
              subscription · 0% student booking fee
            </p>
            <button
              type="submit"
              disabled={submittingHostel || isAtListingLimit || uploadingPhotos || uploadingVideo}
              className="inline-flex items-center justify-center gap-2 px-6 py-3 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-xl transition-colors whitespace-nowrap shrink-0"
            >
              <Upload className="w-4 h-4" />
              {submittingHostel
                ? 'Uploading to Live Site...'
                : uploadingPhotos || uploadingVideo
                ? 'Waiting for Media Upload...'
                : isAtListingLimit
                ? 'Upgrade Plan to Upload More'
                : 'Upload Hostel Live to Site'}
            </button>
          </div>
        </form>
      )}

      {/* TAB 2B: UPLOAD NEW HOME OR PRIVATE ROOM */}
      {dashboardTab === 'upload_rental' && (
        <form onSubmit={handleUploadRentalSubmit} className="campus-card rounded-2xl p-6 sm:p-8 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-xl font-bold text-slate-900">
                Upload Home or Private Room to Site
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Published live in Home &amp; Room Rent with instant booking and protected owner phone unlock.
                ({myRentals.length} of {maxRentalSlots} home/room slots used)
              </p>
            </div>
            {isAtRentalLimit && (
              <button
                type="button"
                onClick={() => setDashboardTab('subscription')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-lg"
              >
                Plan Limit Reached — Upgrade Plan
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div className="sm:col-span-2 lg:col-span-1">
              <label htmlFor="dash-r-title" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Home / Room Title *
              </label>
              <input
                id="dash-r-title"
                type="text"
                required
                minLength={2}
                maxLength={140}
                value={rentalTitle}
                onChange={(e) => setRentalTitle(e.target.value)}
                placeholder="e.g., Sunlit 1 BHK Home Near Metro"
                className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
            </div>

            <div>
              <label htmlFor="dash-r-cat" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Property Type *
              </label>
              <select
                id="dash-r-cat"
                value={rentalCategory}
                onChange={(e) => setRentalCategory(e.target.value as RentalCategory)}
                className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
              >
                {RENTAL_CATEGORY_OPTIONS.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="dash-r-furnishing" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Furnishing *
              </label>
              <select
                id="dash-r-furnishing"
                value={rentalFurnishing}
                onChange={(e) => setRentalFurnishing(e.target.value as FurnishingStatus)}
                className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
              >
                <option value="Fully Furnished">Fully Furnished</option>
                <option value="Semi-Furnished">Semi-Furnished</option>
                <option value="Unfurnished">Unfurnished</option>
              </select>
            </div>

            <div>
              <label htmlFor="dash-r-state" className="block text-xs font-semibold text-slate-700 mb-1.5">
                1. State / UT *
              </label>
              <IndiaStateSelect
                id="dash-r-state"
                ariaLabel="Rental State or Union Territory"
                value={rentalState}
                includeAllOption={false}
                onChange={handleRentalStateChange}
                className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
            </div>

            <div>
              <label htmlFor="dash-r-city" className="block text-xs font-semibold text-slate-700 mb-1.5">
                2. District / City *
              </label>
              <IndiaDistrictForStateSelect
                id="dash-r-city"
                ariaLabel="Rental District or City"
                selectedState={rentalState}
                value={rentalCity}
                includeAllOption={false}
                required
                onChange={setRentalCity}
                className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
            </div>

            <div>
              <label htmlFor="dash-r-region" className="block text-xs font-semibold text-slate-700 mb-1.5">
                India Region *
              </label>
              <select
                id="dash-r-region"
                value={rentalRegion}
                onChange={(e) =>
                  setRentalRegion(e.target.value as Exclude<IndiaRegion, 'All India'>)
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
              <label htmlFor="dash-r-area" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Locality / Area *
              </label>
              <input
                id="dash-r-area"
                type="text"
                required
                minLength={2}
                maxLength={80}
                value={rentalArea}
                onChange={(e) => setRentalArea(e.target.value)}
                placeholder="e.g., Indiranagar, Kothrud"
                className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
            </div>

            <div>
              <label htmlFor="dash-r-landmark" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Nearest Campus / Metro *
              </label>
              <input
                id="dash-r-landmark"
                type="text"
                required
                minLength={2}
                maxLength={120}
                value={rentalLandmark}
                onChange={(e) => setRentalLandmark(e.target.value)}
                placeholder="e.g., Indiranagar Metro (0.5 km)"
                className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
            </div>

            <div>
              <label htmlFor="dash-r-pref" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Tenant Preference *
              </label>
              <select
                id="dash-r-pref"
                value={rentalTenantPref}
                onChange={(e) =>
                  setRentalTenantPref(
                    e.target.value as
                      | 'Students & Working'
                      | 'Families & Students'
                      | 'Bachelors Only'
                      | 'Girls Only'
                      | 'Boys Only'
                  )
                }
                className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
              >
                <option value="Students & Working">Students &amp; Working</option>
                <option value="Families & Students">Families &amp; Students</option>
                <option value="Bachelors Only">Bachelors Only</option>
                <option value="Girls Only">Girls Only</option>
                <option value="Boys Only">Boys Only</option>
              </select>
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="dash-r-address" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Full Property Address *
              </label>
              <input
                id="dash-r-address"
                type="text"
                required
                minLength={5}
                maxLength={200}
                value={rentalAddress}
                onChange={(e) => setRentalAddress(e.target.value)}
                placeholder="Flat/House number, street, apartment name, city"
                className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
            </div>

            <div>
              <label htmlFor="dash-r-avail" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Availability *
              </label>
              <input
                id="dash-r-avail"
                type="text"
                required
                minLength={2}
                maxLength={60}
                value={rentalAvailableFrom}
                onChange={(e) => setRentalAvailableFrom(e.target.value)}
                placeholder="e.g., Immediate Move-In"
                className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3 pt-1">
            <div>
              <label htmlFor="dash-r-rent" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Rent / mo (₹)
              </label>
              <input
                id="dash-r-rent"
                type="number"
                min={1000}
                max={250000}
                step={500}
                value={rentalMonthlyRent}
                onChange={(e) => setRentalMonthlyRent(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums text-slate-900 bg-slate-50 border border-slate-200 rounded-xl"
              />
            </div>
            <div>
              <label htmlFor="dash-r-dep" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Deposit (₹)
              </label>
              <input
                id="dash-r-dep"
                type="number"
                min={0}
                max={500000}
                step={500}
                value={rentalDeposit}
                onChange={(e) => setRentalDeposit(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums text-slate-900 bg-slate-50 border border-slate-200 rounded-xl"
              />
            </div>
            <div>
              <label htmlFor="dash-r-maint" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Maint. / mo (₹)
              </label>
              <input
                id="dash-r-maint"
                type="number"
                min={0}
                max={50000}
                step={100}
                value={rentalMaintenance}
                onChange={(e) => setRentalMaintenance(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums text-slate-900 bg-slate-50 border border-slate-200 rounded-xl"
              />
            </div>
            <div>
              <label htmlFor="dash-r-lease" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Min Lease (mo)
              </label>
              <input
                id="dash-r-lease"
                type="number"
                min={1}
                max={36}
                value={rentalMinLease}
                onChange={(e) => setRentalMinLease(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums text-slate-900 bg-slate-50 border border-slate-200 rounded-xl"
              />
            </div>
            <div>
              <label htmlFor="dash-r-bed" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Bedrooms
              </label>
              <input
                id="dash-r-bed"
                type="number"
                min={1}
                max={10}
                value={rentalBedrooms}
                onChange={(e) => setRentalBedrooms(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums text-slate-900 bg-slate-50 border border-slate-200 rounded-xl"
              />
            </div>
            <div>
              <label htmlFor="dash-r-bath" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Bathrooms
              </label>
              <input
                id="dash-r-bath"
                type="number"
                min={1}
                max={10}
                value={rentalBathrooms}
                onChange={(e) => setRentalBathrooms(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums text-slate-900 bg-slate-50 border border-slate-200 rounded-xl"
              />
            </div>
            <div>
              <label htmlFor="dash-r-sqft" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Area (sq ft)
              </label>
              <input
                id="dash-r-sqft"
                type="number"
                min={80}
                max={10000}
                value={rentalAreaSqFt}
                onChange={(e) => setRentalAreaSqFt(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums text-slate-900 bg-slate-50 border border-slate-200 rounded-xl"
              />
            </div>
          </div>

          <div>
            <span className="block text-xs font-semibold text-slate-700 mb-2">
              Included Home &amp; Room Amenities ({rentalAmenities.length} selected)
            </span>
            <div className="flex flex-wrap gap-2">
              {RENTAL_AMENITIES.map((am) => {
                const active = rentalAmenities.includes(am);
                return (
                  <button
                    key={am}
                    type="button"
                    onClick={() => toggleRentalAmenity(am)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-blue-700 text-white border-blue-700'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {active && <Check className="w-3.5 h-3.5" />}
                    {am}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Optional Photos Upload */}
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                <Camera className="w-4 h-4 text-blue-700" />
                Home / Room Photos ({rentalPhotoUrls.length}/{MAX_PHOTOS_COUNT})
              </span>

              <label
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                  uploadingRentalPhotos || rentalPhotoUrls.length >= MAX_PHOTOS_COUNT
                    ? 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed'
                    : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-100 cursor-pointer'
                }`}
              >
                {uploadingRentalPhotos ? (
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
                  disabled={uploadingRentalPhotos || rentalPhotoUrls.length >= MAX_PHOTOS_COUNT}
                  onChange={(e) => void handleRentalPhotoSelect(e)}
                  className="sr-only"
                />
              </label>
            </div>

            {rentalMediaError && (
              <p className="text-xs text-red-700 font-medium">{rentalMediaError}</p>
            )}

            {rentalPhotoUrls.length > 0 && (
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                {rentalPhotoUrls.map((url, idx) => (
                  <div
                    key={url}
                    className="relative aspect-[4/3] rounded-lg overflow-hidden border border-slate-200 bg-white"
                  >
                    <SafeImage src={url} alt={`Property view ${idx + 1}`} compact className="w-full h-full object-cover" />
                    <button
                      type="button"
                      onClick={() =>
                        setRentalPhotoUrls((prev) => prev.filter((_, index) => index !== idx))
                      }
                      aria-label={`Remove rental photo ${idx + 1}`}
                      className="absolute top-1 right-1 p-1 rounded bg-white/95 text-slate-700 hover:text-red-700 border border-slate-200"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="dash-r-checkin" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Key Handover &amp; Agreement Notes
              </label>
              <input
                id="dash-r-checkin"
                type="text"
                maxLength={400}
                value={rentalCheckInNotes}
                onChange={(e) => setRentalCheckInNotes(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
            </div>
            <div>
              <label htmlFor="dash-r-desc" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Home / Room Description *
              </label>
              <input
                id="dash-r-desc"
                type="text"
                required
                minLength={10}
                maxLength={500}
                value={rentalDescription}
                onChange={(e) => setRentalDescription(e.target.value)}
                placeholder="Describe furnishings, sunlight, kitchen setup, metro/college access..."
                className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
            </div>
          </div>

          <div className="pt-4 border-t border-slate-200 flex flex-wrap items-center justify-between gap-4">
            <p className="text-xs text-slate-600">
              Publishing under active <strong className="text-slate-900">{activeSubscription.planTier}</strong>{' '}
              subscription · 0% brokerage or booking fee
            </p>
            <button
              type="submit"
              disabled={submittingRental || isAtRentalLimit || uploadingRentalPhotos}
              className="inline-flex items-center justify-center gap-2 px-6 py-3 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-xl transition-colors whitespace-nowrap shrink-0"
            >
              <Upload className="w-4 h-4" />
              {submittingRental
                ? 'Publishing Home / Room...'
                : uploadingRentalPhotos
                ? 'Waiting for Photo Upload...'
                : isAtRentalLimit
                ? 'Upgrade Plan to Upload More'
                : 'Publish Home / Room Live'}
            </button>
          </div>
        </form>
      )}

      {/* TAB 3: STUDENT & TENANT BOOKINGS */}
      {dashboardTab === 'bookings' && (
        <section className="campus-card rounded-2xl p-6 sm:p-8 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-lg font-bold text-slate-900">
                Student &amp; Tenant Bookings ({totalBookingsCount})
              </h2>
              <p className="text-xs text-slate-500">
                Verified reservations across your hostels and homes / private rooms, with phone &amp; email.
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

          {notifications.length > 0 && (
            <BookingNotificationsPanel
              heading="Owner Booking Notifications"
              subtitle="Instant alerts when students or tenants book or cancel your hostels, homes, and private rooms"
              notifications={notifications}
              onMarkRead={(id) => {
                if (onMarkNotificationRead) {
                  return onMarkNotificationRead(id);
                }
              }}
              onMarkAllRead={() => {
                if (onMarkAllNotificationsRead) {
                  return onMarkAllNotificationsRead();
                }
              }}
            />
          )}

          {totalBookingsCount > 0 && (
            <div
              role="group"
              aria-label="Filter incoming bookings"
              className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg"
            >
              <button
                type="button"
                onClick={() => setBookingSubTab('all')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                  bookingSubTab === 'all' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                All ({totalBookingsCount})
              </button>
              <button
                type="button"
                onClick={() => setBookingSubTab('hostels')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                  bookingSubTab === 'hostels' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                Hostel Beds ({ownerBookings.length})
              </button>
              <button
                type="button"
                onClick={() => setBookingSubTab('rentals')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                  bookingSubTab === 'rentals' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                Homes &amp; Rooms ({ownerRentalBookings.length})
              </button>
            </div>
          )}

          {loadingOwnerBookings ? (
            <div className="space-y-3">
              <div className="h-28 bg-slate-100 rounded-xl animate-pulse" />
              <div className="h-28 bg-slate-100 rounded-xl animate-pulse" />
            </div>
          ) : totalBookingsCount === 0 ? (
            <div className="border border-slate-200 rounded-2xl p-10 text-center space-y-2">
              <Calendar className="w-7 h-7 text-slate-400 mx-auto" />
              <p className="text-sm font-semibold text-slate-800">
                No bookings received yet
              </p>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                When students book a hostel bed or tenants reserve your home/private room, their
                reservation details and mobile number appear here automatically.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {(bookingSubTab === 'all' || bookingSubTab === 'rentals') &&
                ownerRentalBookings.map((rb) => {
                  const isConfirmed = rb.status === 'Confirmed';
                  const totalDue = rb.monthlyRent + rb.maintenanceMonthly + rb.securityDeposit;
                  const safeTelHref = sanitizeTelHref(rb.tenantPhone || '');

                  return (
                    <div
                      key={rb.id}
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
                              {rb.status}
                            </span>
                            <span className="text-slate-300">·</span>
                            <span className="font-semibold text-blue-700">{rb.category}</span>
                            <span className="text-slate-300">·</span>
                            <span className="font-mono text-slate-500">Ref #{rb.id.slice(-6)}</span>
                            <span className="text-slate-300">·</span>
                            <span className="font-semibold text-slate-800">{rb.rentalTitle}</span>
                          </div>

                          <h3 className="font-display text-base font-bold text-slate-900">
                            {rb.tenantName}
                          </h3>

                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                            <span className="tabular-nums">
                              Move-in {rb.moveInDate} · {rb.leaseMonths} months · {rb.occupantsCount}{' '}
                              {rb.occupantsCount === 1 ? 'occupant' : 'occupants'}
                            </span>
                          </div>
                        </div>

                        <div className="sm:text-right shrink-0">
                          <p className="font-mono text-base font-bold text-slate-900 tabular-nums">
                            {formatINR(rb.monthlyRent)}
                            <span className="font-sans text-xs font-normal text-slate-500">/mo</span>
                          </p>
                          <p className="font-mono text-[11px] text-slate-500 tabular-nums">
                            Maint. {formatINR(rb.maintenanceMonthly)} · Deposit{' '}
                            {formatINR(rb.securityDeposit)} · Move-in {formatINR(totalDue)}
                          </p>
                        </div>
                      </div>

                      <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          {rb.tenantPhone && (
                            <>
                              <a
                                href={safeTelHref}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors tabular-nums"
                              >
                                <Phone className="w-3.5 h-3.5" />
                                {rb.tenantPhone}
                              </a>
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    await navigator.clipboard.writeText(rb.tenantPhone || '');
                                    setCopiedBookingPhoneId(rb.id);
                                    window.setTimeout(() => setCopiedBookingPhoneId(null), 1800);
                                  } catch {
                                    // Clipboard unavailable
                                  }
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 hover:bg-slate-100 rounded-lg transition-colors"
                              >
                                {copiedBookingPhoneId === rb.id ? (
                                  <Check className="w-3.5 h-3.5 text-emerald-700" />
                                ) : (
                                  <Copy className="w-3.5 h-3.5" />
                                )}
                                {copiedBookingPhoneId === rb.id ? 'Copied' : 'Copy Mobile'}
                              </button>
                            </>
                          )}

                          {rb.tenantEmail && (
                            <a
                              href={sanitizeMailtoHref(rb.tenantEmail)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-blue-700 bg-blue-50/70 border border-blue-200/80 hover:bg-blue-50 rounded-lg transition-colors"
                            >
                              <Mail className="w-3.5 h-3.5" />
                              {rb.tenantEmail}
                            </a>
                          )}
                        </div>

                        {rb.notes && (
                          <p className="text-xs text-slate-600">
                            Note: <span className="text-slate-900">{rb.notes}</span>
                          </p>
                        )}
                      </div>
                    </div>
                  );
                })}

              {(bookingSubTab === 'all' || bookingSubTab === 'hostels') &&
                ownerBookings.map((bk) => {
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
                            <span className="font-mono text-slate-500">Ref #{bk.id.slice(-6)}</span>
                            <span className="text-slate-300">·</span>
                            <span className="font-semibold text-slate-800">{bk.hostelName}</span>
                          </div>

                          <h3 className="font-display text-base font-bold text-slate-900">
                            {bk.studentName}
                          </h3>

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
                                <span className="font-sans text-xs font-normal text-slate-500"> total</span>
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
                                <span className="font-sans text-xs font-normal text-slate-500">/mo</span>
                              </p>
                              <p className="font-mono text-[11px] text-slate-500 tabular-nums">
                                Deposit {formatINR(bk.securityDeposit)} · Move-in {formatINR(totalDue)}
                              </p>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          {bk.studentPhone && (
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
        </section>
      )}

      {/* TAB 4: SUBSCRIPTION & PLANS */}
      {dashboardTab === 'subscription' && (
        <div className="space-y-6">
          <section className="campus-card rounded-2xl p-6 sm:p-8 space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
              <div>
                <p className="text-xs font-semibold text-emerald-700">
                  Active Owner Subscription · Hostels + Homes &amp; Rooms · 0% Commission
                </p>
                <h2 className="mt-1 font-display text-xl font-bold text-slate-900">
                  {activeSubscription.businessName} — {activeSubscription.planTier} Plan
                </h2>
                <p className="mt-1 text-xs text-slate-600 tabular-nums">
                  {formatINR(activeSubscription.amountINR)} /{' '}
                  {activeSubscription.billingCycle === 'Monthly' ? 'month' : 'year'} · Next renewal{' '}
                  {activeSubscription.renewalDate} · {myHostels.length}/{maxHostelSlots} hostels &amp;{' '}
                  {myRentals.length}/{maxRentalSlots} homes/rooms used
                  {activeSubscription.gstOrRegNo ? ` · Reg: ${activeSubscription.gstOrRegNo}` : ''}
                </p>
                {activeSubscription.paymentStatus === 'Paid' && (
                  <p className="mt-1.5 text-[11px] font-mono text-emerald-800">
                    Last Payment Verified: {activeSubscription.receiptNo || activeSubscription.paymentId}{' '}
                    ({activeSubscription.paymentMethod || 'Online'} via{' '}
                    {(activeSubscription.paymentGateway || 'gateway').toUpperCase()})
                  </p>
                )}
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
                {actionBusyId === 'cancel_sub' ? 'Cancelling...' : 'Cancel Subscription'}
              </button>
            </div>

            <div className="pt-4 border-t border-slate-200 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-700">
                  Switch or upgrade subscription tier (via secure checkout)
                </span>
                <div className="inline-flex items-center gap-1 p-0.5 bg-slate-100 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setBillingCycle('Monthly')}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md ${
                      billingCycle === 'Monthly' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    Monthly
                  </button>
                  <button
                    type="button"
                    onClick={() => setBillingCycle('Annual')}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md ${
                      billingCycle === 'Annual' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    Annual
                  </button>
                </div>
              </div>

              {appSettings?.offersBannerText && (
                <div className="rounded-xl bg-orange-50 border border-orange-200 px-4 py-2 text-xs font-semibold text-blue-900">
                  {appSettings.offersBannerText}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {visibleManagePlans.map((plan) => {
                  const isCurrent =
                    activeSubscription.planTier === plan.tier &&
                    activeSubscription.billingCycle === billingCycle;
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
                      disabled={
                        isCurrent ||
                        plan.enabled === false ||
                        actionBusyId === `plan_${plan.tier}`
                      }
                      onClick={() => handlePlanSwitch(plan)}
                      className={`p-4 rounded-xl border text-left transition-colors ${
                        isCurrent
                          ? 'bg-blue-50/40 border-blue-700 ring-1 ring-blue-700'
                          : 'bg-white border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <p className="text-sm font-semibold text-slate-900">{displayLabel}</p>
                        {plan.offerActive && plan.offerLabel && (
                          <span className="px-1.5 py-0.5 text-[10px] font-bold bg-orange-100 text-blue-800 rounded">
                            {plan.offerLabel}
                          </span>
                        )}
                      </div>
                      <p className="font-mono text-xs text-slate-600 tabular-nums mt-0.5">
                        {formatINR(price)}/{billingCycle === 'Monthly' ? 'mo' : 'yr'}
                        {basePrice > price && (
                          <span className="ml-1.5 text-slate-400 line-through">
                            {formatINR(basePrice)}
                          </span>
                        )}{' '}
                        · {plan.maxHostels === 1 ? '1 hostel' : `${plan.maxHostels} hostels`} +{' '}
                        {plan.maxRentals} homes/rooms
                      </p>
                      <p className="mt-2 text-xs font-semibold text-blue-700">
                        {isCurrent
                          ? 'Current Plan'
                          : plan.enabled === false
                          ? 'Paused by Admin'
                          : `Pay & Switch to ${displayLabel}`}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>
          </section>

          {/* Payment History & Receipts */}
          <section className="campus-card rounded-2xl p-6 sm:p-8 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-lg font-bold text-slate-900 flex items-center gap-2">
                  <Receipt className="w-4 h-4 text-emerald-700" />
                  Payment History &amp; Receipts ({paymentHistory.length})
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Verified transactions and downloadable subscription payment receipts.
                </p>
              </div>
            </div>

            {paymentHistory.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 p-6 text-center text-xs text-slate-500">
                No payment receipts recorded for this account yet.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                {paymentHistory.map((item) => (
                  <div
                    key={item.id}
                    className="p-4 bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-bold text-slate-900">
                          {item.receiptNo}
                        </span>
                        <span className="font-semibold text-emerald-700">
                          {item.status}
                        </span>
                        <span className="text-slate-400">·</span>
                        <span className="text-slate-700 font-medium">
                          {item.planTier} ({item.billingCycle})
                        </span>
                      </div>
                      <p className="text-slate-500">
                        {item.paymentDetailLabel} ·{' '}
                        <span className="uppercase font-mono text-[11px]">
                          {item.paymentGateway}
                        </span>{' '}
                        · Payment ID: <span className="font-mono">{item.paymentId}</span>
                      </p>
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      <div className="sm:text-right">
                        <p className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                          {formatINR(item.amountINR)}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {new Date(item.paidAtIso).toLocaleDateString('en-IN')}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          downloadPaymentReceiptFile({
                            receiptNo: item.receiptNo,
                            businessName: item.businessName,
                            ownerName: item.ownerName,
                            email: item.email,
                            planTier: item.planTier,
                            billingCycle: item.billingCycle,
                            amountINR: item.amountINR,
                            paymentGateway: item.paymentGateway,
                            paymentMethod: item.paymentMethod,
                            paymentDetailLabel: item.paymentDetailLabel,
                            orderId: item.orderId,
                            paymentId: item.paymentId,
                            paidAtIso: item.paidAtIso,
                          })
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 hover:bg-slate-100 rounded-lg transition-colors"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Receipt
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
    );
  }

  return (
    <>
      {mainContent}

      {paymentCheckout && user && (
        <SubscriptionPaymentModal
          open={true}
          user={user}
          planTier={paymentCheckout.planTier}
          billingCycle={paymentCheckout.billingCycle}
          amountINR={paymentCheckout.amountINR}
          originalAmountINR={(() => {
            const spec = effectivePlans.find((p) => p.tier === paymentCheckout.planTier);
            return paymentCheckout.billingCycle === 'Annual'
              ? spec?.baseAnnualPrice
              : spec?.baseMonthlyPrice;
          })()}
          offerLabel={(() => {
            const spec = effectivePlans.find((p) => p.tier === paymentCheckout.planTier);
            return spec?.offerActive ? spec.offerLabel : undefined;
          })()}
          annualDiscountPercent={annualDiscountPct}
          ownerName={paymentCheckout.ownerName}
          businessName={paymentCheckout.businessName}
          phone={paymentCheckout.phone}
          gstOrRegNo={
            paymentCheckout.purpose === 'new_subscription'
              ? paymentCheckout.gstOrRegNo
              : paymentCheckout.subscription.gstOrRegNo
          }
          purpose={paymentCheckout.purpose}
          onClose={() => setPaymentCheckout(null)}
          onPendingPaymentSubmitted={async (pending) => {
            await onActivateSubscription({
              planTier: pending.planTier,
              billingCycle: pending.billingCycle,
              amountINR: pending.amountINR,
              ownerName: paymentCheckout.ownerName,
              businessName: paymentCheckout.businessName,
              phone: paymentCheckout.phone,
              gstOrRegNo:
                paymentCheckout.purpose === 'new_subscription'
                  ? paymentCheckout.gstOrRegNo
                  : paymentCheckout.subscription.gstOrRegNo,
              pendingPayment: pending,
            });
            setSuccessMsg(
              `Payment reference ${pending.paymentId} submitted for ${pending.planTier} (${pending.billingCycle}) — Pending Admin verification.`
            );
          }}
          onPaymentVerified={async (result) => {
            if (paymentCheckout.purpose === 'new_subscription') {
              setSubscribing(true);
              try {
                await onActivateSubscription({
                  planTier: result.planTier,
                  billingCycle: result.billingCycle,
                  amountINR: result.amountINR,
                  ownerName: paymentCheckout.ownerName,
                  businessName: paymentCheckout.businessName,
                  phone: paymentCheckout.phone,
                  gstOrRegNo: paymentCheckout.gstOrRegNo,
                  payment: result,
                });
                setSuccessMsg(
                  `${result.planTier} (${result.billingCycle}) subscription activated! Receipt ${result.receiptNo} saved.`
                );
                setDashboardTab(
                  myHostels.length === 0 && myRentals.length === 0 ? 'upload_rental' : 'hostels'
                );
              } finally {
                setSubscribing(false);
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
    </>
  );
}
