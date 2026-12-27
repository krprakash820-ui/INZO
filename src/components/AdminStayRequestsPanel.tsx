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
  Calendar,
  ExternalLink,
  Hand,
  Mail,
  MapPin,
  Phone,
  RefreshCw,
  Save,
  Search,
  Trash2,
  Users,
} from 'lucide-react';
import { clampText, db } from '../lib/firebase';
import { sanitizeMailtoHref, sanitizeTelHref } from '../lib/securityGuards';
import {
  STAY_REQUEST_PROPERTY_TYPES,
  STAY_REQUEST_STATUSES,
  buildSafeMapsUrl,
  formatStayRequestBudget,
  isOpenStayRequest,
} from '../lib/stayRequests';
import type {
  AdminStaffMember,
  StayRequest,
  StayRequestPropertyType,
  StayRequestStatus,
} from '../types/campus';

const STATUS_STYLE: Record<StayRequestStatus, string> = {
  New: 'bg-blue-50 text-blue-800 border-blue-200',
  Reviewing: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  Contacted: 'bg-amber-50 text-amber-800 border-amber-200',
  Matched: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  Closed: 'bg-slate-100 text-slate-700 border-slate-200',
  Cancelled: 'bg-red-50 text-red-700 border-red-200',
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

interface AdminStayRequestsPanelProps {
  mode: 'admin' | 'staff';
  staffDirectory?: AdminStaffMember[];
  currentStaff?: AdminStaffMember | null;
  onOpenCountChange?: (openCount: number) => void;
}

export function AdminStayRequestsPanel({
  mode,
  staffDirectory = [],
  currentStaff = null,
  onOpenCountChange,
}: AdminStayRequestsPanelProps) {
  const [requests, setRequests] = useState<StayRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'All' | StayRequestStatus>('All');
  const [typeFilter, setTypeFilter] = useState<'All' | StayRequestPropertyType>('All');
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const loadRequests = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const snap = await getDocs(query(collection(db, 'stay_requests'), limit(100)));
      const rows = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<StayRequest, 'id'>) }))
        .sort((a, b) => getMillis(b.createdAt) - getMillis(a.createdAt));
      setRequests(rows);
      setNoteDrafts((prev) => {
        const next: Record<string, string> = {};
        for (const r of rows) {
          next[r.id] = prev[r.id] ?? (r.staffNote || '');
        }
        return next;
      });
      onOpenCountChange?.(rows.filter((r) => isOpenStayRequest(r.status)).length);
    } catch (err) {
      console.error('Failed to load stay requests:', err);
      setErrorMsg('Unable to load room & hostel requests right now.');
    } finally {
      setLoading(false);
    }
  }, [onOpenCountChange]);

  useEffect(() => {
    void loadRequests();
  }, [loadRequests]);

  const filteredRequests = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return requests.filter((r) => {
      if (statusFilter !== 'All' && r.status !== statusFilter) return false;
      if (typeFilter !== 'All' && r.propertyType !== typeFilter) return false;
      if (!q) return true;
      return `${r.requestRef} ${r.requesterName} ${r.requesterPhone} ${r.requesterEmail} ${r.city} ${r.state} ${r.locality} ${r.propertyType} ${r.notes} ${r.assignedStaffName}`
        .toLowerCase()
        .includes(q);
    });
  }, [requests, searchQuery, statusFilter, typeFilter]);

  const handleUpdate = async (
    item: StayRequest,
    updates: {
      status?: StayRequestStatus;
      staffNote?: string;
      assignedStaffId?: string;
      assignedStaffName?: string;
      assignedStaffEmailLower?: string;
    },
    successText: string
  ) => {
    setBusyId(item.id);
    setNotice('');
    setErrorMsg('');
    const nextStatus = updates.status ?? item.status;
    const nextNote = clampText(
      updates.staffNote !== undefined ? updates.staffNote : noteDrafts[item.id] ?? item.staffNote ?? '',
      600
    );
    const nextStaffId =
      updates.assignedStaffId !== undefined ? updates.assignedStaffId : item.assignedStaffId || '';
    const nextStaffName =
      updates.assignedStaffName !== undefined
        ? updates.assignedStaffName
        : item.assignedStaffName || '';
    const nextStaffEmailLower =
      updates.assignedStaffEmailLower !== undefined
        ? updates.assignedStaffEmailLower
        : item.assignedStaffEmailLower || '';

    try {
      await updateDoc(doc(db, 'stay_requests', item.id), {
        status: nextStatus,
        staffNote: nextNote,
        assignedStaffId: clampText(nextStaffId, 128),
        assignedStaffName: clampText(nextStaffName, 80),
        assignedStaffEmailLower: clampText(nextStaffEmailLower.toLowerCase(), 160),
        updatedAt: serverTimestamp(),
      });

      const nextRows = requests.map((row) =>
        row.id === item.id
          ? {
              ...row,
              status: nextStatus,
              staffNote: nextNote,
              assignedStaffId: nextStaffId,
              assignedStaffName: nextStaffName,
              assignedStaffEmailLower: nextStaffEmailLower.toLowerCase(),
            }
          : row
      );
      setRequests(nextRows);
      onOpenCountChange?.(nextRows.filter((r) => isOpenStayRequest(r.status)).length);
      setNotice(successText);
    } catch (err) {
      console.error('Failed to update stay request:', err);
      setErrorMsg('Could not update request. Please confirm your access and try again.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (item: StayRequest) => {
    if (mode !== 'admin') return;
    setBusyId(item.id);
    setNotice('');
    setErrorMsg('');
    try {
      await deleteDoc(doc(db, 'stay_requests', item.id));
      const nextRows = requests.filter((row) => row.id !== item.id);
      setRequests(nextRows);
      onOpenCountChange?.(nextRows.filter((r) => isOpenStayRequest(r.status)).length);
      setNotice(`Removed request ${item.requestRef}.`);
    } catch (err) {
      console.error('Failed to delete stay request:', err);
      setErrorMsg('Could not delete request.');
    } finally {
      setBusyId(null);
    }
  };

  const openCount = requests.filter((r) => isOpenStayRequest(r.status)).length;
  const newCount = requests.filter((r) => r.status === 'New').length;
  const matchedCount = requests.filter((r) => r.status === 'Matched').length;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700">
            <MapPin className="w-3.5 h-3.5" />
            Shared Live Inbox · Admin &amp; Authorized Staff
          </div>
          <h2 className="font-display text-xl font-bold text-slate-900">
            Room &amp; Hostel Requirement Requests ({openCount} Open)
          </h2>
          <p className="text-xs text-slate-500">
            All user requests with full location, GPS pin, budget, facilities, and contact details are shared across Admin Panel and Staff Portal.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadRequests()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-xl shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh Requests
        </button>
      </div>

      {/* Summary KPIs */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Total Requests</p>
          <p className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums">
            {requests.length}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">New Unreviewed</p>
          <p className="mt-1 font-mono text-2xl font-bold text-blue-700 tabular-nums">
            {newCount}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Open Active</p>
          <p className="mt-1 font-mono text-2xl font-bold text-amber-700 tabular-nums">
            {openCount}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Matched</p>
          <p className="mt-1 font-mono text-2xl font-bold text-emerald-700 tabular-nums">
            {matchedCount}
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

      {/* Search & Filters */}
      <div className="bg-white border border-slate-200 rounded-2xl p-3.5 flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search ref, user, phone, city, locality, staff..."
            className="w-full pl-8 pr-3 py-2 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
          />
        </div>
        <select
          aria-label="Filter requests by status"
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
          aria-label="Filter requests by property type"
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
      </div>

      {/* Request Cards */}
      {loading ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center text-xs text-slate-500">
          Loading room &amp; hostel requests...
        </div>
      ) : filteredRequests.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center space-y-1">
          <p className="text-sm font-semibold text-slate-800">No requests found</p>
          <p className="text-xs text-slate-500">
            When users submit a room or hostel requirement with their location, all details will appear here for Admin and Staff.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {filteredRequests.map((item) => {
            const mapsUrl = buildSafeMapsUrl(item.locationLat, item.locationLng);
            const busy = busyId === item.id;
            const noteVal = noteDrafts[item.id] ?? item.staffNote ?? '';
            const createdDateLabel =
              item.createdAt && typeof item.createdAt !== 'number' && item.createdAt.toDate
                ? item.createdAt.toDate().toLocaleString('en-IN')
                : '';

            return (
              <article
                key={item.id}
                className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4 text-xs"
              >
                {/* Top Row */}
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-bold text-slate-900">{item.requestRef}</span>
                      <span
                        className={`px-2 py-0.5 border rounded-full font-semibold ${
                          STATUS_STYLE[item.status]
                        }`}
                      >
                        {item.status}
                      </span>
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
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="w-3.5 h-3.5 text-slate-400" />
                        Move-in: {item.moveInDate}
                      </span>
                      <span>
                        {item.roomPreference} · {item.genderPreference}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <select
                      aria-label={`Update status for ${item.requestRef}`}
                      disabled={busy}
                      value={item.status}
                      onChange={(e) =>
                        void handleUpdate(
                          item,
                          { status: e.target.value as StayRequestStatus },
                          `Updated ${item.requestRef} to ${e.target.value}.`
                        )
                      }
                      className="px-3 py-1.5 text-xs font-semibold text-slate-800 bg-slate-50 border border-slate-300 rounded-lg"
                    >
                      {STAY_REQUEST_STATUSES.map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </select>

                    {mode === 'admin' && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleDelete(item)}
                        aria-label={`Delete request ${item.requestRef}`}
                        className="p-2 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-lg transition-colors"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Location & Contact Details Grid */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 bg-slate-50 border border-slate-200/90 rounded-xl p-3.5">
                  <div className="space-y-1">
                    <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                      Requester Contact Details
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
                      Location Coordinates &amp; Timestamp
                    </p>
                    {mapsUrl ? (
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="font-mono text-slate-800">
                          {item.locationLat?.toFixed(5)}, {item.locationLng?.toFixed(5)}
                          {typeof item.locationAccuracyM === 'number' && item.locationAccuracyM > 0
                            ? ` (±${item.locationAccuracyM}m)`
                            : ''}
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
                      <p className="text-slate-600">Manual locality provided (no GPS pin shared)</p>
                    )}
                    {createdDateLabel && (
                      <p className="text-[11px] text-slate-500">Submitted: {createdDateLabel}</p>
                    )}
                  </div>
                </div>

                {/* Facilities & Notes */}
                {(item.facilities?.length > 0 || item.notes) && (
                  <div className="space-y-2">
                    {item.facilities?.length > 0 && (
                      <p className="text-slate-700">
                        <span className="font-semibold text-slate-900">Required Facilities:</span>{' '}
                        {item.facilities.join(' · ')}
                      </p>
                    )}
                    {item.notes && (
                      <p className="text-slate-700 leading-relaxed">
                        <span className="font-semibold text-slate-900">User Notes:</span>{' '}
                        {item.notes}
                      </p>
                    )}
                  </div>
                )}

                {/* Assignment + Shared Follow-up Note */}
                <div className="border-t border-slate-100 pt-3 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-slate-600">
                      <span>
                        Assigned Handler:{' '}
                        <strong className="text-slate-900">
                          {item.assignedStaffName || 'Unassigned'}
                        </strong>
                      </span>
                      {item.claimedPartnerName && (
                        <span className="text-emerald-800">
                          INZO Partner:{' '}
                          <strong className="text-emerald-950">{item.claimedPartnerName}</strong>
                        </span>
                      )}
                    </div>

                    {mode === 'admin' ? (
                      <select
                        aria-label={`Assign staff for ${item.requestRef}`}
                        disabled={busy}
                        value={item.assignedStaffId || ''}
                        onChange={(e) => {
                          const staffId = e.target.value;
                          const matched = staffDirectory.find((s) => s.id === staffId);
                          void handleUpdate(
                            item,
                            {
                              assignedStaffId: matched?.id || '',
                              assignedStaffName: matched?.name || '',
                              assignedStaffEmailLower: matched?.emailLower || matched?.email || '',
                            },
                            matched
                              ? `Assigned ${item.requestRef} to ${matched.name}.`
                              : `Unassigned ${item.requestRef}.`
                          );
                        }}
                        className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                      >
                        <option value="">Unassigned</option>
                        {staffDirectory.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name} ({s.city})
                          </option>
                        ))}
                      </select>
                    ) : (
                      currentStaff &&
                      item.assignedStaffId !== currentStaff.id && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void handleUpdate(
                              item,
                              {
                                assignedStaffId: currentStaff.id,
                                assignedStaffName: currentStaff.name,
                                assignedStaffEmailLower:
                                  currentStaff.emailLower || currentStaff.email || '',
                                status: item.status === 'New' ? 'Reviewing' : item.status,
                              },
                              `Claimed ${item.requestRef} into your queue.`
                            )
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-indigo-700 hover:bg-indigo-800 disabled:opacity-60 rounded-lg"
                        >
                          <Hand className="w-3.5 h-3.5" />
                          Claim Request
                        </button>
                      )
                    )}
                  </div>

                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      maxLength={600}
                      value={noteVal}
                      onChange={(e) =>
                        setNoteDrafts((prev) => ({
                          ...prev,
                          [item.id]: e.target.value,
                        }))
                      }
                      placeholder="Add update or matched hostel/room note (visible to Admin, Staff & requester)..."
                      className="flex-1 px-3 py-2 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                    />
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void handleUpdate(
                          item,
                          { staffNote: noteVal },
                          `Saved follow-up note for ${item.requestRef}.`
                        )
                      }
                      className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-lg shrink-0"
                    >
                      <Save className="w-3.5 h-3.5" />
                      Save Note
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
