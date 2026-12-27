import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import {
  Check,
  CheckCircle2,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  ShieldOff,
  UserCheck,
} from 'lucide-react';
import { formatINR } from '../data/hostels';
import { clampText, db } from '../lib/firebase';
import {
  buildActivePartnerAccessPayload,
  filterPartnerActivations,
  getSuggestedPartnerPlanPrice,
  summarizePartnerActivations,
  validateManualPartnerActivationInput,
} from '../lib/partnerAuthorization';
import {
  DEFAULT_ANNUAL_DISCOUNT_PERCENT,
  MIN_SUBSCRIPTION_CHARGE_INR,
  clampAnnualDiscountPercent,
  todayDateIso,
} from '../lib/subscriptionPlans';
import {
  DEFAULT_APP_SETTINGS,
  type BillingCycle,
  type OwnerPlanTier,
  type OwnerSubscription,
} from '../types/campus';
import { PartnerKycQueuePanel } from './PartnerKycQueuePanel';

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

function defaultRenewalDateIso(cycle: BillingCycle): string {
  const d = new Date();
  d.setMonth(d.getMonth() + (cycle === 'Annual' ? 12 : 1));
  return todayDateIso(d);
}

interface PartnerAccessRecord {
  uid: string;
  subscriptionId: string;
  planTier: OwnerPlanTier;
  active: boolean;
  renewalDate: string;
}

interface PartnerActivationsPanelProps {
  reviewerEmail?: string;
  onActiveCountChange?: (activeCount: number) => void;
}

