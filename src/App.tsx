import {
  lazy,
  startTransition,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { Building2, Home } from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { BrandSplashIntro } from './components/BrandSplashIntro';
import { FooterPortalMenu } from './components/FooterPortalMenu';
import { Header } from './components/Header';
import { InzoLogo } from './components/InzoLogo';
import type { OwnerRegistrationInput } from './components/HostelOwnerModal';
import type { CreateRentalBookingInput } from './components/HomeRentalsView';
import { HostelsView } from './components/HostelsView';
import type {
  OwnerRentalInput,
  OwnerSubscribeInput,
} from './components/OwnerDashboardView';
import { shouldShowStartupSplash } from './lib/splashConfig';

const AdminPanelView = lazy(() =>
  import('./components/AdminPanelView').then((m) => ({ default: m.AdminPanelView }))
);
const StaffPortalView = lazy(() =>
  import('./components/StaffPortalView').then((m) => ({ default: m.StaffPortalView }))
);
const BookingsView = lazy(() =>
  import('./components/BookingsView').then((m) => ({ default: m.BookingsView }))
);
const HostelDetailModal = lazy(() =>
  import('./components/HostelDetailModal').then((m) => ({ default: m.HostelDetailModal }))
);
const HostelOwnerModal = lazy(() =>
  import('./components/HostelOwnerModal').then((m) => ({ default: m.HostelOwnerModal }))
);
const HomeRentalsView = lazy(() =>
  import('./components/HomeRentalsView').then((m) => ({ default: m.HomeRentalsView }))
);
const OwnerDashboardView = lazy(() =>
  import('./components/OwnerDashboardView').then((m) => ({ default: m.OwnerDashboardView }))
);
const ProfileView = lazy(() =>
  import('./components/ProfileView').then((m) => ({ default: m.ProfileView }))
);
const IndiaComplianceModal = lazy(() =>
  import('./components/IndiaComplianceModal').then((m) => ({ default: m.IndiaComplianceModal }))
);
const StayRequestModal = lazy(() =>
  import('./components/StayRequestModal').then((m) => ({ default: m.StayRequestModal }))
);
const PartnerEarningsView = lazy(() =>
  import('./components/PartnerEarningsView').then((m) => ({ default: m.PartnerEarningsView }))
);
import type { ComplianceTab } from './components/IndiaComplianceModal';
import type { VerifiedPartnerKycFormPayload } from './components/PartnerKycOnboardingSection';
import { buildPartnerApplicationDoc } from './lib/partnerKyc';
import { buildUserDataExportPayload } from './lib/indiaCompliance';
import {
  clampNightlyRateINR,
  clampShortStayDays,
  type StayDurationMode,
} from './lib/hostelStayDuration';
import type {
  GrievanceCategory,
  StayRequest,
  StayRequestPropertyType,
} from './types/campus';
import {
  HOSTEL_CATALOG,
  getCuratedHostelOwnerContact,
  ownerRecordToHostelListing,
} from './data/hostels';
import {
  findIndianLocationMeta,
  getDistrictsForState,
} from './data/indiaDistricts';
import {
  RENTAL_CATALOG,
  ownerRecordToRentalListing,
} from './data/rentals';
import {
  OperationType,
  auth,
  clampText,
  db,
  handleFirestoreError,
  isFirestoreOfflineError,
  sanitizeId,
  signInWithGoogle,
  signOutAccount,
} from './lib/firebase';
import {
  canRunAuthenticatedQuery,
  formatAuthErrorMessage,
  isSilentPopupCancelError,
  resolveStoredSessionRole,
} from './lib/authSessionGate';
import {
  buildCancellationBookingNotifications,
  buildHostelBookingNotifications,
  buildRentalBookingNotifications,
  sortNotificationsNewestFirst,
  type BookingNotificationDraft,
} from './lib/bookingNotifications';
import {
  attachNotificationAudioUnlockListeners,
  detectNewUnreadNotifications,
  playBookingNotificationSound,
  unlockNotificationAudio,
} from './lib/notificationSound';
import {
  evaluateLoginDateAccess,
  getCurrentTimeLabel,
  getTodayIsoDate,
} from './lib/loginDates';
import {
  DEFAULT_APP_SETTINGS,
  type AppAuthUser,
  type AppSettings,
  type BillingCycle,
  type BookingNotification,
  type HostelBooking,
  type HostelListing,
  type HostelOwnerContact,
  type HostelReview,
  type LoginLogRecord,
  type LoginRole,
  type NavTab,
  type OwnerEmailDispatchResult,
  type OwnerHostelRecord,
  type OwnerPlanTier,
  type OwnerRentalContact,
  type OwnerRentalRecord,
  type OwnerSubscription,
  type PaymentVerificationResult,
  type RentalBooking,
  type RentalListing,
  type RoomType,
  type RoommateProfile,
  type SubscriptionPaymentRecord,
  type UserPrivateProfile,
} from './types/campus';

const PRIMARY_ADMIN_EMAIL = 'krprakash820@gmail.com';
const ROLE_STORAGE_PREFIX = 'campusnest_session_role_';

function readStoredRole(uid: string): LoginRole | null {
  const key = `${ROLE_STORAGE_PREFIX}${uid}`;
  for (const getStorage of [() => window.localStorage, () => window.sessionStorage]) {
    try {
      const val = getStorage().getItem(key);
      if (val === 'user' || val === 'owner' || val === 'staff' || val === 'admin') {
        return val;
      }
    } catch {
      // Ignore storage access errors (e.g., restricted iframe or private mode)
    }
  }
  return null;
}

function writeStoredRole(uid: string | undefined | null, role: LoginRole | null): void {
  if (!uid) return;
  const key = `${ROLE_STORAGE_PREFIX}${uid}`;
  for (const getStorage of [() => window.localStorage, () => window.sessionStorage]) {
    try {
      if (role) {
        getStorage().setItem(key, role);
      } else {
        getStorage().removeItem(key);
      }
    } catch {
      // Ignore storage access errors
    }
  }
}

function toGoogleAuthUser(fbUser: User, role: LoginRole | null): AppAuthUser {
  return {
    uid: fbUser.uid,
    email: fbUser.email,
    displayName: fbUser.displayName,
    phoneNumber: fbUser.phoneNumber,
    photoURL: fbUser.photoURL,
    emailVerified: fbUser.emailVerified,
    authProvider: 'google',
    role: role ?? undefined,
    getIdToken: () => fbUser.getIdToken(),
  };
}

function getMillis(ts?: { toMillis?: () => number } | number): number {
  if (!ts) return 0;
  if (typeof ts === 'number') return ts;
  if (typeof ts.toMillis !== 'function') return 0;
  try {
    return ts.toMillis();
  } catch {
    return 0;
  }
}

function toFirestoreNotificationPayload(draft: BookingNotificationDraft) {
  const { id: _ignoredId, ...fields } = draft;
  return {
    ...fields,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

export default function App() {
  const [showStartupSplash, setShowStartupSplash] = useState<boolean>(() =>
    typeof window === 'undefined' ? false : shouldShowStartupSplash(window.location.search)
  );
  const handleSplashComplete = useCallback(() => {
    setShowStartupSplash(false);
  }, []);
  const [activeTab, setActiveTab] = useState<NavTab>('hostels');
  const [selectedState, setSelectedState] = useState<string>('All States');
  const [selectedCity, setSelectedCity] = useState<string>('All Cities');
  const [selectedHostel, setSelectedHostel] = useState<HostelListing | null>(null);
  const [selectedRentalForView, setSelectedRentalForView] = useState<RentalListing | null>(null);
  const [ownerModalOpen, setOwnerModalOpen] = useState(false);
  const [stayRequestModal, setStayRequestModal] = useState<{
    open: boolean;
    propertyType: StayRequestPropertyType;
  }>({ open: false, propertyType: 'Any Hostel or Room' });
  const [myStayRequests, setMyStayRequests] = useState<StayRequest[]>([]);
  const [complianceModal, setComplianceModal] = useState<{
    open: boolean;
    tab: ComplianceTab;
    category?: GrievanceCategory;
    listingId?: string;
    subject?: string;
  }>({ open: false, tab: 'privacy' });

  const openComplianceModal = useCallback(
    (
      tab: ComplianceTab,
      listingId?: string,
      subject?: string,
      category?: GrievanceCategory
    ) => {
      setComplianceModal({ open: true, tab, listingId, subject, category });
    },
    []
  );

  const handleChangeState = useCallback((nextState: string) => {
    setSelectedState(nextState);
    if (nextState === 'All States') {
      setSelectedCity('All Cities');
      return;
    }
    const districts = getDistrictsForState(nextState);
    setSelectedCity((prevCity) => {
      if (prevCity === 'All Cities') return 'All Cities';
      const stillInState = districts.some(
        (d) => d.toLowerCase() === prevCity.toLowerCase()
      );
      return stillInState ? prevCity : 'All Cities';
    });
  }, []);

  const handleChangeCity = useCallback((nextCity: string, fallbackState?: string) => {
    setSelectedCity(nextCity);
    if (nextCity === 'All Cities') return;
    const meta = findIndianLocationMeta(nextCity);
    if (meta) {
      setSelectedState(meta.state);
    } else if (fallbackState && fallbackState !== 'All States') {
      setSelectedState(fallbackState);
    }
  }, []);

  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [activeRole, setActiveRole] = useState<LoginRole | null>(null);
  const signInInProgressRef = useRef(false);
  const forceAccountSelectNextRef = useRef(false);
  const [authReady, setAuthReady] = useState(false);
  const [signingInRole, setSigningInRole] = useState<LoginRole | null>(null);
  const user = useMemo<AppAuthUser | null>(
    () => (firebaseUser && activeRole ? toGoogleAuthUser(firebaseUser, activeRole) : null),
    [firebaseUser, activeRole]
  );

  const [authToast, setAuthToast] = useState<string>('');
  const [appSettings, setAppSettings] = useState<AppSettings>(DEFAULT_APP_SETTINGS);
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [gmpQuotaExceeded, setGmpQuotaExceeded] = useState(false);
  const [themeId, setThemeId] = useState<'sunset' | 'emerald' | 'sapphire' | 'garnet'>(() => {
    try {
      const saved = window.localStorage.getItem('campusnest_theme');
      if (
        saved === 'sunset' ||
        saved === 'emerald' ||
        saved === 'sapphire' ||
        saved === 'garnet'
      ) {
        return saved;
      }
    } catch {
      // Ignore storage access errors
    }
    return 'sunset';
  });

  useEffect(() => {
    if (themeId === 'sunset') {
      document.documentElement.removeAttribute('data-theme');
    } else {
      document.documentElement.setAttribute('data-theme', themeId);
    }
    try {
      window.localStorage.setItem('campusnest_theme', themeId);
    } catch {
      // Ignore storage access errors
    }
  }, [themeId]);

  useEffect(() => {
    const handleGmpQuota = () => setGmpQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', handleGmpQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', handleGmpQuota);
  }, []);

  const [reviews, setReviews] = useState<HostelReview[]>([]);
  const [publicOwnerHostels, setPublicOwnerHostels] = useState<OwnerHostelRecord[]>([]);
  const [myOwnerHostels, setMyOwnerHostels] = useState<OwnerHostelRecord[]>([]);
  const [publicOwnerRentals, setPublicOwnerRentals] = useState<OwnerRentalRecord[]>([]);
  const [myOwnerRentals, setMyOwnerRentals] = useState<OwnerRentalRecord[]>([]);
  const [mySubscriptions, setMySubscriptions] = useState<OwnerSubscription[]>([]);
  const [myPaymentHistory, setMyPaymentHistory] = useState<SubscriptionPaymentRecord[]>([]);
  const [myProfile, setMyProfile] = useState<RoommateProfile | null>(null);
  const [privateProfile, setPrivateProfile] = useState<UserPrivateProfile | null>(null);

  const [bookings, setBookings] = useState<HostelBooking[]>([]);
  const [rentalBookings, setRentalBookings] = useState<RentalBooking[]>([]);
  const [loadingBookings, setLoadingBookings] = useState(false);
  const [ownerBookings, setOwnerBookings] = useState<HostelBooking[]>([]);
  const [ownerRentalBookings, setOwnerRentalBookings] = useState<RentalBooking[]>([]);
  const [loadingOwnerBookings, setLoadingOwnerBookings] = useState(false);
  const [ownerContactsByHostelId, setOwnerContactsByHostelId] = useState<
    Record<string, HostelOwnerContact>
  >({});
  const [ownerRentalContactsByRentalId, setOwnerRentalContactsByRentalId] = useState<
    Record<string, OwnerRentalContact>
  >({});
  const [myLoginLogs, setMyLoginLogs] = useState<LoginLogRecord[]>([]);
  const [bookingNotifications, setBookingNotifications] = useState<BookingNotification[]>([]);
  const [openOwnerBookingsSignal, setOpenOwnerBookingsSignal] = useState(0);

  const handleExportMyData = useCallback(() => {
    if (!user) return;
    const payload = buildUserDataExportPayload({
      uid: user.uid,
      email: user.email || '',
      displayName: myProfile?.displayName || user.displayName || '',
      publicProfile: myProfile,
      privateProfile,
      bookings: [...bookings, ...rentalBookings],
      loginLogs: myLoginLogs,
      grievances: [],
    });
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `inzo-my-data-dpdp-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }, [user, myProfile, privateProfile, bookings, rentalBookings, myLoginLogs]);

  const isPrimaryAdmin = Boolean(
    firebaseUser &&
      firebaseUser.emailVerified &&
      firebaseUser.email?.toLowerCase() === PRIMARY_ADMIN_EMAIL
  );
  const isAdmin = Boolean(isPrimaryAdmin && activeRole === 'admin');

  const activeSubscription = useMemo(
    () => mySubscriptions.find((s) => s.status === 'Active') ?? null,
    [mySubscriptions]
  );

  const allHostels = useMemo(() => {
    const ownerListings = publicOwnerHostels
      .filter((record) => record.active)
      .map(ownerRecordToHostelListing);
    return [...ownerListings, ...HOSTEL_CATALOG];
  }, [publicOwnerHostels]);

  const allRentals = useMemo(() => {
    const ownerListings = publicOwnerRentals
      .filter((record) => record.active)
      .map(ownerRecordToRentalListing);
    return [...ownerListings, ...RENTAL_CATALOG];
  }, [publicOwnerRentals]);

  // Auth Readiness Gate (Strictly separate User / Owner / Admin Google Sessions)
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (fbUser) => {
      // Wait for handleSignIn to finish admin/schedule validation before activating session
      if (signInInProgressRef.current) {
        return;
      }

      if (!fbUser) {
        setFirebaseUser(null);
        setActiveRole(null);
        setAuthReady(true);
        return;
      }

      const resolution = resolveStoredSessionRole({
        storedRole: readStoredRole(fbUser.uid),
        emailVerified: fbUser.emailVerified,
        email: fbUser.email,
        primaryAdminEmail: PRIMARY_ADMIN_EMAIL,
      });

      if (!resolution.allowSession || !resolution.role) {
        if (resolution.shouldClearStoredRole) {
          writeStoredRole(fbUser.uid, null);
        }
        setFirebaseUser(null);
        setActiveRole(null);
        setAuthReady(true);
        if (resolution.shouldSignOut) {
          void signOutAccount();
        }
        return;
      }

      setFirebaseUser(fbUser);
      setActiveRole(resolution.role);
      if (resolution.role === 'admin') {
        setActiveTab((prev) => (prev === 'hostels' ? 'admin' : prev));
      } else if (resolution.role === 'staff') {
        setActiveTab((prev) => (prev === 'hostels' ? 'staff' : prev));
      } else if (resolution.role === 'owner') {
        setActiveTab((prev) => (prev === 'hostels' ? 'owner' : prev));
      }
      setAuthReady(true);
    });
    return unsubscribe;
  }, []);

  // Clear user-scoped state when signed out or when no active role is bound
  useEffect(() => {
    if (!authReady || (user && activeRole)) return;
    setMyProfile(null);
    setPrivateProfile(null);
    setBookings([]);
    setRentalBookings([]);
    setOwnerBookings([]);
    setOwnerRentalBookings([]);
    setOwnerContactsByHostelId({});
    setOwnerRentalContactsByRentalId({});
    setMyOwnerHostels([]);
    setMyOwnerRentals([]);
    setMySubscriptions([]);
    setMyPaymentHistory([]);
    setMyLoginLogs([]);
    setBookingNotifications([]);
    setMyStayRequests([]);
  }, [authReady, user, activeRole]);

  const refreshAppSettings = useCallback(async () => {
    try {
      const snap = await getDoc(doc(db, 'app_settings', 'global'));
      if (snap.exists()) {
        const data = snap.data() as Partial<AppSettings>;
        setAppSettings({
          ...DEFAULT_APP_SETTINGS,
          ...data,
        });
      }
      return true;
    } catch (error) {
      if (isFirestoreOfflineError(error)) {
        return false;
      }
      console.error('Could not load platform settings:', error);
      return true;
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    let retryTimer: number | undefined;
    const loadSettings = async (attempt: number) => {
      const ok = await refreshAppSettings();
      if (!ok && !cancelled && attempt < 2) {
        retryTimer = window.setTimeout(() => {
          void loadSettings(attempt + 1);
        }, 4000 * (attempt + 1));
      }
    };
    void loadSettings(0);
    return () => {
      cancelled = true;
      if (retryTimer !== undefined) {
        window.clearTimeout(retryTimer);
      }
    };
  }, [refreshAppSettings]);

  const refreshPublicOwnerHostels = useCallback(async () => {
    const path = 'owner_hostels';
    try {
      const snap = await getDocs(
        query(collection(db, path), where('active', '==', true), limit(50))
      );
      const list = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<OwnerHostelRecord, 'id'>) }))
        .sort((a, b) => getMillis(b.createdAt) - getMillis(a.createdAt));
      setPublicOwnerHostels(list);
    } catch (error) {
      if (!isFirestoreOfflineError(error)) {
        console.error('Could not load partner hostels:', error);
      }
    }
  }, []);

  const publicRentalsLoadedRef = useRef(false);

  const refreshPublicOwnerRentals = useCallback(async () => {
    const path = 'owner_rentals';
    publicRentalsLoadedRef.current = true;
    try {
      const snap = await getDocs(
        query(collection(db, path), where('active', '==', true), limit(50))
      );
      const list = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<OwnerRentalRecord, 'id'>) }))
        .sort((a, b) => getMillis(b.createdAt) - getMillis(a.createdAt));
      setPublicOwnerRentals(list);
    } catch (error) {
      if (!isFirestoreOfflineError(error)) {
        console.error('Could not load partner homes & rooms:', error);
      }
    }
  }, []);

  useEffect(() => {
    void refreshPublicOwnerHostels();
    let timeoutId: number | undefined;
    let idleId: number | undefined;
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };

    const loadRentalsIfNeeded = () => {
      if (!publicRentalsLoadedRef.current) {
        void refreshPublicOwnerRentals();
      }
    };

    if (typeof win.requestIdleCallback === 'function') {
      idleId = win.requestIdleCallback(loadRentalsIfNeeded, { timeout: 600 });
    } else {
      timeoutId = window.setTimeout(loadRentalsIfNeeded, 300);
    }

    return () => {
      if (idleId !== undefined && typeof win.cancelIdleCallback === 'function') {
        win.cancelIdleCallback(idleId);
      }
      if (timeoutId !== undefined) {
        window.clearTimeout(timeoutId);
      }
    };
  }, [refreshPublicOwnerHostels, refreshPublicOwnerRentals]);

  useEffect(() => {
    if (activeTab === 'rentals' && !publicRentalsLoadedRef.current) {
      void refreshPublicOwnerRentals();
    }
  }, [activeTab, refreshPublicOwnerRentals]);

  const refreshReviews = useCallback(async () => {
    const path = 'reviews';
    try {
      const snap = await getDocs(
        query(
          collection(db, path),
          where('rating', '>=', 1),
          where('rating', '<=', 5),
          limit(100)
        )
      );
      const list = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<HostelReview, 'id'>) }))
        .sort((a, b) => getMillis(b.createdAt) - getMillis(a.createdAt));
      setReviews(list);
    } catch (error) {
      if (!isFirestoreOfflineError(error)) {
        console.error('Could not load reviews:', error);
      }
    }
  }, []);

  useEffect(() => {
    void refreshReviews();
  }, [refreshReviews]);

  // Automatically re-sync public data when the browser regains connectivity
  useEffect(() => {
    const handleOnline = () => {
      void refreshAppSettings();
      void refreshPublicOwnerHostels();
      if (publicRentalsLoadedRef.current) {
        void refreshPublicOwnerRentals();
      }
      void refreshReviews();
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [refreshAppSettings, refreshPublicOwnerHostels, refreshPublicOwnerRentals, refreshReviews]);

  // Load authenticated user's profile, roommate directory, and bookings
  const uid = user?.uid ?? null;

  const refreshBookings = useCallback(async (userId: string) => {
    if (!canRunAuthenticatedQuery(auth.currentUser?.uid, userId)) return;
    setLoadingBookings(true);
    const path = 'bookings';
    try {
      const q = query(collection(db, path), where('userId', '==', userId), limit(50));
      const snap = await getDocs(q);
      if (!canRunAuthenticatedQuery(auth.currentUser?.uid, userId)) return;
      const list = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<HostelBooking, 'id'>) }))
        .sort((a, b) => getMillis(b.createdAt) - getMillis(a.createdAt));
      setBookings(list);
    } catch (error) {
      if (!canRunAuthenticatedQuery(auth.currentUser?.uid, userId)) return;
      handleFirestoreError(error, OperationType.LIST, path);
    } finally {
      setLoadingBookings(false);
    }
  }, []);

  const refreshRentalBookings = useCallback(async (userId: string) => {
    if (!canRunAuthenticatedQuery(auth.currentUser?.uid, userId)) return;
    const path = 'rental_bookings';
    try {
      const q = query(collection(db, path), where('userId', '==', userId), limit(50));
      const snap = await getDocs(q);
      if (!canRunAuthenticatedQuery(auth.currentUser?.uid, userId)) return;
      const list = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<RentalBooking, 'id'>) }))
        .sort((a, b) => getMillis(b.createdAt) - getMillis(a.createdAt));
      setRentalBookings(list);
    } catch (error) {
      if (!canRunAuthenticatedQuery(auth.currentUser?.uid, userId)) return;
      handleFirestoreError(error, OperationType.LIST, path);
    }
  }, []);

  const refreshMyStayRequests = useCallback(async (userId: string) => {
    if (!canRunAuthenticatedQuery(auth.currentUser?.uid, userId)) return;
    const path = 'stay_requests';
    try {
      const q = query(collection(db, path), where('userId', '==', userId), limit(50));
      const snap = await getDocs(q);
      if (!canRunAuthenticatedQuery(auth.currentUser?.uid, userId)) return;
      const list = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<StayRequest, 'id'>) }))
        .sort((a, b) => getMillis(b.createdAt) - getMillis(a.createdAt));
      setMyStayRequests(list);
    } catch (error) {
      if (!canRunAuthenticatedQuery(auth.currentUser?.uid, userId)) return;
      console.error('Could not load stay requests:', error);
    }
  }, []);

  const handleCancelStayRequest = useCallback(
    async (reqItem: StayRequest) => {
      if (!user || activeRole !== 'user') return;
      try {
        await updateDoc(doc(db, 'stay_requests', reqItem.id), {
          status: 'Cancelled',
          updatedAt: serverTimestamp(),
        });
        setMyStayRequests((prev) =>
          prev.map((item) =>
            item.id === reqItem.id ? { ...item, status: 'Cancelled' } : item
          )
        );
      } catch (err) {
        console.error('Failed to cancel stay request:', err);
      }
    },
    [user, activeRole]
  );

  const refreshOwnerBookings = useCallback(async (ownerId: string) => {
    if (!canRunAuthenticatedQuery(auth.currentUser?.uid, ownerId)) return;
    setLoadingOwnerBookings(true);
    try {
      const [hostelSnap, rentalSnap] = await Promise.all([
        getDocs(query(collection(db, 'bookings'), where('ownerId', '==', ownerId), limit(50))),
        getDocs(
          query(collection(db, 'rental_bookings'), where('ownerId', '==', ownerId), limit(50))
        ),
      ]);
      if (!canRunAuthenticatedQuery(auth.currentUser?.uid, ownerId)) return;
      const hostelList = hostelSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<HostelBooking, 'id'>) }))
        .sort((a, b) => getMillis(b.createdAt) - getMillis(a.createdAt));
      const rentalList = rentalSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<RentalBooking, 'id'>) }))
        .sort((a, b) => getMillis(b.createdAt) - getMillis(a.createdAt));
      setOwnerBookings(hostelList);
      setOwnerRentalBookings(rentalList);
    } catch (error) {
      if (!canRunAuthenticatedQuery(auth.currentUser?.uid, ownerId)) return;
      console.error('Could not load owner bookings:', error);
    } finally {
      setLoadingOwnerBookings(false);
    }
  }, []);

  const loadOwnerContactForHostel = useCallback(
    async (
      hostelId: string,
      hostelHint?: HostelListing
    ): Promise<HostelOwnerContact | null> => {
      const resolvedHostel = hostelHint ?? allHostels.find((h) => h.id === hostelId);
      const path = `hostel_owner_contacts/${hostelId}`;
      if (hostelId.startsWith('oh_')) {
        try {
          const snap = await getDoc(doc(db, 'hostel_owner_contacts', hostelId));
          if (snap.exists()) {
            const contact = snap.data() as HostelOwnerContact;
            setOwnerContactsByHostelId((prev) => ({ ...prev, [hostelId]: contact }));
            return contact;
          }
        } catch (error) {
          console.error(`Unable to read protected owner contact at ${path}:`, error);
        }
      }

      if (resolvedHostel) {
        const fallback = getCuratedHostelOwnerContact(resolvedHostel);
        setOwnerContactsByHostelId((prev) => ({ ...prev, [hostelId]: fallback }));
        return fallback;
      }
      return null;
    },
    [allHostels]
  );

  const loadOwnerContactForRental = useCallback(
    async (rentalId: string): Promise<OwnerRentalContact | null> => {
      if (!rentalId.startsWith('or_')) return null;
      const path = `owner_rental_contacts/${rentalId}`;
      try {
        const snap = await getDoc(doc(db, 'owner_rental_contacts', rentalId));
        if (snap.exists()) {
          const contact = snap.data() as OwnerRentalContact;
          setOwnerRentalContactsByRentalId((prev) => ({ ...prev, [rentalId]: contact }));
          return contact;
        }
      } catch (error) {
        console.error(`Unable to read protected homeowner contact at ${path}:`, error);
      }
      return null;
    },
    []
  );

  const refreshOwnerAccount = useCallback(async (userId: string) => {
    if (!canRunAuthenticatedQuery(auth.currentUser?.uid, userId)) return;
    const subPath = 'owner_subscriptions';
    const hostelPath = 'owner_hostels';
    const rentalPath = 'owner_rentals';
    const payPath = 'subscription_payments';
    try {
      const [subSnap, hostelSnap, rentalSnap, paySnap] = await Promise.all([
        getDocs(query(collection(db, subPath), where('ownerId', '==', userId), limit(10))),
        getDocs(query(collection(db, hostelPath), where('ownerId', '==', userId), limit(50))),
        getDocs(query(collection(db, rentalPath), where('ownerId', '==', userId), limit(50))),
        getDocs(query(collection(db, payPath), where('ownerId', '==', userId), limit(25))),
      ]);
      if (!canRunAuthenticatedQuery(auth.currentUser?.uid, userId)) return;
      const subs = subSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<OwnerSubscription, 'id'>) }))
        .sort((a, b) => getMillis(b.createdAt) - getMillis(a.createdAt));
      const hostels = hostelSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<OwnerHostelRecord, 'id'>) }))
        .sort((a, b) => getMillis(b.createdAt) - getMillis(a.createdAt));
      const rentals = rentalSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<OwnerRentalRecord, 'id'>) }))
        .sort((a, b) => getMillis(b.createdAt) - getMillis(a.createdAt));
      const payments = paySnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<SubscriptionPaymentRecord, 'id'>) }))
        .sort((a, b) => getMillis(b.createdAt) - getMillis(a.createdAt));
      setMySubscriptions(subs);
      setMyOwnerHostels(hostels);
      setMyOwnerRentals(rentals);
      setMyPaymentHistory(payments);
    } catch (error) {
      if (!canRunAuthenticatedQuery(auth.currentUser?.uid, userId)) return;
      handleFirestoreError(
        error,
        OperationType.LIST,
        `${subPath} | ${hostelPath} | ${rentalPath} | ${payPath}`
      );
    }
  }, []);

  const refreshPartnerSubscriptions = useCallback(async (userId: string) => {
    if (!canRunAuthenticatedQuery(auth.currentUser?.uid, userId)) return;

    const runReads = async () =>
      Promise.allSettled([
        getDocs(
          query(collection(db, 'owner_subscriptions'), where('ownerId', '==', userId), limit(10))
        ),
        getDocs(
          query(collection(db, 'subscription_payments'), where('ownerId', '==', userId), limit(25))
        ),
      ]);

    let [subRes, payRes] = await runReads();
    if (!canRunAuthenticatedQuery(auth.currentUser?.uid, userId)) return;

    const isPermDenied = (res: PromiseSettledResult<unknown>) =>
      res.status === 'rejected' &&
      typeof res.reason === 'object' &&
      res.reason !== null &&
      'code' in res.reason &&
      (res.reason as { code?: string }).code === 'permission-denied';

    // Fresh sign-in / token refresh can briefly reject before the ID token propagates
    if (isPermDenied(subRes) || isPermDenied(payRes)) {
      try {
        await auth.currentUser?.getIdToken(true);
      } catch {
        // Ignore token refresh errors if session changed concurrently
      }
      if (!canRunAuthenticatedQuery(auth.currentUser?.uid, userId)) return;
      [subRes, payRes] = await runReads();
      if (!canRunAuthenticatedQuery(auth.currentUser?.uid, userId)) return;
    }

    if (subRes.status === 'fulfilled') {
      const subs = subRes.value.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<OwnerSubscription, 'id'>) }))
        .sort((a, b) => getMillis(b.createdAt) - getMillis(a.createdAt));
      setMySubscriptions(subs);
    } else if (!isPermDenied(subRes)) {
      console.error('Could not load partner subscriptions:', subRes.reason);
    }

    if (payRes.status === 'fulfilled') {
      const payments = payRes.value.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<SubscriptionPaymentRecord, 'id'>) }))
        .sort((a, b) => getMillis(b.createdAt) - getMillis(a.createdAt));
      setMyPaymentHistory(payments);
    } else if (!isPermDenied(payRes)) {
      console.error('Could not load partner payment history:', payRes.reason);
    }
  }, []);

  const ensurePartnerAccessPointer = useCallback(
    async (subscription: OwnerSubscription) => {
      if (!user || subscription.status !== 'Active' || subscription.ownerId !== user.uid) return;
      const rawPartnerName = (subscription.ownerName || user.displayName || '').trim();
      const safePartnerName =
        rawPartnerName.length >= 2 ? clampText(rawPartnerName, 80) : 'INZO Partner';
      const rawRenewalDate = (subscription.renewalDate || '').trim();
      const safeRenewalDate =
        rawRenewalDate.length >= 4
          ? clampText(rawRenewalDate, 32)
          : new Date().toISOString().slice(0, 10);
      try {
        await setDoc(doc(db, 'active_partner_access', user.uid), {
          subscriptionId: subscription.id,
          planTier: subscription.planTier,
          partnerName: safePartnerName,
          partnerEmailLower: clampText((user.email || subscription.email || '').toLowerCase(), 160),
          active: true,
          renewalDate: safeRenewalDate,
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        console.error('Could not sync active partner access pointer:', error);
        throw error;
      }
    },
    [user]
  );

  useEffect(() => {
    if (
      !authReady ||
      !uid ||
      !activeRole ||
      signInInProgressRef.current ||
      !canRunAuthenticatedQuery(auth.currentUser?.uid, uid)
    ) {
      return;
    }
    let cancelled = false;

    async function loadRoleLogs() {
      if (!canRunAuthenticatedQuery(auth.currentUser?.uid, uid)) return;
      const logsPath = 'login_logs';
      const logsSnap = await getDocs(
        query(collection(db, logsPath), where('userId', '==', uid!), limit(15))
      ).catch((error) => {
        if (!cancelled && canRunAuthenticatedQuery(auth.currentUser?.uid, uid)) {
          console.warn('Could not load login history:', error instanceof Error ? error.message : error);
        }
        return null;
      });

      if (cancelled || !logsSnap || !canRunAuthenticatedQuery(auth.currentUser?.uid, uid)) return;
      const seenIds = new Set<string>();
      const userLogs = logsSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<LoginLogRecord, 'id'>) }))
        .filter((item) => {
          if (seenIds.has(item.id)) return false;
          seenIds.add(item.id);
          return true;
        })
        .sort((a, b) => getMillis(b.createdAt) - getMillis(a.createdAt));
      setMyLoginLogs((prev) => {
        const merged = new Map<string, LoginLogRecord>();
        for (const item of userLogs) merged.set(item.id, item);
        for (const item of prev) {
          if (item.userId === uid && !merged.has(item.id)) {
            merged.set(item.id, item);
          }
        }
        return Array.from(merged.values())
          .sort(
            (a, b) =>
              (b.createdAt ? getMillis(b.createdAt) : Number.MAX_SAFE_INTEGER) -
              (a.createdAt ? getMillis(a.createdAt) : Number.MAX_SAFE_INTEGER)
          )
          .slice(0, 15);
      });
    }

    async function loadStudentProfile() {
      if (!canRunAuthenticatedQuery(auth.currentUser?.uid, uid)) return;
      const pubPath = `roommate_profiles/${uid}`;
      const privPath = `users/${uid}`;

      const [pubSnap, privSnap] = await Promise.all([
        getDoc(doc(db, 'roommate_profiles', uid!)).catch((error) => {
          if (
            !cancelled &&
            canRunAuthenticatedQuery(auth.currentUser?.uid, uid) &&
            !isFirestoreOfflineError(error)
          ) {
            console.warn(
              'Could not load roommate profile:',
              error instanceof Error ? error.message : error
            );
          }
          return null;
        }),
        getDoc(doc(db, 'users', uid!)).catch((error) => {
          if (
            !cancelled &&
            canRunAuthenticatedQuery(auth.currentUser?.uid, uid) &&
            !isFirestoreOfflineError(error)
          ) {
            console.warn(
              'Could not load private profile:',
              error instanceof Error ? error.message : error
            );
          }
          return null;
        }),
      ]);

      if (cancelled) return;
      if (pubSnap) {
        setMyProfile(pubSnap.exists() ? (pubSnap.data() as RoommateProfile) : null);
      }
      if (privSnap) {
        setPrivateProfile(privSnap.exists() ? (privSnap.data() as UserPrivateProfile) : null);
      }
    }

    if (activeRole === 'user') {
      // User session: load student profile, bookings, requests, and any INZO Partner subscriptions
      setOwnerBookings([]);
      setOwnerRentalBookings([]);
      setMyOwnerHostels([]);
      setMyOwnerRentals([]);
      void loadStudentProfile();
      void loadRoleLogs();
      void refreshBookings(uid);
      void refreshRentalBookings(uid);
      void refreshMyStayRequests(uid);
      void refreshPartnerSubscriptions(uid);
    } else if (activeRole === 'owner') {
      // Strictly Owner session: load only owner subscriptions, listings & incoming leads
      setMyProfile(null);
      setPrivateProfile(null);
      setBookings([]);
      setRentalBookings([]);
      void loadRoleLogs();
      void refreshOwnerBookings(uid);
      void refreshOwnerAccount(uid);
    } else {
      // Strictly Admin session: AdminPanelView loads admin console data independently
      setMyProfile(null);
      setPrivateProfile(null);
      setBookings([]);
      setRentalBookings([]);
      setOwnerBookings([]);
      setOwnerRentalBookings([]);
      setMyOwnerHostels([]);
      setMyOwnerRentals([]);
      setMySubscriptions([]);
      setMyPaymentHistory([]);
      setBookingNotifications([]);
    }

    return () => {
      cancelled = true;
    };
  }, [
    authReady,
    uid,
    activeRole,
    refreshBookings,
    refreshRentalBookings,
    refreshOwnerBookings,
    refreshOwnerAccount,
    refreshPartnerSubscriptions,
  ]);

  const seenNotificationIdsRef = useRef<Set<string>>(new Set());
  const hasLoadedNotifSnapshotRef = useRef(false);

  // Unlock browser Web Audio API on the first user interaction so booking chimes play reliably
  useEffect(() => attachNotificationAudioUnlockListeners(), []);

  // Real-time post-booking notifications for Customers, Hostel Owners, and Room Owners
  useEffect(() => {
    seenNotificationIdsRef.current = new Set();
    hasLoadedNotifSnapshotRef.current = false;

    if (
      !authReady ||
      !uid ||
      (activeRole !== 'user' && activeRole !== 'owner') ||
      signInInProgressRef.current ||
      !canRunAuthenticatedQuery(auth.currentUser?.uid, uid)
    ) {
      return;
    }

    const notifQuery = query(
      collection(db, 'booking_notifications'),
      where('recipientId', '==', uid),
      limit(30)
    );

    const unsubscribe = onSnapshot(
      notifQuery,
      (snap) => {
        if (!canRunAuthenticatedQuery(auth.currentUser?.uid, uid)) return;
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<BookingNotification, 'id'>),
        }));
        const sorted = sortNotificationsNewestFirst(list);

        if (hasLoadedNotifSnapshotRef.current) {
          const newlyArrived = detectNewUnreadNotifications(
            seenNotificationIdsRef.current,
            sorted
          );
          if (newlyArrived.length > 0) {
            const newest = newlyArrived[0];
            playBookingNotificationSound(newest.eventType, {
              notificationId: newest.id,
            });
          }
        } else {
          hasLoadedNotifSnapshotRef.current = true;
        }

        const nextSeen = new Set(seenNotificationIdsRef.current);
        for (const item of sorted) {
          nextSeen.add(item.id);
        }
        seenNotificationIdsRef.current = nextSeen;

        setBookingNotifications(sorted);
      },
      (error) => {
        if (!canRunAuthenticatedQuery(auth.currentUser?.uid, uid)) return;
        console.error('Could not listen to booking notifications:', error);
      }
    );

    return () => unsubscribe();
  }, [authReady, uid, activeRole]);

  const handleMarkNotificationRead = useCallback(
    async (notificationId: string) => {
      if (!user || !canRunAuthenticatedQuery(auth.currentUser?.uid, user.uid)) return;
      setBookingNotifications((prev) =>
        prev.map((item) => (item.id === notificationId ? { ...item, read: true } : item))
      );
      try {
        await updateDoc(doc(db, 'booking_notifications', notificationId), {
          read: true,
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        console.error('Could not mark notification as read:', error);
      }
    },
    [user]
  );

  const handleMarkAllNotificationsRead = useCallback(async () => {
    if (!user || !canRunAuthenticatedQuery(auth.currentUser?.uid, user.uid)) return;
    const unread = bookingNotifications.filter((item) => !item.read);
    if (unread.length === 0) return;

    setBookingNotifications((prev) => prev.map((item) => ({ ...item, read: true })));
    try {
      const batch = writeBatch(db);
      for (const item of unread.slice(0, 50)) {
        batch.update(doc(db, 'booking_notifications', item.id), {
          read: true,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    } catch (error) {
      console.error('Could not mark all notifications as read:', error);
    }
  }, [user, bookingNotifications]);

  const handleOpenNotification = useCallback(
    (notification: BookingNotification) => {
      if (notification.recipientRole === 'customer' || activeRole === 'user') {
        startTransition(() => setActiveTab('bookings'));
      } else {
        setOpenOwnerBookingsSignal((prev) => prev + 1);
        startTransition(() => setActiveTab('owner'));
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [activeRole]
  );

  const recordLoginLog = useCallback(
    async (
      fbUser: User,
      loginMethod: 'Google' | 'Google + OTP',
      status: 'Allowed' | 'Blocked',
      phone: string
    ) => {
      const suffix =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID().slice(0, 8)
          : `${Date.now()}`;
      const logId = sanitizeId(`login_${Date.now()}_${suffix}`);
      const loginDate = getTodayIsoDate();
      const loginTime = getCurrentTimeLabel();
      const payload = {
        userId: fbUser.uid,
        email: clampText(fbUser.email || '', 160),
        displayName: clampText(
          fbUser.displayName || fbUser.email?.split('@')[0] || 'User',
          80
        ),
        phone: clampText(phone, 24),
        loginMethod,
        loginDate,
        loginTime,
        status,
      };
      try {
        await setDoc(doc(db, 'login_logs', logId), {
          ...payload,
          createdAt: serverTimestamp(),
        });
        if (status === 'Allowed') {
          setMyLoginLogs((prev) =>
            [{ id: logId, ...payload }, ...prev.filter((item) => item.id !== logId)].slice(0, 15)
          );
        }
      } catch (error) {
        console.error('Could not record login log:', error);
      }
    },
    []
  );

  const handleSignOut = async (resetTab = true) => {
    signInInProgressRef.current = false;
    forceAccountSelectNextRef.current = true;
    const currentAuthUser = auth.currentUser;
    if (firebaseUser?.uid) {
      writeStoredRole(firebaseUser.uid, null);
    }
    if (currentAuthUser) {
      writeStoredRole(currentAuthUser.uid, null);
    }
    // Clear React session state BEFORE Firebase signOut so no UI/effect fires unauthenticated queries
    setActiveRole(null);
    setFirebaseUser(null);
    if (resetTab) {
      setActiveTab('hostels');
    }
    if (currentAuthUser) {
      await signOutAccount();
    }
  };

  const handleSignIn = async (
    targetRole: LoginRole,
    options?: { forceAccountSelect?: boolean }
  ) => {
    if (signInInProgressRef.current) return;
    setAuthToast('');
    signInInProgressRef.current = true;
    setSigningInRole(targetRole);
    try {
      const previousUid = auth.currentUser?.uid ?? firebaseUser?.uid ?? null;
      const shouldForceAccountSelect = Boolean(
        options?.forceAccountSelect ||
          previousUid ||
          forceAccountSelectNextRef.current ||
          targetRole === 'admin' ||
          targetRole === 'staff'
      );

      // Open Google popup immediately inside click gesture while keeping the current
      // session intact if the user cancels or hits a popup/network error.
      const cred = await signInWithGoogle({ forceAccountSelect: shouldForceAccountSelect });
      const signedInUser = cred.user;
      if (previousUid && previousUid !== signedInUser.uid) {
        writeStoredRole(previousUid, null);
      }

      if (!signedInUser.emailVerified) {
        // Firestore login_logs create rule strictly requires email_verified == true.
        forceAccountSelectNextRef.current = true;
        writeStoredRole(signedInUser.uid, null);
        setActiveRole(null);
        setFirebaseUser(null);
        await signOutAccount();
        setAuthReady(true);
        setAuthToast(
          'Please sign in with a verified Google email address so your account can access bookings, profile, and portal features.'
        );
        return;
      }

      if (
        targetRole === 'admin' &&
        signedInUser.email?.toLowerCase() !== PRIMARY_ADMIN_EMAIL
      ) {
        forceAccountSelectNextRef.current = true;
        await recordLoginLog(signedInUser, 'Google', 'Blocked', '');
        writeStoredRole(signedInUser.uid, null);
        setActiveRole(null);
        setFirebaseUser(null);
        await signOutAccount();
        setAuthReady(true);
        setAuthToast(
          `Admin Login is strictly restricted to ${PRIMARY_ADMIN_EMAIL}. Please use User Login, Owner Login, or Staff Login instead.`
        );
        return;
      }

      if (targetRole === 'staff' && !signedInUser.email) {
        forceAccountSelectNextRef.current = true;
        await recordLoginLog(signedInUser, 'Google', 'Blocked', '');
        writeStoredRole(signedInUser.uid, null);
        setActiveRole(null);
        setFirebaseUser(null);
        await signOutAccount();
        setAuthReady(true);
        setAuthToast(
          'Staff Login requires a verified Google work email registered and authorized by the Admin.'
        );
        return;
      }

      // Enforce Admin-configured date-based login schedule (Admin & Staff Login always allowed;
      // StaffPortalView still blocks any email not registered and authorized by Admin)
      const schedule = evaluateLoginDateAccess(appSettings);
      if (!schedule.allowed && targetRole !== 'admin' && targetRole !== 'staff') {
        const userIsPrimaryAdmin = Boolean(
          signedInUser.emailVerified && signedInUser.email?.toLowerCase() === PRIMARY_ADMIN_EMAIL
        );

        if (!userIsPrimaryAdmin) {
          forceAccountSelectNextRef.current = true;
          await recordLoginLog(signedInUser, 'Google', 'Blocked', '');
          writeStoredRole(signedInUser.uid, null);
          setActiveRole(null);
          setFirebaseUser(null);
          await signOutAccount();
          setAuthReady(true);
          setAuthToast(
            `App login is closed outside the scheduled dates (${schedule.windowLabel}). ${schedule.closedMessage}`
          );
          return;
        }
      }

      forceAccountSelectNextRef.current = false;
      writeStoredRole(signedInUser.uid, targetRole);
      setFirebaseUser(signedInUser);
      setActiveRole(targetRole);
      setAuthReady(true);

      // Navigate immediately without waiting for Firestore login log write
      if (targetRole === 'admin') {
        setActiveTab('admin');
      } else if (targetRole === 'staff') {
        setActiveTab('staff');
      } else if (targetRole === 'owner') {
        setActiveTab('owner');
      } else if (activeTab === 'owner' || activeTab === 'staff' || activeTab === 'admin') {
        setActiveTab('hostels');
      }

      void recordLoginLog(signedInUser, 'Google', 'Allowed', '');
    } catch (error: unknown) {
      const code =
        typeof error === 'object' && error !== null && 'code' in error
          ? String((error as { code?: unknown }).code)
          : '';
      if (isSilentPopupCancelError(code)) {
        return;
      }
      const rawMessage = error instanceof Error ? error.message : '';
      setAuthToast(formatAuthErrorMessage(code, rawMessage));
    } finally {
      signInInProgressRef.current = false;
      setSigningInRole(null);
    }
  };

  const handleSwitchRoleLogin = async (targetRole: LoginRole) => {
    await handleSignIn(targetRole, { forceAccountSelect: true });
  };

  const computeRenewalDate = (cycle: BillingCycle): string => {
    const d = new Date();
    if (cycle === 'Annual') {
      d.setFullYear(d.getFullYear() + 1);
    } else {
      d.setMonth(d.getMonth() + 1);
    }
    return d.toISOString().slice(0, 10);
  };

  // Activate Owner / INZO Partner Subscription (after verified payment checkout)
  const handleActivateOwnerSubscription = async (input: OwnerSubscribeInput) => {
    if (!user || (activeRole !== 'owner' && activeRole !== 'user')) return;

    const subId = sanitizeId(`sub_${Date.now()}_${user.uid.slice(0, 6)}`);
    const subPath = `owner_subscriptions/${subId}`;
    const payment = input.payment;
    const pendingPayment = input.pendingPayment;
    const renewalDate = pendingPayment
      ? pendingPayment.renewalDate
      : computeRenewalDate(input.billingCycle);
    const shouldActivateImmediately = Boolean(payment);

    try {
      const batch = writeBatch(db);
      batch.set(doc(db, 'owner_subscriptions', subId), {
        ownerId: user.uid,
        ownerName: clampText(input.ownerName, 80),
        businessName: clampText(input.businessName, 120),
        email: clampText(user.email || '', 160),
        phone: clampText(input.phone, 24),
        gstOrRegNo: clampText(input.gstOrRegNo, 40),
        planTier: input.planTier,
        billingCycle: input.billingCycle,
        amountINR: payment
          ? payment.amountINR
          : pendingPayment
          ? pendingPayment.amountINR
          : input.amountINR,
        status: shouldActivateImmediately ? ('Active' as const) : ('Pending Verification' as const),
        renewalDate,
        ...(payment
          ? {
              paymentId: clampText(payment.paymentId, 128),
              orderId: clampText(payment.orderId, 128),
              paymentGateway: payment.paymentGateway,
              paymentMethod: payment.paymentMethod,
              paymentStatus: 'Paid' as const,
              receiptNo: clampText(payment.receiptNo, 64),
              lastPaidAt: clampText(payment.paidAtIso, 48),
            }
          : pendingPayment
          ? {
              paymentId: clampText(pendingPayment.paymentId, 128),
              paymentGateway: 'razorpay' as const,
              paymentMethod: pendingPayment.paymentMethod,
              paymentStatus: 'Pending' as const,
            }
          : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (payment) {
        const payDocId = sanitizeId(`spay_${Date.now()}_${user.uid.slice(0, 6)}`);
        batch.set(doc(db, 'subscription_payments', payDocId), {
          subscriptionId: subId,
          ownerId: user.uid,
          ownerName: clampText(input.ownerName, 80),
          businessName: clampText(input.businessName, 120),
          email: clampText(user.email || '', 160),
          planTier: payment.planTier,
          billingCycle: payment.billingCycle,
          amountINR: payment.amountINR,
          purpose: 'new_subscription',
          paymentGateway: payment.paymentGateway,
          paymentMethod: payment.paymentMethod,
          paymentDetailLabel: clampText(payment.paymentDetailLabel, 64),
          orderId: clampText(payment.orderId, 128),
          paymentId: clampText(payment.paymentId, 128),
          receiptNo: clampText(payment.receiptNo, 64),
          status: 'Paid',
          paidAtIso: clampText(payment.paidAtIso, 48),
          createdAt: serverTimestamp(),
        });
      }

      await batch.commit();
      if (shouldActivateImmediately) {
        await setDoc(doc(db, 'active_partner_access', user.uid), {
          subscriptionId: subId,
          planTier: input.planTier,
          partnerName: clampText(input.ownerName, 80),
          partnerEmailLower: clampText((user.email || '').toLowerCase(), 160),
          active: true,
          renewalDate,
          updatedAt: serverTimestamp(),
        }).catch((err) => {
          console.warn('Could not immediately write active_partner_access pointer:', err);
        });
      }
      if (activeRole === 'owner') {
        await refreshOwnerAccount(user.uid);
      } else {
        await refreshPartnerSubscriptions(user.uid);
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, subPath);
    }
  };

  // INZO Partner Self-Signup with Aadhaar KYC + Subscription (enters 24-hour Admin/Staff verification)
  const handleSubmitPartnerKycAndSubscription = async (
    input: OwnerSubscribeInput & { kyc: VerifiedPartnerKycFormPayload }
  ) => {
    if (!user) return;
    const subId = sanitizeId(`sub_${Date.now()}_${user.uid.slice(0, 6)}`);
    const subPath = `owner_subscriptions/${subId}`;
    const appPath = `partner_applications/${user.uid}`;
    const payment = input.payment;
    const pendingPayment = input.pendingPayment;
    const renewalDate = pendingPayment
      ? pendingPayment.renewalDate
      : computeRenewalDate(input.billingCycle);
    const amountINR = payment
      ? payment.amountINR
      : pendingPayment
      ? pendingPayment.amountINR
      : input.amountINR;

    try {
      const batch = writeBatch(db);
      batch.set(doc(db, 'owner_subscriptions', subId), {
        ownerId: user.uid,
        ownerName: clampText(input.kyc.fullName, 80),
        businessName: clampText(input.kyc.businessName, 120),
        email: clampText(input.kyc.email || user.email || '', 160),
        phone: clampText(input.kyc.phone, 24),
        gstOrRegNo: clampText(input.kyc.gstOrRegNo, 40),
        planTier: input.planTier,
        billingCycle: input.billingCycle,
        amountINR,
        status: 'Pending Verification' as const,
        renewalDate,
        ...(payment
          ? {
              paymentId: clampText(payment.paymentId, 128),
              orderId: clampText(payment.orderId, 128),
              paymentGateway: payment.paymentGateway,
              paymentMethod: payment.paymentMethod,
              paymentStatus: 'Paid' as const,
              receiptNo: clampText(payment.receiptNo, 64),
              lastPaidAt: clampText(payment.paidAtIso, 48),
            }
          : pendingPayment
          ? {
              paymentId: clampText(pendingPayment.paymentId, 128),
              paymentGateway: 'razorpay' as const,
              paymentMethod: pendingPayment.paymentMethod,
              paymentStatus: 'Pending' as const,
            }
          : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (payment) {
        const payDocId = sanitizeId(`spay_${Date.now()}_${user.uid.slice(0, 6)}`);
        batch.set(doc(db, 'subscription_payments', payDocId), {
          subscriptionId: subId,
          ownerId: user.uid,
          ownerName: clampText(input.kyc.fullName, 80),
          businessName: clampText(input.kyc.businessName, 120),
          email: clampText(input.kyc.email || user.email || '', 160),
          planTier: payment.planTier,
          billingCycle: payment.billingCycle,
          amountINR: payment.amountINR,
          purpose: 'new_subscription',
          paymentGateway: payment.paymentGateway,
          paymentMethod: payment.paymentMethod,
          paymentDetailLabel: clampText(payment.paymentDetailLabel, 64),
          orderId: clampText(payment.orderId, 128),
          paymentId: clampText(payment.paymentId, 128),
          receiptNo: clampText(payment.receiptNo, 64),
          status: 'Paid',
          paidAtIso: clampText(payment.paidAtIso, 48),
          createdAt: serverTimestamp(),
        });
      }

      const kycDoc = buildPartnerApplicationDoc({
        uid: user.uid,
        fullName: input.kyc.fullName,
        fatherOrGuardianName: input.kyc.fatherOrGuardianName,
        dob: input.kyc.dob,
        partnerType: input.kyc.partnerType,
        businessName: input.kyc.businessName,
        phone: input.kyc.phone,
        emergencyContactName: input.kyc.emergencyContactName,
        emergencyContactPhone: input.kyc.emergencyContactPhone,
        email: input.kyc.email || user.email || '',
        state: input.kyc.state,
        city: input.kyc.city,
        pinCode: input.kyc.pinCode,
        address: input.kyc.address,
        gstOrRegNo: input.kyc.gstOrRegNo,
        aadhaarLast4: input.kyc.aadhaarLast4,
        panLast4: input.kyc.panLast4,
        aadhaarFrontUrl: input.kyc.aadhaarFrontUrl,
        aadhaarBackUrl: input.kyc.aadhaarBackUrl,
        selfieUrl: input.kyc.selfieUrl,
        safetyDeclarationAccepted: input.kyc.safetyDeclarationAccepted,
        planTier: input.planTier,
        billingCycle: input.billingCycle,
        amountINR,
        subscriptionId: subId,
      });

      batch.set(doc(db, 'partner_applications', user.uid), {
        ...kycDoc,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      await batch.commit();
      await refreshPartnerSubscriptions(user.uid);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `${subPath} | ${appPath}`);
    }
  };

  // Hostel Owner Registration on Subscription Model + Live Hostel Publish
  const handleRegisterOwnerHostel = async (
    input: OwnerRegistrationInput,
    reuseExistingSubscription: boolean
  ) => {
    if (!user || (activeRole !== 'owner' && !(activeRole === 'admin' && isAdmin))) return;

    const sanitizedFacilities = input.hostel.facilities
      .map((f) => clampText(f, 60))
      .filter(Boolean)
      .slice(0, 12);
    const sanitizedPhotoUrls = input.hostel.photoUrls
      .map((url) => clampText(url, 500))
      .filter((url) => url.startsWith('/uploads/hostel-media/') || url.startsWith('https://'))
      .slice(0, 6);
    const trimmedVideoUrl = clampText(input.hostel.videoUrl, 500);
    const sanitizedVideoUrl =
      trimmedVideoUrl.startsWith('/uploads/hostel-media/') || trimmedVideoUrl.startsWith('https://')
        ? trimmedVideoUrl
        : '';

    const ownerContactPhone = clampText(
      input.phone || activeSubscription?.phone || user.phoneNumber || '',
      24
    );
    const ownerContactName = clampText(
      input.ownerName || activeSubscription?.ownerName || user.displayName || 'Hostel Owner',
      80
    );
    const ownerBusinessName = clampText(
      input.businessName || activeSubscription?.businessName || input.hostel.name,
      120
    );
    const ownerContactEmail = clampText(
      user.email || activeSubscription?.email || privateProfile?.email || '',
      160
    );
    const wardenPhone = clampText(
      input.hostel.wardenPhone || ownerContactPhone,
      24
    );
    const checkInInstructions = clampText(
      input.hostel.checkInInstructions ||
        'Carry any valid Government Photo ID for biometric gate registration (College ID optional).',
      400
    );

    const hostelPayload = {
      name: clampText(input.hostel.name, 120),
      city: clampText(input.hostel.city, 60),
      state: clampText(input.hostel.state, 60),
      region: input.hostel.region,
      area: clampText(input.hostel.area, 80),
      address: clampText(input.hostel.address, 200),
      nearbyCampus: clampText(input.hostel.nearbyCampus, 120),
      distanceToCampusKm: input.hostel.distanceToCampusKm,
      genderPolicy: input.hostel.genderPolicy,
      triplePrice: input.hostel.triplePrice,
      twinPrice: input.hostel.twinPrice,
      singlePrice: input.hostel.singlePrice,
      ...(typeof input.hostel.shortStayTriplePrice === 'number'
        ? {
            shortStayTriplePrice: clampNightlyRateINR(
              input.hostel.shortStayTriplePrice,
              input.hostel.triplePrice
            ),
          }
        : {}),
      ...(typeof input.hostel.shortStayTwinPrice === 'number'
        ? {
            shortStayTwinPrice: clampNightlyRateINR(
              input.hostel.shortStayTwinPrice,
              input.hostel.twinPrice
            ),
          }
        : {}),
      ...(typeof input.hostel.shortStaySinglePrice === 'number'
        ? {
            shortStaySinglePrice: clampNightlyRateINR(
              input.hostel.shortStaySinglePrice,
              input.hostel.singlePrice
            ),
          }
        : {}),
      securityDeposit: input.hostel.securityDeposit,
      availableBeds: input.hostel.availableBeds,
      curfew: clampText(input.hostel.curfew, 100),
      wardenName: clampText(input.hostel.wardenName, 80),
      description: clampText(input.hostel.description, 500),
      facilities: sanitizedFacilities.length > 0 ? sanitizedFacilities : ['High-Speed Wi-Fi'],
      photoUrls: sanitizedPhotoUrls,
      videoUrl: sanitizedVideoUrl,
      planTier: input.planTier,
    };

    const contactPayload =
      ownerContactPhone.length >= 7
        ? {
            ownerName: ownerContactName.length >= 2 ? ownerContactName : 'Hostel Owner',
            businessName:
              ownerBusinessName.length >= 2 ? ownerBusinessName : 'Verified Hostel Partner',
            ownerPhone: ownerContactPhone,
            ownerEmail: ownerContactEmail,
            wardenName: clampText(input.hostel.wardenName, 80),
            wardenPhone,
            address: clampText(input.hostel.address, 200),
            curfew: clampText(input.hostel.curfew, 100),
            checkInInstructions,
          }
        : null;

    if (!reuseExistingSubscription) {
      const subId = sanitizeId(`sub_${Date.now()}_${user.uid.slice(0, 6)}`);
      const subPath = `owner_subscriptions/${subId}`;
      const payment = input.payment;
      try {
        const subBatch = writeBatch(db);
        subBatch.set(doc(db, 'owner_subscriptions', subId), {
          ownerId: user.uid,
          ownerName: clampText(input.ownerName, 80),
          businessName: clampText(input.businessName, 120),
          email: clampText(user.email || '', 160),
          phone: clampText(input.phone, 24),
          gstOrRegNo: clampText(input.gstOrRegNo, 40),
          planTier: input.planTier,
          billingCycle: input.billingCycle,
          amountINR: payment ? payment.amountINR : input.amountINR,
          status: 'Active' as const,
          renewalDate: computeRenewalDate(input.billingCycle),
          ...(payment
            ? {
                paymentId: clampText(payment.paymentId, 128),
                orderId: clampText(payment.orderId, 128),
                paymentGateway: payment.paymentGateway,
                paymentMethod: payment.paymentMethod,
                paymentStatus: 'Paid' as const,
                receiptNo: clampText(payment.receiptNo, 64),
                lastPaidAt: clampText(payment.paidAtIso, 48),
              }
            : {}),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        if (payment) {
          const payDocId = sanitizeId(`spay_${Date.now()}_${user.uid.slice(0, 6)}`);
          subBatch.set(doc(db, 'subscription_payments', payDocId), {
            subscriptionId: subId,
            ownerId: user.uid,
            ownerName: clampText(input.ownerName, 80),
            businessName: clampText(input.businessName, 120),
            email: clampText(user.email || '', 160),
            planTier: payment.planTier,
            billingCycle: payment.billingCycle,
            amountINR: payment.amountINR,
            purpose: 'new_subscription',
            paymentGateway: payment.paymentGateway,
            paymentMethod: payment.paymentMethod,
            paymentDetailLabel: clampText(payment.paymentDetailLabel, 64),
            orderId: clampText(payment.orderId, 128),
            paymentId: clampText(payment.paymentId, 128),
            receiptNo: clampText(payment.receiptNo, 64),
            status: 'Paid',
            paidAtIso: clampText(payment.paidAtIso, 48),
            createdAt: serverTimestamp(),
          });
        }

        await subBatch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, subPath);
      }
    }

    const hostelId = sanitizeId(`oh_${Date.now()}_${user.uid.slice(0, 6)}`);
    const hostelPath = `owner_hostels/${hostelId}`;

    try {
      const batch = writeBatch(db);
      batch.set(doc(db, 'owner_hostels', hostelId), {
        ownerId: user.uid,
        ...hostelPayload,
        active: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (contactPayload) {
        batch.set(doc(db, 'hostel_owner_contacts', hostelId), {
          hostelId,
          ownerId: user.uid,
          ...contactPayload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, hostelPath);
    }

    await Promise.all([
      refreshOwnerAccount(user.uid),
      refreshPublicOwnerHostels(),
      refreshOwnerBookings(user.uid),
    ]);
  };

  const handleChangeSubscriptionPlan = async (
    subscription: OwnerSubscription,
    planTier: OwnerPlanTier,
    billingCycle: BillingCycle,
    amountINR: number,
    payment?: PaymentVerificationResult
  ) => {
    if (!user || (activeRole !== 'owner' && activeRole !== 'user' && !(activeRole === 'admin' && isAdmin))) return;

    const path = `owner_subscriptions/${subscription.id}`;
    const nextRenewalDate = computeRenewalDate(billingCycle);
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'owner_subscriptions', subscription.id), {
        planTier,
        billingCycle,
        amountINR: payment ? payment.amountINR : amountINR,
        renewalDate: nextRenewalDate,
        ...(payment
          ? {
              paymentId: clampText(payment.paymentId, 128),
              orderId: clampText(payment.orderId, 128),
              paymentGateway: payment.paymentGateway,
              paymentMethod: payment.paymentMethod,
              paymentStatus: 'Paid' as const,
              receiptNo: clampText(payment.receiptNo, 64),
              lastPaidAt: clampText(payment.paidAtIso, 48),
            }
          : {}),
        updatedAt: serverTimestamp(),
      });

      if (payment) {
        const payDocId = sanitizeId(`spay_${Date.now()}_${user.uid.slice(0, 6)}`);
        batch.set(doc(db, 'subscription_payments', payDocId), {
          subscriptionId: subscription.id,
          ownerId: subscription.ownerId,
          ownerName: clampText(subscription.ownerName, 80),
          businessName: clampText(subscription.businessName, 120),
          email: clampText(subscription.email || user.email || '', 160),
          planTier: payment.planTier,
          billingCycle: payment.billingCycle,
          amountINR: payment.amountINR,
          purpose: 'plan_switch',
          paymentGateway: payment.paymentGateway,
          paymentMethod: payment.paymentMethod,
          paymentDetailLabel: clampText(payment.paymentDetailLabel, 64),
          orderId: clampText(payment.orderId, 128),
          paymentId: clampText(payment.paymentId, 128),
          receiptNo: clampText(payment.receiptNo, 64),
          status: 'Paid',
          paidAtIso: clampText(payment.paidAtIso, 48),
          createdAt: serverTimestamp(),
        });
      }

      await batch.commit();
      if (subscription.ownerId === user.uid) {
        await setDoc(doc(db, 'active_partner_access', user.uid), {
          subscriptionId: subscription.id,
          planTier,
          partnerName: clampText(subscription.ownerName || user.displayName || 'INZO Partner', 80),
          partnerEmailLower: clampText((user.email || subscription.email || '').toLowerCase(), 160),
          active: true,
          renewalDate: nextRenewalDate,
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      }
      if (activeRole === 'owner') {
        await refreshOwnerAccount(user.uid);
      } else {
        await refreshPartnerSubscriptions(user.uid);
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  };

  const handleCancelSubscription = async (subscription: OwnerSubscription) => {
    if (
      !user ||
      subscription.status !== 'Active' ||
      (activeRole !== 'owner' && activeRole !== 'user' && !(activeRole === 'admin' && isAdmin))
    ) {
      return;
    }

    const path = `owner_subscriptions/${subscription.id}`;
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'owner_subscriptions', subscription.id), {
        status: 'Cancelled',
        updatedAt: serverTimestamp(),
      });
      if (subscription.ownerId === user.uid) {
        batch.delete(doc(db, 'active_partner_access', user.uid));
      }
      await batch.commit();
      if (activeRole === 'owner') {
        await refreshOwnerAccount(user.uid);
      } else {
        await refreshPartnerSubscriptions(user.uid);
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  };

  const handleToggleHostelActive = async (hostel: OwnerHostelRecord) => {
    if (!user || (activeRole !== 'owner' && !(activeRole === 'admin' && isAdmin))) return;

    const path = `owner_hostels/${hostel.id}`;
    try {
      await updateDoc(doc(db, 'owner_hostels', hostel.id), {
        active: !hostel.active,
        updatedAt: serverTimestamp(),
      });
      await Promise.all([refreshOwnerAccount(user.uid), refreshPublicOwnerHostels()]);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  };

  const handleUpdateOwnerHostelRates = async (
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
  ) => {
    if (!user || activeRole !== 'owner') return;

    const path = `owner_hostels/${hostelId}`;
    try {
      await updateDoc(doc(db, 'owner_hostels', hostelId), {
        availableBeds: updates.availableBeds,
        triplePrice: updates.triplePrice,
        twinPrice: updates.twinPrice,
        singlePrice: updates.singlePrice,
        ...(typeof updates.shortStayTriplePrice === 'number'
          ? {
              shortStayTriplePrice: clampNightlyRateINR(
                updates.shortStayTriplePrice,
                updates.triplePrice
              ),
            }
          : {}),
        ...(typeof updates.shortStayTwinPrice === 'number'
          ? {
              shortStayTwinPrice: clampNightlyRateINR(
                updates.shortStayTwinPrice,
                updates.twinPrice
              ),
            }
          : {}),
        ...(typeof updates.shortStaySinglePrice === 'number'
          ? {
              shortStaySinglePrice: clampNightlyRateINR(
                updates.shortStaySinglePrice,
                updates.singlePrice
              ),
            }
          : {}),
        updatedAt: serverTimestamp(),
      });
      await Promise.all([refreshOwnerAccount(user.uid), refreshPublicOwnerHostels()]);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  };

  const handleDeleteOwnerHostel = async (hostelId: string) => {
    if (!user || (activeRole !== 'owner' && !(activeRole === 'admin' && isAdmin))) return;

    const path = `owner_hostels/${hostelId}`;
    try {
      await deleteDoc(doc(db, 'owner_hostels', hostelId));
      await deleteDoc(doc(db, 'hostel_owner_contacts', hostelId)).catch(() => undefined);
      await Promise.all([refreshOwnerAccount(user.uid), refreshPublicOwnerHostels()]);
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  };

  // Home & Room Owner Registration & Live Listing (atomic owner_rentals + protected owner_rental_contacts)
  const handleRegisterOwnerRental = async (input: OwnerRentalInput) => {
    if (!user || activeRole !== 'owner' || !activeSubscription) return;

    const sanitizedAmenities = input.amenities
      .map((a) => clampText(a, 60))
      .filter(Boolean)
      .slice(0, 12);
    const sanitizedPhotoUrls = input.photoUrls
      .map((url) => clampText(url, 500))
      .filter((url) => url.startsWith('/uploads/hostel-media/') || url.startsWith('https://'))
      .slice(0, 6);

    const ownerContactName = clampText(
      activeSubscription.ownerName || user.displayName || 'Property Owner',
      80
    );
    const ownerContactPhone = clampText(
      activeSubscription.phone || privateProfile?.phone || user.phoneNumber || '',
      24
    );
    const ownerContactEmail = clampText(
      activeSubscription.email || user.email || privateProfile?.email || '',
      160
    );
    const checkInNotes = clampText(
      input.checkInInstructions ||
        'Carry a valid Government Photo ID (masked/offline ID, Driving License, or Passport) and college/employment ID for agreement & key handover.',
      400
    );

    const rentalPayload = {
      ownerDisplayName: ownerContactName.length >= 2 ? ownerContactName : 'Property Owner',
      title: clampText(input.title, 140),
      category: input.category,
      city: clampText(input.city, 60),
      state: clampText(input.state, 60),
      region: input.region,
      area: clampText(input.area, 80),
      address: clampText(input.address, 200),
      nearbyLandmark: clampText(input.nearbyLandmark, 120),
      furnishing: input.furnishing,
      tenantPreference: input.tenantPreference,
      bedrooms: input.bedrooms,
      bathrooms: input.bathrooms,
      areaSqFt: input.areaSqFt,
      monthlyRent: input.monthlyRent,
      securityDeposit: input.securityDeposit,
      maintenanceMonthly: input.maintenanceMonthly,
      minLeaseMonths: input.minLeaseMonths,
      availableFrom: clampText(input.availableFrom, 60),
      amenities: sanitizedAmenities.length > 0 ? sanitizedAmenities : ['High-Speed Fiber Wi-Fi'],
      photoUrls: sanitizedPhotoUrls,
      description: clampText(input.description, 500),
      planTier: activeSubscription.planTier,
    };

    const contactPayload =
      ownerContactPhone.length >= 7
        ? {
            ownerName: ownerContactName.length >= 2 ? ownerContactName : 'Property Owner',
            ownerPhone: ownerContactPhone,
            ownerEmail: ownerContactEmail,
            address: clampText(input.address, 200),
            checkInInstructions: checkInNotes,
          }
        : null;

    const rentalId = sanitizeId(`or_${Date.now()}_${user.uid.slice(0, 6)}`);
    const rentalPath = `owner_rentals/${rentalId}`;

    try {
      const batch = writeBatch(db);
      batch.set(doc(db, 'owner_rentals', rentalId), {
        ownerId: user.uid,
        ...rentalPayload,
        active: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (contactPayload) {
        batch.set(doc(db, 'owner_rental_contacts', rentalId), {
          rentalId,
          ownerId: user.uid,
          ...contactPayload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, rentalPath);
    }

    await Promise.all([
      refreshOwnerAccount(user.uid),
      refreshPublicOwnerRentals(),
      refreshOwnerBookings(user.uid),
    ]);
  };

  const handleToggleRentalActive = async (rental: OwnerRentalRecord) => {
    if (!user || activeRole !== 'owner') return;

    const path = `owner_rentals/${rental.id}`;
    try {
      await updateDoc(doc(db, 'owner_rentals', rental.id), {
        active: !rental.active,
        updatedAt: serverTimestamp(),
      });
      await Promise.all([refreshOwnerAccount(user.uid), refreshPublicOwnerRentals()]);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  };

  const handleUpdateOwnerRentalRates = async (
    rentalId: string,
    updates: {
      monthlyRent: number;
      securityDeposit: number;
      maintenanceMonthly: number;
      availableFrom: string;
    }
  ) => {
    if (!user || activeRole !== 'owner') return;

    const path = `owner_rentals/${rentalId}`;
    try {
      await updateDoc(doc(db, 'owner_rentals', rentalId), {
        monthlyRent: updates.monthlyRent,
        securityDeposit: updates.securityDeposit,
        maintenanceMonthly: updates.maintenanceMonthly,
        availableFrom: clampText(updates.availableFrom, 60),
        updatedAt: serverTimestamp(),
      });
      await Promise.all([refreshOwnerAccount(user.uid), refreshPublicOwnerRentals()]);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  };

  const handleDeleteOwnerRental = async (rentalId: string) => {
    if (!user || activeRole !== 'owner') return;

    const path = `owner_rentals/${rentalId}`;
    try {
      await deleteDoc(doc(db, 'owner_rentals', rentalId));
      await deleteDoc(doc(db, 'owner_rental_contacts', rentalId)).catch(() => undefined);
      await Promise.all([refreshOwnerAccount(user.uid), refreshPublicOwnerRentals()]);
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  };

  // Send complete reservation dossier emails to Owner (Hostel or Room Owner) AND Customer via server route
  const sendBookingNotificationEmails = useCallback(
    async (args: {
      bookingId: string;
      bookingKind: 'hostel' | 'rental';
      propertyCategory?: string;
      ownerContact: HostelOwnerContact;
      hostelName: string;
      city: string;
      area: string;
      roomType: string;
      monthlyRent: number;
      maintenanceMonthly?: number;
      securityDeposit: number;
      durationMonths: number;
      stayType?: StayDurationMode;
      durationDays?: number;
      durationLabel?: string;
      nightlyRate?: number;
      stayTotalINR?: number;
      occupantsCount?: number;
      moveInDate: string;
      roommateNote: string;
      studentName: string;
      studentPhone: string;
      studentEmail?: string;
      studentCollege?: string;
      forceResend?: boolean;
    }): Promise<OwnerEmailDispatchResult> => {
      const ownerEmail = clampText(args.ownerContact.ownerEmail || '', 160);
      const resolvedCustomerEmail = clampText(
        args.studentEmail || user?.email || privateProfile?.email || '',
        160
      );
      if (!user || !ownerEmail || !ownerEmail.includes('@')) {
        return {
          sent: false,
          configured: false,
          ownerEmail,
          message:
            'In-app alerts delivered to owner and customer. Owner email address is not on file for email dispatch.',
          customerEmail: resolvedCustomerEmail || undefined,
          customerEmailSent: false,
          customerMessage: resolvedCustomerEmail
            ? `Confirmation saved in your Notifications & Bookings (${resolvedCustomerEmail}).`
            : 'Confirmation saved in your Notifications & Bookings.',
        };
      }

      try {
        const token = await user.getIdToken();
        const res = await fetch('/api/bookings/notify-all', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            bookingId: args.bookingId,
            bookingKind: args.bookingKind,
            propertyCategory:
              args.propertyCategory ||
              (args.bookingKind === 'rental' ? 'Home / Room' : 'Hostel'),
            ownerEmail,
            ownerName: args.ownerContact.ownerName,
            ownerPhone: args.ownerContact.ownerPhone,
            businessName: args.ownerContact.businessName,
            hostelName: args.hostelName,
            hostelAddress: args.ownerContact.address,
            city: args.city,
            area: args.area,
            roomType: args.roomType,
            monthlyRent: args.monthlyRent,
            maintenanceMonthly: args.maintenanceMonthly ?? 0,
            securityDeposit: args.securityDeposit,
            durationMonths: args.durationMonths,
            stayType: args.stayType,
            durationDays: args.durationDays,
            durationLabel: args.durationLabel,
            nightlyRate: args.nightlyRate,
            stayTotalINR: args.stayTotalINR,
            occupantsCount: args.occupantsCount ?? 1,
            moveInDate: args.moveInDate,
            roommateNote: args.roommateNote,
            studentName: args.studentName,
            studentEmail: resolvedCustomerEmail,
            studentPhone: args.studentPhone,
            studentCollege: args.studentCollege || myProfile?.college || '',
            studentCourseYear: myProfile?.courseYear || '',
            studentGender: myProfile?.gender || '',
            studentCity: myProfile?.city || '',
            studentUniversityEmail: privateProfile?.universityEmail || '',
            studentIdCode: privateProfile?.studentIdCode || '',
            studentEmergencyContact: privateProfile?.emergencyContact || '',
            forceResend: Boolean(args.forceResend),
          }),
        });

        const data = (await res.json().catch(() => ({}))) as Partial<OwnerEmailDispatchResult>;
        return {
          sent: Boolean(data.sent),
          configured: Boolean(data.configured),
          ownerEmail: data.ownerEmail || ownerEmail,
          providerLabel: data.providerLabel,
          mailtoUrl: data.mailtoUrl,
          message: data.message,
          error: data.error,
          customerEmail: data.customerEmail,
          customerEmailSent: Boolean(data.customerEmailSent),
          customerMailtoUrl: data.customerMailtoUrl,
          customerMessage: data.customerMessage,
        };
      } catch {
        return {
          sent: false,
          configured: false,
          ownerEmail,
          error: 'Network error while sending booking notification emails.',
          customerEmail: resolvedCustomerEmail || undefined,
          customerEmailSent: false,
        };
      }
    },
    [user, myProfile, privateProfile]
  );

  // Hostel Booking Create (atomic booking + booking_access proof + dual customer/owner notifications + email dispatch)
  const handleBookHostel = async (payload: {
    hostel: HostelListing;
    roomType: RoomType;
    monthlyRent: number;
    durationMonths: number;
    stayType?: StayDurationMode;
    durationDays?: number;
    durationLabel?: string;
    nightlyRate?: number;
    stayTotalINR?: number;
    securityDepositOverride?: number;
    moveInDate: string;
    studentPhone: string;
    roommateNote: string;
  }): Promise<{
    bookingId: string;
    ownerContact: HostelOwnerContact | null;
    ownerEmailNotification: OwnerEmailDispatchResult | null;
  } | void> => {
    if (!user || activeRole !== 'user') return;
    unlockNotificationAudio();
    const studentName = clampText(
      myProfile?.displayName ||
        user.displayName ||
        user.email?.split('@')[0] ||
        user.phoneNumber ||
        'Student',
      80
    );
    const ownerId = sanitizeId(payload.hostel.ownerId || 'campusnest_verified');
    const isShortStay = payload.stayType === 'short_stay';
    const docData: {
      userId: string;
      studentName: string;
      hostelId: string;
      hostelName: string;
      city: string;
      area: string;
      roomType: RoomType;
      monthlyRent: number;
      securityDeposit: number;
      durationMonths: number;
      stayType?: StayDurationMode;
      durationDays?: number;
      durationLabel?: string;
      nightlyRate?: number;
      stayTotalINR?: number;
      moveInDate: string;
      roommateNote: string;
      ownerId: string;
      studentPhone: string;
      studentEmail: string;
      studentCollege: string;
      hostelAddress: string;
      wardenName: string;
      status: 'Confirmed';
    } = {
      userId: user.uid,
      studentName: studentName.length >= 2 ? studentName : 'Student',
      hostelId: payload.hostel.id,
      hostelName: clampText(payload.hostel.name, 120),
      city: clampText(payload.hostel.city, 60),
      area: clampText(payload.hostel.area, 80),
      roomType: payload.roomType,
      monthlyRent: payload.monthlyRent,
      securityDeposit:
        typeof payload.securityDepositOverride === 'number'
          ? Math.max(0, Math.round(payload.securityDepositOverride))
          : isShortStay
          ? 0
          : payload.hostel.securityDeposit,
      durationMonths: Math.min(24, Math.max(1, Math.round(payload.durationMonths || 1))),
      moveInDate: clampText(payload.moveInDate, 32),
      roommateNote: clampText(payload.roommateNote, 240),
      ownerId,
      studentPhone: clampText(payload.studentPhone || user.phoneNumber || '', 24),
      studentEmail: clampText(user.email || privateProfile?.email || '', 160),
      studentCollege: clampText(myProfile?.college || '', 120),
      hostelAddress: clampText(payload.hostel.address, 200),
      wardenName: clampText(payload.hostel.wardenName, 80),
      status: 'Confirmed' as const,
    };

    if (payload.stayType === 'short_stay' || payload.stayType === 'monthly') {
      docData.stayType = payload.stayType;
    }
    if (isShortStay && typeof payload.durationDays === 'number') {
      docData.durationDays = clampShortStayDays(payload.durationDays);
    }
    if (payload.durationLabel) {
      docData.durationLabel = clampText(payload.durationLabel, 40);
    }
    if (isShortStay && typeof payload.nightlyRate === 'number' && payload.nightlyRate >= 100) {
      docData.nightlyRate = Math.min(50000, Math.round(payload.nightlyRate));
    }
    if (typeof payload.stayTotalINR === 'number' && payload.stayTotalINR >= 100) {
      docData.stayTotalINR = Math.min(500000, Math.round(payload.stayTotalINR));
    }

    const bookingId = sanitizeId(`bk_${Date.now()}_${user.uid.slice(0, 6)}`);
    const path = `bookings/${bookingId}`;
    const accessId = sanitizeId(`${payload.hostel.id}__${user.uid}`);

    const initialOwnerContact = payload.hostel.id.startsWith('oh_')
      ? null
      : getCuratedHostelOwnerContact(payload.hostel);
    const initialOwnerName =
      initialOwnerContact?.ownerName ||
      (payload.hostel.wardenName ? `${payload.hostel.wardenName} / Hostel Owner` : 'Hostel Owner');

    const { customerNotification, ownerNotification } = buildHostelBookingNotifications({
      bookingId,
      customerUid: user.uid,
      customerName: docData.studentName,
      customerPhone: docData.studentPhone,
      customerEmail: docData.studentEmail,
      ownerId: docData.ownerId,
      ownerName: initialOwnerName,
      ownerPhone: initialOwnerContact?.ownerPhone || '',
      ownerEmail: initialOwnerContact?.ownerEmail || '',
      hostelId: docData.hostelId,
      hostelName: docData.hostelName,
      city: docData.city,
      roomType: docData.roomType,
      monthlyRent: docData.monthlyRent,
      moveInDate: docData.moveInDate,
    });

    try {
      const accessRef = doc(db, 'booking_access', accessId);
      const existingAccess = await getDoc(accessRef).catch(() => null);
      const batch = writeBatch(db);
      batch.set(doc(db, 'bookings', bookingId), {
        ...docData,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (existingAccess && existingAccess.exists()) {
        batch.update(accessRef, {
          bookingId,
          status: 'Confirmed',
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(accessRef, {
          bookingId,
          userId: user.uid,
          hostelId: payload.hostel.id,
          status: 'Confirmed',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      batch.set(
        doc(db, 'booking_notifications', customerNotification.id),
        toFirestoreNotificationPayload(customerNotification)
      );
      batch.set(
        doc(db, 'booking_notifications', ownerNotification.id),
        toFirestoreNotificationPayload(ownerNotification)
      );

      await batch.commit();
      playBookingNotificationSound('booking_confirmed', {
        notificationId: customerNotification.id,
      });
      await refreshBookings(user.uid);
      const ownerContact =
        (await loadOwnerContactForHostel(payload.hostel.id, payload.hostel)) ??
        getCuratedHostelOwnerContact(payload.hostel);

      const ownerEmailNotification = await sendBookingNotificationEmails({
        bookingId,
        bookingKind: 'hostel',
        propertyCategory: 'Hostel',
        ownerContact,
        hostelName: docData.hostelName,
        city: docData.city,
        area: docData.area,
        roomType: docData.roomType,
        monthlyRent: docData.monthlyRent,
        securityDeposit: docData.securityDeposit,
        durationMonths: docData.durationMonths,
        stayType: docData.stayType,
        durationDays: docData.durationDays,
        durationLabel: docData.durationLabel,
        nightlyRate: docData.nightlyRate,
        stayTotalINR: docData.stayTotalINR,
        moveInDate: docData.moveInDate,
        roommateNote: docData.roommateNote,
        studentName: docData.studentName,
        studentPhone: docData.studentPhone,
        studentEmail: docData.studentEmail,
        studentCollege: docData.studentCollege,
      });

      return { bookingId, ownerContact, ownerEmailNotification };
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  };

  const handleEmailOwnerForBooking = useCallback(
    async (
      booking: HostelBooking,
      ownerContact: HostelOwnerContact
    ): Promise<OwnerEmailDispatchResult> => {
      return sendBookingNotificationEmails({
        bookingId: booking.id,
        bookingKind: 'hostel',
        propertyCategory: 'Hostel',
        ownerContact,
        hostelName: booking.hostelName,
        city: booking.city,
        area: booking.area,
        roomType: booking.roomType,
        monthlyRent: booking.monthlyRent,
        securityDeposit: booking.securityDeposit,
        durationMonths: booking.durationMonths,
        stayType: booking.stayType,
        durationDays: booking.durationDays,
        durationLabel: booking.durationLabel,
        nightlyRate: booking.nightlyRate,
        stayTotalINR: booking.stayTotalINR,
        moveInDate: booking.moveInDate,
        roommateNote: booking.roommateNote,
        studentName: booking.studentName,
        studentPhone:
          booking.studentPhone || privateProfile?.phone || user?.phoneNumber || 'Not provided',
        studentEmail: booking.studentEmail || user?.email || privateProfile?.email || '',
        studentCollege: booking.studentCollege || myProfile?.college || '',
        forceResend: true,
      });
    },
    [
      sendBookingNotificationEmails,
      privateProfile?.phone,
      privateProfile?.email,
      user?.email,
      user?.phoneNumber,
      myProfile?.college,
    ]
  );

  // Booking Cancel (Terminal State Locked + revokes booking_access + dual cancellation notifications)
  const handleCancelBooking = async (booking: HostelBooking) => {
    if (!user || activeRole !== 'user' || booking.status !== 'Confirmed') return;
    unlockNotificationAudio();

    const path = `bookings/${booking.id}`;
    const hasAnotherConfirmedForHostel = bookings.some(
      (b) => b.id !== booking.id && b.hostelId === booking.hostelId && b.status === 'Confirmed'
    );
    const accessId = sanitizeId(`${booking.hostelId}__${user.uid}`);
    const accessRef = doc(db, 'booking_access', accessId);
    const knownOwner = ownerContactsByHostelId[booking.hostelId];
    const { customerNotification, ownerNotification } = buildCancellationBookingNotifications({
      bookingId: booking.id,
      bookingKind: 'hostel',
      customerUid: user.uid,
      customerName: booking.studentName || 'Student',
      customerPhone: booking.studentPhone || '',
      customerEmail: booking.studentEmail || user.email || '',
      ownerId: booking.ownerId || 'campusnest_verified',
      ownerName: knownOwner?.ownerName || booking.wardenName || 'Hostel Owner',
      ownerPhone: knownOwner?.ownerPhone || '',
      ownerEmail: knownOwner?.ownerEmail || '',
      propertyId: booking.hostelId,
      propertyName: booking.hostelName,
      city: booking.city || 'India',
      moveInDate: booking.moveInDate,
      monthlyRent: booking.monthlyRent,
    });

    try {
      const existingAccess = !hasAnotherConfirmedForHostel
        ? await getDoc(accessRef).catch(() => null)
        : null;
      const batch = writeBatch(db);
      batch.update(doc(db, 'bookings', booking.id), {
        status: 'Cancelled',
        updatedAt: serverTimestamp(),
      });

      if (existingAccess && existingAccess.exists()) {
        batch.update(accessRef, {
          status: 'Cancelled',
          updatedAt: serverTimestamp(),
        });
      }

      batch.set(
        doc(db, 'booking_notifications', customerNotification.id),
        toFirestoreNotificationPayload(customerNotification)
      );
      batch.set(
        doc(db, 'booking_notifications', ownerNotification.id),
        toFirestoreNotificationPayload(ownerNotification)
      );

      await batch.commit();
      playBookingNotificationSound('booking_cancelled', {
        notificationId: customerNotification.id,
      });

      setBookings((prev) =>
        prev.map((b) => (b.id === booking.id ? { ...b, status: 'Cancelled' } : b))
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  };

  // Home & Room Rent Booking Create (atomic rental_bookings + rental_booking_access + dual room owner & customer notifications)
  const handleBookRental = async (
    input: CreateRentalBookingInput
  ): Promise<{
    booking: RentalBooking;
    notificationResult: OwnerEmailDispatchResult | null;
  } | void> => {
    if (!user || activeRole !== 'user') return;
    const rentalId = sanitizeId(input.rental.id).slice(0, 64);
    const cleanTenantName = clampText(
      input.tenantName || myProfile?.displayName || user.displayName || user.phoneNumber || 'Resident',
      80
    );
    const payload = {
      userId: user.uid,
      tenantName: cleanTenantName.length >= 2 ? cleanTenantName : 'Resident',
      tenantEmail: clampText(user.email || privateProfile?.email || '', 160),
      tenantPhone: clampText(input.tenantPhone || user.phoneNumber || '', 24),
      rentalId,
      rentalTitle: clampText(input.rental.title, 140),
      category: input.rental.category,
      city: clampText(input.rental.city, 60),
      area: clampText(input.rental.area, 80),
      address: clampText(input.rental.address, 200),
      monthlyRent: input.rental.monthlyRent,
      securityDeposit: input.rental.securityDeposit,
      maintenanceMonthly: input.rental.maintenanceMonthly,
      leaseMonths: Math.min(36, Math.max(1, input.leaseMonths)),
      moveInDate: clampText(input.moveInDate, 32),
      occupantsCount: Math.min(8, Math.max(1, input.occupantsCount)),
      notes: clampText(input.notes, 240),
      ownerId: sanitizeId(input.rental.ownerId || 'campusnest_home_owner'),
      ownerName: clampText(input.rental.ownerName, 80),
      ownerPhone: clampText(input.rental.ownerPhone, 24),
      ownerEmail: clampText(input.rental.ownerEmail, 160),
      status: 'Confirmed' as const,
    };

    const bookingId = sanitizeId(`rb_${Date.now()}_${user.uid.slice(0, 6)}`);
    const path = `rental_bookings/${bookingId}`;
    const accessId = sanitizeId(`${rentalId}__${user.uid}`);

    const { customerNotification, ownerNotification } = buildRentalBookingNotifications({
      bookingId,
      customerUid: user.uid,
      customerName: payload.tenantName,
      customerPhone: payload.tenantPhone,
      customerEmail: payload.tenantEmail,
      ownerId: payload.ownerId,
      ownerName: payload.ownerName || 'Room / Home Owner',
      ownerPhone: payload.ownerPhone || '',
      ownerEmail: payload.ownerEmail || '',
      rentalId: payload.rentalId,
      rentalTitle: payload.rentalTitle,
      category: payload.category,
      city: payload.city || 'India',
      monthlyRent: payload.monthlyRent,
      leaseMonths: payload.leaseMonths,
      moveInDate: payload.moveInDate,
    });

    try {
      const accessRef = doc(db, 'rental_booking_access', accessId);
      const existingAccess = await getDoc(accessRef).catch(() => null);
      const batch = writeBatch(db);
      batch.set(doc(db, 'rental_bookings', bookingId), {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (existingAccess && existingAccess.exists()) {
        batch.update(accessRef, {
          bookingId,
          status: 'Confirmed',
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(accessRef, {
          bookingId,
          userId: user.uid,
          rentalId,
          status: 'Confirmed',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      batch.set(
        doc(db, 'booking_notifications', customerNotification.id),
        toFirestoreNotificationPayload(customerNotification)
      );
      batch.set(
        doc(db, 'booking_notifications', ownerNotification.id),
        toFirestoreNotificationPayload(ownerNotification)
      );

      await batch.commit();
      playBookingNotificationSound('booking_confirmed', {
        notificationId: customerNotification.id,
      });

      const unlockedContact = rentalId.startsWith('or_')
        ? await loadOwnerContactForRental(rentalId)
        : null;

      const created: RentalBooking = {
        id: bookingId,
        ...payload,
        ownerName: unlockedContact?.ownerName || payload.ownerName,
        ownerPhone: unlockedContact?.ownerPhone || payload.ownerPhone,
        ownerEmail: unlockedContact?.ownerEmail || payload.ownerEmail,
      };
      setRentalBookings((prev) => [created, ...prev.filter((item) => item.id !== bookingId)]);
      void refreshRentalBookings(user.uid);

      const notificationResult = await sendBookingNotificationEmails({
        bookingId,
        bookingKind: 'rental',
        propertyCategory: created.category,
        ownerContact: {
          hostelId: created.rentalId,
          ownerId: created.ownerId,
          ownerName: created.ownerName || 'Room / Home Owner',
          businessName: created.rentalTitle,
          ownerPhone: created.ownerPhone,
          ownerEmail: created.ownerEmail,
          wardenName: created.ownerName || 'Room / Home Owner',
          wardenPhone: created.ownerPhone,
          address: created.address,
          curfew: 'Residential Lease Access',
          checkInInstructions: unlockedContact?.checkInInstructions || '',
        },
        hostelName: created.rentalTitle,
        city: created.city,
        area: created.area,
        roomType: created.category,
        monthlyRent: created.monthlyRent,
        maintenanceMonthly: created.maintenanceMonthly,
        securityDeposit: created.securityDeposit,
        durationMonths: created.leaseMonths,
        occupantsCount: created.occupantsCount,
        moveInDate: created.moveInDate,
        roommateNote: created.notes,
        studentName: created.tenantName,
        studentPhone: created.tenantPhone || 'Not provided',
        studentEmail: created.tenantEmail,
      });

      return { booking: created, notificationResult };
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  };

  // Home & Room Rent Booking Cancel (Terminal State Locked + revokes rental_booking_access + dual cancellation notifications)
  const handleCancelRentalBooking = async (booking: RentalBooking) => {
    if (!user || activeRole !== 'user' || booking.status !== 'Confirmed') return;
    unlockNotificationAudio();

    const path = `rental_bookings/${booking.id}`;
    const hasAnotherConfirmedForRental = rentalBookings.some(
      (b) => b.id !== booking.id && b.rentalId === booking.rentalId && b.status === 'Confirmed'
    );
    const accessId = sanitizeId(`${booking.rentalId}__${user.uid}`);
    const accessRef = doc(db, 'rental_booking_access', accessId);
    const { customerNotification, ownerNotification } = buildCancellationBookingNotifications({
      bookingId: booking.id,
      bookingKind: 'rental',
      customerUid: user.uid,
      customerName: booking.tenantName || 'Tenant',
      customerPhone: booking.tenantPhone || '',
      customerEmail: booking.tenantEmail || user.email || '',
      ownerId: booking.ownerId,
      ownerName: booking.ownerName || 'Room Owner',
      ownerPhone: booking.ownerPhone || '',
      ownerEmail: booking.ownerEmail || '',
      propertyId: booking.rentalId,
      propertyName: booking.rentalTitle,
      city: booking.city || 'India',
      moveInDate: booking.moveInDate,
      monthlyRent: booking.monthlyRent,
    });

    try {
      const existingAccess = !hasAnotherConfirmedForRental
        ? await getDoc(accessRef).catch(() => null)
        : null;
      const batch = writeBatch(db);
      batch.update(doc(db, 'rental_bookings', booking.id), {
        status: 'Cancelled',
        updatedAt: serverTimestamp(),
      });

      if (existingAccess && existingAccess.exists()) {
        batch.update(accessRef, {
          status: 'Cancelled',
          updatedAt: serverTimestamp(),
        });
      }

      batch.set(
        doc(db, 'booking_notifications', customerNotification.id),
        toFirestoreNotificationPayload(customerNotification)
      );
      batch.set(
        doc(db, 'booking_notifications', ownerNotification.id),
        toFirestoreNotificationPayload(ownerNotification)
      );

      await batch.commit();
      playBookingNotificationSound('booking_cancelled', {
        notificationId: customerNotification.id,
      });

      setRentalBookings((prev) =>
        prev.map((b) => (b.id === booking.id ? { ...b, status: 'Cancelled' } : b))
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  };

  // Hostel Review Create
  const handleSubmitReview = async (payload: {
    hostelId: string;
    rating: number;
    comment: string;
  }) => {
    if (!user || activeRole !== 'user') return;
    const authorName = clampText(
      myProfile?.displayName || user.displayName || user.phoneNumber || 'Verified Student',
      80
    );
    const authorCollege = clampText(myProfile?.college || 'INZO Member', 120);
    const comment = clampText(payload.comment, 500);

    const reviewId = sanitizeId(`rev_${Date.now()}_${user.uid.slice(0, 6)}`);
    const path = `reviews/${reviewId}`;

    try {
      await setDoc(doc(db, 'reviews', reviewId), {
        userId: user.uid,
        authorName: authorName.length >= 2 ? authorName : 'Student',
        authorCollege,
        hostelId: payload.hostelId,
        rating: Math.min(5, Math.max(1, payload.rating)),
        comment,
        verifiedStay: Boolean(user.emailVerified),
        createdAt: serverTimestamp(),
      });
      setReviews((prev) => [
        {
          id: reviewId,
          userId: user.uid,
          authorName: authorName.length >= 2 ? authorName : 'Student',
          authorCollege,
          hostelId: payload.hostelId,
          rating: payload.rating,
          comment,
          verifiedStay: Boolean(user.emailVerified),
        },
        ...prev.filter((r) => r.id !== reviewId),
      ]);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  };

  const handleDeleteReview = async (reviewId: string) => {
    if (!user || activeRole !== 'user') return;

    const path = `reviews/${reviewId}`;
    try {
      await deleteDoc(doc(db, 'reviews', reviewId));
      setReviews((prev) => prev.filter((r) => r.id !== reviewId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  };

  // Save Split Public Roommate Profile + Private PII Profile
  const handleSaveProfile = async (
    publicData: Omit<RoommateProfile, 'uid' | 'createdAt' | 'updatedAt'>,
    privateData: Omit<UserPrivateProfile, 'uid' | 'createdAt' | 'updatedAt'>
  ) => {
    if (!user || activeRole !== 'user') return;
    const sanitizedPublic = {
      displayName: clampText(publicData.displayName, 80),
      college: clampText(publicData.college, 120),
      courseYear: clampText(publicData.courseYear, 80),
      city: clampText(publicData.city, 60),
      area: clampText(publicData.area, 80),
      budgetMax: Math.min(100000, Math.max(2000, publicData.budgetMax)),
      gender: publicData.gender,
      preferredGender: publicData.preferredGender,
      sleepSchedule: publicData.sleepSchedule,
      foodPreference: publicData.foodPreference,
      cleanliness: publicData.cleanliness,
      studyHabit: publicData.studyHabit,
      moveInMonth: clampText(publicData.moveInMonth, 40),
      bio: clampText(publicData.bio, 400),
      verifiedStudent: Boolean(publicData.verifiedStudent),
      photoUrl: clampText(publicData.photoUrl, 500),
      lookingForRoommate: Boolean(publicData.lookingForRoommate),
    };

    const sanitizedPrivate = {
      email: clampText(privateData.email, 160),
      phone: clampText(privateData.phone || user.phoneNumber || '', 24),
      universityEmail: clampText(privateData.universityEmail, 160),
      studentIdCode: clampText(privateData.studentIdCode, 64),
      emergencyContact: clampText(privateData.emergencyContact, 120),
    };

    const pubRef = doc(db, 'roommate_profiles', user.uid);
    const privRef = doc(db, 'users', user.uid);

    try {
      if (myProfile) {
        await updateDoc(pubRef, {
          ...sanitizedPublic,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(pubRef, {
          uid: user.uid,
          ...sanitizedPublic,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      setMyProfile({ uid: user.uid, ...sanitizedPublic });
    } catch (error) {
      handleFirestoreError(
        error,
        myProfile ? OperationType.UPDATE : OperationType.CREATE,
        `roommate_profiles/${user.uid}`
      );
    }

    try {
      if (privateProfile) {
        await updateDoc(privRef, {
          ...sanitizedPrivate,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(privRef, {
          uid: user.uid,
          ...sanitizedPrivate,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      setPrivateProfile({ uid: user.uid, ...sanitizedPrivate });
    } catch (error) {
      handleFirestoreError(
        error,
        privateProfile ? OperationType.UPDATE : OperationType.CREATE,
        `users/${user.uid}`
      );
    }
  };

  const handleSaveAppSettings = async (
    next: Omit<AppSettings, 'updatedBy' | 'updatedAt'>
  ) => {
    if (!user || !isAdmin) return;
    const path = 'app_settings/global';
    try {
      await setDoc(doc(db, 'app_settings', 'global'), {
        ...next,
        updatedBy: user.uid,
        updatedAt: serverTimestamp(),
      });
      setAppSettings({
        ...next,
        updatedBy: user.uid,
      });
      setBannerDismissed(false);
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  };

  const handleAdminDataMutated = useCallback(async () => {
    const tasks: Promise<unknown>[] = [
      refreshPublicOwnerHostels(),
      refreshPublicOwnerRentals(),
      refreshReviews(),
      refreshAppSettings(),
    ];
    if (uid && canRunAuthenticatedQuery(auth.currentUser?.uid, uid)) {
      if (activeRole === 'user') {
        tasks.push(refreshBookings(uid), refreshRentalBookings(uid));
      } else if (activeRole === 'owner') {
        tasks.push(refreshOwnerBookings(uid), refreshOwnerAccount(uid));
      }
    }
    await Promise.all(tasks);
  }, [
    uid,
    activeRole,
    refreshPublicOwnerHostels,
    refreshPublicOwnerRentals,
    refreshReviews,
    refreshAppSettings,
    refreshBookings,
    refreshRentalBookings,
    refreshOwnerBookings,
    refreshOwnerAccount,
  ]);

  return (
    <div className="min-h-screen flex flex-col campus-canvas-bg text-slate-900">
      {showStartupSplash && <BrandSplashIntro onComplete={handleSplashComplete} />}
      {gmpQuotaExceeded && (
        <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}

      <Header
        activeTab={activeTab}
        onSelectTab={(tab) => startTransition(() => setActiveTab(tab))}
        user={user}
        activeRole={activeRole}
        authReady={authReady}
        signingInRole={signingInRole}
        onSignInRole={(role) => void handleSignIn(role)}
        onSignOut={() => void handleSignOut()}
        bookingCount={
          bookings.filter((b) => b.status === 'Confirmed').length +
          rentalBookings.filter((b) => b.status === 'Confirmed').length
        }
        ownerHostelCount={myOwnerHostels.length + myOwnerRentals.length}
        isAdmin={isAdmin}
        notifications={bookingNotifications}
        onMarkNotificationRead={handleMarkNotificationRead}
        onMarkAllNotificationsRead={handleMarkAllNotificationsRead}
        onOpenNotification={handleOpenNotification}
      />

      {appSettings.maintenanceBanner && !bannerDismissed && (
        <div className="bg-slate-900 text-white text-xs px-4 py-2.5">
          <div className="max-w-7xl mx-auto flex items-center justify-between gap-4">
            <p className="font-medium">{appSettings.maintenanceBanner}</p>
            <button
              type="button"
              onClick={() => setBannerDismissed(true)}
              className="text-slate-300 hover:text-white underline shrink-0"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {authToast && (
        <div
          role="alert"
          className="fixed top-4 left-1/2 -translate-x-1/2 z-[90] w-[calc(100%-2rem)] max-w-2xl"
        >
          <div className="bg-amber-50 border border-amber-300 text-amber-950 text-sm px-4 py-3 rounded-xl shadow-lg flex items-center justify-between gap-4">
            <span>{authToast}</span>
            <button
              type="button"
              onClick={() => setAuthToast('')}
              className="text-xs font-semibold underline shrink-0"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-6">

        {activeTab === 'hostels' && (
          <HostelsView
            allHostels={allHostels}
            selectedState={selectedState}
            selectedCity={selectedCity}
            onChangeState={handleChangeState}
            onChangeCity={handleChangeCity}
            reviews={reviews}
            hasActiveSubscription={Boolean(activeSubscription)}
            onOpenOwnerModal={() => {
              setActiveTab('owner');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onOpenStayRequest={() =>
              setStayRequestModal({ open: true, propertyType: 'Hostel' })
            }
            onSelectHostel={setSelectedHostel}
          />
        )}

        <Suspense
          fallback={
            <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center text-sm text-slate-500">
              Loading workspace...
            </div>
          }
        >
          {activeTab === 'rentals' && (
            <HomeRentalsView
              user={user}
              activeRole={activeRole}
              allRentals={allRentals}
              selectedState={selectedState}
              selectedCity={selectedCity}
              onChangeState={handleChangeState}
              onChangeCity={handleChangeCity}
              defaultTenantName={myProfile?.displayName || user?.displayName || ''}
              defaultTenantPhone={privateProfile?.phone || user?.phoneNumber || ''}
              rentalBookings={rentalBookings}
              ownerRentalContactsByRentalId={ownerRentalContactsByRentalId}
              initialRental={selectedRentalForView}
              onClearInitialRental={() => setSelectedRentalForView(null)}
              allowNewBookings={appSettings.allowNewBookings}
              onSignIn={() => void handleSignIn('user')}
              onSwitchToUserLogin={() => void handleSwitchRoleLogin('user')}
              onOpenOwnerDashboard={() => {
                startTransition(() => setActiveTab('owner'));
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              onOpenCompliance={(tab, listingId, subject) =>
                openComplianceModal(tab, listingId, subject)
              }
              onBookRental={handleBookRental}
              onCancelRentalBooking={handleCancelRentalBooking}
              onOpenStayRequest={() =>
                setStayRequestModal({ open: true, propertyType: 'Private Room' })
              }
              onViewAllBookings={() => {
                startTransition(() => setActiveTab('bookings'));
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
            />
          )}

          {activeTab === 'partner' && (
            <PartnerEarningsView
              user={user}
              activeSubscription={activeSubscription}
              defaultPhone={privateProfile?.phone || user?.phoneNumber || ''}
              appSettings={appSettings}
              onSignIn={() => void handleSignIn('user')}
              onActivateSubscription={handleActivateOwnerSubscription}
              onChangeSubscriptionPlan={handleChangeSubscriptionPlan}
              onEnsurePartnerAccess={ensurePartnerAccessPointer}
              onSubmitPartnerApplication={handleSubmitPartnerKycAndSubscription}
              onRefreshPartnerStatus={() =>
                user ? refreshPartnerSubscriptions(user.uid) : undefined
              }
              onOpenStayRequest={() =>
                setStayRequestModal({ open: true, propertyType: 'Any Hostel or Room' })
              }
            />
          )}

          {activeTab === 'owner' && (
            <OwnerDashboardView
              user={user}
              activeRole={activeRole}
              activeSubscription={activeSubscription}
              paymentHistory={myPaymentHistory}
              myHostels={myOwnerHostels}
              myRentals={myOwnerRentals}
              ownerBookings={ownerBookings}
              ownerRentalBookings={ownerRentalBookings}
              loadingOwnerBookings={loadingOwnerBookings}
              defaultPhone={privateProfile?.phone || user?.phoneNumber || ''}
              appSettings={appSettings}
              onSignIn={() => void handleSignIn('owner')}
              onSwitchToOwnerLogin={() => void handleSwitchRoleLogin('owner')}
              onRefreshOwnerBookings={uid ? () => void refreshOwnerBookings(uid) : undefined}
              onActivateSubscription={handleActivateOwnerSubscription}
              onRegisterOwnerHostel={handleRegisterOwnerHostel}
              onRegisterOwnerRental={handleRegisterOwnerRental}
              onChangeSubscriptionPlan={handleChangeSubscriptionPlan}
              onCancelSubscription={handleCancelSubscription}
              onToggleHostelActive={handleToggleHostelActive}
              onToggleRentalActive={handleToggleRentalActive}
              onUpdateHostelRates={handleUpdateOwnerHostelRates}
              onUpdateRentalRates={handleUpdateOwnerRentalRates}
              onDeleteOwnerHostel={handleDeleteOwnerHostel}
              onDeleteOwnerRental={handleDeleteOwnerRental}
              onViewHostelOnSite={(record) => {
                const listing =
                  allHostels.find((h) => h.id === record.id) ?? ownerRecordToHostelListing(record);
                startTransition(() => setActiveTab('hostels'));
                setSelectedHostel(listing);
              }}
              onViewRentalOnSite={(record) => {
                const listing =
                  allRentals.find((r) => r.id === record.id) ?? ownerRecordToRentalListing(record);
                setSelectedRentalForView(listing);
                startTransition(() => setActiveTab('rentals'));
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              onExploreSite={() => {
                startTransition(() => setActiveTab('hostels'));
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              onExploreRentals={() => {
                startTransition(() => setActiveTab('rentals'));
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              notifications={bookingNotifications}
              onMarkNotificationRead={handleMarkNotificationRead}
              onMarkAllNotificationsRead={handleMarkAllNotificationsRead}
              openBookingsTabSignal={openOwnerBookingsSignal}
            />
          )}

          {activeTab === 'bookings' && (
            <BookingsView
              user={user}
              activeRole={activeRole}
              bookings={bookings}
              rentalBookings={rentalBookings}
              allHostels={allHostels}
              ownerContactsByHostelId={ownerContactsByHostelId}
              ownerRentalContactsByRentalId={ownerRentalContactsByRentalId}
              onLoadOwnerContact={loadOwnerContactForHostel}
              onLoadOwnerRentalContact={loadOwnerContactForRental}
              onEmailOwnerForBooking={handleEmailOwnerForBooking}
              loading={loadingBookings}
              onCancelBooking={handleCancelBooking}
              onCancelRentalBooking={handleCancelRentalBooking}
              onSignIn={() => void handleSignIn('user')}
              onSwitchToUserLogin={() => void handleSwitchRoleLogin('user')}
              onExploreHostels={() => startTransition(() => setActiveTab('hostels'))}
              onExploreRentals={() => startTransition(() => setActiveTab('rentals'))}
              notifications={bookingNotifications}
              onMarkNotificationRead={handleMarkNotificationRead}
              onMarkAllNotificationsRead={handleMarkAllNotificationsRead}
              stayRequests={myStayRequests}
              onCancelStayRequest={handleCancelStayRequest}
              onOpenStayRequest={() =>
                setStayRequestModal({ open: true, propertyType: 'Any Hostel or Room' })
              }
            />
          )}

          {activeTab === 'profile' && (
            <ProfileView
              user={user}
              activeRole={activeRole}
              myProfile={myProfile}
              privateProfile={privateProfile}
              myLoginLogs={myLoginLogs}
              appSettings={appSettings}
              onSignIn={() => void handleSignIn('user')}
              onSwitchToUserLogin={() => void handleSwitchRoleLogin('user')}
              onSaveProfile={handleSaveProfile}
              onExportMyData={handleExportMyData}
              onRequestAccountDeletion={() =>
                openComplianceModal(
                  'grievance',
                  user?.uid || '',
                  'DPDP Data Erasure & Consent Withdrawal Request',
                  'DPDP Data / Erasure Request'
                )
              }
            />
          )}

          {activeTab === 'staff' && (
            <StaffPortalView
              user={firebaseUser}
              activeRole={activeRole}
              onSignInStaff={() => void handleSignIn('staff')}
              onSignOut={() => void handleSignOut()}
            />
          )}

          {activeTab === 'admin' && (
            <AdminPanelView
              user={firebaseUser}
              activeRole={activeRole}
              isAdmin={isAdmin}
              isPrimaryAdmin={isPrimaryAdmin}
              appSettings={appSettings}
              onSaveAppSettings={handleSaveAppSettings}
              onOpenOwnerModal={() => setOwnerModalOpen(true)}
              onDataMutated={handleAdminDataMutated}
              onSignIn={() => void handleSignIn('admin')}
              onSwitchToAdminLogin={() => void handleSwitchRoleLogin('admin')}
            />
          )}
        </Suspense>
      </main>

      <footer className="bg-slate-900 text-slate-300 border-t border-slate-800 mt-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-6 text-xs">
          <div className="space-y-2">
            <InzoLogo tone="dark" size="sm" markVariant="sunset" />
            <p className="text-slate-400">
              © {new Date().getFullYear()} INZO · All-India Verified Student Hostels
              {appSettings.supportContact ? ` · ${appSettings.supportContact}` : ''}
            </p>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-1 text-[11px] text-slate-400">
              <button
                type="button"
                onClick={() => openComplianceModal('privacy')}
                className="hover:text-white underline-offset-2 hover:underline transition-colors"
              >
                Privacy &amp; DPDP Act
              </button>
              <button
                type="button"
                onClick={() => openComplianceModal('terms')}
                className="hover:text-white underline-offset-2 hover:underline transition-colors"
              >
                Terms &amp; Refund Policy
              </button>
              <button
                type="button"
                onClick={() => openComplianceModal('grievance')}
                className="hover:text-white underline-offset-2 hover:underline transition-colors"
              >
                Grievance Officer
              </button>
              <button
                type="button"
                onClick={() => openComplianceModal('safety')}
                className="hover:text-white underline-offset-2 hover:underline transition-colors text-amber-300"
              >
                Safety &amp; Helpline (112)
              </button>
              <button
                type="button"
                onClick={() => openComplianceModal('security')}
                className="hover:text-white underline-offset-2 hover:underline transition-colors"
              >
                India Security Rules
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
            {activeRole !== 'admin' && activeRole !== 'staff' && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('hostels');
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  className="hover:text-white transition-colors whitespace-nowrap shrink-0"
                >
                  Hostels
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('rentals');
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  className="hover:text-white transition-colors whitespace-nowrap shrink-0"
                >
                  Home &amp; Room Rent
                </button>
              </>
            )}

            {!user || !activeRole ? (
              <>
                <button
                  type="button"
                  onClick={() => void handleSignIn('user')}
                  className="hover:text-white transition-colors font-medium text-emerald-300 whitespace-nowrap shrink-0"
                >
                  User Login
                </button>
                <FooterPortalMenu
                  signingInRole={signingInRole}
                  onOpenPartner={() => {
                    setActiveTab('partner');
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  onSignInRole={(role) => void handleSignIn(role)}
                />
              </>
            ) : activeRole === 'user' ? (
              <>
                <button
                  type="button"
                  onClick={() => setActiveTab('bookings')}
                  className="hover:text-white transition-colors whitespace-nowrap shrink-0"
                >
                  Bookings
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('profile')}
                  className="hover:text-white transition-colors whitespace-nowrap shrink-0"
                >
                  Profile
                </button>
              </>
            ) : activeRole === 'owner' ? (
              <button
                type="button"
                onClick={() => {
                  setActiveTab('owner');
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className="hover:text-white transition-colors font-semibold text-blue-300 whitespace-nowrap shrink-0"
              >
                Owner Dashboard
              </button>
            ) : activeRole === 'staff' ? (
              <button
                type="button"
                onClick={() => {
                  setActiveTab('staff');
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className="hover:text-white transition-colors font-semibold text-indigo-300 whitespace-nowrap shrink-0"
              >
                Staff Portal
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setActiveTab('admin')}
                className="hover:text-white transition-colors font-semibold text-amber-300 whitespace-nowrap shrink-0"
              >
                Admin Control
              </button>
            )}

            {/* Theme Palette Switcher */}
            <div
              role="group"
              aria-label="Choose color theme"
              className="inline-flex items-center gap-1 p-1 bg-slate-800/90 border border-slate-700 rounded-lg"
            >
              {(
                [
                  { id: 'sunset', label: 'Sunset', swatch: '#ea580c' },
                  { id: 'emerald', label: 'Emerald', swatch: '#0f766e' },
                  { id: 'sapphire', label: 'Sapphire', swatch: '#3730a3' },
                  { id: 'garnet', label: 'Garnet', swatch: '#9f1239' },
                ] as const
              ).map((opt) => {
                const active = themeId === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setThemeId(opt.id)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-white text-slate-900'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className="w-2.5 h-2.5 rounded-sm shrink-0"
                      style={{ backgroundColor: opt.swatch }}
                    />
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </footer>

      <Suspense fallback={null}>
        {selectedHostel && (
          <HostelDetailModal
            hostel={selectedHostel}
            user={user}
            activeRole={activeRole}
            myProfile={myProfile}
            defaultStudentPhone={privateProfile?.phone || user?.phoneNumber || ''}
            reviews={reviews}
            onClose={() => setSelectedHostel(null)}
            onViewMyBookings={() => {
              setSelectedHostel(null);
              startTransition(() => setActiveTab('bookings'));
            }}
            onSignIn={() => void handleSignIn('user')}
            onSwitchToUserLogin={() => void handleSwitchRoleLogin('user')}
            allowNewBookings={appSettings.allowNewBookings}
            allowReviews={appSettings.allowReviews}
            onBookHostel={handleBookHostel}
            onOpenCompliance={(tab, listingId, subject) =>
              openComplianceModal(tab, listingId, subject)
            }
            onSubmitReview={handleSubmitReview}
            onDeleteReview={handleDeleteReview}
          />
        )}

        {ownerModalOpen && (
          <HostelOwnerModal
            user={user}
            activeRole={activeRole}
            activeSubscription={activeSubscription}
            myHostels={myOwnerHostels}
            ownerBookings={ownerBookings}
            loadingOwnerBookings={loadingOwnerBookings}
            onRefreshOwnerBookings={uid ? () => void refreshOwnerBookings(uid) : undefined}
            appSettings={appSettings}
            onClose={() => setOwnerModalOpen(false)}
            onSignIn={() => void handleSignIn('owner')}
            onSwitchToOwnerLogin={() => void handleSwitchRoleLogin('owner')}
            onRegisterOwnerHostel={handleRegisterOwnerHostel}
            onChangeSubscriptionPlan={handleChangeSubscriptionPlan}
            onCancelSubscription={handleCancelSubscription}
            onToggleHostelActive={handleToggleHostelActive}
            onDeleteOwnerHostel={handleDeleteOwnerHostel}
          />
        )}

        {complianceModal.open && (
          <IndiaComplianceModal
            initialTab={complianceModal.tab}
            initialCategory={complianceModal.category}
            initialListingId={complianceModal.listingId}
            initialSubject={complianceModal.subject}
            user={user}
            activeRole={activeRole}
            supportContact={appSettings.supportContact}
            onClose={() => setComplianceModal((prev) => ({ ...prev, open: false }))}
            onSignIn={() => {
              setComplianceModal((prev) => ({ ...prev, open: false }));
              void handleSignIn('user');
            }}
          />
        )}

        {stayRequestModal.open && (
          <StayRequestModal
            open={stayRequestModal.open}
            onClose={() => setStayRequestModal((prev) => ({ ...prev, open: false }))}
            user={user}
            defaultPropertyType={stayRequestModal.propertyType}
            defaultState={selectedState}
            defaultCity={selectedCity}
            defaultName={myProfile?.displayName || user?.displayName || ''}
            defaultPhone={privateProfile?.phone || user?.phoneNumber || ''}
            onSignIn={() => {
              setStayRequestModal((prev) => ({ ...prev, open: false }));
              void handleSignIn('user');
            }}
            onSubmitted={() => {
              if (user?.uid && activeRole === 'user') {
                void refreshMyStayRequests(user.uid);
              }
            }}
          />
        )}
      </Suspense>
    </div>
  );
}
