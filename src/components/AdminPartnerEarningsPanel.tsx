import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  updateDoc,
} from 'firebase/firestore';
import {
  IndianRupee,
  RefreshCw,
  Save,
  Search,
  Trash2,
  Wallet,
} from 'lucide-react';
import { formatINR } from '../data/hostels';
import { clampText, db } from '../lib/firebase';
import { PARTNER_EARNING_STATUSES, summarizePartnerEarnings } from '../lib/partnerEarnings';
import type { PartnerEarningRecord, PartnerEarningStatus } from '../types/campus';

const STATUS_STYLE: Record<PartnerEarningStatus, string> = {
  'Pending Review': 'bg-amber-50 text-amber-800 border-amber-200',
  Approved: 'bg-blue-50 text-blue-800 border-blue-200',
  Paid: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  Rejected: 'bg-red-50 text-red-700 border-red-200',
};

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

interface AdminPartnerEarningsPanelProps {
  mode: 'admin' | 'staff';
  onPendingCountChange?: (pendingCount: number) => void;
  onManagePlans?: () => void;
}

export function AdminPartnerEarningsPanel({
  mode,
  onPendingCountChange,
  onManagePlans,
}: AdminPartnerEarningsPanelProps) {
  const [records, setRecords] = useState<PartnerEarningRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'All' | PartnerEarningStatus>('All');
  const [payoutDrafts, setPayoutDrafts] = useState<Record<string, string>>({});
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const loadClaims = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const snap = await getDocs(query(collection(db, 'partner_earnings'), limit(100)));
      const rows = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<PartnerEarningRecord, 'id'>) }))
        .sort((a, b) => getMillis(b.createdAt) - getMillis(a.createdAt));
      setRecords(rows);
      setPayoutDrafts((prev) => {
        const next: Record<string, string> = {};
        for (const r of rows) next[r.id] = prev[r.id] ?? (r.payoutRef || '');
        return next;
      });
      setNoteDrafts((prev) => {
        const next: Record<string, string> = {};
        for (const r of rows) next[r.id] = prev[r.id] ?? (r.adminNote || '');
        return next;
      });
      onPendingCountChange?.(rows.filter((r) => r.status === 'Pending Review').length);
    } catch (err) {
      console.error('Failed to load partner earning claims:', err);
      setErrorMsg('Unable to load partner earning claims right now.');
    } finally {
      setLoading(false);
    }
  }, [onPendingCountChange]);

  useEffect(() => {
    void loadClaims();
  }, [loadClaims]);

  const summary = useMemo(() => summarizePartnerEarnings(records), [records]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return records.filter((r) => {
      if (statusFilter !== 'All' && r.status !== statusFilter) return false;
      if (!q) return true;
      return `${r.requestRef} ${r.partnerName} ${r.partnerEmail} ${r.city} ${r.propertyType} ${r.payoutRef} ${r.planTier}`
        .toLowerCase()
        .includes(q);
    });
  }, [records, searchQuery, statusFilter]);

  const handleUpdate = async (
    item: PartnerEarningRecord,
    nextStatus: PartnerEarningStatus,
    successText: string
  ) => {
    setBusyId(item.id);
    setNotice('');
    setErrorMsg('');
    const nextPayout = clampText(payoutDrafts[item.id] ?? item.payoutRef ?? '', 80);
    const nextNote = clampText(noteDrafts[item.id] ?? item.adminNote ?? '', 400);

    try {
      await updateDoc(doc(db, 'partner_earnings', item.id), {
        status: nextStatus,
        earningAmountINR: item.earningAmountINR,
        payoutRef: nextPayout,
        adminNote: nextNote,
        updatedAt: serverTimestamp(),
      });

      const nextRows = records.map((r) =>
        r.id === item.id
          ? { ...r, status: nextStatus, payoutRef: nextPayout, adminNote: nextNote }
          : r
      );
      setRecords(nextRows);
      onPendingCountChange?.(nextRows.filter((r) => r.status === 'Pending Review').length);
      setNotice(successText);
    } catch (err) {
      console.error('Failed to update partner earning claim:', err);
      setErrorMsg('Could not update this earning claim. Please check your access and retry.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (item: PartnerEarningRecord) => {
    if (mode !== 'admin') return;
    setBusyId(item.id);
    setNotice('');
    setErrorMsg('');
    try {
      await deleteDoc(doc(db, 'partner_earnings', item.id));
      const nextRows = records.filter((r) => r.id !== item.id);
      setRecords(nextRows);
      onPendingCountChange?.(nextRows.filter((r) => r.status === 'Pending Review').length);
      setNotice(`Removed earning claim for ${item.requestRef}.`);
    } catch (err) {
      console.error('Failed to delete earning claim:', err);
      setErrorMsg('Could not delete this earning claim.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
            <Wallet className="w-3.5 h-3.5" />
            Partner Commissions &amp; Payout Verification
          </p>
          <h2 className="font-display text-xl font-bold text-slate-900">
            INZO Partner Earnings ({summary.pendingCount} Pending)
          </h2>
          <p className="text-xs text-slate-500">
            Verify claimed hostel &amp; room bookings submitted by subscribed partners, approve commission amounts, and record payout UTR references.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {mode === 'admin' && onManagePlans && (
            <button
              type="button"
              onClick={onManagePlans}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-xl whitespace-nowrap"
            >
              Partner Plans &amp; Subs
            </button>
          )}
          <button
            type="button"
            onClick={() => void loadClaims()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-xl whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh Claims
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Total Claims</p>
          <p className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums">
            {summary.totalClaims}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Pending Review</p>
          <p className="mt-1 font-mono text-2xl font-bold text-amber-700 tabular-nums">
            {formatINR(summary.pendingAmountINR)}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Approved Awaiting Payout</p>
          <p className="mt-1 font-mono text-2xl font-bold text-blue-700 tabular-nums">
            {formatINR(summary.approvedAmountINR)}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Total Paid Out</p>
          <p className="mt-1 font-mono text-2xl font-bold text-emerald-700 tabular-nums">
            {formatINR(summary.paidAmountINR)}
          </p>
        </div>
      </div>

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

      <div className="bg-white border border-slate-200 rounded-2xl p-3.5 flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search partner, email, request ref, city, UTR..."
            className="w-full pl-8 pr-3 py-2 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
          />
        </div>
        <select
          aria-label="Filter partner claims by status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'All' | PartnerEarningStatus)}
          className="px-3 py-2 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-xl"
        >
          <option value="All">All Statuses</option>
          {PARTNER_EARNING_STATUSES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </div>

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center text-xs text-slate-500">
          Loading partner earning claims...
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center space-y-1">
          <p className="text-sm font-semibold text-slate-800">No partner earning claims yet</p>
          <p className="text-xs text-slate-500">
            When subscribed INZO Partners match user room or hostel requests and claim commission, they will appear here for approval and payout.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {filtered.map((item) => {
            const busy = busyId === item.id;
            return (
              <article
                key={item.id}
                className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4 text-xs"
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-bold text-slate-900">{item.requestRef}</span>
                      <span
                        className={`px-2 py-0.5 border rounded-full font-semibold ${
                          STATUS_STYLE[item.status]
                        }`}
                      >
                        {item.status}
                      </span>
                      <span className="text-slate-600">
                        {item.planTier} ({item.commissionPercent}%)
                      </span>
                    </div>
                    <h3 className="text-sm font-bold text-slate-900">
                      {item.partnerName} · {item.city} ({item.propertyType})
                    </h3>
                    <p className="text-slate-500">
                      {item.partnerEmail} · Booking Value:{' '}
                      <strong className="font-mono text-slate-800">
                        {formatINR(item.bookingValueINR)}
                      </strong>
                    </p>
                    <p className="text-slate-700">
                      <strong>Partner Proof Note:</strong> {item.partnerNote}
                    </p>
                  </div>

                  <div className="flex items-center gap-2.5 shrink-0">
                    <div className="text-right">
                      <p className="text-[11px] text-slate-500">Commission</p>
                      <p className="font-mono text-lg font-bold text-emerald-700 tabular-nums inline-flex items-center gap-0.5">
                        <IndianRupee className="w-3.5 h-3.5" />
                        {item.earningAmountINR.toLocaleString('en-IN')}
                      </p>
                    </div>
                    <select
                      aria-label={`Update earning status for ${item.requestRef}`}
                      disabled={busy}
                      value={item.status}
                      onChange={(e) =>
                        void handleUpdate(
                          item,
                          e.target.value as PartnerEarningStatus,
                          `Updated ${item.requestRef} earning claim to ${e.target.value}.`
                        )
                      }
                      className="px-2.5 py-1.5 text-xs font-semibold bg-slate-50 border border-slate-300 rounded-lg"
                    >
                      {PARTNER_EARNING_STATUSES.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                    {mode === 'admin' && (
                      <button
                        type="button"
                        disabled={busy}
                        aria-label={`Delete earning claim ${item.requestRef}`}
                        onClick={() => void handleDelete(item)}
                        className="p-2 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-lg"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="border-t border-slate-100 pt-3 grid grid-cols-1 md:grid-cols-12 gap-2.5">
                  <input
                    type="text"
                    maxLength={80}
                    value={payoutDrafts[item.id] ?? item.payoutRef ?? ''}
                    onChange={(e) =>
                      setPayoutDrafts((prev) => ({ ...prev, [item.id]: e.target.value }))
                    }
                    placeholder="Payout Ref / UPI UTR"
                    className="md:col-span-4 px-3 py-2 text-xs font-mono text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                  />
                  <input
                    type="text"
                    maxLength={400}
                    value={noteDrafts[item.id] ?? item.adminNote ?? ''}
                    onChange={(e) =>
                      setNoteDrafts((prev) => ({ ...prev, [item.id]: e.target.value }))
                    }
                    placeholder="Admin / Staff verification note (visible to partner)..."
                    className="md:col-span-6 px-3 py-2 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void handleUpdate(
                        item,
                        item.status,
                        `Saved payout reference and note for ${item.requestRef}.`
                      )
                    }
                    className="md:col-span-2 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-lg"
                  >
                    <Save className="w-3.5 h-3.5" />
                    Save
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