export function PartnerActivationsPanel({
  reviewerEmail = '',
  onActiveCountChange,
}: PartnerActivationsPanelProps) {
  const [subscriptions, setSubscriptions] = useState<OwnerSubscription[]>([]);
  const [accessByUid, setAccessByUid] = useState<Record<string, PartnerAccessRecord>>({});
  const [planPrices, setPlanPrices] = useState({
    starterMonthlyINR: DEFAULT_APP_SETTINGS.starterMonthlyINR,
    growthMonthlyINR: DEFAULT_APP_SETTINGS.growthMonthlyINR,
    chainMonthlyINR: DEFAULT_APP_SETTINGS.chainMonthlyINR,
    annualDiscountPercent: DEFAULT_ANNUAL_DISCOUNT_PERCENT,
  });
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const [searchQuery, setSearchQuery] = useState('');
  const [planFilter, setPlanFilter] = useState<'all' | OwnerPlanTier>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | OwnerSubscription['status']>('all');

  const [editingSubId, setEditingSubId] = useState<string | null>(null);
  const [editAmountINR, setEditAmountINR] = useState<number>(999);
  const [editRenewalDate, setEditRenewalDate] = useState<string>('');

  const [showGrantForm, setShowGrantForm] = useState(false);
  const [grantSaving, setGrantSaving] = useState(false);
  const [grantDraft, setGrantDraft] = useState({
    ownerId: '',
    ownerName: '',
    businessName: '',
    phone: '',
    email: '',
    gstOrRegNo: '',
    planTier: 'Growth' as OwnerPlanTier,
    billingCycle: 'Monthly' as BillingCycle,
    amountINR: DEFAULT_APP_SETTINGS.growthMonthlyINR,
    renewalDate: defaultRenewalDateIso('Monthly'),
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const [subsRes, accessRes, settingsRes] = await Promise.allSettled([
        getDocs(query(collection(db, 'owner_subscriptions'), limit(100))),
        getDocs(query(collection(db, 'active_partner_access'), limit(100))),
        getDoc(doc(db, 'app_settings', 'global')),
      ]);

      if (subsRes.status === 'rejected') {
        throw subsRes.reason;
      }

      const rows = subsRes.value.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<OwnerSubscription, 'id'>) }))
        .sort((a, b) => getMillis(b.createdAt) - getMillis(a.createdAt));
      setSubscriptions(rows);
      onActiveCountChange?.(rows.filter((r) => r.status === 'Active').length);

      if (accessRes.status === 'fulfilled') {
        const map: Record<string, PartnerAccessRecord> = {};
        for (const d of accessRes.value.docs) {
          const data = d.data() as Omit<PartnerAccessRecord, 'uid'>;
          map[d.id] = { uid: d.id, ...data };
        }
        setAccessByUid(map);
      }

      if (settingsRes.status === 'fulfilled' && settingsRes.value.exists()) {
        const s = settingsRes.value.data();
        const nextPrices = {
          starterMonthlyINR: Number(s.starterMonthlyINR) || DEFAULT_APP_SETTINGS.starterMonthlyINR,
          growthMonthlyINR: Number(s.growthMonthlyINR) || DEFAULT_APP_SETTINGS.growthMonthlyINR,
          chainMonthlyINR: Number(s.chainMonthlyINR) || DEFAULT_APP_SETTINGS.chainMonthlyINR,
          annualDiscountPercent: clampAnnualDiscountPercent(s.annualDiscountPercent),
        };
        setPlanPrices(nextPrices);
        setGrantDraft((prev) => ({
          ...prev,
          amountINR: getSuggestedPartnerPlanPrice(
            prev.planTier,
            prev.billingCycle,
            nextPrices,
            nextPrices.annualDiscountPercent
          ),
        }));
      }
    } catch (err) {
      console.error('Failed to load INZO partner activations:', err);
      setErrorMsg(
        'Unable to load INZO partner activations right now. Verify your staff account is Authorized and Active.'
      );
    } finally {
      setLoading(false);
    }
  }, [onActiveCountChange]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const summary = useMemo(() => summarizePartnerActivations(subscriptions), [subscriptions]);

  const filtered = useMemo(
    () =>
      filterPartnerActivations(subscriptions, {
        query: searchQuery,
        planTier: planFilter,
        status: statusFilter,
      }),
    [subscriptions, searchQuery, planFilter, statusFilter]
  );

  const handleUpdateSubscription = async (
    sub: OwnerSubscription,
    updates: Partial<
      Pick<OwnerSubscription, 'status' | 'planTier' | 'billingCycle' | 'amountINR' | 'renewalDate'>
    >
  ) => {
    setBusyKey(`sub_upd_${sub.id}`);
    setNotice('');
    setErrorMsg('');

    const nextStatus = updates.status ?? sub.status;
    const nextPlanTier = updates.planTier ?? sub.planTier;
    const nextBillingCycle = updates.billingCycle ?? sub.billingCycle;
    const nextAmount =
      updates.amountINR !== undefined
        ? Math.min(200000, Math.max(MIN_SUBSCRIPTION_CHARGE_INR, Math.round(updates.amountINR)))
        : sub.amountINR;
    const nextRenewalDate = clampText(updates.renewalDate ?? sub.renewalDate, 32);

    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'owner_subscriptions', sub.id), {
        status: nextStatus,
        planTier: nextPlanTier,
        billingCycle: nextBillingCycle,
        amountINR: nextAmount,
        renewalDate: nextRenewalDate,
        updatedAt: serverTimestamp(),
      });

      const accessPayload = buildActivePartnerAccessPayload({
        subscriptionId: sub.id,
        planTier: nextPlanTier,
        partnerName: sub.ownerName,
        email: sub.email,
        status: nextStatus,
        renewalDate: nextRenewalDate,
      });

      batch.set(doc(db, 'active_partner_access', sub.ownerId), {
        ...accessPayload,
        updatedAt: serverTimestamp(),
      });

      await batch.commit();

      const nextRows = subscriptions.map((row) =>
        row.id === sub.id
          ? {
              ...row,
              status: nextStatus,
              planTier: nextPlanTier,
              billingCycle: nextBillingCycle,
              amountINR: nextAmount,
              renewalDate: nextRenewalDate,
            }
          : row
      );
      setSubscriptions(nextRows);
      setAccessByUid((prev) => ({
        ...prev,
        [sub.ownerId]: {
          uid: sub.ownerId,
          subscriptionId: sub.id,
          planTier: nextPlanTier,
          active: accessPayload.active,
          renewalDate: accessPayload.renewalDate,
        },
      }));
      onActiveCountChange?.(nextRows.filter((r) => r.status === 'Active').length);
      setNotice(
        updates.status === 'Active'
          ? `Authorized & activated ${sub.businessName} (${nextPlanTier}) with live lead access.`
          : updates.status === 'Cancelled'
          ? `Suspended partner access for ${sub.businessName}.`
          : `Updated partner activation for ${sub.businessName}.`
      );
    } catch (err) {
      console.error('Staff failed to update partner activation:', err);
      setErrorMsg('Could not update this partner activation. Please check your authorization and try again.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleGrantPartner = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice('');
    setErrorMsg('');
    const validation = validateManualPartnerActivationInput(grantDraft);
    if (!validation.ok) {
      setErrorMsg(validation.error);
      return;
    }

    setGrantSaving(true);
    try {
      const ownerId = clampText(grantDraft.ownerId, 128);
      const ownerName = clampText(grantDraft.ownerName, 80);
      const businessName = clampText(grantDraft.businessName, 120);
      const email = clampText(grantDraft.email, 160);
      const phone = clampText(grantDraft.phone, 24);
      const gstOrRegNo = clampText(grantDraft.gstOrRegNo, 40);
      const amountINR = Math.min(
        200000,
        Math.max(MIN_SUBSCRIPTION_CHARGE_INR, Math.round(Number(grantDraft.amountINR) || 99))
      );
      const renewalDate = clampText(grantDraft.renewalDate, 32);

      const newRef = doc(collection(db, 'owner_subscriptions'));
      const batch = writeBatch(db);
      batch.set(newRef, {
        ownerId,
        ownerName,
        businessName,
        email,
        phone,
        gstOrRegNo,
        planTier: grantDraft.planTier,
        billingCycle: grantDraft.billingCycle,
        amountINR,
        status: 'Active',
        renewalDate,
        paymentStatus: 'Pending',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const accessPayload = buildActivePartnerAccessPayload({
        subscriptionId: newRef.id,
        planTier: grantDraft.planTier,
        partnerName: ownerName,
        email,
        status: 'Active',
        renewalDate,
      });

      batch.set(doc(db, 'active_partner_access', ownerId), {
        ...accessPayload,
        updatedAt: serverTimestamp(),
      });

      await batch.commit();

      setNotice(
        `Authorized & activated ${businessName} on ${grantDraft.planTier} (${grantDraft.billingCycle}). Live user request access is enabled.`
      );
      setGrantDraft({
        ownerId: '',
        ownerName: '',
        businessName: '',
        phone: '',
        email: '',
        gstOrRegNo: '',
        planTier: 'Growth',
        billingCycle: 'Monthly',
        amountINR: planPrices.growthMonthlyINR,
        renewalDate: defaultRenewalDateIso('Monthly'),
      });
      setShowGrantForm(false);
      await loadData();
    } catch (err) {
      console.error('Staff failed to grant partner activation:', err);
      setErrorMsg('Could not authorize this partner. Double-check the Firebase UID and your staff permissions.');
    } finally {
      setGrantSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <PartnerKycQueuePanel
        reviewerEmail={reviewerEmail}
        onActivated={loadData}
      />

      <div className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-700">
            <UserCheck className="w-3.5 h-3.5" />
            Admin &amp; Authorized Staff Control
          </p>
          <h2 className="font-display text-xl font-bold text-slate-900">
            INZO Partner Activations ({summary.activeCount} Active)
          </h2>
          <p className="text-xs text-slate-500">
            Authorize, activate, switch plans, update renewals, or suspend INZO Partner accounts. Live user room &amp; hostel request access syncs automatically.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadData()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-xl"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => setShowGrantForm((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-indigo-700 hover:bg-indigo-800 rounded-xl"
          >
            <Plus className="w-3.5 h-3.5" />
            Authorize New Partner
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Total Partner Records</p>
          <p className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums">
            {summary.totalCount}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Active Authorized</p>
          <p className="mt-1 font-mono text-2xl font-bold text-emerald-700 tabular-nums">
            {summary.activeCount}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Suspended / Cancelled</p>
          <p className="mt-1 font-mono text-2xl font-bold text-red-700 tabular-nums">
            {summary.suspendedCount}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Active Plan Value</p>
          <p className="mt-1 font-mono text-2xl font-bold text-indigo-700 tabular-nums">
            {formatINR(summary.totalActiveRevenueINR)}
          </p>
        </div>
      </div>

      {notice && (
        <div className="text-xs font-medium text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-2.5 flex items-center justify-between gap-3">
          <span className="inline-flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {notice}
          </span>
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

      {showGrantForm && (
        <form
          onSubmit={(e) => void handleGrantPartner(e)}
          className="bg-slate-50 border border-indigo-200 rounded-2xl p-5 space-y-3"
        >
          <div className="flex items-center justify-between">
            <p className="text-xs font-bold text-slate-900">
              Authorize &amp; Activate New INZO Partner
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
              placeholder="Partner Firebase UID *"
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
              placeholder="Partner Full Name *"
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
              placeholder="Partner Email"
              value={grantDraft.email}
              onChange={(e) => setGrantDraft((p) => ({ ...p, email: e.target.value }))}
              className="px-3 py-2 bg-white border border-slate-200 rounded-lg"
            />
            <select
              aria-label="New partner plan tier"
              value={grantDraft.planTier}
              onChange={(e) => {
                const tier = e.target.value as OwnerPlanTier;
                setGrantDraft((p) => ({
                  ...p,
                  planTier: tier,
                  amountINR: getSuggestedPartnerPlanPrice(
                    tier,
                    p.billingCycle,
                    planPrices,
                    planPrices.annualDiscountPercent
                  ),
                }));
              }}
              className="px-3 py-2 bg-white border border-slate-200 rounded-lg"
            >
              <option value="Starter">Starter (8% Earn)</option>
              <option value="Growth">Growth (12% Earn)</option>
              <option value="Campus Chain">Campus Chain (15% Earn)</option>
            </select>
            <select
              aria-label="New partner billing cycle"
              value={grantDraft.billingCycle}
              onChange={(e) => {
                const cycle = e.target.value as BillingCycle;
                setGrantDraft((p) => ({
                  ...p,
                  billingCycle: cycle,
                  amountINR: getSuggestedPartnerPlanPrice(
                    p.planTier,
                    cycle,
                    planPrices,
                    planPrices.annualDiscountPercent
                  ),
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
          <div className="flex items-center justify-between gap-3">
            <p className="text-[11px] text-slate-500">
              Activates both the subscription record and live user request access immediately.
            </p>
            <button
              type="submit"
              disabled={grantSaving}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-lg shrink-0"
            >
              {grantSaving ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Check className="w-3.5 h-3.5" />
              )}
              Activate Partner Now
            </button>
          </div>
        </form>
      )}

      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search partner, business, email, phone, UID..."
              className="w-full pl-8 pr-3 py-2 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-700"
            />
          </div>
          <select
            aria-label="Filter partners by plan"
            value={planFilter}
            onChange={(e) => setPlanFilter(e.target.value as 'all' | OwnerPlanTier)}
            className="px-3 py-2 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-xl"
          >
            <option value="all">All Plans</option>
            <option value="Starter">Starter</option>
            <option value="Growth">Growth</option>
            <option value="Campus Chain">Campus Chain</option>
          </select>
          <select
            aria-label="Filter partners by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | OwnerSubscription['status'])}
            className="px-3 py-2 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-xl"
          >
            <option value="all">All Status</option>
            <option value="Active">Active</option>
            <option value="Pending Verification">Pending Verification</option>
            <option value="Rejected">Rejected</option>
            <option value="Cancelled">Suspended / Cancelled</option>
          </select>
        </div>

        {loading ? (
          <div className="p-10 text-center text-sm text-slate-500 flex items-center justify-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin" />
            Loading INZO partner activations...
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            No INZO partner subscriptions match the current filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[880px] text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <th className="px-4 py-3 font-semibold">Partner &amp; Business</th>
                  <th className="px-4 py-3 font-semibold">Contact &amp; Reg</th>
                  <th className="px-4 py-3 font-semibold">Plan &amp; Cycle</th>
                  <th className="px-4 py-3 font-semibold text-right">Amount</th>
                  <th className="px-4 py-3 font-semibold">Authorization &amp; Access</th>
                  <th className="px-4 py-3 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((s) => {
                  const isEditing = editingSubId === s.id;
                  const access = accessByUid[s.ownerId];
                  const isSyncedActive =
                    s.status === 'Active' &&
                    access?.active === true &&
                    access?.subscriptionId === s.id;

                  return (
                    <tr key={s.id} className="hover:bg-slate-50/60">
                      <td className="px-4 py-3">
                        <p className="font-semibold text-slate-900">{s.businessName}</p>
                        <p className="text-slate-600">{s.ownerName}</p>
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
                          disabled={busyKey === `sub_upd_${s.id}`}
                          onChange={(e) => {
                            const tier = e.target.value as OwnerPlanTier;
                            void handleUpdateSubscription(s, {
                              planTier: tier,
                              amountINR: getSuggestedPartnerPlanPrice(
                                tier,
                                s.billingCycle,
                                planPrices,
                                planPrices.annualDiscountPercent
                              ),
                            });
                          }}
                          className="w-full px-2 py-1 text-xs font-medium bg-white border border-slate-200 rounded-md"
                        >
                          <option value="Starter">Starter (8%)</option>
                          <option value="Growth">Growth (12%)</option>
                          <option value="Campus Chain">Campus Chain (15%)</option>
                        </select>
                        <select
                          aria-label={`Change billing cycle for ${s.businessName}`}
                          value={s.billingCycle}
                          disabled={busyKey === `sub_upd_${s.id}`}
                          onChange={(e) => {
                            const cycle = e.target.value as BillingCycle;
                            void handleUpdateSubscription(s, {
                              billingCycle: cycle,
                              amountINR: getSuggestedPartnerPlanPrice(
                                s.planTier,
                                cycle,
                                planPrices,
                                planPrices.annualDiscountPercent
                              ),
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
                            className="w-24 px-2 py-1 text-xs font-mono text-right bg-white border border-indigo-300 rounded-md"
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
                      <td className="px-4 py-3 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full border ${
                              s.status === 'Active'
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                : 'bg-red-50 text-red-700 border-red-200'
                            }`}
                          >
                            {s.status === 'Active' ? (
                              <ShieldCheck className="w-3 h-3" />
                            ) : (
                              <ShieldOff className="w-3 h-3" />
                            )}
                            {s.status === 'Active' ? 'Authorized Active' : 'Suspended'}
                          </span>
                          {s.status === 'Active' && (
                            <span
                              className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-md ${
                                isSyncedActive
                                  ? 'bg-indigo-50 text-indigo-700'
                                  : 'bg-amber-50 text-amber-800'
                              }`}
                            >
                              {isSyncedActive ? 'Live Access On' : 'Sync Needed'}
                            </span>
                          )}
                        </div>
                        {isEditing ? (
                          <input
                            type="date"
                            value={editRenewalDate}
                            onChange={(e) => setEditRenewalDate(e.target.value)}
                            className="mt-1 px-2 py-0.5 text-[11px] font-mono bg-white border border-indigo-300 rounded-md"
                          />
                        ) : (
                          <p className="font-mono text-[11px] text-slate-500 tabular-nums">
                            Renews {s.renewalDate}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1.5 flex-wrap">
                          {isEditing ? (
                            <>
                              <button
                                type="button"
                                disabled={busyKey === `sub_upd_${s.id}`}
                                onClick={() => {
                                  void handleUpdateSubscription(s, {
                                    amountINR: editAmountINR,
                                    renewalDate: editRenewalDate || s.renewalDate,
                                  });
                                  setEditingSubId(null);
                                }}
                                className="px-2.5 py-1 text-[11px] font-semibold text-white bg-indigo-700 hover:bg-indigo-800 rounded-md"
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
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingSubId(s.id);
                                  setEditAmountINR(s.amountINR);
                                  setEditRenewalDate(s.renewalDate);
                                }}
                                className="px-2 py-1 text-[11px] font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 rounded-md"
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                disabled={busyKey === `sub_upd_${s.id}`}
                                onClick={() =>
                                  void handleUpdateSubscription(s, {
                                    status: s.status === 'Active' ? 'Cancelled' : 'Active',
                                  })
                                }
                                className={`px-2.5 py-1 text-[11px] font-semibold rounded-md whitespace-nowrap ${
                                  s.status === 'Active'
                                    ? 'text-red-700 bg-red-50 hover:bg-red-100'
                                    : 'text-white bg-emerald-700 hover:bg-emerald-800'
                                }`}
                              >
                                {busyKey === `sub_upd_${s.id}`
                                  ? 'Saving...'
                                  : s.status === 'Active'
                                  ? 'Suspend'
                                  : 'Authorize'}
                              </button>
                              {s.status === 'Active' && !isSyncedActive && (
                                <button
                                  type="button"
                                  disabled={busyKey === `sub_upd_${s.id}`}
                                  onClick={() =>
                                    void handleUpdateSubscription(s, { status: 'Active' })
                                  }
                                  className="px-2 py-1 text-[11px] font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-md whitespace-nowrap"
                                >
                                  Sync Access
                                </button>
                              )}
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
}
