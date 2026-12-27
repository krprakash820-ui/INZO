import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  doc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  ArrowRight,
  BadgeCheck,
  Bell,
  BellOff,
  Calculator,
  CheckCircle2,
  ExternalLink,
  Hand,
  IndianRupee,
  Loader2,
  Lock,
  Mail,
  MapPin,
  Phone,
  RefreshCw,
  Save,
  Search,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Users,
  Volume2,
  VolumeX,
  Wallet,
  X,
} from 'lucide-react';
import { formatINR } from '../data/hostels';
import { INDIA_STATES_AND_DISTRICTS, getDistrictsForState } from '../data/indiaDistricts';
import { clampText, db, sanitizeId } from '../lib/firebase';
import {
  playBookingNotificationSound,
  unlockNotificationAudio,
} from '../lib/notificationSound';
import {
  calculateMonthlyPartnerProjection,
  calculatePartnerEarningINR,
  estimateStayRequestBookingValueINR,
  getPartnerCommissionPercent,
  isClaimableStayRequest,
  summarizePartnerEarnings,
  validatePartnerEarningSubmission,
} from '../lib/partnerEarnings';
import {
  DEFAULT_PARTNER_STATE_ALERT_PREFS,
  countOpenRequestsByState,
  detectNewSameStateRequests,
  filterPartnerStayRequests,
  isSameState,
  mergeSeenRequestIds,
  normalizeStateKey,
  readPartnerStateAlertPrefs,
  writePartnerStateAlertPrefs,
  type PartnerLeadScopeFilter,
  type PartnerStateAlertPrefs,
} from '../lib/partnerStateAlerts';
import { sanitizeMailtoHref, sanitizeTelHref } from '../lib/securityGuards';
import {
  STAY_REQUEST_PROPERTY_TYPES,
  STAY_REQUEST_STATUSES,
  buildSafeMapsUrl,
  formatStayRequestBudget,
  isOpenStayRequest,
} from '../lib/stayRequests';
import {
  DEFAULT_ANNUAL_DISCOUNT_PERCENT,
  clampAnnualDiscountPercent,
  computePlanPricingBreakdown,
  formatOfferBadgeText,
  isPlanOfferActive,
  parsePlansConfigList,
} from '../lib/subscriptionPlans';
import type {
  AppAuthUser,
  AppSettings,
  BillingCycle,
  OwnerPlanTier,
  OwnerSubscription,
  PartnerEarningRecord,
  PartnerEarningStatus,
  PaymentVerificationResult,
  StayRequest,
  StayRequestPropertyType,
  StayRequestStatus,
} from '../types/campus';
import type { OwnerSubscribeInput } from './OwnerDashboardView';
import { SubscriptionPaymentModal } from './SubscriptionPaymentModal';
import {
  PartnerKycOnboardingSection,
  type VerifiedPartnerKycFormPayload,
} from './PartnerKycOnboardingSection';

const REQUEST_STATUS_STYLE: Record<StayRequestStatus, string> = {
  New: 'bg-blue-50 text-blue-800 border-blue-200',
  Reviewing: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  Contacted: 'bg-amber-50 text-amber-800 border-amber-200',
  Matched: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  Closed: 'bg-slate-100 text-slate-700 border-slate-200',
  Cancelled: 'bg-red-50 text-red-700 border-red-200',
};

const EARNING_STATUS_STYLE: Record<PartnerEarningStatus, string> = {
  'Pending Review': 'bg-amber-50 text-amber-800 border-amber-200',
  Approved: 'bg-blue-50 text-blue-800 border-blue-200',
  Paid: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  Rejected: 'bg-red-50 text-red-700 border-red-200',
};

const LOCKED_LEAD_PREVIEWS = [
  {
    id: 'preview-1',
    city: 'Bengaluru',
    area: 'Koramangala / BTM Layout',
    type: 'Hostel',
    duration: 'Monthly (1-5 months)',
    budget: '₹9,500/mo',
    estCommissionRange: '₹760 – ₹1,425',
    need: 'Twin Sharing · Wi-Fi · Meals · Boys/Co-ed',
  },
  {
    id: 'preview-2',
    city: 'Pune',
    area: 'Viman Nagar / Hinjewadi',
    type: 'Private Room',
    duration: 'Long Term (6+ months)',
    budget: '₹14,000/mo',
    estCommissionRange: '₹1,120 – ₹2,100',
    need: 'Attached Washroom · AC · Working Professional',
  },
  {
    id: 'preview-3',
    city: 'Kota',
    area: 'Landmark City / Rajeev Gandhi Nagar',
    type: 'Hostel',
    duration: 'Short Stay (1-29 days)',
    budget: '₹650/night',
    estCommissionRange: '₹260 – ₹488',
    need: 'Exam Stay · Quiet Room · Meals Included',
  },
];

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

interface PartnerEarningsViewProps {
  user: AppAuthUser | null;
  activeSubscription: OwnerSubscription | null;
  defaultPhone?: string;
  appSettings: AppSettings;
  embedded?: boolean;
  onSignIn: () => Promise<void> | void;
  onActivateSubscription: (input: OwnerSubscribeInput) => Promise<void>;
  onChangeSubscriptionPlan: (
    subscription: OwnerSubscription,
    planTier: OwnerPlanTier,
    billingCycle: BillingCycle,
    amountINR: number,
    payment?: PaymentVerificationResult
  ) => Promise<void>;
  onEnsurePartnerAccess: (subscription: OwnerSubscription) => Promise<void>;
  onSubmitPartnerApplication?: (
    input: OwnerSubscribeInput & { kyc: VerifiedPartnerKycFormPayload }
  ) => Promise<void>;
  onRefreshPartnerStatus?: () => Promise<void> | void;
  onOpenStayRequest?: () => void;
}

