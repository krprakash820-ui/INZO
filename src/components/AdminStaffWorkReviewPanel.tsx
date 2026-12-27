import { useCallback, useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  updateDoc,
} from 'firebase/firestore';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Loader2,
  MapPin,
  MessageSquare,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
  UserCheck,
  Users,
} from 'lucide-react';
import { formatINR } from '../data/hostels';
import {
  OperationType,
  clampText,
  db,
  handleFirestoreError,
} from '../lib/firebase';
import { getEffectiveAuthorizationStatus } from '../lib/staffAccess';
import { formatTerritoryLabel } from '../lib/staffLocation';
import {
  buildStaffWorkSummaries,
  filterTasksForAdminReview,
  isTaskAwaitingAdminReview,
  isTaskOverdue,
  kycReviewBelongsToStaff,
  stayRequestBelongsToStaff,
  type ReviewQueueFilter,
} from '../lib/staffWorkReview';
import type {
  AdminStaffMember,
  AdminTask,
  PartnerApplication,
  StayRequest,
  TaskAdminReviewStatus,
  TaskStatus,
} from '../types/campus';

interface AdminStaffWorkReviewPanelProps {
  user: User;
  staff: AdminStaffMember[];
  tasks: AdminTask[];
  initialStaffId?: string;
  onRefresh: () => Promise<void>;
  onNotice: (message: string) => void;
  onError: (message: string) => void;
}

type WorkDetailTab = 'tasks' | 'requests' | 'kyc';

const REVIEW_FILTERS: { id: ReviewQueueFilter; label: string }[] = [
  { id: 'all', label: 'All Tasks' },
  { id: 'awaiting_review', label: 'Awaiting Review' },
  { id: 'changes_requested', label: 'Changes Requested' },
  { id: 'overdue', label: 'Overdue' },
  { id: 'approved', label: 'Approved' },
  { id: 'open', label: 'All Open' },
];

