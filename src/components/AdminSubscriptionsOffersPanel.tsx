import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  CreditCard,
  Loader2,
  Percent,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  ShieldOff,
  Sparkles,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { formatINR } from '../data/hostels';
import { summarizePartnerActivations } from '../lib/partnerAuthorization';
import { getPartnerCommissionPercent } from '../lib/partnerEarnings';
import {
  ALL_OWNER_PLAN_TIERS,
  DEFAULT_ANNUAL_DISCOUNT_PERCENT,
  MAX_PLAN_HIGHLIGHTS,
  MAX_PROMO_CODES,
  MIN_SUBSCRIPTION_CHARGE_INR,
  clampAnnualDiscountPercent,
  computePlanPricingBreakdown,
  extendRenewalDateIso,
  formatOfferBadgeText,
  isPlanOfferActive,
  maxMonthlyPriceForTier,
  normalizePromoCode,
  parsePlansConfigMap,
  parsePromoCodes,
  sanitizePlanConfig,
  sanitizePromoCodeRecord,
  serializePlansConfigMap,
  serializePromoCodes,
  todayDateIso,
  type OfferDiscountType,
  type SubscriptionPlanConfig,
  type SubscriptionPromoCode,
} from '../lib/subscriptionPlans';
import type {
  AppSettings,
  BillingCycle,
  OwnerPlanTier,
  OwnerSubscription,
} from '../types/campus';

export interface PartnerAccessSnapshot {
  uid: string;
  subscriptionId: string;
  planTier: OwnerPlanTier;
  active: boolean;
  renewalDate: string;
}

export interface ManualSubscriptionInput {
  ownerId: string;
  ownerName: string;
  businessName: string;
  phone: string;
  email: string;
  gstOrRegNo?: string;
  planTier: OwnerPlanTier;
  billingCycle: BillingCycle;
  amountINR: number;
  renewalDate: string;
}

interface AdminSubscriptionsOffersPanelProps {
  appSettings: AppSettings;
  subscriptions: OwnerSubscription[];
  partnerAccessByUid?: Record<string, PartnerAccessSnapshot>;
  busyKey: string | null;
  onSaveAppSettings: (next: Omit<AppSettings, 'updatedBy' | 'updatedAt'>) => Promise<void>;
  onUpdateSubscription: (
    sub: OwnerSubscription,
    updates: Partial<
      Pick<OwnerSubscription, 'status' | 'planTier' | 'billingCycle' | 'amountINR' | 'renewalDate'>
    >
  ) => Promise<void>;
  onSyncPartnerAccess?: (sub: OwnerSubscription) => Promise<void>;
  onDeleteSubscription: (sub: OwnerSubscription) => Promise<void>;
  onCreateSubscription: (input: ManualSubscriptionInput) => Promise<void>;
}

type PanelSubTab = 'plans' | 'promos' | 'owners';

function defaultRenewalDateIso(cycle: BillingCycle): string {
  const d = new Date();
  d.setMonth(d.getMonth() + (cycle === 'Annual' ? 12 : 1));
  return todayDateIso(d);
}

function buildSettingsPayload(
  base: AppSettings,
  overrides: Partial<Omit<AppSettings, 'updatedBy' | 'updatedAt'>>
): Omit<AppSettings, 'updatedBy' | 'updatedAt'> {
  return {
    maintenanceBanner: base.maintenanceBanner,
    allowNewBookings: base.allowNewBookings,
    allowOwnerRegistrations: base.allowOwnerRegistrations,
    allowReviews: base.allowReviews,
    starterMonthlyINR: base.starterMonthlyINR,
    growthMonthlyINR: base.growthMonthlyINR,
    chainMonthlyINR: base.chainMonthlyINR,
    supportContact: base.supportContact,
    loginDateControlEnabled: base.loginDateControlEnabled,
    loginAccessStartDate: base.loginAccessStartDate,
    loginAccessEndDate: base.loginAccessEndDate,
    loginClosedMessage: base.loginClosedMessage,
    annualDiscountPercent: base.annualDiscountPercent ?? DEFAULT_ANNUAL_DISCOUNT_PERCENT,
    offersBannerText: base.offersBannerText ?? '',
    plansConfigJson: base.plansConfigJson ?? '',
    promoCodesJson: base.promoCodesJson ?? '',
    ...overrides,
  };
}

