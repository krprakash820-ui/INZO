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
  CheckCircle2,
  Clock,
  Eye,
  Loader2,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import { formatINR } from '../data/hostels';
import { INDIA_STATES_AND_DISTRICTS } from '../data/indiaDistricts';
import { clampText, db } from '../lib/firebase';
import { buildActivePartnerAccessPayload } from '../lib/partnerAuthorization';
import {
  computeAgeYears,
  computeVerificationSla,
  filterPartnerApplications,
  formatMaskedAadhaar,
  formatMaskedPan,
  summarizePartnerApplications,
} from '../lib/partnerKyc';
import type { PartnerApplication, PartnerApplicationStatus } from '../types/campus';
import { KycProtectedImage } from './KycProtectedImage';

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

const STATUS_BADGE: Record<PartnerApplicationStatus, string> = {
  'Pending Verification': 'bg-amber-50 text-amber-800 border-amber-200',
  Approved: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  Rejected: 'bg-red-50 text-red-700 border-red-200',
};

interface PartnerKycQueuePanelProps {
  reviewerEmail: string;
  onPendingCountChange?: (pendingCount: number) => void;
  onActivated?: () => Promise<void> | void;
}

export function PartnerKycQueuePanel({
  reviewerEmail,
  onPendingCountChange,
  onActivated,
}: PartnerKycQueuePanelProps) {
  const [applications, setApplications] = useState<PartnerApplication[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyUid, setBusyUid] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'all' | PartnerApplicationStatus>(
    'Pending Verification'
  );
  const [stateFilter, setStateFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [reviewApp, setReviewApp] = useState<PartnerApplication | null>(null);
  const [reviewNote, setReviewNote] = useState('');
  const [notice, setNotice] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const loadApplications = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const snap = await getDocs(query(collection(db, 'partner_applications'), limit(100)));
      const rows = snap.docs
        .map((d) => ({
          uid: d.id,
          ...(d.data() as Omit<PartnerApplication, 'uid'>),
        }))
        .sort((a, b) => getMillis(b.createdAt) - getMillis(a.createdAt));
      setApplications(rows);
      onPendingCountChange?.(
        rows.filter((r) => r.verificationStatus === 'Pending Verification').length
      );
    } catch (err) {
      console.error('Failed to load partner KYC applications:', err);
      setErrorMsg('Unable to load partner verification applications right now.');
    } finally {
      setLoading(false);
    }
  }, [onPendingCountChange]);

  useEffect(() => {
    void loadApplications();
  }, [loadApplications]);

  useEffect(() => {
    if (!reviewApp) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setReviewApp(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [reviewApp]);

  const summary = useMemo(() => summarizePartnerApplications(applications), [applications]);

  const filtered = useMemo(
    () =>
      filterPartnerApplications(applications, {
        status: statusFilter,
        state: stateFilter,
        query: searchQuery,
      }),
    [applications, statusFilter, stateFilter, searchQuery]
  );

  const openReview = (app: PartnerApplication) => {
    setReviewApp(app);
    setReviewNote(app.reviewNote || '');
    setErrorMsg('');
    setNotice('');
  };

  const handleDecision = async (
    app: PartnerApplication,
    decision: 'Approved' | 'Rejected'
  ) => {
    const cleanNote = clampText(reviewNote, 400);
    if (decision === 'Rejected' && cleanNote.length < 5) {
      setErrorMsg('Enter a short reason explaining what needs to be corrected before rejecting.');
      return;
    }

    setBusyUid(app.uid);
    setNotice('');
    setErrorMsg('');
    try {
      const nowIso = new Date().toISOString();
      const batch = writeBatch(db);

      batch.update(doc(db, 'partner_applications', app.uid), {
        verificationStatus: decision,
        reviewNote:
          cleanNote ||
          (decision === 'Approved'
            ? 'All partner safety details and selfie verified. Partner activated.'
            : ''),
        reviewedByEmail: clampText(reviewerEmail, 160),
        reviewedAtIso: nowIso,
        updatedAt: serverTimestamp(),
      });

      if (app.subscriptionId) {
        const subRef = doc(db, 'owner_subscriptions', app.subscriptionId);
        const subSnap = await getDoc(subRef);
        if (subSnap.exists()) {
          const subData = subSnap.data();
          const nextSubStatus = decision === 'Approved' ? 'Active' : 'Rejected';
          batch.update(subRef, {
            status: nextSubStatus,
            updatedAt: serverTimestamp(),
          });

          const accessPayload = buildActivePartnerAccessPayload({
            subscriptionId: app.subscriptionId,
            planTier: (subData.planTier || app.planTier) as PartnerApplication['planTier'],
            partnerName: String(subData.ownerName || app.fullName),
            email: String(subData.email || app.email),
            status: nextSubStatus,
            renewalDate: String(subData.renewalDate || new Date().toISOString().slice(0, 10)),
          });

          batch.set(doc(db, 'active_partner_access', app.uid), {
            ...accessPayload,
            updatedAt: serverTimestamp(),
          });
        }
      }

      await batch.commit();

      const nextRows = applications.map((row) =>
        row.uid === app.uid
          ? {
              ...row,
              verificationStatus: decision,
              reviewNote:
                cleanNote ||
                (decision === 'Approved'
                  ? 'All partner safety details and selfie verified. Partner activated.'
                  : ''),
              reviewedByEmail: reviewerEmail,
              reviewedAtIso: nowIso,
            }
          : row
      );
      setApplications(nextRows);
      onPendingCountChange?.(
        nextRows.filter((r) => r.verificationStatus === 'Pending Verification').length
      );
      setReviewApp(null);
      setReviewNote('');
      setNotice(
        decision === 'Approved'
          ? `Approved verification & activated INZO Partner account for ${app.businessName}. Live request access is now ON.`
          : `Sent changes request to ${app.businessName}. Partner can update details and resubmit.`
      );
      await onActivated?.();
    } catch (err) {
      console.error('Failed to record partner KYC decision:', err);
      setErrorMsg('Could not save verification decision. Please check your permissions and try again.');
    } finally {
      setBusyUid(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="bg-amber-50/70 border border-amber-200 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-800">
            <ShieldCheck className="w-3.5 h-3.5" />
            24-Hour Partner Safety Verification Queue
          </p>
          <h3 className="font-display text-lg font-bold text-slate-900">
            Verify Partner Details &amp; Selfie ({summary.pending} Pending)
          </h3>
          <p className="text-xs text-slate-600">
            Inspect every partner&apos;s personal details, emergency contact, full address, live selfie, and subscription payment before activating live request access within 24 hours.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadApplications()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-800 bg-white border border-amber-300 hover:bg-amber-100/60 rounded-xl shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh KYC Queue
        </button>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <p className="text-[11px] text-slate-500">Pending Review</p>
          <p className="mt-1 font-mono text-2xl font-bold text-amber-700 tabular-nums">
            {summary.pending}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <p className="text-[11px] text-slate-500">Overdue (&gt;24h SLA)</p>
          <p className="mt-1 font-mono text-2xl font-bold text-red-700 tabular-nums">
            {summary.overdue}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <p className="text-[11px] text-slate-500">Approved &amp; Active</p>
          <p className="mt-1 font-mono text-2xl font-bold text-emerald-700 tabular-nums">
            {summary.approved}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <p className="text-[11px] text-slate-500">Changes Requested</p>
          <p className="mt-1 font-mono text-2xl font-bold text-slate-700 tabular-nums">
            {summary.rejected}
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

      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search partner, business, state, city, PIN, phone..."
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-amber-600"
            />
          </div>
          <select
            aria-label="Filter applications by verification status"
            value={statusFilter}
            onChange={(e) =>
              setStatusFilter(e.target.value as 'all' | PartnerApplicationStatus)
            }
            className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg"
          >
            <option value="Pending Verification">Pending Verification</option>
            <option value="Approved">Approved</option>
            <option value="Rejected">Changes Requested / Rejected</option>
            <option value="all">All Applications</option>
          </select>
          <select
            aria-label="Filter applications by state"
            value={stateFilter}
            onChange={(e) => setStateFilter(e.target.value)}
            className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg"
          >
            <option value="all">All States</option>
            {INDIA_STATES_AND_DISTRICTS.map((st) => (
              <option key={st.state} value={st.state}>
                {st.state}
              </option>
            ))}
          </select>
        </div>

        {loading ? (
          <div className="p-10 text-center text-sm text-slate-500 flex items-center justify-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin" />
            Loading partner verification queue...
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            No partner verification applications in this view.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filtered.map((app) => {
              const sla = computeVerificationSla(app.submittedAtIso);
              return (
                <div
                  key={app.uid}
                  className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-slate-50/70"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-slate-900">
                        {app.businessName}
                      </span>
                      <span
                        className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
                          STATUS_BADGE[app.verificationStatus]
                        }`}
                      >
                        {app.verificationStatus}
                      </span>
                      <span className="text-[11px] font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded-full">
                        {app.planTier} · {formatINR(app.amountINR)}/{app.billingCycle === 'Monthly' ? 'mo' : 'yr'}
                      </span>
                      {app.verificationStatus === 'Pending Verification' && (
                        <span
                          className={`inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                            sla.isOverdue
                              ? 'bg-red-100 text-red-800'
                              : 'bg-amber-100 text-amber-900'
                          }`}
                        >
                          <Clock className="w-3 h-3" />
                          {sla.label}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-700">
                      <span className="font-semibold">{app.fullName}</span>
                      {app.partnerType ? ` (${app.partnerType})` : ''} · {app.phone} · {app.email}
                    </p>
                    <p className="text-xs text-slate-500">
                      {app.city}, {app.state}
                      {app.pinCode ? ` - ${app.pinCode}` : ''}
                      {app.aadhaarLast4 && (
                        <>
                          {' '}· Aadhaar:{' '}
                          <span className="font-mono font-semibold text-slate-700">
                            {formatMaskedAadhaar(app.aadhaarLast4)}
                          </span>
                        </>
                      )}
                      {app.panLast4 && (
                        <>
                          {' '}· PAN:{' '}
                          <span className="font-mono font-semibold text-slate-700">
                            {formatMaskedPan(app.panLast4)}
                          </span>
                        </>
                      )}
                      {app.subscriptionId ? ' · Subscription Paid' : ' · Awaiting Payment'}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => openReview(app)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-xl"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      Inspect Details &amp; Selfie
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Review Modal */}
      {reviewApp && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Verify KYC for ${reviewApp.businessName}`}
          className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
          onClick={() => setReviewApp(null)}
        >
          <div
            className="w-full max-w-3xl bg-white rounded-3xl shadow-2xl border border-slate-200 overflow-hidden my-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between gap-3">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-amber-400">
                  Partner KYC Verification · 24h SLA
                </p>
                <h3 className="font-display text-lg font-bold">{reviewApp.businessName}</h3>
              </div>
              <button
                type="button"
                onClick={() => setReviewApp(null)}
                aria-label="Close review modal"
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-5 max-h-[80vh] overflow-y-auto">
              {/* Safety verification summary badges */}
              <div className="flex flex-wrap gap-2 text-[11px]">
                {reviewApp.dob && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200">
                    <CheckCircle2 className="w-3 h-3" />
                    Age: {computeAgeYears(reviewApp.dob) ?? '—'} yrs
                  </span>
                )}
                {reviewApp.emergencyContactPhone && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-semibold bg-blue-50 text-blue-800 border border-blue-200">
                    <ShieldCheck className="w-3 h-3" />
                    Emergency Contact Ready
                  </span>
                )}
                {reviewApp.selfieUrl && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-semibold bg-indigo-50 text-indigo-800 border border-indigo-200">
                    <CheckCircle2 className="w-3 h-3" />
                    Selfie Uploaded
                  </span>
                )}
                {reviewApp.safetyDeclarationAccepted && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-semibold bg-amber-50 text-amber-900 border border-amber-200">
                    <ShieldCheck className="w-3 h-3" />
                    Safety Declaration Signed
                  </span>
                )}
                {reviewApp.aadhaarLast4 && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                    <CheckCircle2 className="w-3 h-3" />
                    Legacy Aadhaar Attached
                  </span>
                )}
                {reviewApp.panLast4 && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                    <CheckCircle2 className="w-3 h-3" />
                    Legacy PAN Attached
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs bg-slate-50 border border-slate-200 rounded-2xl p-4">
                <div>
                  <p className="text-slate-500">Full Legal Name &amp; Guardian</p>
                  <p className="font-semibold text-slate-900">{reviewApp.fullName}</p>
                  <p className="text-slate-600">
                    Guardian: {reviewApp.fatherOrGuardianName || 'Not provided'}
                  </p>
                </div>
                <div>
                  <p className="text-slate-500">Partner Role &amp; DOB</p>
                  <p className="font-semibold text-slate-900">
                    {reviewApp.partnerType || 'Not specified'}
                  </p>
                  <p className="font-mono text-slate-600">
                    DOB: {reviewApp.dob || 'Not provided'}
                  </p>
                </div>
                <div>
                  <p className="text-slate-500">Primary Mobile &amp; Email</p>
                  <p className="font-mono font-semibold text-slate-900">{reviewApp.phone}</p>
                  <p className="text-slate-600">{reviewApp.email}</p>
                </div>
                <div>
                  <p className="text-slate-500">Emergency / Alternate Safety Contact</p>
                  <p className="font-semibold text-slate-900">
                    {reviewApp.emergencyContactName || 'Not provided'}
                  </p>
                  <p className="font-mono text-slate-700">
                    {reviewApp.emergencyContactPhone || '—'}
                  </p>
                </div>
                <div className={reviewApp.aadhaarLast4 || reviewApp.panLast4 ? '' : 'sm:col-span-2'}>
                  <p className="text-slate-500">State, District &amp; PIN Code</p>
                  <p className="font-semibold text-slate-900">
                    {reviewApp.city}, {reviewApp.state}
                    {reviewApp.pinCode ? ` - ${reviewApp.pinCode}` : ''}
                  </p>
                </div>
                {(reviewApp.aadhaarLast4 || reviewApp.panLast4) && (
                  <div>
                    <p className="text-slate-500">Legacy IDs (Masked)</p>
                    {reviewApp.aadhaarLast4 && (
                      <p className="font-mono font-bold text-slate-900">
                        Aadhaar: {formatMaskedAadhaar(reviewApp.aadhaarLast4)}
                      </p>
                    )}
                    {reviewApp.panLast4 && (
                      <p className="font-mono text-slate-700">
                        PAN: {formatMaskedPan(reviewApp.panLast4)}
                      </p>
                    )}
                  </div>
                )}
                <div className="sm:col-span-2">
                  <p className="text-slate-500">Full Residential / Office Address</p>
                  <p className="font-medium text-slate-900">{reviewApp.address}</p>
                </div>
                <div>
                  <p className="text-slate-500">Plan &amp; Amount</p>
                  <p className="font-semibold text-indigo-700">
                    {reviewApp.planTier} ({reviewApp.billingCycle}) · {formatINR(reviewApp.amountINR)}
                  </p>
                </div>
                <div>
                  <p className="text-slate-500">GST / Reg. No</p>
                  <p className="font-mono text-slate-800">{reviewApp.gstOrRegNo || 'Not provided'}</p>
                </div>
              </div>

              <div className="space-y-2">
                <p className="text-xs font-bold text-slate-900 inline-flex items-center gap-1.5">
                  <ShieldAlert className="w-3.5 h-3.5 text-amber-600" />
                  Protected Verification Photos (Click to Zoom)
                </p>
                <div
                  className={`grid grid-cols-1 gap-3 ${
                    reviewApp.aadhaarFrontUrl || reviewApp.aadhaarBackUrl
                      ? 'sm:grid-cols-3'
                      : 'max-w-xs'
                  }`}
                >
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-semibold text-slate-600">Live Partner Selfie</p>
                    {reviewApp.selfieUrl ? (
                      <KycProtectedImage
                        url={reviewApp.selfieUrl}
                        alt={`Live Selfie — ${reviewApp.fullName}`}
                        className="h-44"
                      />
                    ) : (
                      <div className="h-44 rounded-xl border border-dashed border-slate-300 bg-slate-50 flex items-center justify-center text-[11px] text-slate-500 p-3 text-center">
                        No selfie uploaded (legacy application)
                      </div>
                    )}
                  </div>
                  {reviewApp.aadhaarFrontUrl && (
                    <div className="space-y-1.5">
                      <p className="text-[11px] font-semibold text-slate-600">Aadhaar Front (Legacy)</p>
                      <KycProtectedImage
                        url={reviewApp.aadhaarFrontUrl}
                        alt={`Aadhaar Front — ${reviewApp.fullName}`}
                        className="h-44"
                      />
                    </div>
                  )}
                  {reviewApp.aadhaarBackUrl && (
                    <div className="space-y-1.5">
                      <p className="text-[11px] font-semibold text-slate-600">Aadhaar Back (Legacy)</p>
                      <KycProtectedImage
                        url={reviewApp.aadhaarBackUrl}
                        alt={`Aadhaar Back — ${reviewApp.fullName}`}
                        className="h-44"
                      />
                    </div>
                  )}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700">
                  Verification Note (required when requesting changes / rejecting)
                </label>
                <textarea
                  rows={2}
                  maxLength={400}
                  value={reviewNote}
                  onChange={(e) => setReviewNote(e.target.value)}
                  placeholder="e.g., Partner details, emergency contact, address, and selfie verified. Approved for activation."
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-700"
                />
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  disabled={busyUid === reviewApp.uid}
                  onClick={() => void handleDecision(reviewApp, 'Rejected')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-xl disabled:opacity-50"
                >
                  <XCircle className="w-4 h-4" />
                  Reject / Request Changes
                </button>
                <button
                  type="button"
                  disabled={busyUid === reviewApp.uid}
                  onClick={() => void handleDecision(reviewApp, 'Approved')}
                  className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-xl disabled:opacity-50"
                >
                  {busyUid === reviewApp.uid ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4" />
                  )}
                  Approve &amp; Activate Partner
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