export function AdminStaffWorkReviewPanel({
  user,
  staff,
  tasks,
  initialStaffId,
  onRefresh,
  onNotice,
  onError,
}: AdminStaffWorkReviewPanelProps) {
  const [selectedStaffId, setSelectedStaffId] = useState<string>(initialStaffId || 'all');
  const [workTab, setWorkTab] = useState<WorkDetailTab>('tasks');
  const [reviewFilter, setReviewFilter] = useState<ReviewQueueFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [staffSearch, setStaffSearch] = useState('');
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);

  const [stayRequests, setStayRequests] = useState<StayRequest[]>([]);
  const [partnerApps, setPartnerApps] = useState<PartnerApplication[]>([]);
  const [loadingRelated, setLoadingRelated] = useState(false);

  useEffect(() => {
    if (initialStaffId) {
      setSelectedStaffId(initialStaffId);
      setWorkTab('tasks');
    }
  }, [initialStaffId]);

  const loadRelatedWork = useCallback(async () => {
    setLoadingRelated(true);
    try {
      const [reqSnap, kycSnap] = await Promise.all([
        getDocs(query(collection(db, 'stay_requests'), limit(100))),
        getDocs(query(collection(db, 'partner_applications'), limit(100))),
      ]);
      setStayRequests(
        reqSnap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<StayRequest, 'id'>),
        }))
      );
      setPartnerApps(
        kycSnap.docs.map((d) => ({
          uid: d.id,
          ...(d.data() as Omit<PartnerApplication, 'uid'>),
        }))
      );
    } catch (err) {
      console.error('Failed to load related staff work:', err);
      onError('Could not load related room requests or partner KYC reviews right now.');
    } finally {
      setLoadingRelated(false);
    }
  }, [onError]);

  useEffect(() => {
    void loadRelatedWork();
  }, [loadRelatedWork]);

  useEffect(() => {
    setNoteDrafts((prev) => {
      const next: Record<string, string> = {};
      for (const t of tasks) {
        next[t.id] = prev[t.id] ?? (t.adminReviewNote || '');
      }
      return next;
    });
  }, [tasks]);

  const summaries = useMemo(
    () =>
      buildStaffWorkSummaries({
        staff,
        tasks,
        stayRequests,
        partnerApplications: partnerApps,
      }),
    [staff, tasks, stayRequests, partnerApps]
  );

  const filteredSummaries = useMemo(() => {
    const q = staffSearch.trim().toLowerCase();
    if (!q) return summaries;
    return summaries.filter((item) =>
      `${item.staff.name} ${item.staff.email} ${item.staff.role} ${item.staff.city}`
        .toLowerCase()
        .includes(q)
    );
  }, [summaries, staffSearch]);

  const selectedStaff = useMemo(
    () =>
      selectedStaffId === 'all'
        ? null
        : staff.find((s) => s.id === selectedStaffId) ?? null,
    [selectedStaffId, staff]
  );

  const selectedSummary = useMemo(
    () =>
      selectedStaff
        ? summaries.find((s) => s.staff.id === selectedStaff.id) ?? null
        : null,
    [selectedStaff, summaries]
  );

  const reviewTasks = useMemo(
    () =>
      filterTasksForAdminReview({
        tasks,
        staffMember: selectedStaff,
        filter: reviewFilter,
        query: searchQuery,
      }),
    [tasks, selectedStaff, reviewFilter, searchQuery]
  );

  const memberRequests = useMemo(() => {
    const list = selectedStaff
      ? stayRequests.filter((r) => stayRequestBelongsToStaff(r, selectedStaff))
      : stayRequests.filter((r) => Boolean(r.assignedStaffId || r.assignedStaffEmailLower));
    const q = searchQuery.trim().toLowerCase();
    if (!q) return list;
    return list.filter((r) =>
      `${r.requestRef} ${r.requesterName} ${r.city} ${r.locality} ${r.assignedStaffName} ${r.staffNote || ''}`
        .toLowerCase()
        .includes(q)
    );
  }, [stayRequests, selectedStaff, searchQuery]);

  const memberKycReviews = useMemo(() => {
    const list = selectedStaff
      ? partnerApps.filter((a) => kycReviewBelongsToStaff(a, selectedStaff))
      : partnerApps.filter(
          (a) =>
            a.verificationStatus !== 'Pending Verification' &&
            Boolean(a.reviewedByEmail)
        );
    const q = searchQuery.trim().toLowerCase();
    if (!q) return list;
    return list.filter((a) =>
      `${a.businessName} ${a.fullName} ${a.city} ${a.state} ${a.reviewedByEmail} ${a.reviewNote || ''}`
        .toLowerCase()
        .includes(q)
    );
  }, [partnerApps, selectedStaff, searchQuery]);

  const totals = useMemo(() => {
    return {
      awaitingReview: tasks.filter((t) => isTaskAwaitingAdminReview(t)).length,
      approved: tasks.filter((t) => t.adminReviewStatus === 'Approved').length,
      changesRequested: tasks.filter((t) => t.adminReviewStatus === 'Changes Requested').length,
      overdue: tasks.filter((t) => isTaskOverdue(t)).length,
      requestsHandled: stayRequests.filter((r) =>
        Boolean(r.assignedStaffId || r.assignedStaffEmailLower)
      ).length,
    };
  }, [tasks, stayRequests]);

  const handleReviewTask = async (
    task: AdminTask,
    action: 'approve' | 'request_changes' | 'save_note'
  ) => {
    const note = clampText(noteDrafts[task.id] ?? task.adminReviewNote ?? '', 500);
    if (action === 'request_changes' && note.length < 3) {
      onError('Please write a short feedback note explaining what changes the staff member should make.');
      return;
    }

    const nextReviewStatus: TaskAdminReviewStatus =
      action === 'approve'
        ? 'Approved'
        : action === 'request_changes'
        ? 'Changes Requested'
        : task.adminReviewStatus || (task.status === 'Completed' ? 'Approved' : 'Pending Review');

    const nextTaskStatus: TaskStatus =
      action === 'approve'
        ? 'Completed'
        : action === 'request_changes'
        ? 'In Progress'
        : task.status;

    const path = `admin_tasks/${task.id}`;
    setBusyTaskId(task.id);
    onError('');
    try {
      await updateDoc(doc(db, 'admin_tasks', task.id), {
        status: nextTaskStatus,
        adminReviewStatus: nextReviewStatus,
        adminReviewNote: note,
        reviewedByEmail: clampText((user.email || '').toLowerCase(), 160),
        reviewedAtIso: new Date().toISOString(),
        updatedAt: serverTimestamp(),
      });
      onNotice(
        action === 'approve'
          ? `Approved & completed "${task.title}".`
          : action === 'request_changes'
          ? `Sent "${task.title}" back to ${task.assignedStaffName || 'staff'} with feedback.`
          : `Saved Admin review note on "${task.title}".`
      );
      await onRefresh();
    } catch (error) {
      try {
        handleFirestoreError(error, OperationType.UPDATE, path);
      } catch (wrapped) {
        onError(
          wrapped instanceof Error
            ? wrapped.message
            : 'Unable to save review right now. Please try again.'
        );
      }
    } finally {
      setBusyTaskId(null);
    }
  };

  const handleRefreshAll = async () => {
    await Promise.all([onRefresh(), loadRelatedWork()]);
  };

  return (
    <div className="space-y-5">
      {/* Top KPI Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3.5">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Staff Members</p>
          <p className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums">
            {staff.length}
          </p>
        </div>
        <div className="bg-white border border-amber-200 rounded-xl p-4">
          <p className="text-xs text-amber-700 font-medium">Awaiting Review</p>
          <p className="mt-1 font-mono text-2xl font-bold text-amber-700 tabular-nums">
            {totals.awaitingReview}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Changes Requested</p>
          <p className="mt-1 font-mono text-2xl font-bold text-indigo-700 tabular-nums">
            {totals.changesRequested}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Overdue Tasks</p>
          <p className="mt-1 font-mono text-2xl font-bold text-red-700 tabular-nums">
            {totals.overdue}
          </p>
        </div>
        <div className="bg-white border border-emerald-200 rounded-xl p-4 col-span-2 sm:col-span-1">
          <p className="text-xs text-emerald-700 font-medium">Approved Tasks</p>
          <p className="mt-1 font-mono text-2xl font-bold text-emerald-700 tabular-nums">
            {totals.approved}
          </p>
        </div>
      </div>

      {/* Header + Refresh */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-bold text-slate-900">
              Admin Staff Work Review
            </h2>
            <p className="text-xs text-slate-500">
              Select any staff member to review all assigned tasks, work notes, room requests, and
              partner KYC reviews — then approve work or request changes with feedback.
            </p>
          </div>
          <button
            type="button"
            disabled={loadingRelated}
            onClick={() => void handleRefreshAll()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingRelated ? 'animate-spin' : ''}`} />
            {loadingRelated ? 'Syncing...' : 'Refresh All Work'}
          </button>
        </div>

        {/* Staff Scorecard Selector Grid */}
        <div className="p-5 bg-slate-50/70 border-b border-slate-200 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="relative w-full sm:w-72">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={staffSearch}
                onChange={(e) => setStaffSearch(e.target.value)}
                placeholder="Filter staff by name, email, city..."
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
            </div>
            <button
              type="button"
              onClick={() => setSelectedStaffId('all')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${
                selectedStaffId === 'all'
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              All Staff ({tasks.length} tasks · {totals.requestsHandled} requests)
            </button>
          </div>

          {filteredSummaries.length === 0 ? (
            <p className="text-xs text-slate-500 py-4 text-center">
              {staff.length === 0
                ? 'No staff members in your directory yet. Add a staff member first to review their work.'
                : 'No staff members match your search.'}
            </p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
              {filteredSummaries.map((item) => {
                const active = selectedStaffId === item.staff.id;
                const authSt = getEffectiveAuthorizationStatus(item.staff);
                return (
                  <button
                    key={item.staff.id}
                    type="button"
                    onClick={() => setSelectedStaffId(item.staff.id)}
                    className={`text-left rounded-xl p-4 border transition-all space-y-2.5 ${
                      active
                        ? 'bg-white border-blue-700 ring-2 ring-blue-700/15 shadow-xs'
                        : 'bg-white border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-slate-900 truncate">
                          {item.staff.name}
                        </p>
                        <p className="text-[11px] text-slate-500 truncate">
                          {item.staff.role} · {formatTerritoryLabel(item.staff.city, item.staff.region)}
                        </p>
                      </div>
                      <span
                        className={`text-[10px] font-semibold shrink-0 px-2 py-0.5 rounded border ${
                          authSt === 'Authorized' && item.staff.status === 'Active'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : authSt === 'Suspended'
                            ? 'bg-red-50 text-red-700 border-red-200'
                            : 'bg-amber-50 text-amber-800 border-amber-200'
                        }`}
                      >
                        {authSt === 'Authorized' ? item.staff.status : authSt}
                      </span>
                    </div>

                    {/* Completion Bar */}
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-slate-500">Task completion</span>
                        <span className="font-mono font-semibold text-slate-900 tabular-nums">
                          {item.completedTasks}/{item.totalTasks} ({item.completionRate}%)
                        </span>
                      </div>
                      <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-emerald-600 rounded-full transition-all"
                          style={{ width: `${item.completionRate}%` }}
                        />
                      </div>
                    </div>

                    {/* Compact Stats Row */}
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono tabular-nums pt-0.5">
                      <span className={item.awaitingReviewTasks > 0 ? 'text-amber-700 font-bold' : 'text-slate-500'}>
                        {item.awaitingReviewTasks} review
                      </span>
                      <span className={item.overdueTasks > 0 ? 'text-red-700 font-bold' : 'text-slate-500'}>
                        {item.overdueTasks} overdue
                      </span>
                      <span className="text-slate-500">{item.totalRequests} req</span>
                      <span className="text-slate-500">{item.totalKycReviews} KYC</span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Selected Staff Header Banner */}
        {selectedStaff && selectedSummary && (
          <div className="px-6 py-4 bg-blue-50/50 border-b border-blue-100 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-blue-700">
                Reviewing All Work For
              </p>
              <h3 className="text-base font-bold text-slate-900">
                {selectedStaff.name} · {selectedStaff.role}
              </h3>
              <p className="text-xs font-mono text-slate-600">
                {selectedStaff.email} · {selectedStaff.phone}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-4 text-xs font-mono tabular-nums">
              <div>
                <p className="font-sans text-[11px] text-slate-500">Tasks Done</p>
                <p className="font-bold text-emerald-700">
                  {selectedSummary.completedTasks} / {selectedSummary.totalTasks}
                </p>
              </div>
              <div>
                <p className="font-sans text-[11px] text-slate-500">Room Requests</p>
                <p className="font-bold text-slate-900">
                  {selectedSummary.resolvedRequests} closed / {selectedSummary.totalRequests} total
                </p>
              </div>
              <div>
                <p className="font-sans text-[11px] text-slate-500">Partner KYC</p>
                <p className="font-bold text-indigo-700">
                  {selectedSummary.approvedKyc} ok · {selectedSummary.rejectedKyc} rej
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Work Category Tabs + Filter Bar */}
        <div className="px-6 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 border border-slate-200 rounded-lg text-xs font-semibold">
            <button
              type="button"
              onClick={() => setWorkTab('tasks')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md transition-colors ${
                workTab === 'tasks'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ClipboardCheck className="w-3.5 h-3.5" />
              Tasks &amp; Notes ({reviewTasks.length})
            </button>
            <button
              type="button"
              onClick={() => setWorkTab('requests')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md transition-colors ${
                workTab === 'requests'
                  ? 'bg-white text-blue-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <MapPin className="w-3.5 h-3.5" />
              Room Requests ({memberRequests.length})
            </button>
            <button
              type="button"
              onClick={() => setWorkTab('kyc')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md transition-colors ${
                workTab === 'kyc'
                  ? 'bg-white text-indigo-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <UserCheck className="w-3.5 h-3.5" />
              KYC Reviews ({memberKycReviews.length})
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {workTab === 'tasks' && (
              <select
                aria-label="Filter review queue"
                value={reviewFilter}
                onChange={(e) => setReviewFilter(e.target.value as ReviewQueueFilter)}
                className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
              >
                {REVIEW_FILTERS.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.label}
                  </option>
                ))}
              </select>
            )}
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search title, note, city..."
                className="pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700 w-48 sm:w-56"
              />
            </div>
          </div>
        </div>

        {/* TAB 1: Tasks & Admin Review Actions */}
        {workTab === 'tasks' && (
          <>
            {reviewTasks.length === 0 ? (
              <div className="p-10 text-center space-y-1.5">
                <p className="text-sm font-semibold text-slate-700">
                  No tasks match this review filter.
                </p>
                <p className="text-xs text-slate-500">
                  {selectedStaff
                    ? `${selectedStaff.name} has no tasks under this filter right now.`
                    : 'Switch filter to All Tasks or assign tasks to staff from Tasks & Bulk Ops.'}
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {reviewTasks.map((task) => {
                  const overdue = isTaskOverdue(task);
                  const awaiting = isTaskAwaitingAdminReview(task);
                  const busy = busyTaskId === task.id;
                  const draftNote = noteDrafts[task.id] ?? task.adminReviewNote ?? '';
                  const revStatus = task.adminReviewStatus;

                  return (
                    <div key={task.id} className="p-5 space-y-3 hover:bg-slate-50/40">
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
                            <span
                              className={
                                task.priority === 'Urgent'
                                  ? 'text-red-700'
                                  : task.priority === 'High'
                                  ? 'text-amber-700'
                                  : 'text-slate-600'
                              }
                            >
                              {task.priority}
                            </span>
                            <span className="text-slate-300">·</span>
                            <span className="text-slate-600">{task.category}</span>
                            <span className="text-slate-300">·</span>
                            <span className="text-slate-600">{task.city}</span>
                            <span className="text-slate-300">·</span>
                            <span className="font-mono text-slate-600 tabular-nums">
                              Due {task.dueDate}
                            </span>
                            {overdue && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-red-50 text-red-700 border border-red-200">
                                <AlertTriangle className="w-3 h-3" />
                                Overdue
                              </span>
                            )}
                          </div>

                          <h4 className="text-sm font-bold text-slate-900">{task.title}</h4>

                          {task.description && (
                            <p className="text-xs text-slate-600 leading-relaxed">
                              {task.description}
                            </p>
                          )}

                          <p className="text-[11px] text-slate-500">
                            Assigned to:{' '}
                            <span className="font-semibold text-slate-800">
                              {task.assignedStaffName || 'Unassigned'}
                            </span>
                            {task.assignedStaffEmailLower
                              ? ` (${task.assignedStaffEmailLower})`
                              : ''}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          <span
                            className={`px-2.5 py-1 text-[11px] font-semibold rounded-md border ${
                              task.status === 'Completed'
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : task.status === 'Review'
                                ? 'bg-amber-50 text-amber-800 border-amber-200'
                                : task.status === 'In Progress'
                                ? 'bg-blue-50 text-blue-700 border-blue-200'
                                : 'bg-slate-100 text-slate-700 border-slate-200'
                            }`}
                          >
                            {task.status}
                          </span>
                          {revStatus === 'Approved' ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md bg-emerald-700 text-white">
                              <ShieldCheck className="w-3 h-3" />
                              Approved
                            </span>
                          ) : revStatus === 'Changes Requested' ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md bg-indigo-50 text-indigo-800 border border-indigo-200">
                              <RotateCcw className="w-3 h-3" />
                              Changes Requested
                            </span>
                          ) : awaiting ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md bg-amber-100 text-amber-900 border border-amber-300">
                              <Clock className="w-3 h-3" />
                              Needs Review
                            </span>
                          ) : null}
                        </div>
                      </div>

                      {/* Staff Submitted Work Note (Full Text) */}
                      <div className="bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs">
                        <p className="inline-flex items-center gap-1.5 font-semibold text-slate-700 mb-1">
                          <MessageSquare className="w-3.5 h-3.5 text-indigo-600" />
                          Staff Work Update Note
                        </p>
                        {task.staffWorkNote ? (
                          <p className="text-slate-800 whitespace-pre-wrap leading-relaxed">
                            {task.staffWorkNote}
                          </p>
                        ) : (
                          <p className="text-slate-400 italic">
                            No work update note submitted by staff yet.
                          </p>
                        )}
                      </div>

                      {/* Admin Review Feedback Form */}
                      <div className="space-y-2">
                        <div className="flex flex-col sm:flex-row gap-2">
                          <input
                            type="text"
                            maxLength={500}
                            value={draftNote}
                            onChange={(e) =>
                              setNoteDrafts((prev) => ({
                                ...prev,
                                [task.id]: e.target.value,
                              }))
                            }
                            placeholder="Write Admin review feedback for this staff member (required to request changes)..."
                            className="flex-1 px-3 py-2 text-xs text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                          />
                          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleReviewTask(task, 'approve')}
                              className="inline-flex items-center gap-1 px-3 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-lg whitespace-nowrap"
                            >
                              {busy ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <CheckCircle2 className="w-3.5 h-3.5" />
                              )}
                              Approve Work
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleReviewTask(task, 'request_changes')}
                              className="inline-flex items-center gap-1 px-3 py-2 text-xs font-semibold text-amber-900 bg-amber-100 hover:bg-amber-200 border border-amber-300 disabled:opacity-50 rounded-lg whitespace-nowrap"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              Request Changes
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleReviewTask(task, 'save_note')}
                              className="inline-flex items-center gap-1 px-3 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 disabled:opacity-50 rounded-lg whitespace-nowrap"
                            >
                              <Save className="w-3.5 h-3.5" />
                              Save Note
                            </button>
                          </div>
                        </div>

                        {task.reviewedAtIso && (
                          <p className="text-[11px] text-slate-500">
                            Last reviewed by{' '}
                            <span className="font-mono">{task.reviewedByEmail || 'Admin'}</span> on{' '}
                            <span className="font-mono tabular-nums">
                              {task.reviewedAtIso.slice(0, 16).replace('T', ' ')}
                            </span>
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

        {/* TAB 2: Assigned Room & Hostel Requests */}
        {workTab === 'requests' && (
          <>
            {loadingRelated ? (
              <div className="p-10 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin" />
                Loading room &amp; hostel requests...
              </div>
            ) : memberRequests.length === 0 ? (
              <div className="p-10 text-center space-y-1.5">
                <p className="text-sm font-semibold text-slate-700">
                  No assigned room or hostel requests found.
                </p>
                <p className="text-xs text-slate-500">
                  When staff claim or get assigned student room requests, their status and notes
                  appear here.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {memberRequests.map((req) => (
                  <div key={req.id} className="p-5 space-y-2 hover:bg-slate-50/40">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-0.5 min-w-0">
                        <p className="font-mono text-[11px] font-bold text-blue-700">
                          {req.requestRef} · {req.propertyType} ({req.stayDuration})
                        </p>
                        <h4 className="text-sm font-bold text-slate-900">
                          {req.requesterName} — {req.locality ? `${req.locality}, ` : ''}
                          {req.city}, {req.state}
                        </h4>
                        <p className="text-xs text-slate-600">
                          Budget: <span className="font-mono font-semibold">{formatINR(req.budgetMaxINR)}</span> ·{' '}
                          Move-in: <span className="font-mono">{req.moveInDate}</span> · Handled by:{' '}
                          <span className="font-semibold text-slate-900">
                            {req.assignedStaffName || req.assignedStaffEmailLower || 'Unassigned'}
                          </span>
                        </p>
                      </div>
                      <span
                        className={`px-2.5 py-1 text-[11px] font-semibold rounded-md border shrink-0 ${
                          req.status === 'Closed'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : req.status === 'Cancelled'
                            ? 'bg-slate-100 text-slate-600 border-slate-200'
                            : 'bg-blue-50 text-blue-700 border-blue-200'
                        }`}
                      >
                        {req.status}
                      </span>
                    </div>
                    <div className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs text-slate-700">
                      <span className="font-semibold text-slate-900">Staff note:</span>{' '}
                      {req.staffNote || <span className="italic text-slate-400">No note saved yet.</span>}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        )}

        {/* TAB 3: Partner KYC Verification Decisions */}
        {workTab === 'kyc' && (
          <>
            {loadingRelated ? (
              <div className="p-10 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin" />
                Loading partner KYC reviews...
              </div>
            ) : memberKycReviews.length === 0 ? (
              <div className="p-10 text-center space-y-1.5">
                <p className="text-sm font-semibold text-slate-700">
                  No partner KYC verification decisions recorded yet.
                </p>
                <p className="text-xs text-slate-500">
                  Approved or rejected partner applications reviewed by staff appear here with their
                  decision note.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {memberKycReviews.map((app) => (
                  <div key={app.uid} className="p-5 space-y-2 hover:bg-slate-50/40">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-0.5">
                        <h4 className="text-sm font-bold text-slate-900">
                          {app.businessName} ({app.fullName})
                        </h4>
                        <p className="text-xs text-slate-600">
                          {app.city}, {app.state} · Reviewed by{' '}
                          <span className="font-mono text-slate-800">{app.reviewedByEmail}</span>
                          {app.reviewedAtIso ? (
                            <span className="font-mono text-slate-500">
                              {' '}
                              · {app.reviewedAtIso.slice(0, 16).replace('T', ' ')}
                            </span>
                          ) : null}
                        </p>
                      </div>
                      <span
                        className={`px-2.5 py-1 text-[11px] font-semibold rounded-md border shrink-0 ${
                          app.verificationStatus === 'Approved'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-red-50 text-red-700 border-red-200'
                        }`}
                      >
                        {app.verificationStatus}
                      </span>
                    </div>
                    <div className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs text-slate-700">
                      <span className="font-semibold text-slate-900">Review note:</span>{' '}
                      {app.reviewNote || <span className="italic text-slate-400">No review note entered.</span>}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