export function AdminSubscriptionsOffersPanel({
  appSettings,
  subscriptions,
  partnerAccessByUid,
  busyKey,
  onSaveAppSettings,
  onUpdateSubscription,
  onSyncPartnerAccess,
  onDeleteSubscription,
  onCreateSubscription,
}: AdminSubscriptionsOffersPanelProps) {
  const [subTab, setSubTab] = useState<PanelSubTab>('plans');
  const [localError, setLocalError] = useState('');
  const [localSuccess, setLocalSuccess] = useState('');

  // --- Plans & Offers Draft ---
  const [plansDraft, setPlansDraft] = useState<Record<OwnerPlanTier, SubscriptionPlanConfig>>(() =>
    parsePlansConfigMap(appSettings)
  );
  const [annualDiscountDraft, setAnnualDiscountDraft] = useState<number>(() =>
    clampAnnualDiscountPercent(appSettings.annualDiscountPercent)
  );
  const [offersBannerDraft, setOffersBannerDraft] = useState<string>(
    () => appSettings.offersBannerText || ''
  );
  const [newHighlightText, setNewHighlightText] = useState<Record<OwnerPlanTier, string>>({
    Starter: '',
    Growth: '',
    'Campus Chain': '',
  });
  const [savingPlans, setSavingPlans] = useState(false);
  const [plansDirty, setPlansDirty] = useState(false);

  // --- Promo Codes ---
  const promoCodes = useMemo(
    () => parsePromoCodes(appSettings.promoCodesJson),
    [appSettings.promoCodesJson]
  );
  const [newPromoCode, setNewPromoCode] = useState('');
  const [newPromoType, setNewPromoType] = useState<OfferDiscountType>('percent');
  const [newPromoValue, setNewPromoValue] = useState(15);
  const [newPromoTiers, setNewPromoTiers] = useState<OwnerPlanTier[]>([...ALL_OWNER_PLAN_TIERS]);
  const [newPromoCycle, setNewPromoCycle] = useState<'Any' | 'Annual'>('Any');
  const [newPromoExpiry, setNewPromoExpiry] = useState('');
  const [newPromoDesc, setNewPromoDesc] = useState('');
  const [savingPromos, setSavingPromos] = useState(false);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  // --- Owner Subscriptions Controls ---
  const [ownerSearch, setOwnerSearch] = useState('');
  const [planFilter, setPlanFilter] = useState<'all' | OwnerPlanTier>('all');
  const [statusFilter, setStatusFilter] = useState<
    'all' | 'Active' | 'Pending Verification' | 'Rejected' | 'Cancelled'
  >('all');
  const [editingSubId, setEditingSubId] = useState<string | null>(null);
  const [editAmountINR, setEditAmountINR] = useState<number>(0);
  const [editRenewalDate, setEditRenewalDate] = useState<string>('');
  const [showGrantForm, setShowGrantForm] = useState(false);
  const [grantSaving, setGrantSaving] = useState(false);
  const [grantDraft, setGrantDraft] = useState<ManualSubscriptionInput>(() => ({
    ownerId: '',
    ownerName: '',
    businessName: '',
    phone: '',
    email: '',
    gstOrRegNo: '',
    planTier: 'Growth',
    billingCycle: 'Monthly',
    amountINR: parsePlansConfigMap(appSettings).Growth.monthlyPrice,
    renewalDate: defaultRenewalDateIso('Monthly'),
  }));

  useEffect(() => {
    if (plansDirty) return;
    setPlansDraft(parsePlansConfigMap(appSettings));
    setAnnualDiscountDraft(clampAnnualDiscountPercent(appSettings.annualDiscountPercent));
    setOffersBannerDraft(appSettings.offersBannerText || '');
  }, [appSettings, plansDirty]);

  const savedPlansMap = useMemo(() => parsePlansConfigMap(appSettings), [appSettings]);

  const activeOfferCount = useMemo(
    () => ALL_OWNER_PLAN_TIERS.filter((t) => isPlanOfferActive(savedPlansMap[t])).length,
    [savedPlansMap]
  );
  const activePromoCount = useMemo(() => {
    const today = todayDateIso();
    return promoCodes.filter((p) => p.active && (!p.expiresAt || p.expiresAt >= today)).length;
  }, [promoCodes]);
  const enabledPlanCount = useMemo(
    () => ALL_OWNER_PLAN_TIERS.filter((t) => savedPlansMap[t].enabled).length,
    [savedPlansMap]
  );

  const filteredSubscriptions = useMemo(() => {
    const q = ownerSearch.trim().toLowerCase();
    return subscriptions.filter((s) => {
      if (planFilter !== 'all' && s.planTier !== planFilter) return false;
      if (statusFilter !== 'all' && s.status !== statusFilter) return false;
      if (!q) return true;
      return `${s.ownerName} ${s.businessName} ${s.email} ${s.phone} ${s.ownerId} ${s.planTier}`
        .toLowerCase()
        .includes(q);
    });
  }, [subscriptions, ownerSearch, planFilter, statusFilter]);

  const clearFeedback = () => {
    setLocalError('');
    setLocalSuccess('');
  };

  const updatePlanField = <K extends keyof SubscriptionPlanConfig>(
    tier: OwnerPlanTier,
    field: K,
    value: SubscriptionPlanConfig[K]
  ) => {
    setPlansDirty(true);
    setPlansDraft((prev) => ({
      ...prev,
      [tier]: {
        ...prev[tier],
        [field]: value,
      },
    }));
  };

  const toggleRecommendedTier = (tier: OwnerPlanTier) => {
    setPlansDirty(true);
    setPlansDraft((prev) => {
      const nextValue = !prev[tier].recommended;
      return {
        Starter: { ...prev.Starter, recommended: nextValue && tier === 'Starter' },
        Growth: { ...prev.Growth, recommended: nextValue && tier === 'Growth' },
        'Campus Chain': {
          ...prev['Campus Chain'],
          recommended: nextValue && tier === 'Campus Chain',
        },
      };
    });
  };

  const handleAddHighlight = (tier: OwnerPlanTier) => {
    const text = (newHighlightText[tier] || '').trim().slice(0, 120);
    if (!text) return;
    setPlansDirty(true);
    setPlansDraft((prev) => {
      if (prev[tier].highlights.length >= MAX_PLAN_HIGHLIGHTS) return prev;
      return {
        ...prev,
        [tier]: {
          ...prev[tier],
          highlights: [...prev[tier].highlights, text],
        },
      };
    });
    setNewHighlightText((prev) => ({ ...prev, [tier]: '' }));
  };

  const handleUpdateHighlight = (tier: OwnerPlanTier, idx: number, value: string) => {
    setPlansDirty(true);
    setPlansDraft((prev) => {
      const copy = [...prev[tier].highlights];
      copy[idx] = value;
      return {
        ...prev,
        [tier]: {
          ...prev[tier],
          highlights: copy,
        },
      };
    });
  };

  const handleRemoveHighlight = (tier: OwnerPlanTier, idx: number) => {
    setPlansDirty(true);
    setPlansDraft((prev) => {
      if (prev[tier].highlights.length <= 1) return prev;
      return {
        ...prev,
        [tier]: {
          ...prev[tier],
          highlights: prev[tier].highlights.filter((_, i) => i !== idx),
        },
      };
    });
  };

  const handleSavePlans = async (e: React.FormEvent) => {
    e.preventDefault();
    clearFeedback();
    const cleanedMap: Record<OwnerPlanTier, SubscriptionPlanConfig> = {
      Starter: sanitizePlanConfig('Starter', plansDraft.Starter),
      Growth: sanitizePlanConfig('Growth', plansDraft.Growth),
      'Campus Chain': sanitizePlanConfig('Campus Chain', plansDraft['Campus Chain']),
    };

    if (!cleanedMap.Starter.enabled && !cleanedMap.Growth.enabled && !cleanedMap['Campus Chain'].enabled) {
      setLocalError('At least one subscription plan must remain enabled for new hostel owners.');
      return;
    }

    setSavingPlans(true);
    try {
      const payload = buildSettingsPayload(appSettings, {
        starterMonthlyINR: cleanedMap.Starter.monthlyPrice,
        growthMonthlyINR: cleanedMap.Growth.monthlyPrice,
        chainMonthlyINR: cleanedMap['Campus Chain'].monthlyPrice,
        annualDiscountPercent: clampAnnualDiscountPercent(annualDiscountDraft),
        offersBannerText: offersBannerDraft.trim().slice(0, 160),
        plansConfigJson: serializePlansConfigMap(cleanedMap),
      });
      await onSaveAppSettings(payload);
      setPlansDraft(cleanedMap);
      setPlansDirty(false);
      setLocalSuccess('Saved Starter, Growth & Campus Chain plans, options, and offers live across INZO.');
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Could not save subscription plans.');
    } finally {
      setSavingPlans(false);
    }
  };

  const persistPromoCodes = async (nextCodes: SubscriptionPromoCode[], msg: string): Promise<boolean> => {
    setSavingPromos(true);
    clearFeedback();
    try {
      const payload = buildSettingsPayload(appSettings, {
        promoCodesJson: serializePromoCodes(nextCodes),
      });
      await onSaveAppSettings(payload);
      setLocalSuccess(msg);
      return true;
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Could not save promo codes.');
      return false;
    } finally {
      setSavingPromos(false);
    }
  };

  const handleCreatePromo = async (e: React.FormEvent) => {
    e.preventDefault();
    clearFeedback();
    if (promoCodes.length >= MAX_PROMO_CODES) {
      setLocalError(`You can keep up to ${MAX_PROMO_CODES} promo codes at once.`);
      return;
    }
    const normalized = normalizePromoCode(newPromoCode);
    if (normalized.length < 3) {
      setLocalError('Promo code must be 3–20 letters, numbers, hyphens, or underscores.');
      return;
    }
    if (promoCodes.some((p) => p.code === normalized)) {
      setLocalError(`Promo code "${normalized}" already exists.`);
      return;
    }
    if (newPromoTiers.length === 0) {
      setLocalError('Select at least one plan tier for this promo code.');
      return;
    }
    const clean = sanitizePromoCodeRecord({
      code: normalized,
      discountType: newPromoType,
      discountValue: newPromoValue,
      applicableTiers: newPromoTiers,
      minBillingCycle: newPromoCycle,
      expiresAt: newPromoExpiry,
      description: newPromoDesc,
      active: true,
    });
    if (!clean) {
      setLocalError('Invalid promo code details.');
      return;
    }
    const saved = await persistPromoCodes([clean, ...promoCodes], `Created promo code "${clean.code}".`);
    if (saved) {
      setNewPromoCode('');
      setNewPromoDesc('');
      setNewPromoExpiry('');
    }
  };

  const handleTogglePromoTier = (tier: OwnerPlanTier) => {
    setNewPromoTiers((prev) =>
      prev.includes(tier)
        ? prev.length > 1
          ? prev.filter((t) => t !== tier)
          : prev
        : [...prev, tier]
    );
  };

  const handleTogglePromoActive = (code: string) => {
    const next = promoCodes.map((p) => (p.code === code ? { ...p, active: !p.active } : p));
    void persistPromoCodes(next, `Updated status for promo code "${code}".`);
  };

  const handleDeletePromo = (code: string) => {
    const next = promoCodes.filter((p) => p.code !== code);
    void persistPromoCodes(next, `Deleted promo code "${code}".`);
  };

  const getSuggestedPrice = (tier: OwnerPlanTier, cycle: BillingCycle) =>
    computePlanPricingBreakdown({
      plan: savedPlansMap[tier],
      billingCycle: cycle,
      annualDiscountPercent: clampAnnualDiscountPercent(appSettings.annualDiscountPercent),
    }).finalINR;

  const handleGrantSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    clearFeedback();
    const cleanOwnerId = grantDraft.ownerId.trim();
    if (!/^[a-zA-Z0-9_-]{6,128}$/.test(cleanOwnerId)) {
      setLocalError('Enter a valid Firebase Owner UID (6–128 letters, numbers, hyphens, or underscores).');
      return;
    }
    if (grantDraft.businessName.trim().length < 2 || grantDraft.ownerName.trim().length < 2) {
      setLocalError('Owner name and business name must each be at least 2 characters.');
      return;
    }
    const cleanPhone = grantDraft.phone.trim();
    if (cleanPhone.length < 7 || cleanPhone.length > 24) {
      setLocalError('Enter a valid mobile number (7–24 characters).');
      return;
    }
    const cleanEmail = grantDraft.email.trim();
    if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setLocalError('Enter a valid email address or leave email blank.');
      return;
    }
    setGrantSaving(true);
    try {
      await onCreateSubscription({
        ...grantDraft,
        ownerId: grantDraft.ownerId.trim(),
        ownerName: grantDraft.ownerName.trim(),
        businessName: grantDraft.businessName.trim(),
        phone: grantDraft.phone.trim(),
        email: grantDraft.email.trim(),
        gstOrRegNo: (grantDraft.gstOrRegNo || '').trim(),
        amountINR: Math.min(200000, Math.max(MIN_SUBSCRIPTION_CHARGE_INR, Number(grantDraft.amountINR) || MIN_SUBSCRIPTION_CHARGE_INR)),
        renewalDate: grantDraft.renewalDate || defaultRenewalDateIso(grantDraft.billingCycle),
      });
      setLocalSuccess(`Granted ${grantDraft.planTier} subscription to ${grantDraft.businessName}.`);
      setShowGrantForm(false);
      setGrantDraft({
        ownerId: '',
        ownerName: '',
        businessName: '',
        phone: '',
        email: '',
        gstOrRegNo: '',
        planTier: 'Growth',
        billingCycle: 'Monthly',
        amountINR: getSuggestedPrice('Growth', 'Monthly'),
        renewalDate: defaultRenewalDateIso('Monthly'),
      });
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Could not grant manual subscription.');
    } finally {
      setGrantSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header & KPI Summary */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-bold text-slate-900">
              INZO Partner Plans, Offers &amp; Subscriptions
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Full admin control over Starter, Growth, and Campus Chain pricing, commission tiers,
              limits, features, per-plan offers, promo codes, and live partner subscriptions.
            </p>
          </div>

          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-xl self-start sm:self-auto overflow-x-auto max-w-full">
            {(
              [
                { id: 'plans' as const, label: 'Plans & Options', icon: Sparkles },
                { id: 'promos' as const, label: `Promo Codes (${promoCodes.length})`, icon: Tag },
                {
                  id: 'owners' as const,
                  label: `Partner Subs (${subscriptions.length})`,
                  icon: CreditCard,
                },
              ]
            ).map((tab) => {
              const Icon = tab.icon;
              const active = subTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setSubTab(tab.id);
                    clearFeedback();
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
            <p className="text-[11px] font-medium text-slate-500">Live Plans</p>
            <p className="font-mono text-lg font-bold text-slate-900 tabular-nums mt-0.5">
              {enabledPlanCount} / 3
            </p>
          </div>
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
            <p className="text-[11px] font-medium text-slate-500">Annual Discount</p>
            <p className="font-mono text-lg font-bold text-emerald-700 tabular-nums mt-0.5">
              {clampAnnualDiscountPercent(appSettings.annualDiscountPercent)}% OFF
            </p>
          </div>
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
            <p className="text-[11px] font-medium text-slate-500">Active Plan Offers</p>
            <p className="font-mono text-lg font-bold text-blue-700 tabular-nums mt-0.5">
              {activeOfferCount}
            </p>
          </div>
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
            <p className="text-[11px] font-medium text-slate-500">Active Promo Codes</p>
            <p className="font-mono text-lg font-bold text-slate-900 tabular-nums mt-0.5">
              {activePromoCount}
            </p>
          </div>
        </div>

        {localError && (
          <div className="rounded-xl bg-red-50 border border-red-200 px-4 py-2.5 text-xs text-red-800 flex items-center justify-between gap-2">
            <span>{localError}</span>
            <button type="button" onClick={() => setLocalError('')} aria-label="Dismiss error">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
        {localSuccess && (
          <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-2.5 text-xs text-emerald-900 flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <Check className="w-3.5 h-3.5 text-emerald-700" />
              {localSuccess}
            </span>
            <button type="button" onClick={() => setLocalSuccess('')} aria-label="Dismiss notice">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* SUB-TAB 1: PLANS & OPTIONS */}
      {subTab === 'plans' && (
        <form onSubmit={(e) => void handleSavePlans(e)} className="space-y-5">
          {/* Global Offers Banner & Annual Discount */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 grid grid-cols-1 md:grid-cols-4 gap-4 items-end">
            <div className="md:col-span-3">
              <label
                htmlFor="admin-offers-banner"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Offers Announcement Banner (shown on Owner Plans &amp; Dashboard)
              </label>
              <input
                id="admin-offers-banner"
                type="text"
                maxLength={160}
                value={offersBannerDraft}
                onChange={(e) => {
                  setPlansDirty(true);
                  setOffersBannerDraft(e.target.value);
                }}
                placeholder="e.g., Festive Launch Offer: Use code INZO20 for 20% extra off on Annual plans!"
                className="w-full px-3.5 py-2 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
            </div>

            <div>
              <label
                htmlFor="admin-annual-discount"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Annual Discount (%)
              </label>
              <div className="relative">
                <input
                  id="admin-annual-discount"
                  type="number"
                  min={0}
                  max={60}
                  value={annualDiscountDraft}
                  onChange={(e) => {
                    setPlansDirty(true);
                    setAnnualDiscountDraft(Number(e.target.value));
                  }}
                  className="w-full pl-3 pr-8 py-2 text-xs font-mono font-bold tabular-nums text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                />
                <Percent className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2" />
              </div>
            </div>
          </div>

          {/* 3 Plan Config Cards */}
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
            {ALL_OWNER_PLAN_TIERS.map((tier) => {
              const plan = plansDraft[tier];
              const maxPrice = maxMonthlyPriceForTier(tier);
              const monthlyPreview = computePlanPricingBreakdown({
                plan,
                billingCycle: 'Monthly',
                annualDiscountPercent: annualDiscountDraft,
              });
              const annualPreview = computePlanPricingBreakdown({
                plan,
                billingCycle: 'Annual',
                annualDiscountPercent: annualDiscountDraft,
              });
              const offerLive = isPlanOfferActive(plan);

              return (
                <div
                  key={tier}
                  className={`bg-white rounded-2xl border p-5 space-y-4 flex flex-col justify-between ${
                    !plan.enabled
                      ? 'border-slate-200 opacity-85'
                      : plan.recommended
                      ? 'border-blue-700 ring-1 ring-blue-700/20'
                      : 'border-slate-200'
                  }`}
                >
                  <div className="space-y-4">
                    {/* Card Header Toggles */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
                      <div>
                        <p className="text-[11px] font-mono uppercase tracking-wider text-slate-500">
                          Tier Key: {tier}
                        </p>
                        <h3 className="font-display text-base font-bold text-slate-900">
                          {plan.label || tier}
                        </h3>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => toggleRecommendedTier(tier)}
                          className={`px-2.5 py-1 text-[11px] font-semibold rounded-lg border transition-colors ${
                            plan.recommended
                              ? 'bg-blue-700 text-white border-blue-700'
                              : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          {plan.recommended ? 'Recommended' : 'Mark Top'}
                        </button>
                        <button
                          type="button"
                          onClick={() => updatePlanField(tier, 'enabled', !plan.enabled)}
                          className={`px-2.5 py-1 text-[11px] font-semibold rounded-lg border transition-colors ${
                            plan.enabled
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : 'bg-red-50 text-red-700 border-red-200'
                          }`}
                        >
                          {plan.enabled ? 'Enabled' : 'Paused'}
                        </button>
                      </div>
                    </div>

                    {/* Label, Badge, Audience */}
                    <div className="grid grid-cols-2 gap-3">
                      <label className="text-[11px] font-semibold text-slate-700">
                        Display Name
                        <input
                          type="text"
                          maxLength={40}
                          value={plan.label}
                          onChange={(e) => updatePlanField(tier, 'label', e.target.value)}
                          className="mt-1 w-full px-2.5 py-1.5 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                        />
                      </label>
                      <label className="text-[11px] font-semibold text-slate-700">
                        Badge Label
                        <input
                          type="text"
                          maxLength={32}
                          value={plan.badge}
                          onChange={(e) => updatePlanField(tier, 'badge', e.target.value)}
                          placeholder="Most Popular"
                          className="mt-1 w-full px-2.5 py-1.5 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                        />
                      </label>
                      <label className="col-span-2 text-[11px] font-semibold text-slate-700">
                        Audience Subtitle
                        <input
                          type="text"
                          maxLength={90}
                          value={plan.audience}
                          onChange={(e) => updatePlanField(tier, 'audience', e.target.value)}
                          className="mt-1 w-full px-2.5 py-1.5 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                        />
                      </label>
                    </div>

                    {/* Pricing & Limits */}
                    <div className="grid grid-cols-3 gap-2.5">
                      <label className="text-[11px] font-semibold text-slate-700">
                        Price (₹/mo)
                        <input
                          type="number"
                          min={MIN_SUBSCRIPTION_CHARGE_INR}
                          max={maxPrice}
                          value={plan.monthlyPrice}
                          onChange={(e) =>
                            updatePlanField(tier, 'monthlyPrice', Number(e.target.value))
                          }
                          className="mt-1 w-full px-2.5 py-1.5 text-xs font-mono font-bold tabular-nums text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                        />
                      </label>
                      <label className="text-[11px] font-semibold text-slate-700">
                        Max Hostels
                        <input
                          type="number"
                          min={1}
                          max={500}
                          value={plan.maxHostels}
                          onChange={(e) =>
                            updatePlanField(tier, 'maxHostels', Number(e.target.value))
                          }
                          className="mt-1 w-full px-2.5 py-1.5 text-xs font-mono tabular-nums text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                        />
                      </label>
                      <label className="text-[11px] font-semibold text-slate-700">
                        Max Homes
                        <input
                          type="number"
                          min={0}
                          max={500}
                          value={plan.maxRentals}
                          onChange={(e) =>
                            updatePlanField(tier, 'maxRentals', Number(e.target.value))
                          }
                          className="mt-1 w-full px-2.5 py-1.5 text-xs font-mono tabular-nums text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                        />
                      </label>
                      <label className="col-span-3 text-[11px] font-semibold text-slate-700">
                        Capacity Label
                        <input
                          type="text"
                          maxLength={80}
                          value={plan.maxBedsLabel}
                          onChange={(e) => updatePlanField(tier, 'maxBedsLabel', e.target.value)}
                          className="mt-1 w-full px-2.5 py-1.5 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                        />
                      </label>
                    </div>

                    {/* Live Pricing Preview */}
                    <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-1.5 text-[11px]">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <span className="text-slate-500">Live Monthly: </span>
                          <span className="font-mono font-bold text-slate-900 tabular-nums">
                            {formatINR(monthlyPreview.finalINR)}
                          </span>
                          {monthlyPreview.offerDiscountINR > 0 && (
                            <span className="ml-1 font-mono text-slate-400 line-through">
                              {formatINR(monthlyPreview.basePeriodINR)}
                            </span>
                          )}
                        </div>
                        <div>
                          <span className="text-slate-500">Annual: </span>
                          <span className="font-mono font-bold text-emerald-700 tabular-nums">
                            {formatINR(annualPreview.finalINR)}
                          </span>
                        </div>
                      </div>
                      <div className="pt-1.5 border-t border-slate-200/80 flex items-center justify-between gap-2">
                        <span className="text-slate-600">INZO Partner Lead Commission</span>
                        <span className="font-mono font-bold text-blue-700 tabular-nums">
                          {getPartnerCommissionPercent(tier)}% per closed booking
                        </span>
                      </div>
                    </div>

                    {/* Per-Plan Offer Editor */}
                    <div className="rounded-xl border border-orange-200 bg-orange-50/40 p-3 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-bold text-slate-900 inline-flex items-center gap-1">
                          <Tag className="w-3.5 h-3.5 text-blue-700" />
                          Per-Plan Offer
                        </span>
                        <button
                          type="button"
                          onClick={() => updatePlanField(tier, 'offerEnabled', !plan.offerEnabled)}
                          className={`px-2 py-0.5 text-[10px] font-bold rounded-md border ${
                            plan.offerEnabled
                              ? 'bg-blue-700 text-white border-blue-700'
                              : 'bg-white text-slate-600 border-slate-200'
                          }`}
                        >
                          {plan.offerEnabled ? 'Offer ON' : 'Offer OFF'}
                        </button>
                      </div>

                      {plan.offerEnabled && (
                        <div className="grid grid-cols-2 gap-2">
                          <label className="col-span-2 text-[10px] font-semibold text-slate-700">
                            Offer Label
                            <input
                              type="text"
                              maxLength={40}
                              value={plan.offerLabel}
                              onChange={(e) => updatePlanField(tier, 'offerLabel', e.target.value)}
                              placeholder="e.g., Launch Special · 25% OFF"
                              className="mt-0.5 w-full px-2 py-1 text-xs bg-white border border-slate-200 rounded-md"
                            />
                          </label>
                          <label className="text-[10px] font-semibold text-slate-700">
                            Type
                            <select
                              value={plan.offerDiscountType}
                              onChange={(e) =>
                                updatePlanField(
                                  tier,
                                  'offerDiscountType',
                                  e.target.value === 'flat' ? 'flat' : 'percent'
                                )
                              }
                              className="mt-0.5 w-full px-2 py-1 text-xs bg-white border border-slate-200 rounded-md"
                            >
                              <option value="percent">Percent (%)</option>
                              <option value="flat">Flat (₹)</option>
                            </select>
                          </label>
                          <label className="text-[10px] font-semibold text-slate-700">
                            Value ({plan.offerDiscountType === 'percent' ? '%' : '₹'})
                            <input
                              type="number"
                              min={0}
                              max={plan.offerDiscountType === 'percent' ? 90 : 100000}
                              value={plan.offerDiscountValue}
                              onChange={(e) =>
                                updatePlanField(tier, 'offerDiscountValue', Number(e.target.value))
                              }
                              className="mt-0.5 w-full px-2 py-1 text-xs font-mono bg-white border border-slate-200 rounded-md"
                            />
                          </label>
                          <label className="col-span-2 text-[10px] font-semibold text-slate-700">
                            Valid Until (optional)
                            <input
                              type="date"
                              value={plan.offerValidUntil}
                              onChange={(e) =>
                                updatePlanField(tier, 'offerValidUntil', e.target.value)
                              }
                              className="mt-0.5 w-full px-2 py-1 text-xs font-mono bg-white border border-slate-200 rounded-md"
                            />
                          </label>
                          {offerLive && (
                            <p className="col-span-2 text-[10px] font-semibold text-emerald-700">
                              Live Badge: {formatOfferBadgeText(plan)}
                            </p>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Editable Feature Bullets */}
                    <div className="space-y-2">
                      <p className="text-[11px] font-semibold text-slate-700">
                        Plan Options / Highlights ({plan.highlights.length}/{MAX_PLAN_HIGHLIGHTS})
                      </p>
                      <div className="space-y-1.5">
                        {plan.highlights.map((item, idx) => (
                          <div key={`${tier}_hl_${idx}`} className="flex items-center gap-1.5">
                            <input
                              type="text"
                              maxLength={120}
                              value={item}
                              onChange={(e) => handleUpdateHighlight(tier, idx, e.target.value)}
                              className="flex-1 px-2.5 py-1 text-[11px] text-slate-800 bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:ring-1 focus:ring-blue-700"
                            />
                            <button
                              type="button"
                              disabled={plan.highlights.length <= 1}
                              onClick={() => handleRemoveHighlight(tier, idx)}
                              aria-label="Remove highlight"
                              className="p-1 text-red-600 hover:bg-red-50 disabled:opacity-30 rounded-md"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                      {plan.highlights.length < MAX_PLAN_HIGHLIGHTS && (
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            maxLength={120}
                            value={newHighlightText[tier]}
                            onChange={(e) =>
                              setNewHighlightText((prev) => ({ ...prev, [tier]: e.target.value }))
                            }
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleAddHighlight(tier);
                              }
                            }}
                            placeholder="Add new feature option..."
                            className="flex-1 px-2.5 py-1 text-[11px] bg-white border border-dashed border-slate-300 rounded-lg"
                          />
                          <button
                            type="button"
                            onClick={() => handleAddHighlight(tier)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg"
                          >
                            <Plus className="w-3 h-3" />
                            Add
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-2xl px-5 py-4">
            <p className="text-xs text-slate-600">
              Pricing &amp; offer updates sync immediately with Owner Plans, Owner Dashboard, and
              server-side Razorpay / checkout order verification.
            </p>
            <button
              type="submit"
              disabled={savingPlans}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-xl transition-colors"
            >
              {savingPlans ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Check className="w-4 h-4" />
              )}
              Save All Plans &amp; Offers
            </button>
          </div>
        </form>
      )}

      {/* SUB-TAB 2: PROMO & OFFER CODES */}
      {subTab === 'promos' && (
        <div className="space-y-5">
          <form
            onSubmit={(e) => void handleCreatePromo(e)}
            className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4"
          >
            <div>
              <h3 className="font-display text-base font-bold text-slate-900">
                Create New Promo / Coupon Code
              </h3>
              <p className="text-xs text-slate-500">
                Owners redeem these codes inside checkout. Server verifies tier, billing cycle,
                expiry, and final amount automatically.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <label className="text-xs font-semibold text-slate-700">
                Promo Code *
                <input
                  type="text"
                  required
                  maxLength={20}
                  value={newPromoCode}
                  onChange={(e) => setNewPromoCode(e.target.value.toUpperCase())}
                  placeholder="e.g., INZO20"
                  className="mt-1 w-full px-3 py-2 text-xs font-mono font-bold uppercase text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                />
              </label>

              <label className="text-xs font-semibold text-slate-700">
                Discount Type
                <select
                  value={newPromoType}
                  onChange={(e) =>
                    setNewPromoType(e.target.value === 'flat' ? 'flat' : 'percent')
                  }
                  className="mt-1 w-full px-3 py-2 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                >
                  <option value="percent">Percent (%)</option>
                  <option value="flat">Flat INR (₹)</option>
                </select>
              </label>

              <label className="text-xs font-semibold text-slate-700">
                Discount Value ({newPromoType === 'percent' ? '%' : '₹'}) *
                <input
                  type="number"
                  required
                  min={1}
                  max={newPromoType === 'percent' ? 90 : 100000}
                  value={newPromoValue}
                  onChange={(e) => setNewPromoValue(Number(e.target.value))}
                  className="mt-1 w-full px-3 py-2 text-xs font-mono font-bold text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                />
              </label>

              <label className="text-xs font-semibold text-slate-700">
                Billing Restriction
                <select
                  value={newPromoCycle}
                  onChange={(e) =>
                    setNewPromoCycle(e.target.value === 'Annual' ? 'Annual' : 'Any')
                  }
                  className="mt-1 w-full px-3 py-2 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                >
                  <option value="Any">Monthly or Annual</option>
                  <option value="Annual">Annual Only</option>
                </select>
              </label>

              <label className="text-xs font-semibold text-slate-700">
                Expiry Date (Optional)
                <input
                  type="date"
                  value={newPromoExpiry}
                  onChange={(e) => setNewPromoExpiry(e.target.value)}
                  className="mt-1 w-full px-3 py-2 text-xs font-mono text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                />
              </label>

              <label className="sm:col-span-2 lg:col-span-3 text-xs font-semibold text-slate-700">
                Short Description (Optional)
                <input
                  type="text"
                  maxLength={80}
                  value={newPromoDesc}
                  onChange={(e) => setNewPromoDesc(e.target.value)}
                  placeholder="e.g., Festive discount for new hostel partners"
                  className="mt-1 w-full px-3 py-2 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-semibold text-slate-700">Applies to:</span>
                {ALL_OWNER_PLAN_TIERS.map((t) => {
                  const checked = newPromoTiers.includes(t);
                  return (
                    <button
                      key={t}
                      type="button"
                      onClick={() => handleTogglePromoTier(t)}
                      className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors ${
                        checked
                          ? 'bg-blue-700 text-white border-blue-700'
                          : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {t}
                    </button>
                  );
                })}
              </div>

              <button
                type="submit"
                disabled={savingPromos}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-xl"
              >
                {savingPromos ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Plus className="w-3.5 h-3.5" />
                )}
                Add Promo Code
              </button>
            </div>
          </form>

          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-display text-sm font-bold text-slate-900">
                Active &amp; Saved Promo Codes ({promoCodes.length}/{MAX_PROMO_CODES})
              </h3>
            </div>

            {promoCodes.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No promo codes created yet. Create one above to run owner discounts.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[680px] text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <th className="px-4 py-2.5 font-semibold">Code</th>
                      <th className="px-4 py-2.5 font-semibold">Discount</th>
                      <th className="px-4 py-2.5 font-semibold">Plans &amp; Cycle</th>
                      <th className="px-4 py-2.5 font-semibold">Expiry</th>
                      <th className="px-4 py-2.5 font-semibold">Status</th>
                      <th className="px-4 py-2.5 font-semibold text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {promoCodes.map((p) => {
                      const expired = Boolean(p.expiresAt && p.expiresAt < todayDateIso());
                      return (
                        <tr key={p.code} className="hover:bg-slate-50/60">
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono font-bold text-slate-900">{p.code}</span>
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    await navigator.clipboard.writeText(p.code);
                                    setCopiedCode(p.code);
                                    window.setTimeout(() => setCopiedCode(null), 1500);
                                  } catch {
                                    // Clipboard unavailable
                                  }
                                }}
                                title="Copy code"
                                className="p-1 text-slate-400 hover:text-slate-700"
                              >
                                {copiedCode === p.code ? (
                                  <Check className="w-3 h-3 text-emerald-700" />
                                ) : (
                                  <Copy className="w-3 h-3" />
                                )}
                              </button>
                            </div>
                            {p.description && (
                              <p className="text-[11px] text-slate-500 mt-0.5">{p.description}</p>
                            )}
                          </td>
                          <td className="px-4 py-3 font-mono font-bold text-blue-700 tabular-nums">
                            {p.discountType === 'percent'
                              ? `${p.discountValue}% OFF`
                              : `${formatINR(p.discountValue)} OFF`}
                          </td>
                          <td className="px-4 py-3 text-slate-700">
                            <p>{p.applicableTiers.join(', ')}</p>
                            <p className="text-[11px] text-slate-500">
                              {p.minBillingCycle === 'Annual' ? 'Annual only' : 'Monthly & Annual'}
                            </p>
                          </td>
                          <td className="px-4 py-3 font-mono text-[11px] text-slate-600 tabular-nums">
                            {p.expiresAt ? (
                              <span className={expired ? 'text-red-700 font-semibold' : ''}>
                                {p.expiresAt}
                                {expired ? ' (Expired)' : ''}
                              </span>
                            ) : (
                              'No expiry'
                            )}
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className={`font-semibold ${
                                !p.active
                                  ? 'text-slate-500'
                                  : expired
                                  ? 'text-red-700'
                                  : 'text-emerald-700'
                              }`}
                            >
                              {!p.active ? 'Paused' : expired ? 'Expired' : 'Active'}
                            </span>
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                disabled={savingPromos}
                                onClick={() => handleTogglePromoActive(p.code)}
                                className="px-2 py-1 text-[11px] font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md"
                              >
                                {p.active ? 'Pause' : 'Activate'}
                              </button>
                              <button
                                type="button"
                                disabled={savingPromos}
                                onClick={() => handleDeletePromo(p.code)}
                                title={`Delete ${p.code}`}
                                className="p-1.5 text-red-700 hover:bg-red-50 rounded-lg"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUB-TAB 3: INZO PARTNER & OWNER SUBSCRIPTIONS MANAGEMENT */}
      {subTab === 'owners' && (() => {
        const subSummary = summarizePartnerActivations(subscriptions);
        const pendingApprovalCount = subscriptions.filter(
          (s) => s.status === 'Pending Verification'
        ).length;
        const liveAccessOnCount = partnerAccessByUid
          ? subscriptions.filter((s) => {
              const acc = partnerAccessByUid[s.ownerId];
              return s.status === 'Active' && acc?.active && acc.subscriptionId === s.id;
            }).length
          : subSummary.activeCount;
        const activeMonthlyEquivINR = Math.round(
          subscriptions
            .filter((s) => s.status === 'Active')
            .reduce(
              (sum, s) =>
                sum +
                (s.billingCycle === 'Annual'
                  ? Math.max(0, Number(s.amountINR) || 0) / 12
                  : Math.max(0, Number(s.amountINR) || 0)),
              0
            )
        );
        return (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white border border-slate-200 rounded-xl p-3.5">
              <p className="text-[11px] font-medium text-slate-500">Active Partners</p>
              <p className="font-mono text-xl font-bold text-emerald-700 tabular-nums mt-0.5">
                {subSummary.activeCount}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-3.5">
              <p className="text-[11px] font-medium text-slate-500">Pending Approval</p>
              <p className="font-mono text-xl font-bold text-amber-700 tabular-nums mt-0.5">
                {pendingApprovalCount}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-3.5">
              <p className="text-[11px] font-medium text-slate-500">Live Lead Access ON</p>
              <p className="font-mono text-xl font-bold text-blue-700 tabular-nums mt-0.5">
                {liveAccessOnCount}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-3.5">
              <p className="text-[11px] font-medium text-slate-500">Active Monthly Equiv.</p>
              <p className="font-mono text-xl font-bold text-slate-900 tabular-nums mt-0.5">
                {formatINR(activeMonthlyEquivINR)}
              </p>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-bold text-slate-900">
                  INZO Partner Subscriptions ({filteredSubscriptions.length})
                </h3>
                <p className="text-xs text-slate-500">
                  Approve, reject, switch plans, extend renewals, sync live lead access, suspend,
                  or grant manual INZO Partner subscriptions.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={ownerSearch}
                    onChange={(e) => setOwnerSearch(e.target.value)}
                    placeholder="Search owner, business, UID..."
                    className="pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                  />
                </div>

                <select
                  aria-label="Filter by plan tier"
                  value={planFilter}
                  onChange={(e) => setPlanFilter(e.target.value as 'all' | OwnerPlanTier)}
                  className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                >
                  <option value="all">All Plans</option>
                  <option value="Starter">Starter</option>
                  <option value="Growth">Growth</option>
                  <option value="Campus Chain">Campus Chain</option>
                </select>

                <select
                  aria-label="Filter by status"
                  value={statusFilter}
                  onChange={(e) =>
                    setStatusFilter(
                      e.target.value as
                        | 'all'
                        | 'Active'
                        | 'Pending Verification'
                        | 'Rejected'
                        | 'Cancelled'
                    )
                  }
                  className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                >
                  <option value="all">All Status</option>
                  <option value="Active">Active</option>
                  <option value="Pending Verification">Pending Verification</option>
                  <option value="Rejected">Rejected</option>
                  <option value="Cancelled">Cancelled</option>
                </select>

                <button
                  type="button"
                  onClick={() => setShowGrantForm((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Grant Subscription
                </button>
              </div>
            </div>

            {showGrantForm && (
              <form
                onSubmit={(e) => void handleGrantSubmit(e)}
                className="px-5 py-4 bg-slate-50 border-b border-slate-200 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <p className="text-xs font-bold text-slate-900">
                    Manually Grant / Create Owner Subscription
                  </p>
                  <button
                    type="button"
                    onClick={() => setShowGrantForm(false)}
                    className="text-xs text-slate-500 hover:text-slate-900"
                  >
                    Close
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                  <input
                    type="text"
                    required
                    placeholder="Owner Firebase UID *"
                    value={grantDraft.ownerId}
                    onChange={(e) => setGrantDraft((p) => ({ ...p, ownerId: e.target.value }))}
                    className="px-3 py-2 font-mono bg-white border border-slate-200 rounded-lg"
                  />
                  <input
                    type="text"
                    required
                    placeholder="Business / Hostel Group *"
                    value={grantDraft.businessName}
                    onChange={(e) => setGrantDraft((p) => ({ ...p, businessName: e.target.value }))}
                    className="px-3 py-2 bg-white border border-slate-200 rounded-lg"
                  />
                  <input
                    type="text"
                    required
                    placeholder="Owner Full Name *"
                    value={grantDraft.ownerName}
                    onChange={(e) => setGrantDraft((p) => ({ ...p, ownerName: e.target.value }))}
                    className="px-3 py-2 bg-white border border-slate-200 rounded-lg"
                  />
                  <input
                    type="tel"
                    required
                    placeholder="Mobile (+91...) *"
                    value={grantDraft.phone}
                    onChange={(e) => setGrantDraft((p) => ({ ...p, phone: e.target.value }))}
                    className="px-3 py-2 font-mono bg-white border border-slate-200 rounded-lg"
                  />
                  <input
                    type="email"
                    placeholder="Owner Email"
                    value={grantDraft.email}
                    onChange={(e) => setGrantDraft((p) => ({ ...p, email: e.target.value }))}
                    className="px-3 py-2 bg-white border border-slate-200 rounded-lg"
                  />
                  <select
                    value={grantDraft.planTier}
                    onChange={(e) => {
                      const tier = e.target.value as OwnerPlanTier;
                      setGrantDraft((p) => ({
                        ...p,
                        planTier: tier,
                        amountINR: getSuggestedPrice(tier, p.billingCycle),
                      }));
                    }}
                    className="px-3 py-2 bg-white border border-slate-200 rounded-lg"
                  >
                    <option value="Starter">Starter</option>
                    <option value="Growth">Growth</option>
                    <option value="Campus Chain">Campus Chain</option>
                  </select>
                  <select
                    value={grantDraft.billingCycle}
                    onChange={(e) => {
                      const cycle = e.target.value as BillingCycle;
                      setGrantDraft((p) => ({
                        ...p,
                        billingCycle: cycle,
                        amountINR: getSuggestedPrice(p.planTier, cycle),
                        renewalDate: defaultRenewalDateIso(cycle),
                      }));
                    }}
                    className="px-3 py-2 bg-white border border-slate-200 rounded-lg"
                  >
                    <option value="Monthly">Monthly</option>
                    <option value="Annual">Annual</option>
                  </select>
                  <div className="flex gap-2">
                    <input
                      type="number"
                      min={MIN_SUBSCRIPTION_CHARGE_INR}
                      max={200000}
                      placeholder="Amount ₹"
                      value={grantDraft.amountINR}
                      onChange={(e) =>
                        setGrantDraft((p) => ({ ...p, amountINR: Number(e.target.value) }))
                      }
                      className="w-24 px-2.5 py-2 font-mono bg-white border border-slate-200 rounded-lg"
                    />
                    <input
                      type="date"
                      value={grantDraft.renewalDate}
                      onChange={(e) =>
                        setGrantDraft((p) => ({ ...p, renewalDate: e.target.value }))
                      }
                      className="flex-1 min-w-0 px-2.5 py-2 font-mono bg-white border border-slate-200 rounded-lg"
                    />
                  </div>
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={grantSaving}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-lg"
                  >
                    {grantSaving ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Check className="w-3.5 h-3.5" />
                    )}
                    Activate Manual Subscription
                  </button>
                </div>
              </form>
            )}

            {filteredSubscriptions.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                No owner subscriptions match the current filters.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[980px] text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <th className="px-4 py-3 font-semibold">Partner &amp; Business</th>
                      <th className="px-4 py-3 font-semibold">Contact &amp; Reg</th>
                      <th className="px-4 py-3 font-semibold">Plan &amp; Cycle</th>
                      <th className="px-4 py-3 font-semibold text-right">Amount</th>
                      <th className="px-4 py-3 font-semibold">Payment &amp; Receipt</th>
                      <th className="px-4 py-3 font-semibold">Live Access</th>
                      <th className="px-4 py-3 font-semibold">Status &amp; Renewal</th>
                      <th className="px-4 py-3 font-semibold text-right">Controls</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredSubscriptions.map((s) => {
                      const isEditing = editingSubId === s.id;
                      const accessRec = partnerAccessByUid?.[s.ownerId];
                      const expectedActive = s.status === 'Active';
                      const accessSynced = partnerAccessByUid
                        ? expectedActive
                          ? Boolean(
                              accessRec &&
                                accessRec.active &&
                                accessRec.subscriptionId === s.id &&
                                accessRec.planTier === s.planTier
                            )
                          : !accessRec || !accessRec.active
                        : true;
                      const rowBusy = busyKey === `sub_upd_${s.id}`;
                      const syncBusy = busyKey === `sub_sync_${s.id}`;
                      return (
                        <tr key={s.id} className="hover:bg-slate-50/60">
                          <td className="px-4 py-3">
                            <p className="font-semibold text-slate-900">{s.businessName}</p>
                            <p className="text-slate-500">{s.ownerName}</p>
                            <p className="font-mono text-[10px] text-slate-400">{s.ownerId}</p>
                          </td>
                          <td className="px-4 py-3">
                            <p className="font-mono text-slate-800">{s.phone}</p>
                            <p className="text-slate-500">
                              {s.email || '—'}
                              {s.gstOrRegNo ? ` · ${s.gstOrRegNo}` : ''}
                            </p>
                          </td>
                          <td className="px-4 py-3 space-y-1">
                            <select
                              aria-label={`Change plan tier for ${s.businessName}`}
                              value={s.planTier}
                              disabled={rowBusy}
                              onChange={(e) => {
                                const tier = e.target.value as OwnerPlanTier;
                                void onUpdateSubscription(s, {
                                  planTier: tier,
                                  amountINR: getSuggestedPrice(tier, s.billingCycle),
                                });
                              }}
                              className="w-full px-2 py-1 text-xs font-medium bg-white border border-slate-200 rounded-md"
                            >
                              <option value="Starter">Starter</option>
                              <option value="Growth">Growth</option>
                              <option value="Campus Chain">Campus Chain</option>
                            </select>
                            <select
                              aria-label={`Change billing cycle for ${s.businessName}`}
                              value={s.billingCycle}
                              disabled={rowBusy}
                              onChange={(e) => {
                                const cycle = e.target.value as BillingCycle;
                                void onUpdateSubscription(s, {
                                  billingCycle: cycle,
                                  amountINR: getSuggestedPrice(s.planTier, cycle),
                                });
                              }}
                              className="w-full px-2 py-1 text-[11px] bg-slate-50 border border-slate-200 rounded-md"
                            >
                              <option value="Monthly">Monthly</option>
                              <option value="Annual">Annual</option>
                            </select>
                          </td>
                          <td className="px-4 py-3 text-right">
                            {isEditing ? (
                              <input
                                type="number"
                                min={MIN_SUBSCRIPTION_CHARGE_INR}
                                max={200000}
                                value={editAmountINR}
                                onChange={(e) => setEditAmountINR(Number(e.target.value))}
                                className="w-24 px-2 py-1 text-xs font-mono text-right bg-white border border-blue-300 rounded-md"
                              />
                            ) : (
                              <span className="font-mono tabular-nums font-semibold text-slate-900">
                                {formatINR(s.amountINR)}
                                <span className="text-slate-400 font-sans font-normal">
                                  /{s.billingCycle === 'Monthly' ? 'mo' : 'yr'}
                                </span>
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            {s.paymentStatus === 'Paid' ? (
                              <div className="space-y-0.5">
                                <p className="font-semibold text-emerald-700">
                                  Paid · {s.paymentMethod || 'Online'}{' '}
                                  <span className="uppercase font-mono text-[10px] text-slate-500">
                                    ({s.paymentGateway || 'gateway'})
                                  </span>
                                </p>
                                <p className="font-mono text-[11px] text-slate-500">
                                  {s.receiptNo || s.paymentId || 'Verified'}
                                </p>
                              </div>
                            ) : s.paymentStatus === 'Failed' ? (
                              <span className="font-semibold text-red-700">Payment Failed</span>
                            ) : s.paymentStatus === 'Pending' ? (
                              <div className="space-y-0.5">
                                <p className="font-semibold text-amber-700">
                                  Pending{s.paymentMethod ? ` · ${s.paymentMethod}` : ' Payment'}{' '}
                                  {s.paymentGateway && (
                                    <span className="uppercase font-mono text-[10px] text-slate-500">
                                      ({s.paymentGateway})
                                    </span>
                                  )}
                                </p>
                                {s.paymentId && (
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      try {
                                        await navigator.clipboard.writeText(s.paymentId || '');
                                        setCopiedCode(`pay:${s.id}`);
                                        window.setTimeout(() => setCopiedCode(null), 1600);
                                      } catch {
                                        // clipboard unavailable
                                      }
                                    }}
                                    className="inline-flex items-center gap-1 font-mono text-[11px] text-slate-700 hover:text-slate-900"
                                    title="Copy payment reference to check in Razorpay dashboard"
                                  >
                                    <span>{s.paymentId}</span>
                                    {copiedCode === `pay:${s.id}` ? (
                                      <Check className="w-3 h-3 text-emerald-700 shrink-0" />
                                    ) : (
                                      <Copy className="w-3 h-3 text-slate-400 shrink-0" />
                                    )}
                                  </button>
                                )}
                              </div>
                            ) : (
                              <span className="text-slate-500">Admin / Manual</span>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            {!partnerAccessByUid ? (
                              <span className="text-slate-400">—</span>
                            ) : accessSynced ? (
                              accessRec?.active ? (
                                <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 whitespace-nowrap">
                                  <ShieldCheck className="w-3.5 h-3.5" />
                                  Live ON
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 font-medium text-slate-500 whitespace-nowrap">
                                  <ShieldOff className="w-3.5 h-3.5" />
                                  Access OFF
                                </span>
                              )
                            ) : (
                              <div className="flex flex-col items-start gap-1">
                                <span className="text-[11px] font-semibold text-amber-700 whitespace-nowrap">
                                  Out of sync
                                </span>
                                {onSyncPartnerAccess && (
                                  <button
                                    type="button"
                                    disabled={syncBusy}
                                    onClick={() => void onSyncPartnerAccess(s)}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold text-amber-900 bg-amber-100 hover:bg-amber-200 rounded-md disabled:opacity-50"
                                  >
                                    <RefreshCw
                                      className={`w-3 h-3 ${syncBusy ? 'animate-spin' : ''}`}
                                    />
                                    Sync
                                  </button>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            <p
                              className={`font-semibold whitespace-nowrap ${
                                s.status === 'Active'
                                  ? 'text-emerald-700'
                                  : s.status === 'Pending Verification'
                                  ? 'text-amber-700'
                                  : 'text-red-700'
                              }`}
                            >
                              {s.status}
                            </p>
                            {isEditing ? (
                              <input
                                type="date"
                                value={editRenewalDate}
                                onChange={(e) => setEditRenewalDate(e.target.value)}
                                className="mt-1 px-2 py-0.5 text-[11px] font-mono bg-white border border-blue-300 rounded-md"
                              />
                            ) : (
                              <p className="font-mono text-[11px] text-slate-500 tabular-nums whitespace-nowrap">
                                Renews {s.renewalDate}
                              </p>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex flex-wrap items-center justify-end gap-1">
                              {isEditing ? (
                                <>
                                  <button
                                    type="button"
                                    disabled={rowBusy}
                                    onClick={() => {
                                      void onUpdateSubscription(s, {
                                        amountINR: Math.min(
                                          200000,
                                          Math.max(
                                            MIN_SUBSCRIPTION_CHARGE_INR,
                                            Number(editAmountINR) || s.amountINR
                                          )
                                        ),
                                        renewalDate: editRenewalDate || s.renewalDate,
                                      });
                                      setEditingSubId(null);
                                    }}
                                    className="px-2 py-1 text-[11px] font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md"
                                  >
                                    Save
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditingSubId(null)}
                                    className="px-2 py-1 text-[11px] font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-md"
                                  >
                                    Cancel
                                  </button>
                                </>
                              ) : (
                                <>
                                  {s.status === 'Active' && (
                                    <>
                                      <button
                                        type="button"
                                        disabled={rowBusy}
                                        onClick={() =>
                                          void onUpdateSubscription(s, {
                                            renewalDate: extendRenewalDateIso(s.renewalDate, 1),
                                          })
                                        }
                                        className="px-2 py-1 text-[11px] font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md whitespace-nowrap"
                                      >
                                        +1 Mo
                                      </button>
                                      <button
                                        type="button"
                                        disabled={rowBusy}
                                        onClick={() =>
                                          void onUpdateSubscription(s, {
                                            renewalDate: extendRenewalDateIso(s.renewalDate, 12),
                                          })
                                        }
                                        className="px-2 py-1 text-[11px] font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md whitespace-nowrap"
                                      >
                                        +1 Yr
                                      </button>
                                    </>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingSubId(s.id);
                                      setEditAmountINR(s.amountINR);
                                      setEditRenewalDate(s.renewalDate);
                                    }}
                                    className="px-2 py-1 text-[11px] font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-md"
                                  >
                                    Edit
                                  </button>
                                  {s.status === 'Pending Verification' ? (
                                    <>
                                      <button
                                        type="button"
                                        disabled={rowBusy}
                                        onClick={() =>
                                          void onUpdateSubscription(s, { status: 'Active' })
                                        }
                                        className="px-2 py-1 text-[11px] font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-md whitespace-nowrap"
                                      >
                                        Approve
                                      </button>
                                      <button
                                        type="button"
                                        disabled={rowBusy}
                                        onClick={() =>
                                          void onUpdateSubscription(s, { status: 'Rejected' })
                                        }
                                        className="px-2 py-1 text-[11px] font-semibold text-red-700 bg-red-50 hover:bg-red-100 rounded-md whitespace-nowrap"
                                      >
                                        Reject
                                      </button>
                                    </>
                                  ) : (
                                    <button
                                      type="button"
                                      disabled={rowBusy}
                                      onClick={() =>
                                        void onUpdateSubscription(s, {
                                          status: s.status === 'Active' ? 'Cancelled' : 'Active',
                                        })
                                      }
                                      className={`px-2 py-1 text-[11px] font-semibold rounded-md whitespace-nowrap ${
                                        s.status === 'Active'
                                          ? 'text-slate-700 bg-slate-100 hover:bg-slate-200'
                                          : 'text-white bg-emerald-700 hover:bg-emerald-800'
                                      }`}
                                    >
                                      {s.status === 'Active' ? 'Suspend' : 'Activate'}
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    disabled={busyKey === `sub_del_${s.id}`}
                                    onClick={() => void onDeleteSubscription(s)}
                                    title="Delete subscription"
                                    className="p-1.5 text-red-700 hover:bg-red-50 rounded-lg"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
        );
      })()}
    </div>
  );
}