export function PartnerEarningsView({
  user,
  activeSubscription,
  defaultPhone = '',
  appSettings,
  embedded = false,
  onSignIn,
  onActivateSubscription,
  onChangeSubscriptionPlan,
  onEnsurePartnerAccess,
  onSubmitPartnerApplication,
  onRefreshPartnerStatus,
  onOpenStayRequest,
}: PartnerEarningsViewProps) {
  const annualDiscountPct = clampAnnualDiscountPercent(appSettings.annualDiscountPercent);

  const plans = useMemo(() => {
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
        ...cfg,
        effectiveMonthlyINR: monthlyBreak.finalINR,
        effectiveAnnualINR: annualBreak.finalINR,
        baseMonthlyINR: monthlyBreak.basePeriodINR,
        baseAnnualINR: annualBreak.basePeriodINR,
        offerActive,
        offerBadge: offerActive ? formatOfferBadgeText(cfg) : '',
        commissionPercent: getPartnerCommissionPercent(cfg.tier),
      };
    });
  }, [appSettings, annualDiscountPct]);

  const selectablePlans = useMemo(() => plans.filter((p) => p.enabled !== false), [plans]);

  // Pre-subscription state
  const [selectedTier, setSelectedTier] = useState<OwnerPlanTier>('Growth');
  const [billingCycle, setBillingCycle] = useState<BillingCycle>('Monthly');
  const [partnerName, setPartnerName] = useState(
    activeSubscription?.ownerName || user?.displayName || ''
  );
  const [businessName, setBusinessName] = useState(activeSubscription?.businessName || '');
  const [phone, setPhone] = useState(activeSubscription?.phone || defaultPhone || '');
  const [gstOrRegNo, setGstOrRegNo] = useState(activeSubscription?.gstOrRegNo || '');
  const [kycRefreshSignal, setKycRefreshSignal] = useState(0);
  const [paymentCheckout, setPaymentCheckout] = useState<
    | null
    | {
        purpose: 'new_subscription';
        planTier: OwnerPlanTier;
        billingCycle: BillingCycle;
        amountINR: number;
        originalAmountINR: number;
        offerLabel: string;
        ownerName: string;
        businessName: string;
        phone: string;
        gstOrRegNo: string;
        kyc?: VerifiedPartnerKycFormPayload;
      }
    | {
        purpose: 'plan_switch';
        subscription: OwnerSubscription;
        planTier: OwnerPlanTier;
        billingCycle: BillingCycle;
        amountINR: number;
        originalAmountINR: number;
        offerLabel: string;
        ownerName: string;
        businessName: string;
        phone: string;
      }
  >(null);

  // Earnings Calculator state
  const [calcTier, setCalcTier] = useState<OwnerPlanTier>(activeSubscription?.planTier || 'Growth');
  const [calcDeals, setCalcDeals] = useState<number>(6);
  const [calcAvgBooking, setCalcAvgBooking] = useState<number>(10000);

  // Active partner workspace state
  const [activeTab, setActiveTab] = useState<'requests' | 'earnings' | 'plan'>('requests');
  const [requests, setRequests] = useState<StayRequest[]>([]);
  const [earnings, setEarnings] = useState<PartnerEarningRecord[]>([]);
  const [loadingData, setLoadingData] = useState(false);
  const [syncingAccess, setSyncingAccess] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  // Filters & Same-State Alert Preferences
  const [searchQuery, setSearchQuery] = useState('');
  const [scopeFilter, setScopeFilter] = useState<PartnerLeadScopeFilter>('all');
  const [stateFilter, setStateFilter] = useState<string>('All');
  const [cityFilter, setCityFilter] = useState<string>('All');
  const [statusFilter, setStatusFilter] = useState<'All' | StayRequestStatus>('All');
  const [typeFilter, setTypeFilter] = useState<'All' | StayRequestPropertyType>('All');
  const [partnerNoteDrafts, setPartnerNoteDrafts] = useState<Record<string, string>>({});
  const [alertPrefs, setAlertPrefs] = useState<PartnerStateAlertPrefs>({
    ...DEFAULT_PARTNER_STATE_ALERT_PREFS,
  });
  const [prefsLoadedForUid, setPrefsLoadedForUid] = useState<string>('');
  const [accessReadyKey, setAccessReadyKey] = useState<string>('');
  const [liveSnapshotInitialized, setLiveSnapshotInitialized] = useState(false);
  const initialSnapshotIdsRef = useRef<Set<string> | null>(null);
  const seenIdsRef = useRef<Set<string>>(new Set());
  const alertPrefsRef = useRef<PartnerStateAlertPrefs>(alertPrefs);
  alertPrefsRef.current = alertPrefs;

  // Earning Claim Modal state
  const [earningModalReq, setEarningModalReq] = useState<StayRequest | null>(null);
  const [claimBookingValue, setClaimBookingValue] = useState<number>(10000);
  const [claimProofNote, setClaimProofNote] = useState<string>('');
  const [submittingClaim, setSubmittingClaim] = useState(false);
  const [claimModalError, setClaimModalError] = useState('');

  useEffect(() => {
    if (!earningModalReq) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submittingClaim) setEarningModalReq(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [earningModalReq, submittingClaim]);

  useEffect(() => {
    if (!partnerName && (activeSubscription?.ownerName || user?.displayName)) {
      setPartnerName(activeSubscription?.ownerName || user?.displayName || '');
    }
  }, [activeSubscription?.ownerName, user?.displayName, partnerName]);

  useEffect(() => {
    if (!phone && (activeSubscription?.phone || defaultPhone)) {
      setPhone(activeSubscription?.phone || defaultPhone || '');
    }
  }, [activeSubscription?.phone, defaultPhone, phone]);

  useEffect(() => {
    if (activeSubscription?.planTier) {
      setCalcTier(activeSubscription.planTier);
    }
  }, [activeSubscription?.planTier]);

  useEffect(() => {
    if (
      selectablePlans.length > 0 &&
      !selectablePlans.some((p) => p.tier === selectedTier)
    ) {
      setSelectedTier(selectablePlans[0].tier);
    }
  }, [selectablePlans, selectedTier]);

  const selectedPlan = useMemo(
    () =>
      selectablePlans.find((p) => p.tier === selectedTier) ??
      selectablePlans[0] ??
      plans[1] ??
      plans[0],
    [selectablePlans, plans, selectedTier]
  );

  const calcPlan = useMemo(
    () => plans.find((p) => p.tier === calcTier) ?? plans[1] ?? plans[0],
    [plans, calcTier]
  );

  const projection = useMemo(
    () =>
      calculateMonthlyPartnerProjection({
        requestsClosedPerMonth: calcDeals,
        avgBookingValueINR: calcAvgBooking,
        planTier: calcPlan.tier,
        monthlySubscriptionINR: calcPlan.effectiveMonthlyINR,
      }),
    [calcDeals, calcAvgBooking, calcPlan]
  );

  // Load saved partner state-alert preferences per UID
  useEffect(() => {
    if (!user?.uid) {
      setAlertPrefs({ ...DEFAULT_PARTNER_STATE_ALERT_PREFS });
      setPrefsLoadedForUid('');
      seenIdsRef.current = new Set();
      return;
    }
    const loaded = readPartnerStateAlertPrefs(user.uid);
    setAlertPrefs(loaded);
    seenIdsRef.current = new Set(loaded.seenRequestIds);
    setPrefsLoadedForUid(user.uid);
  }, [user?.uid]);

  const updateAlertPrefs = useCallback(
    (updater: (prev: PartnerStateAlertPrefs) => PartnerStateAlertPrefs) => {
      setAlertPrefs((prev) => {
        const next = updater(prev);
        seenIdsRef.current = new Set(next.seenRequestIds);
        if (user?.uid) {
          writePartnerStateAlertPrefs(user.uid, next);
        }
        return next;
      });
    },
    [user?.uid]
  );

  const loadPartnerEarnings = useCallback(async () => {
    if (!user || !activeSubscription || activeSubscription.status !== 'Active') {
      setEarnings([]);
      return;
    }
    const earnSnap = await getDocs(
      query(
        collection(db, 'partner_earnings'),
        where('partnerId', '==', user.uid),
        limit(100)
      )
    );
    const earnRows = earnSnap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<PartnerEarningRecord, 'id'>) }))
      .sort((a, b) => getMillis(b.createdAt) - getMillis(a.createdAt));
    setEarnings(earnRows);
  }, [user, activeSubscription]);

  const loadPartnerWorkspace = useCallback(async () => {
    if (!user || !activeSubscription || activeSubscription.status !== 'Active') {
      setRequests([]);
      setEarnings([]);
      setAccessReadyKey('');
      return;
    }

    setLoadingData(true);
    setErrorMsg('');
    try {
      setSyncingAccess(true);
      await onEnsurePartnerAccess(activeSubscription);
      setSyncingAccess(false);
      setAccessReadyKey(`${user.uid}:${activeSubscription.id}`);

      const [reqSnap] = await Promise.all([
        getDocs(query(collection(db, 'stay_requests'), limit(100))),
        loadPartnerEarnings(),
      ]);

      const reqRows = reqSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<StayRequest, 'id'>) }))
        .sort((a, b) => getMillis(b.createdAt) - getMillis(a.createdAt));

      setRequests(reqRows);
      setPartnerNoteDrafts((prev) => {
        const next: Record<string, string> = {};
        for (const r of reqRows) {
          next[r.id] = prev[r.id] ?? (r.partnerNote || '');
        }
        return next;
      });
    } catch (err) {
      console.error('Failed to load INZO Partner workspace:', err);
      setErrorMsg(
        'Could not load live user requests right now. Make sure your subscription is active and refresh.'
      );
    } finally {
      setSyncingAccess(false);
      setLoadingData(false);
    }
  }, [user, activeSubscription, onEnsurePartnerAccess, loadPartnerEarnings]);

  useEffect(() => {
    if (user && activeSubscription?.status === 'Active') {
      void loadPartnerWorkspace();
    } else {
      setAccessReadyKey('');
      setLiveSnapshotInitialized(false);
      initialSnapshotIdsRef.current = null;
    }
  }, [user, activeSubscription, loadPartnerWorkspace]);

  // Real-time stay_requests listener so active partners get instant same-state alerts
  useEffect(() => {
    const expectedKey =
      user && activeSubscription?.status === 'Active'
        ? `${user.uid}:${activeSubscription.id}`
        : '';
    if (!expectedKey || accessReadyKey !== expectedKey || prefsLoadedForUid !== user?.uid) {
      return;
    }

    const q = query(collection(db, 'stay_requests'), limit(100));
    let isFirstSnapshot = true;

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const reqRows = snapshot.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<StayRequest, 'id'>) }))
          .sort((a, b) => getMillis(b.createdAt) - getMillis(a.createdAt));

        const prefs = alertPrefsRef.current;

        if (isFirstSnapshot) {
          isFirstSnapshot = false;
          initialSnapshotIdsRef.current = new Set(reqRows.map((r) => r.id));
          setLiveSnapshotInitialized(true);
        } else if (prefs.alertsEnabled && prefs.preferredState) {
          // Detect brand-new live requests matching the partner's state
          const baseline = initialSnapshotIdsRef.current ?? new Set<string>();
          const arrived = detectNewSameStateRequests(
            baseline,
            reqRows,
            prefs.preferredState
          );
          if (arrived.length > 0) {
            for (const item of arrived) {
              baseline.add(item.id);
            }
            initialSnapshotIdsRef.current = baseline;
            if (prefs.soundEnabled) {
              playBookingNotificationSound('booking_confirmed', {
                notificationId: `partner_req_${arrived[0].id}`,
              });
            }
          }
        }

        setRequests(reqRows);
        setPartnerNoteDrafts((prev) => {
          const next: Record<string, string> = {};
          for (const r of reqRows) {
            next[r.id] = prev[r.id] ?? (r.partnerNote || '');
          }
          return next;
        });
      },
      (err) => {
        console.error('Live partner request listener error:', err);
      }
    );

    return unsubscribe;
  }, [user?.uid, activeSubscription?.id, activeSubscription?.status, accessReadyKey, prefsLoadedForUid]);

  const earningsByRequestId = useMemo(() => {
    const map = new Map<string, PartnerEarningRecord>();
    for (const e of earnings) {
      if (!map.has(e.requestId) || e.status !== 'Rejected') {
        map.set(e.requestId, e);
      }
    }
    return map;
  }, [earnings]);

  const earningsSummary = useMemo(() => summarizePartnerEarnings(earnings), [earnings]);

  const openCountByState = useMemo(() => countOpenRequestsByState(requests), [requests]);

  const availableCitiesForStateFilter = useMemo(() => {
    const citySet = new Set<string>();
    if (stateFilter !== 'All') {
      for (const d of getDistrictsForState(stateFilter)) {
        citySet.add(d);
      }
      for (const r of requests) {
        if (isSameState(r.state, stateFilter) && r.city.trim()) {
          citySet.add(r.city.trim());
        }
      }
    } else {
      for (const r of requests) {
        if (r.city.trim()) citySet.add(r.city.trim());
      }
    }
    return Array.from(citySet).sort((a, b) => a.localeCompare(b));
  }, [stateFilter, requests]);

  const sameStateUnreadRequests = useMemo(() => {
    if (!alertPrefs.alertsEnabled || !alertPrefs.preferredState) return [];
    const seenSet = new Set(alertPrefs.seenRequestIds);
    return detectNewSameStateRequests(seenSet, requests, alertPrefs.preferredState);
  }, [requests, alertPrefs.alertsEnabled, alertPrefs.preferredState, alertPrefs.seenRequestIds]);

  const markSameStateRequestsSeen = useCallback(
    (targetState?: string) => {
      const stateToMark = targetState ?? alertPrefs.preferredState;
      if (!stateToMark) return;
      const matchingIds = requests
        .filter((r) => isSameState(r.state, stateToMark))
        .map((r) => r.id);
      if (matchingIds.length === 0) return;
      updateAlertPrefs((prev) => ({
        ...prev,
        seenRequestIds: mergeSeenRequestIds(prev.seenRequestIds, matchingIds),
      }));
    },
    [alertPrefs.preferredState, requests, updateAlertPrefs]
  );

  const handleSelectPreferredAlertState = (nextState: string) => {
    unlockNotificationAudio();
    const cleaned = nextState === 'All' ? '' : nextState;
    updateAlertPrefs((prev) => ({
      ...prev,
      preferredState: cleaned,
    }));
    if (cleaned) {
      setStateFilter(cleaned);
      setCityFilter('All');
    } else if (scopeFilter === 'same_state') {
      setScopeFilter('all');
    }
  };

  const handleViewSameStateRequests = () => {
    if (!alertPrefs.preferredState) return;
    setActiveTab('requests');
    setStateFilter(alertPrefs.preferredState);
    setCityFilter('All');
    setScopeFilter('same_state');
    markSameStateRequestsSeen(alertPrefs.preferredState);
  };

  const handleClearFilters = () => {
    setSearchQuery('');
    setStateFilter('All');
    setCityFilter('All');
    setScopeFilter('all');
    setStatusFilter('All');
    setTypeFilter('All');
  };

  const hasActiveFilters = Boolean(
    searchQuery.trim() ||
      stateFilter !== 'All' ||
      cityFilter !== 'All' ||
      scopeFilter !== 'all' ||
      statusFilter !== 'All' ||
      typeFilter !== 'All'
  );

  const filteredRequests = useMemo(() => {
    if (!user) return [];
    return filterPartnerStayRequests(requests, {
      partnerUid: user.uid,
      searchQuery,
      stateFilter,
      cityFilter,
      scopeFilter,
      preferredState: alertPrefs.preferredState,
      statusFilter,
      typeFilter,
    });
  }, [
    requests,
    user,
    searchQuery,
    stateFilter,
    cityFilter,
    scopeFilter,
    alertPrefs.preferredState,
    statusFilter,
    typeFilter,
  ]);

  const handlePartnerRequestUpdate = async (
    item: StayRequest,
    updates: {
      status?: 'Reviewing' | 'Contacted' | 'Matched';
      partnerNote?: string;
    },
    successText: string
  ) => {
    if (!user || !activeSubscription) return;
    setBusyId(item.id);
    setNotice('');
    setErrorMsg('');

    const nextStatus =
      updates.status ??
      (item.status === 'New' ? 'Reviewing' : (item.status as 'Reviewing' | 'Contacted' | 'Matched'));
    const nextNote = clampText(
      updates.partnerNote !== undefined
        ? updates.partnerNote
        : partnerNoteDrafts[item.id] ?? item.partnerNote ?? '',
      600
    );
    const displayPartnerName = clampText(
      activeSubscription.ownerName || user.displayName || 'INZO Partner',
      80
    );

    try {
      await updateDoc(doc(db, 'stay_requests', item.id), {
        status: nextStatus,
        claimedPartnerId: user.uid,
        claimedPartnerName: displayPartnerName,
        partnerNote: nextNote,
        updatedAt: serverTimestamp(),
      });

      setRequests((prev) =>
        prev.map((row) =>
          row.id === item.id
            ? {
                ...row,
                status: nextStatus,
                claimedPartnerId: user.uid,
                claimedPartnerName: displayPartnerName,
                partnerNote: nextNote,
              }
            : row
        )
      );
      setNotice(successText);
    } catch (err) {
      console.error('Failed to update partner request:', err);
      setErrorMsg('Could not claim or update this request. It may already be claimed or closed.');
    } finally {
      setBusyId(null);
    }
  };

  const openEarningClaimModal = (item: StayRequest) => {
    setEarningModalReq(item);
    setClaimBookingValue(estimateStayRequestBookingValueINR(item));
    setClaimProofNote('');
    setClaimModalError('');
  };

  const handleSubmitEarningClaim = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !activeSubscription || !earningModalReq) return;

    const validationError = validatePartnerEarningSubmission({
      bookingValueINR: claimBookingValue,
      planTier: activeSubscription.planTier,
      partnerNote: claimProofNote,
      stayDuration: earningModalReq.stayDuration,
    });
    if (validationError) {
      setClaimModalError(validationError);
      return;
    }

    setSubmittingClaim(true);
    setClaimModalError('');
    setNotice('');

    const commissionPercent = getPartnerCommissionPercent(activeSubscription.planTier);
    const earningAmountINR = calculatePartnerEarningINR(
      claimBookingValue,
      activeSubscription.planTier
    );
    const earningId = sanitizeId(`pearn_${Date.now()}_${user.uid.slice(0, 6)}`);
    const displayPartnerName = clampText(
      activeSubscription.ownerName || user.displayName || 'INZO Partner',
      80
    );

    try {
      await setDoc(doc(db, 'partner_earnings', earningId), {
        partnerId: user.uid,
        partnerName: displayPartnerName,
        partnerEmail: clampText(user.email || activeSubscription.email || '', 160),
        subscriptionId: activeSubscription.id,
        planTier: activeSubscription.planTier,
        requestId: earningModalReq.id,
        requestRef: earningModalReq.requestRef,
        city: clampText(earningModalReq.city, 60),
        propertyType: earningModalReq.propertyType,
        stayDuration: earningModalReq.stayDuration,
        bookingValueINR: Math.round(claimBookingValue),
        commissionPercent,
        earningAmountINR,
        status: 'Pending Review',
        partnerNote: clampText(claimProofNote, 400),
        adminNote: '',
        payoutRef: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const createdRecord: PartnerEarningRecord = {
        id: earningId,
        partnerId: user.uid,
        partnerName: displayPartnerName,
        partnerEmail: clampText(user.email || activeSubscription.email || '', 160),
        subscriptionId: activeSubscription.id,
        planTier: activeSubscription.planTier,
        requestId: earningModalReq.id,
        requestRef: earningModalReq.requestRef,
        city: earningModalReq.city,
        propertyType: earningModalReq.propertyType,
        stayDuration: earningModalReq.stayDuration,
        bookingValueINR: Math.round(claimBookingValue),
        commissionPercent,
        earningAmountINR,
        status: 'Pending Review',
        partnerNote: clampText(claimProofNote, 400),
        adminNote: '',
        payoutRef: '',
        createdAt: Date.now(),
      };

      setEarnings((prev) => [createdRecord, ...prev]);
      setEarningModalReq(null);
      setNotice(
        `Submitted earning claim of ${formatINR(earningAmountINR)} (${commissionPercent}%) for ${earningModalReq.requestRef}. Admin/Staff will verify and mark payout.`
      );
      setActiveTab('earnings');
    } catch (err) {
      console.error('Failed to submit partner earning claim:', err);
      setClaimModalError(
        'Could not submit earning claim. Make sure you claimed this request first and your subscription is active.'
      );
    } finally {
      setSubmittingClaim(false);
    }
  };

  const handleStartCheckout = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    if (!user) {
      await onSignIn();
      return;
    }
    if (selectablePlans.length === 0) {
      setErrorMsg('All subscription plans are currently paused. Please check back soon.');
      return;
    }
    if (partnerName.trim().length < 2) {
      setErrorMsg('Please enter your full name.');
      return;
    }
    if (phone.trim().length < 7) {
      setErrorMsg('Please enter a valid contact mobile number.');
      return;
    }

    const amountINR =
      billingCycle === 'Monthly'
        ? selectedPlan.effectiveMonthlyINR
        : selectedPlan.effectiveAnnualINR;
    const originalAmountINR =
      billingCycle === 'Monthly' ? selectedPlan.baseMonthlyINR : selectedPlan.baseAnnualINR;

    setPaymentCheckout({
      purpose: 'new_subscription',
      planTier: selectedPlan.tier,
      billingCycle,
      amountINR,
      originalAmountINR,
      offerLabel: selectedPlan.offerBadge,
      ownerName: partnerName.trim(),
      businessName: businessName.trim() || `${partnerName.trim()} (INZO Partner)`,
      phone: phone.trim(),
      gstOrRegNo: gstOrRegNo.trim(),
    });
  };

  const handleOpenPlanSwitch = (tier: OwnerPlanTier) => {
    if (!activeSubscription) return;
    const plan = plans.find((p) => p.tier === tier);
    if (!plan) return;
    const amountINR =
      billingCycle === 'Monthly' ? plan.effectiveMonthlyINR : plan.effectiveAnnualINR;
    const originalAmountINR =
      billingCycle === 'Monthly' ? plan.baseMonthlyINR : plan.baseAnnualINR;

    setPaymentCheckout({
      purpose: 'plan_switch',
      subscription: activeSubscription,
      planTier: plan.tier,
      billingCycle,
      amountINR,
      originalAmountINR,
      offerLabel: plan.offerBadge,
      ownerName: activeSubscription.ownerName,
      businessName: activeSubscription.businessName,
      phone: activeSubscription.phone,
    });
  };

  const renderCalculator = () => (
    <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700">
            <Calculator className="w-3.5 h-3.5" />
            Partner Earning Estimator
          </p>
          <h3 className="font-display text-lg font-bold text-slate-900">
            Calculate Your Monthly Partner Income
          </h3>
        </div>
        <div className="flex items-center gap-1.5 bg-slate-100 p-1 rounded-xl">
          {plans.map((p) => (
            <button
              key={p.tier}
              type="button"
              onClick={() => setCalcTier(p.tier)}
              className={`px-2.5 py-1.5 text-[11px] font-semibold rounded-lg transition-colors whitespace-nowrap ${
                calcTier === p.tier
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {p.label} ({p.commissionPercent}%)
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <div className="space-y-4">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <label htmlFor="calc-deals" className="font-semibold text-slate-700">
                Room / Hostel Requests Closed per Month
              </label>
              <span className="font-mono font-bold text-slate-900 tabular-nums">{calcDeals}</span>
            </div>
            <input
              id="calc-deals"
              type="range"
              min={1}
              max={25}
              value={calcDeals}
              onChange={(e) => setCalcDeals(Number(e.target.value))}
              className="w-full accent-blue-700"
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <label htmlFor="calc-avg" className="font-semibold text-slate-700">
                Average Booking Value (Rent / Short Stay)
              </label>
              <span className="font-mono font-bold text-slate-900 tabular-nums">
                {formatINR(calcAvgBooking)}
              </span>
            </div>
            <input
              id="calc-avg"
              type="range"
              min={2000}
              max={40000}
              step={500}
              value={calcAvgBooking}
              onChange={(e) => setCalcAvgBooking(Number(e.target.value))}
              className="w-full accent-blue-700"
            />
          </div>
          <p className="text-[11px] text-slate-500">
            Example calculation only. Actual commission is verified by Admin/Staff after booking confirmation.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-3 bg-slate-50 border border-slate-200 rounded-xl p-4">
          <div>
            <p className="text-[11px] text-slate-500">Per Matched Request</p>
            <p className="mt-0.5 font-mono text-lg font-bold text-slate-900 tabular-nums">
              {formatINR(projection.perDealEarningINR)}
            </p>
            <p className="text-[11px] text-blue-700 font-semibold">
              {projection.commissionPercent}% commission
            </p>
          </div>
          <div>
            <p className="text-[11px] text-slate-500">Gross Monthly Income</p>
            <p className="mt-0.5 font-mono text-lg font-bold text-slate-900 tabular-nums">
              {formatINR(projection.grossMonthlyEarningINR)}
            </p>
            <p className="text-[11px] text-slate-500">
              Break-even in {projection.breakEvenDeals} deals
            </p>
          </div>
          <div className="col-span-2 pt-3 border-t border-slate-200 flex items-center justify-between gap-2">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Estimated Net Profit / Month
              </p>
              <p className="text-[11px] text-slate-500">
                After {calcPlan.label} plan ({formatINR(calcPlan.effectiveMonthlyINR)}/mo)
              </p>
            </div>
            <p
              className={`font-mono text-2xl font-bold tabular-nums ${
                projection.netMonthlyProfitINR >= 0 ? 'text-emerald-700' : 'text-red-700'
              }`}
            >
              {projection.netMonthlyProfitINR >= 0 ? '+' : ''}
              {formatINR(projection.netMonthlyProfitINR)}
            </p>
          </div>
        </div>
      </div>
    </div>
  );

  // =========================================================================
  // PRE-SUBSCRIPTION VIEW (Not signed in or No Active Subscription)
  // =========================================================================
  if (!user || !activeSubscription || activeSubscription.status !== 'Active') {
    const checkoutAmount =
      billingCycle === 'Monthly'
        ? selectedPlan.effectiveMonthlyINR
        : selectedPlan.effectiveAnnualINR;
    const checkoutBase =
      billingCycle === 'Monthly' ? selectedPlan.baseMonthlyINR : selectedPlan.baseAnnualINR;

    return (
      <div className={embedded ? 'space-y-6' : 'space-y-8'}>
        {/* Hero */}
        <section className="rounded-2xl bg-slate-900 text-white p-6 sm:p-10 space-y-6">
          <div className="max-w-3xl space-y-3">
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-orange-300">
              <TrendingUp className="w-4 h-4" />
              INZO Partner Program · Lead Access &amp; Commissions
            </div>
            <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight leading-tight">
              Take a subscription, unlock real user room &amp; hostel requests, and earn money.
            </h1>
            <p className="text-sm sm:text-base text-slate-300 leading-relaxed max-w-2xl">
              Every day students and working tenants submit room and hostel requirements with their
              budget, preferred locality, and live GPS pin. Activate an INZO Partner plan to unlock
              full contact details, match them with verified stays, and earn{' '}
              <strong className="text-white">8% to 15% commission</strong> on every verified move-in.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 max-w-4xl">
            <div className="rounded-xl bg-white/10 border border-white/15 p-4">
              <p className="font-mono text-[11px] font-bold text-orange-300">STEP 01</p>
              <p className="mt-1 text-sm font-bold text-white">Create Account &amp; Safety Details</p>
              <p className="mt-0.5 text-xs text-slate-300">
                No Aadhaar or PAN card required. Fill your name, address, mobile, emergency contact &amp; selfie.
              </p>
            </div>
            <div className="rounded-xl bg-white/10 border border-white/15 p-4">
              <p className="font-mono text-[11px] font-bold text-orange-300">STEP 02</p>
              <p className="mt-1 text-sm font-bold text-white">Subscribe to a Plan</p>
              <p className="mt-0.5 text-xs text-slate-300">
                Choose Starter (8%), Growth (12%), or Campus Chain (15%) with secure checkout.
              </p>
            </div>
            <div className="rounded-xl bg-white/10 border border-white/15 p-4">
              <p className="font-mono text-[11px] font-bold text-orange-300">STEP 03</p>
              <p className="mt-1 text-sm font-bold text-white">Verified &amp; Activated in 24 Hours</p>
              <p className="mt-0.5 text-xs text-slate-300">
                Admin or Staff checks your details &amp; selfie, then activates live leads &amp; earnings within 24 hrs.
              </p>
            </div>
          </div>

          {!user && (
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                onClick={() => void onSignIn()}
                className="inline-flex items-center gap-2 px-6 py-3 text-sm font-bold text-slate-950 bg-orange-400 hover:bg-orange-300 rounded-xl transition-colors"
              >
                <ShieldCheck className="w-4 h-4" />
                Sign In to Become an INZO Partner
              </button>
              {onOpenStayRequest && (
                <button
                  type="button"
                  onClick={onOpenStayRequest}
                  className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-white bg-white/10 hover:bg-white/20 border border-white/20 rounded-xl transition-colors"
                >
                  <MapPin className="w-4 h-4 text-orange-300" />
                  Need a Room Instead? Submit Request
                </button>
              )}
            </div>
          )}
        </section>

        {/* Locked Live Requests Preview (Zero real PII) */}
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-xl font-bold text-slate-900">
                Preview: Demand You Unlock After Subscribing
              </h2>
              <p className="text-xs text-slate-500">
                Sample categories below. Real user phone numbers, emails, and exact GPS pins stay strictly protected until your subscription is active.
              </p>
            </div>
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-3 py-1 rounded-full">
              <Lock className="w-3.5 h-3.5" />
              Contacts &amp; GPS Locked
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {LOCKED_LEAD_PREVIEWS.map((preview) => (
              <div
                key={preview.id}
                className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3 flex flex-col justify-between"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-blue-700">{preview.type}</span>
                    <span className="text-[11px] font-medium text-slate-500">Sample Lead</span>
                  </div>
                  <h3 className="font-bold text-slate-900">
                    {preview.city} · {preview.area}
                  </h3>
                  <p className="text-xs text-slate-600">{preview.need}</p>
                  <p className="text-xs font-semibold text-slate-900 tabular-nums">
                    User Budget: {preview.budget} · {preview.duration}
                  </p>
                </div>

                <div className="pt-3 border-t border-slate-100 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-500">Potential Earning</span>
                    <span className="font-mono font-bold text-emerald-700 tabular-nums">
                      {preview.estCommissionRange}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 text-[11px] text-slate-500 bg-slate-50 border border-dashed border-slate-300 rounded-lg px-2.5 py-1.5">
                    <Lock className="w-3 h-3 shrink-0" />
                    <span>+91 ••••• ••••• · GPS pin hidden</span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Interactive Calculator */}
        {renderCalculator()}

        {/* Subscription Plans & Instant Checkout Form */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-7 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-xl font-bold text-slate-900">
                  Choose Your INZO Partner Plan
                </h2>
                <p className="text-xs text-slate-500">
                  Every plan unlocks live user hostel &amp; room requests plus property listing slots.
                </p>
              </div>
              <div className="inline-flex items-center bg-slate-100 p-1 rounded-xl">
                {(['Monthly', 'Annual'] as BillingCycle[]).map((cycle) => (
                  <button
                    key={cycle}
                    type="button"
                    onClick={() => setBillingCycle(cycle)}
                    className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
                      billingCycle === cycle
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {cycle}
                    {cycle === 'Annual' && annualDiscountPct > 0 ? ` (-${annualDiscountPct}%)` : ''}
                  </button>
                ))}
              </div>
            </div>

            {appSettings.offersBannerText && (
              <div className="rounded-xl bg-orange-50 border border-orange-200 px-4 py-2.5 text-xs font-semibold text-blue-900 flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-orange-600 shrink-0" />
                {appSettings.offersBannerText}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              {selectablePlans.map((plan) => {
                const active = selectedPlan.tier === plan.tier;
                const price =
                  billingCycle === 'Monthly' ? plan.effectiveMonthlyINR : plan.effectiveAnnualINR;
                const basePrice =
                  billingCycle === 'Monthly' ? plan.baseMonthlyINR : plan.baseAnnualINR;
                return (
                  <button
                    key={plan.tier}
                    type="button"
                    onClick={() => setSelectedTier(plan.tier)}
                    className={`text-left p-5 rounded-2xl border transition-all flex flex-col justify-between gap-4 ${
                      active
                        ? 'bg-blue-50/40 border-blue-700 ring-2 ring-blue-700/20'
                        : 'bg-white border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <span className="font-display text-base font-bold text-slate-900">
                          {plan.label}
                        </span>
                        <span className="px-2 py-0.5 text-[11px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-md tabular-nums">
                          {plan.commissionPercent}% Earn
                        </span>
                      </div>
                      {plan.offerBadge && (
                        <span className="inline-block px-1.5 py-0.5 text-[10px] font-bold bg-orange-100 text-blue-900 rounded">
                          {plan.offerBadge}
                        </span>
                      )}
                      <div>
                        <p className="font-mono text-2xl font-bold text-slate-900 tabular-nums">
                          {formatINR(price)}
                          <span className="font-sans text-xs font-normal text-slate-500">
                            /{billingCycle === 'Monthly' ? 'mo' : 'yr'}
                          </span>
                        </p>
                        {basePrice > price && (
                          <p className="font-mono text-[11px] text-slate-400 line-through tabular-nums">
                            {formatINR(basePrice)}
                          </p>
                        )}
                      </div>
                      <p className="text-xs text-slate-600">{plan.audience}</p>
                    </div>

                    <ul className="space-y-1.5 text-[11px] text-slate-700">
                      <li className="flex items-start gap-1.5 font-semibold text-emerald-800">
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        Full live user room &amp; hostel request access
                      </li>
                      <li className="flex items-start gap-1.5 font-semibold text-emerald-800">
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        {plan.commissionPercent}% commission on verified matched bookings
                      </li>
                      <li className="flex items-start gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                        {plan.maxHostels} hostel + {plan.maxRentals} room/home listings
                      </li>
                    </ul>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="lg:col-span-5">
            <PartnerKycOnboardingSection
              user={user}
              defaultPhone={phone || defaultPhone}
              selectedPlanLabel={selectedPlan.label}
              selectedPlanTier={selectedPlan.tier}
              selectedCommissionPercent={selectedPlan.commissionPercent}
              billingCycle={billingCycle}
              checkoutAmount={checkoutAmount}
              onSignIn={onSignIn}
              refreshSignal={kycRefreshSignal}
              onApplicationSubmitted={onRefreshPartnerStatus}
              onProceedToCheckout={(kycPayload) => {
                const amountINR =
                  billingCycle === 'Monthly'
                    ? selectedPlan.effectiveMonthlyINR
                    : selectedPlan.effectiveAnnualINR;
                const originalAmountINR =
                  billingCycle === 'Monthly'
                    ? selectedPlan.baseMonthlyINR
                    : selectedPlan.baseAnnualINR;
                setPaymentCheckout({
                  purpose: 'new_subscription',
                  planTier: selectedPlan.tier,
                  billingCycle,
                  amountINR,
                  originalAmountINR,
                  offerLabel: selectedPlan.offerBadge,
                  ownerName: kycPayload.fullName,
                  businessName: kycPayload.businessName,
                  phone: kycPayload.phone,
                  gstOrRegNo: kycPayload.gstOrRegNo,
                  kyc: kycPayload,
                });
              }}
            />
          </div>
        </section>

        {user && paymentCheckout && (
          <SubscriptionPaymentModal
            open={Boolean(paymentCheckout)}
            user={user}
            planTier={paymentCheckout.planTier}
            billingCycle={paymentCheckout.billingCycle}
            amountINR={paymentCheckout.amountINR}
            originalAmountINR={paymentCheckout.originalAmountINR}
            offerLabel={paymentCheckout.offerLabel}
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
              if (paymentCheckout.purpose === 'new_subscription') {
                if (paymentCheckout.kyc && onSubmitPartnerApplication) {
                  await onSubmitPartnerApplication({
                    planTier: pending.planTier,
                    billingCycle: pending.billingCycle,
                    amountINR: pending.amountINR,
                    ownerName: paymentCheckout.ownerName,
                    businessName: paymentCheckout.businessName,
                    phone: paymentCheckout.phone,
                    gstOrRegNo: paymentCheckout.gstOrRegNo,
                    pendingPayment: pending,
                    kyc: paymentCheckout.kyc,
                  });
                  setKycRefreshSignal((n) => n + 1);
                } else {
                  await onActivateSubscription({
                    planTier: pending.planTier,
                    billingCycle: pending.billingCycle,
                    amountINR: pending.amountINR,
                    ownerName: paymentCheckout.ownerName,
                    businessName: paymentCheckout.businessName,
                    phone: paymentCheckout.phone,
                    gstOrRegNo: paymentCheckout.gstOrRegNo,
                    pendingPayment: pending,
                  });
                }
              }
            }}
            onPaymentVerified={async (result) => {
              if (paymentCheckout.purpose === 'new_subscription') {
                if (paymentCheckout.kyc && onSubmitPartnerApplication) {
                  await onSubmitPartnerApplication({
                    planTier: result.planTier,
                    billingCycle: result.billingCycle,
                    amountINR: result.amountINR,
                    ownerName: paymentCheckout.ownerName,
                    businessName: paymentCheckout.businessName,
                    phone: paymentCheckout.phone,
                    gstOrRegNo: paymentCheckout.gstOrRegNo,
                    payment: result,
                    kyc: paymentCheckout.kyc,
                  });
                  setKycRefreshSignal((n) => n + 1);
                } else {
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
                }
              } else {
                await onChangeSubscriptionPlan(
                  paymentCheckout.subscription,
                  result.planTier,
                  result.billingCycle,
                  result.amountINR,
                  result
                );
              }
            }}
          />
        )}
      </div>
    );
  }

  // =========================================================================
  // ACTIVE SUBSCRIBED PARTNER WORKSPACE
  // =========================================================================
  const commissionPct = getPartnerCommissionPercent(activeSubscription.planTier);
  const openRequestsCount = requests.filter((r) => isOpenStayRequest(r.status)).length;
  const myClaimedCount = requests.filter((r) => r.claimedPartnerId === user.uid).length;

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <section className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="inline-flex items-center gap-1 font-bold text-emerald-700">
              <BadgeCheck className="w-4 h-4" />
              Active INZO Partner
            </span>
            <span className="text-slate-300">·</span>
            <span className="font-semibold text-slate-900">
              {activeSubscription.planTier} Plan ({commissionPct}% Commission)
            </span>
            <span className="text-slate-300">·</span>
            <span className="text-slate-500">Renews {activeSubscription.renewalDate}</span>
          </div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            Partner Lead Marketplace &amp; Earnings
          </h1>
          <p className="text-xs text-slate-500">
            Claim open user room &amp; hostel requests, view exact contact &amp; GPS details, match them with verified stays, and submit your commission claims.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadPartnerWorkspace()}
          disabled={loadingData || syncingAccess}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-xl shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loadingData || syncingAccess ? 'animate-spin' : ''}`} />
          Refresh Leads &amp; Earnings
        </button>
      </section>

      {/* KPI Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Open User Requests</p>
          <p className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums">
            {openRequestsCount}
          </p>
          <p className="text-[11px] text-blue-700 font-medium">{myClaimedCount} claimed by you</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Your Commission Rate</p>
          <p className="mt-1 font-mono text-2xl font-bold text-emerald-700 tabular-nums">
            {commissionPct}%
          </p>
          <p className="text-[11px] text-slate-500">{activeSubscription.planTier} tier</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Pending Review</p>
          <p className="mt-1 font-mono text-2xl font-bold text-amber-700 tabular-nums">
            {formatINR(earningsSummary.pendingAmountINR)}
          </p>
          <p className="text-[11px] text-slate-500">{earningsSummary.pendingCount} claims</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Approved &amp; Paid Earned</p>
          <p className="mt-1 font-mono text-2xl font-bold text-emerald-700 tabular-nums">
            {formatINR(earningsSummary.totalConfirmedEarningsINR)}
          </p>
          <p className="text-[11px] text-slate-500">
            {formatINR(earningsSummary.paidAmountINR)} paid out
          </p>
        </div>
      </section>

      {/* Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3">
        {(
          [
            { id: 'requests', label: `Live User Requests (${openRequestsCount})`, icon: MapPin },
            { id: 'earnings', label: `My Earnings & Payouts (${earnings.length})`, icon: Wallet },
            { id: 'plan', label: 'Plan Upgrade & Calculator', icon: TrendingUp },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setActiveTab(tab.id);
                setErrorMsg('');
              }}
              className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl transition-colors whitespace-nowrap ${
                active
                  ? 'bg-slate-900 text-white'
                  : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-50'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
              {tab.id === 'requests' && sameStateUnreadRequests.length > 0 && (
                <span className="ml-0.5 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-amber-500 text-white text-[10px] font-bold leading-none tabular-nums">
                  <Bell className="w-2.5 h-2.5" />
                  {sameStateUnreadRequests.length}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Live Same-State Notification Banner */}
      {alertPrefs.alertsEnabled &&
        alertPrefs.preferredState &&
        sameStateUnreadRequests.length > 0 && (
          <div
            role="status"
            aria-live="polite"
            className="bg-amber-50 border border-amber-300 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
          >
            <div className="flex items-start gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0">
                <Bell className="w-4 h-4" />
              </div>
              <div className="space-y-0.5 min-w-0">
                <p className="font-bold text-amber-950">
                  {sameStateUnreadRequests.length} new{' '}
                  {sameStateUnreadRequests.length === 1 ? 'request' : 'requests'} in{' '}
                  {alertPrefs.preferredState}!
                </p>
                <p className="text-amber-900 truncate">
                  Latest: <span className="font-mono font-semibold">{sameStateUnreadRequests[0].requestRef}</span>{' '}
                  · {sameStateUnreadRequests[0].city}, {sameStateUnreadRequests[0].locality} ·{' '}
                  {formatStayRequestBudget(
                    sameStateUnreadRequests[0].budgetMaxINR,
                    sameStateUnreadRequests[0].stayDuration
                  )}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleViewSameStateRequests}
                className="px-3 py-1.5 font-bold text-white bg-amber-600 hover:bg-amber-700 rounded-lg transition-colors whitespace-nowrap"
              >
                View {alertPrefs.preferredState} Leads
              </button>
              <button
                type="button"
                onClick={() => markSameStateRequestsSeen(alertPrefs.preferredState)}
                className="px-3 py-1.5 font-semibold text-amber-900 bg-white border border-amber-300 hover:bg-amber-100 rounded-lg transition-colors whitespace-nowrap"
              >
                Mark Seen
              </button>
            </div>
          </div>
        )}

      {notice && (
        <div className="text-xs font-medium text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-2.5 flex items-center justify-between gap-3">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice('')} className="underline font-semibold">
            Dismiss
          </button>
        </div>
      )}
      {errorMsg && (
        <div className="text-xs font-medium text-red-800 bg-red-50 border border-red-200 rounded-xl px-4 py-2.5 flex items-center justify-between gap-3">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg('')} className="underline font-semibold">
            Dismiss
          </button>
        </div>
      )}

      {/* TAB 1: LIVE USER REQUESTS */}
      {activeTab === 'requests' && (
        <div className="space-y-4">
          {/* Same-State Alert Setup Strip */}
          <div className="bg-slate-900 text-white rounded-2xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs">
            <div className="flex items-start gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-orange-500/20 text-orange-300 flex items-center justify-center shrink-0">
                <Bell className="w-4 h-4" />
              </div>
              <div className="space-y-0.5">
                <p className="font-bold text-white flex flex-wrap items-center gap-2">
                  <span>Same-State Request Notification</span>
                  {liveSnapshotInitialized && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-300">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                      Live
                    </span>
                  )}
                </p>
                <p className="text-slate-300">
                  {alertPrefs.preferredState
                    ? `Alerting you whenever a user submits a room or hostel request in ${alertPrefs.preferredState} (${openCountByState[normalizeStateKey(alertPrefs.preferredState)] ?? 0} open now).`
                    : 'Choose your state to filter matching requests and get instant alerts for new same-state demand.'}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <select
                aria-label="Choose your state for same-state request notifications"
                value={alertPrefs.preferredState || 'All'}
                onChange={(e) => handleSelectPreferredAlertState(e.target.value)}
                className="px-3 py-2 text-xs font-semibold text-slate-900 bg-white rounded-xl focus:outline-none focus:ring-2 focus:ring-orange-400"
              >
                <option value="All">Select My State...</option>
                {INDIA_STATES_AND_DISTRICTS.map((group) => {
                  const cnt = openCountByState[normalizeStateKey(group.state)] ?? 0;
                  return (
                    <option key={group.state} value={group.state}>
                      {group.state}
                      {cnt > 0 ? ` (${cnt} open)` : ''}
                    </option>
                  );
                })}
              </select>

              <button
                type="button"
                onClick={() => {
                  unlockNotificationAudio();
                  updateAlertPrefs((prev) => ({
                    ...prev,
                    alertsEnabled: !prev.alertsEnabled,
                  }));
                }}
                aria-pressed={alertPrefs.alertsEnabled}
                className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl transition-colors whitespace-nowrap ${
                  alertPrefs.alertsEnabled
                    ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                    : 'bg-white/10 hover:bg-white/20 text-slate-200 border border-white/15'
                }`}
              >
                {alertPrefs.alertsEnabled ? (
                  <Bell className="w-3.5 h-3.5" />
                ) : (
                  <BellOff className="w-3.5 h-3.5" />
                )}
                {alertPrefs.alertsEnabled ? 'Alerts On' : 'Alerts Off'}
              </button>

              <button
                type="button"
                onClick={() => {
                  unlockNotificationAudio();
                  updateAlertPrefs((prev) => ({
                    ...prev,
                    soundEnabled: !prev.soundEnabled,
                  }));
                }}
                aria-pressed={alertPrefs.soundEnabled}
                title={alertPrefs.soundEnabled ? 'Mute notification chime' : 'Enable notification chime'}
                className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl transition-colors whitespace-nowrap ${
                  alertPrefs.soundEnabled
                    ? 'bg-white/15 hover:bg-white/25 text-white border border-white/20'
                    : 'bg-white/5 hover:bg-white/15 text-slate-400 border border-white/10'
                }`}
              >
                {alertPrefs.soundEnabled ? (
                  <Volume2 className="w-3.5 h-3.5" />
                ) : (
                  <VolumeX className="w-3.5 h-3.5" />
                )}
                {alertPrefs.soundEnabled ? 'Sound' : 'Muted'}
              </button>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-3.5 flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search city, locality, ref, property type..."
                className="w-full pl-8 pr-3 py-2 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
            </div>
            <select
              aria-label="Filter partner leads by state"
              value={stateFilter}
              onChange={(e) => {
                setStateFilter(e.target.value);
                setCityFilter('All');
              }}
              className="px-3 py-2 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-xl"
            >
              <option value="All">All States (36)</option>
              {INDIA_STATES_AND_DISTRICTS.map((group) => {
                const cnt = openCountByState[normalizeStateKey(group.state)] ?? 0;
                return (
                  <option key={group.state} value={group.state}>
                    {group.state}
                    {cnt > 0 ? ` (${cnt})` : ''}
                  </option>
                );
              })}
            </select>
            <select
              aria-label="Filter partner leads by district or city"
              value={cityFilter}
              onChange={(e) => setCityFilter(e.target.value)}
              className="px-3 py-2 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-xl max-w-[190px]"
            >
              <option value="All">All Districts / Cities</option>
              {availableCitiesForStateFilter.map((cityName) => (
                <option key={cityName} value={cityName}>
                  {cityName}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter partner leads by claim scope"
              value={scopeFilter}
              onChange={(e) => setScopeFilter(e.target.value as PartnerLeadScopeFilter)}
              className="px-3 py-2 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-xl"
            >
              <option value="all">All Requests</option>
              {alertPrefs.preferredState && (
                <option value="same_state">Same State ({alertPrefs.preferredState})</option>
              )}
              <option value="unclaimed">Available to Claim</option>
              <option value="mine">Claimed by Me</option>
            </select>
            <select
              aria-label="Filter partner leads by status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'All' | StayRequestStatus)}
              className="px-3 py-2 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-xl"
            >
              <option value="All">All Statuses</option>
              {STAY_REQUEST_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter partner leads by property type"
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as 'All' | StayRequestPropertyType)}
              className="px-3 py-2 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-xl"
            >
              <option value="All">All Property Types</option>
              {STAY_REQUEST_PROPERTY_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleClearFilters}
                className="inline-flex items-center gap-1 px-3 py-2 text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-xl whitespace-nowrap"
              >
                <X className="w-3.5 h-3.5" />
                Clear
              </button>
            )}
          </div>

          {loadingData ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center text-xs text-slate-500">
              Loading live room &amp; hostel requests...
            </div>
          ) : filteredRequests.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center space-y-1">
              <p className="text-sm font-semibold text-slate-800">No matching requests found</p>
              <p className="text-xs text-slate-500">
                Try clearing filters or refreshing to view newly submitted user room &amp; hostel requirements.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {filteredRequests.map((item) => {
                const mapsUrl = buildSafeMapsUrl(item.locationLat, item.locationLng);
                const estBooking = estimateStayRequestBookingValueINR(item);
                const estEarning = calculatePartnerEarningINR(
                  estBooking,
                  activeSubscription.planTier
                );
                const claimedByMe = item.claimedPartnerId === user.uid;
                const claimedByOther = Boolean(item.claimedPartnerId && !claimedByMe);
                const canClaimOrUpdate = isClaimableStayRequest(item, user.uid);
                const existingClaim = earningsByRequestId.get(item.id);
                const busy = busyId === item.id;
                const noteVal = partnerNoteDrafts[item.id] ?? item.partnerNote ?? '';

                return (
                  <article
                    key={item.id}
                    className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4 text-xs"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-bold text-slate-900">
                            {item.requestRef}
                          </span>
                          <span
                            className={`px-2 py-0.5 border rounded-full font-semibold ${
                              REQUEST_STATUS_STYLE[item.status]
                            }`}
                          >
                            {item.status}
                          </span>
                          {isSameState(item.state, alertPrefs.preferredState) && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 border border-amber-300 bg-amber-50 text-amber-900 rounded-full font-semibold">
                              <Bell className="w-3 h-3" />
                              Your State
                            </span>
                          )}
                          <span className="font-semibold text-slate-700">{item.propertyType}</span>
                          <span className="text-slate-300">·</span>
                          <span className="text-slate-600">{item.stayDuration}</span>
                        </div>
                        <h3 className="text-base font-bold text-slate-900">
                          {item.city}, {item.state} — {item.locality}
                        </h3>
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-slate-600">
                          <span className="font-semibold text-slate-900 tabular-nums">
                            Budget: {formatStayRequestBudget(item.budgetMaxINR, item.stayDuration)}
                          </span>
                          <span className="inline-flex items-center gap-1 tabular-nums">
                            <Users className="w-3.5 h-3.5 text-slate-400" />
                            {item.occupantsCount} {item.occupantsCount === 1 ? 'person' : 'persons'}
                          </span>
                          <span>Move-in: {item.moveInDate}</span>
                          <span>
                            {item.roomPreference} · {item.genderPreference}
                          </span>
                        </div>
                      </div>

                      <div className="sm:text-right shrink-0 space-y-1">
                        <p className="text-[11px] text-slate-500">Est. Earning ({commissionPct}%)</p>
                        <p className="font-mono text-xl font-bold text-emerald-700 tabular-nums">
                          {formatINR(estEarning)}
                        </p>
                      </div>
                    </div>

                    {/* Unlocked Contact & GPS Details */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 bg-slate-50 border border-slate-200/90 rounded-xl p-3.5">
                      <div className="space-y-1">
                        <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                          Unlocked Requester Contact
                        </p>
                        <p className="font-bold text-slate-900 text-sm">{item.requesterName}</p>
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                          <a
                            href={sanitizeTelHref(item.requesterPhone)}
                            className="inline-flex items-center gap-1 font-mono font-semibold text-blue-700 hover:underline"
                          >
                            <Phone className="w-3.5 h-3.5" />
                            {item.requesterPhone}
                          </a>
                          {item.requesterEmail && (
                            <a
                              href={sanitizeMailtoHref(item.requesterEmail)}
                              className="inline-flex items-center gap-1 text-blue-700 hover:underline break-all"
                            >
                              <Mail className="w-3.5 h-3.5 shrink-0" />
                              {item.requesterEmail}
                            </a>
                          )}
                        </div>
                      </div>

                      <div className="space-y-1">
                        <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                          Exact Location &amp; GPS Pin
                        </p>
                        {mapsUrl ? (
                          <div className="flex flex-wrap items-center gap-2.5">
                            <span className="font-mono text-slate-800">
                              {item.locationLat?.toFixed(5)}, {item.locationLng?.toFixed(5)}
                            </span>
                            <a
                              href={mapsUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 font-semibold text-blue-700 hover:underline"
                            >
                              <ExternalLink className="w-3 h-3" />
                              Open on Maps
                            </a>
                          </div>
                        ) : (
                          <p className="text-slate-600">Manual locality provided</p>
                        )}
                      </div>
                    </div>

                    {(item.facilities?.length > 0 || item.notes) && (
                      <div className="space-y-1.5">
                        {item.facilities?.length > 0 && (
                          <p className="text-slate-700">
                            <span className="font-semibold text-slate-900">Facilities:</span>{' '}
                            {item.facilities.join(' · ')}
                          </p>
                        )}
                        {item.notes && (
                          <p className="text-slate-700">
                            <span className="font-semibold text-slate-900">User Notes:</span>{' '}
                            {item.notes}
                          </p>
                        )}
                      </div>
                    )}

                    {/* Partner Actions */}
                    <div className="border-t border-slate-100 pt-3 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-slate-600">
                          Partner Status:{' '}
                          <strong className="text-slate-900">
                            {claimedByMe
                              ? 'Claimed by You'
                              : claimedByOther
                              ? `Claimed by ${item.claimedPartnerName || 'Another Partner'}`
                              : 'Available to Claim'}
                          </strong>
                        </span>

                        <div className="flex flex-wrap items-center gap-2">
                          {canClaimOrUpdate && !claimedByMe && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                void handlePartnerRequestUpdate(
                                  item,
                                  { status: 'Reviewing' },
                                  `Claimed ${item.requestRef}. Contact the requester and submit your earning claim after booking.`
                                )
                              }
                              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-indigo-700 hover:bg-indigo-800 disabled:opacity-60 rounded-lg"
                            >
                              <Hand className="w-3.5 h-3.5" />
                              Claim Request
                            </button>
                          )}

                          {claimedByMe && isOpenStayRequest(item.status) && (
                            <select
                              aria-label={`Update partner status for ${item.requestRef}`}
                              disabled={busy}
                              value={item.status === 'New' ? 'Reviewing' : item.status}
                              onChange={(e) =>
                                void handlePartnerRequestUpdate(
                                  item,
                                  {
                                    status: e.target.value as 'Reviewing' | 'Contacted' | 'Matched',
                                  },
                                  `Updated ${item.requestRef} to ${e.target.value}.`
                                )
                              }
                              className="px-2.5 py-1.5 text-xs font-semibold bg-slate-50 border border-slate-300 rounded-lg"
                            >
                              <option value="Reviewing">Reviewing</option>
                              <option value="Contacted">Contacted</option>
                              <option value="Matched">Matched</option>
                            </select>
                          )}

                          {claimedByMe && (
                            existingClaim ? (
                              <span
                                className={`inline-flex items-center gap-1 px-2.5 py-1.5 border rounded-lg font-semibold ${
                                  EARNING_STATUS_STYLE[existingClaim.status]
                                }`}
                              >
                                <IndianRupee className="w-3 h-3" />
                                Claim: {formatINR(existingClaim.earningAmountINR)} ({existingClaim.status})
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => openEarningClaimModal(item)}
                                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg"
                              >
                                <IndianRupee className="w-3.5 h-3.5" />
                                Claim Earning
                              </button>
                            )
                          )}
                        </div>
                      </div>

                      {claimedByMe && isOpenStayRequest(item.status) && (
                        <div className="flex flex-col sm:flex-row gap-2">
                          <input
                            type="text"
                            maxLength={600}
                            value={noteVal}
                            onChange={(e) =>
                              setPartnerNoteDrafts((prev) => ({
                                ...prev,
                                [item.id]: e.target.value,
                              }))
                            }
                            placeholder="Add partner follow-up note (hostel/room pitched, move-in confirmed)..."
                            className="flex-1 px-3 py-2 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                          />
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void handlePartnerRequestUpdate(
                                item,
                                { partnerNote: noteVal },
                                `Saved partner update note for ${item.requestRef}.`
                              )
                            }
                            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-lg shrink-0"
                          >
                            <Save className="w-3.5 h-3.5" />
                            Save Note
                          </button>
                        </div>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: MY EARNINGS & PAYOUTS */}
      {activeTab === 'earnings' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4">
              <p className="text-xs font-semibold text-emerald-900">Paid Out to You</p>
              <p className="mt-1 font-mono text-2xl font-bold text-emerald-800 tabular-nums">
                {formatINR(earningsSummary.paidAmountINR)}
              </p>
              <p className="text-[11px] text-emerald-700">{earningsSummary.paidCount} completed payouts</p>
            </div>
            <div className="bg-blue-50 border border-blue-200 rounded-xl p-4">
              <p className="text-xs font-semibold text-blue-900">Approved (Awaiting Payout)</p>
              <p className="mt-1 font-mono text-2xl font-bold text-blue-800 tabular-nums">
                {formatINR(earningsSummary.approvedAmountINR)}
              </p>
              <p className="text-[11px] text-blue-700">{earningsSummary.approvedCount} approved claims</p>
            </div>
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-4">
              <p className="text-xs font-semibold text-amber-900">Pending Admin/Staff Review</p>
              <p className="mt-1 font-mono text-2xl font-bold text-amber-800 tabular-nums">
                {formatINR(earningsSummary.pendingAmountINR)}
              </p>
              <p className="text-[11px] text-amber-700">{earningsSummary.pendingCount} pending claims</p>
            </div>
          </div>

          {earnings.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center space-y-2">
              <Wallet className="w-8 h-8 text-slate-400 mx-auto" />
              <p className="text-sm font-semibold text-slate-800">No earning claims yet</p>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                Open Live User Requests, claim a request, match the user with a room or hostel, and click Claim Earning to track your commission payouts here.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {earnings.map((item) => (
                <article
                  key={item.id}
                  className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-start justify-between gap-4 text-xs"
                >
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-bold text-slate-900">{item.requestRef}</span>
                      <span
                        className={`px-2 py-0.5 border rounded-full font-semibold ${
                          EARNING_STATUS_STYLE[item.status]
                        }`}
                      >
                        {item.status}
                      </span>
                      <span className="text-slate-600">
                        {item.propertyType} · {item.city}
                      </span>
                    </div>
                    <p className="text-slate-700">
                      Booking Value: <strong className="font-mono">{formatINR(item.bookingValueINR)}</strong>{' '}
                      · Commission: <strong className="font-mono">{item.commissionPercent}% ({item.planTier})</strong>
                    </p>
                    <p className="text-slate-600">
                      <span className="font-semibold text-slate-800">Your Note:</span> {item.partnerNote}
                    </p>
                    {item.payoutRef && (
                      <p className="text-emerald-800 font-semibold font-mono">
                        Payout Ref / UTR: {item.payoutRef}
                      </p>
                    )}
                    {item.adminNote && (
                      <p className="text-blue-900 bg-blue-50 border border-blue-200 rounded-lg px-2.5 py-1.5">
                        <strong>Admin / Staff Note:</strong> {item.adminNote}
                      </p>
                    )}
                  </div>
                  <div className="sm:text-right shrink-0">
                    <p className="text-[11px] text-slate-500">Earning Amount</p>
                    <p className="font-mono text-2xl font-bold text-emerald-700 tabular-nums">
                      {formatINR(item.earningAmountINR)}
                    </p>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: PLAN UPGRADE & CALCULATOR */}
      {activeTab === 'plan' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            {plans.map((plan) => {
              const isCurrent = activeSubscription.planTier === plan.tier;
              const price =
                billingCycle === 'Monthly' ? plan.effectiveMonthlyINR : plan.effectiveAnnualINR;
              return (
                <div
                  key={plan.tier}
                  className={`bg-white border rounded-2xl p-5 flex flex-col justify-between gap-4 ${
                    isCurrent ? 'border-emerald-600 ring-1 ring-emerald-600/20' : 'border-slate-200'
                  }`}
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="font-display text-base font-bold text-slate-900">
                        {plan.label}
                      </h3>
                      <span className="px-2 py-0.5 text-[11px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200 rounded">
                        {plan.commissionPercent}% Earn
                      </span>
                    </div>
                    <p className="font-mono text-xl font-bold text-slate-900 tabular-nums">
                      {formatINR(price)}
                      <span className="font-sans text-xs font-normal text-slate-500">
                        /{billingCycle === 'Monthly' ? 'mo' : 'yr'}
                      </span>
                    </p>
                    <p className="text-xs text-slate-600">{plan.audience}</p>
                  </div>

                  {isCurrent ? (
                    <span className="w-full text-center py-2 text-xs font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl">
                      Current Active Plan
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={plan.enabled === false}
                      onClick={() => handleOpenPlanSwitch(plan.tier)}
                      className="w-full py-2 text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-xl"
                    >
                      Switch to {plan.label} ({plan.commissionPercent}%)
                    </button>
                  )}
                </div>
              );
            })}
          </div>
          {renderCalculator()}
        </div>
      )}

      {/* Earning Claim Modal */}
      {earningModalReq && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="claim-earning-modal-title"
          className="fixed inset-0 z-[70] bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={() => {
            if (!submittingClaim) setEarningModalReq(null);
          }}
        >
          <form
            onSubmit={handleSubmitEarningClaim}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-white border border-slate-200 rounded-2xl shadow-2xl p-6 space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="font-mono text-xs font-bold text-blue-700">
                  {earningModalReq.requestRef}
                </p>
                <h2 id="claim-earning-modal-title" className="font-display text-lg font-bold text-slate-900">
                  Submit Partner Earning Claim
                </h2>
              </div>
              <button
                type="button"
                aria-label="Close earning claim modal"
                onClick={() => setEarningModalReq(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {claimModalError && (
              <div className="text-xs text-red-800 bg-red-50 border border-red-200 rounded-xl px-3 py-2">
                {claimModalError}
              </div>
            )}

            <div className="space-y-3 text-xs">
              <div>
                <label htmlFor="claim-val" className="block font-semibold text-slate-700 mb-1">
                  Confirmed Booking Value (₹) *
                </label>
                <input
                  id="claim-val"
                  type="number"
                  required
                  min={100}
                  max={500000}
                  value={claimBookingValue}
                  onChange={(e) => setClaimBookingValue(Number(e.target.value))}
                  className="w-full px-3 py-2 font-mono text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                />
              </div>

              <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 flex items-center justify-between">
                <div>
                  <p className="font-semibold text-emerald-900">Your Commission</p>
                  <p className="text-[11px] text-emerald-700">
                    {activeSubscription.planTier} tier ({commissionPct}%)
                  </p>
                </div>
                <p className="font-mono text-xl font-bold text-emerald-800 tabular-nums">
                  {formatINR(
                    calculatePartnerEarningINR(claimBookingValue, activeSubscription.planTier)
                  )}
                </p>
              </div>

              <div>
                <label htmlFor="claim-note" className="block font-semibold text-slate-700 mb-1">
                  Booking Proof / Hostel or Room Details *
                </label>
                <textarea
                  id="claim-note"
                  required
                  rows={3}
                  maxLength={400}
                  value={claimProofNote}
                  onChange={(e) => setClaimProofNote(e.target.value)}
                  placeholder="Mention the hostel/room name, move-in date, or booking receipt reference for Admin/Staff verification..."
                  className="w-full px-3 py-2 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEarningModalReq(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submittingClaim}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 rounded-xl"
              >
                {submittingClaim && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Submit Earning Claim
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Plan Switch Checkout Modal */}
      {paymentCheckout && (
        <SubscriptionPaymentModal
          open={Boolean(paymentCheckout)}
          user={user}
          planTier={paymentCheckout.planTier}
          billingCycle={paymentCheckout.billingCycle}
          amountINR={paymentCheckout.amountINR}
          originalAmountINR={paymentCheckout.originalAmountINR}
          offerLabel={paymentCheckout.offerLabel}
          annualDiscountPercent={annualDiscountPct}
          ownerName={paymentCheckout.ownerName}
          businessName={paymentCheckout.businessName}
          phone={paymentCheckout.phone}
          gstOrRegNo={
            paymentCheckout.purpose === 'plan_switch'
              ? paymentCheckout.subscription.gstOrRegNo
              : paymentCheckout.gstOrRegNo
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
                paymentCheckout.purpose === 'plan_switch'
                  ? paymentCheckout.subscription.gstOrRegNo
                  : paymentCheckout.gstOrRegNo,
              pendingPayment: pending,
            });
            setNotice(
              `Payment reference ${pending.paymentId} submitted for ${pending.planTier} (${pending.billingCycle}) — Pending Admin verification.`
            );
          }}
          onPaymentVerified={async (result) => {
            if (paymentCheckout.purpose === 'plan_switch') {
              await onChangeSubscriptionPlan(
                paymentCheckout.subscription,
                result.planTier,
                result.billingCycle,
                result.amountINR,
                result
              );
              setNotice(`Upgraded partner plan to ${result.planTier} (${getPartnerCommissionPercent(result.planTier)}% commission)!`);
            }
          }}
        />
      )}
    </div>
  );
}
