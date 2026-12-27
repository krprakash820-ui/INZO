import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  CheckCircle2,
  CheckSquare,
  Clock,
  Hand,
  Loader2,
  Lock,
  LogOut,
  MapPin,
  RefreshCw,
  Save,
  Search,
  ShieldAlert,
  ShieldCheck,
  Square,
  UserCheck,
  Wallet,
} from 'lucide-react';
import { clampText, db } from '../lib/firebase';
import {
  filterTasksForStaff,
  getEffectiveAuthorizationStatus,
  normalizeStaffEmail,
  resolveStaffAccessState,
} from '../lib/staffAccess';
import { formatTerritoryLabel } from '../lib/staffLocation';
import type {
  AdminStaffMember,
  AdminTask,
  LoginRole,
  TaskPriority,
  TaskStatus,
} from '../types/campus';
import { AdminStayRequestsPanel } from './AdminStayRequestsPanel';
import { AdminPartnerEarningsPanel } from './AdminPartnerEarningsPanel';
import { PartnerActivationsPanel } from './PartnerActivationsPanel';

const TASK_STATUSES: TaskStatus[] = ['Pending', 'In Progress', 'Review', 'Completed'];
const TASK_PRIORITIES: TaskPriority[] = ['Low', 'Medium', 'High', 'Urgent'];

interface StaffPortalViewProps {
  user: User | null;
  activeRole?: LoginRole | null;
  onSignInStaff: () => void;
  onSignOut: () => void;
}

export function StaffPortalView({
  user,
  activeRole,
  onSignInStaff,
  onSignOut,
}: StaffPortalViewProps) {
  const [loading, setLoading] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [staffRecord, setStaffRecord] = useState<AdminStaffMember | null>(null);
  const [tasks, setTasks] = useState<AdminTask[]>([]);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const [taskQuery, setTaskQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | TaskStatus>('all');
  const [priorityFilter, setPriorityFilter] = useState<'all' | TaskPriority>('all');
  const [taskViewMode, setTaskViewMode] = useState<'mine' | 'unassigned' | 'all'>('mine');
  const [portalTab, setPortalTab] = useState<'tasks' | 'requests' | 'activations' | 'earnings'>('tasks');
  const [openRequestsCount, setOpenRequestsCount] = useState<number>(0);
  const [activePartnersCount, setActivePartnersCount] = useState<number>(0);
  const [pendingEarningsCount, setPendingEarningsCount] = useState<number>(0);
  const [selectedTaskIds, setSelectedTaskIds] = useState<string[]>([]);
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});

  const signedInEmail = normalizeStaffEmail(user?.email);
  const loadVersionRef = useRef(0);

  // Reset portal state whenever the signed-in account changes
  useEffect(() => {
    setTaskViewMode('mine');
    setSelectedTaskIds([]);
    setNoteDrafts({});
    setNotice('');
    setError('');
  }, [user?.uid, activeRole]);

  const loadStaffAndTasks = useCallback(async () => {
    const version = ++loadVersionRef.current;
    if (!user || activeRole !== 'staff' || !user.emailVerified || !signedInEmail) {
      setStaffRecord(null);
      setTasks([]);
      return;
    }

    setLoading(true);
    setError('');
    try {
      const staffSnap = await getDocs(
        query(
          collection(db, 'admin_staff'),
          where('emailLower', '==', signedInEmail),
          limit(5)
        )
      );

      if (staffSnap.empty) {
        setStaffRecord(null);
        setTasks([]);
        return;
      }

      const matchedDoc = staffSnap.docs[0];
      const member: AdminStaffMember = {
        id: matchedDoc.id,
        ...(matchedDoc.data() as Omit<AdminStaffMember, 'id'>),
      };

      const evaluation = resolveStaffAccessState({
        emailVerified: user.emailVerified,
        signedInEmail: user.email,
        staffMember: member,
      });

      // Bind staff member's Firebase UID once on first authorized login
      if (
        evaluation.canWork &&
        !member.authUid &&
        user.uid
      ) {
        try {
          await updateDoc(doc(db, 'admin_staff', member.id), {
            authUid: user.uid,
            updatedAt: serverTimestamp(),
          });
          member.authUid = user.uid;
        } catch (bindErr) {
          console.warn('Could not bind staff auth UID:', bindErr);
        }
      }

      setStaffRecord(member);

      if (!evaluation.canWork) {
        setTasks([]);
        setSelectedTaskIds([]);
        return;
      }

      // Sync live-verified UID pointer so authorized staff can view all tasks & claim unassigned work
      let canReadAllTasks = false;
      if (user.uid) {
        try {
          await setDoc(doc(db, 'authorized_staff_uids', user.uid), {
            staffId: member.id,
            updatedAt: serverTimestamp(),
          });
          canReadAllTasks = true;
        } catch (ptrErr) {
          console.warn('Could not sync authorized staff pointer:', ptrErr);
        }
      }

      let loadedTasks: AdminTask[] = [];
      if (canReadAllTasks) {
        try {
          const allTasksSnap = await getDocs(
            query(collection(db, 'admin_tasks'), limit(100))
          );
          loadedTasks = allTasksSnap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<AdminTask, 'id'>),
          }));
        } catch {
          canReadAllTasks = false;
        }
      }

      if (!canReadAllTasks) {
        const tasksSnap = await getDocs(
          query(
            collection(db, 'admin_tasks'),
            where('assignedStaffEmailLower', '==', signedInEmail),
            limit(100)
          )
        );
        loadedTasks = tasksSnap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<AdminTask, 'id'>),
        }));
      }

      if (loadVersionRef.current !== version) return;
      loadedTasks.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
      setTasks(loadedTasks);

      // Fetch open user room/hostel requests count for the shared tab badge
      try {
        const reqSnap = await getDocs(query(collection(db, 'stay_requests'), limit(100)));
        const openCount = reqSnap.docs.filter((d) => {
          const st = String(d.data()?.status || '');
          return st !== 'Closed' && st !== 'Cancelled';
        }).length;
        if (loadVersionRef.current === version) {
          setOpenRequestsCount(openCount);
        }
      } catch {
        // non-blocking badge count
      }

      try {
        const subsSnap = await getDocs(query(collection(db, 'owner_subscriptions'), limit(100)));
        const activeCount = subsSnap.docs.filter(
          (d) => String(d.data()?.status || '') === 'Active'
        ).length;
        if (loadVersionRef.current === version) {
          setActivePartnersCount(activeCount);
        }
      } catch {
        // non-blocking badge count
      }

      try {
        const earnSnap = await getDocs(query(collection(db, 'partner_earnings'), limit(100)));
        const pendingCount = earnSnap.docs.filter(
          (d) => String(d.data()?.status || '') === 'Pending Review'
        ).length;
        if (loadVersionRef.current === version) {
          setPendingEarningsCount(pendingCount);
        }
      } catch {
        // non-blocking badge count
      }

      const mine = filterTasksForStaff(loadedTasks, member.id, signedInEmail);
      if (mine.length === 0 && loadedTasks.length > 0) {
        setTaskViewMode((prev) => (prev === 'mine' ? 'all' : prev));
      }

      setNoteDrafts((prev) => {
        const next: Record<string, string> = {};
        for (const t of loadedTasks) {
          next[t.id] = prev[t.id] ?? (t.staffWorkNote || '');
        }
        return next;
      });
    } catch (err) {
      if (loadVersionRef.current !== version) return;
      console.error('Staff portal load failed:', err instanceof Error ? err.message : err);
      setError('Unable to load your staff access status right now. Please try again.');
    } finally {
      if (loadVersionRef.current === version) {
        setLoading(false);
      }
    }
  }, [user, activeRole, signedInEmail]);

  useEffect(() => {
    void loadStaffAndTasks();
  }, [loadStaffAndTasks]);

  const access = useMemo(
    () =>
      resolveStaffAccessState({
        emailVerified: Boolean(user?.emailVerified),
        signedInEmail: user?.email,
        staffMember: staffRecord,
      }),
    [user?.emailVerified, user?.email, staffRecord]
  );

  const isTaskAssignedToMe = useCallback(
    (task: AdminTask): boolean => {
      if (!staffRecord) return false;
      return (
        task.assignedStaffId === staffRecord.id ||
        (Boolean(signedInEmail) &&
          normalizeStaffEmail(task.assignedStaffEmailLower) === signedInEmail)
      );
    },
    [staffRecord, signedInEmail]
  );

  const myTasks = useMemo(
    () =>
      staffRecord ? filterTasksForStaff(tasks, staffRecord.id, signedInEmail) : [],
    [tasks, staffRecord, signedInEmail]
  );

  const unassignedTasks = useMemo(
    () => tasks.filter((t) => !t.assignedStaffId),
    [tasks]
  );

  const activeTaskList = useMemo(() => {
    if (taskViewMode === 'mine') return myTasks;
    if (taskViewMode === 'unassigned') return unassignedTasks;
    return tasks;
  }, [taskViewMode, myTasks, unassignedTasks, tasks]);

  const filteredTasks = useMemo(() => {
    const q = taskQuery.trim().toLowerCase();
    return activeTaskList.filter((t) => {
      if (statusFilter !== 'all' && t.status !== statusFilter) return false;
      if (priorityFilter !== 'all' && t.priority !== priorityFilter) return false;
      if (!q) return true;
      return `${t.title} ${t.description} ${t.category} ${t.city} ${t.assignedStaffName || ''} ${t.staffWorkNote || ''}`
        .toLowerCase()
        .includes(q);
    });
  }, [activeTaskList, taskQuery, statusFilter, priorityFilter]);

  const handleUpdateTask = async (
    task: AdminTask,
    nextStatus: TaskStatus,
    noteValue?: string
  ) => {
    if (!access.canWork || !isTaskAssignedToMe(task)) return;
    setBusyKey(`upd_${task.id}`);
    setError('');
    setNotice('');
    const staffWorkNote = clampText(
      noteValue !== undefined ? noteValue : noteDrafts[task.id] ?? task.staffWorkNote ?? '',
      500
    );
    try {
      await updateDoc(doc(db, 'admin_tasks', task.id), {
        status: nextStatus,
        staffWorkNote,
        updatedAt: serverTimestamp(),
      });
      setTasks((prev) =>
        prev.map((item) =>
          item.id === task.id
            ? { ...item, status: nextStatus, staffWorkNote }
            : item
        )
      );
      setNotice(`Updated "${task.title}" to ${nextStatus}.`);
    } catch (err) {
      console.error('Staff task update failed:', err instanceof Error ? err.message : err);
      setError('Could not update task. Confirm your Admin authorization is still active.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleClaimTask = async (task: AdminTask) => {
    if (!access.canWork || !staffRecord || task.assignedStaffId) return;
    setBusyKey(`claim_${task.id}`);
    setError('');
    setNotice('');
    const assignedStaffName = clampText(staffRecord.name, 80);
    const nextStatus: TaskStatus = task.status === 'Pending' ? 'In Progress' : task.status;
    const staffWorkNote = clampText(noteDrafts[task.id] ?? task.staffWorkNote ?? '', 500);
    try {
      await updateDoc(doc(db, 'admin_tasks', task.id), {
        assignedStaffId: staffRecord.id,
        assignedStaffName,
        assignedStaffEmailLower: signedInEmail,
        status: nextStatus,
        staffWorkNote,
        updatedAt: serverTimestamp(),
      });
      setTasks((prev) =>
        prev.map((item) =>
          item.id === task.id
            ? {
                ...item,
                assignedStaffId: staffRecord.id,
                assignedStaffName,
                assignedStaffEmailLower: signedInEmail,
                status: nextStatus,
                staffWorkNote,
              }
            : item
        )
      );
      setSelectedTaskIds((prev) => prev.filter((id) => id !== task.id));
      setNotice(`Claimed "${task.title}" — now assigned to you and In Progress.`);
    } catch (err) {
      console.error('Staff task claim failed:', err instanceof Error ? err.message : err);
      setError('Could not claim task. It may already have been assigned by Admin.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleBulkClaimTasks = async () => {
    if (!access.canWork || !staffRecord) return;
    const claimable = tasks.filter(
      (t) => selectedTaskIds.includes(t.id) && !t.assignedStaffId
    );
    if (claimable.length === 0) return;
    setBusyKey('bulk_claim');
    setError('');
    setNotice('');
    const assignedStaffName = clampText(staffRecord.name, 80);
    try {
      const batch = writeBatch(db);
      for (const task of claimable) {
        const nextStatus: TaskStatus = task.status === 'Pending' ? 'In Progress' : task.status;
        batch.update(doc(db, 'admin_tasks', task.id), {
          assignedStaffId: staffRecord.id,
          assignedStaffName,
          assignedStaffEmailLower: signedInEmail,
          status: nextStatus,
          staffWorkNote: clampText(task.staffWorkNote ?? '', 500),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      const claimedIds = new Set(claimable.map((t) => t.id));
      setTasks((prev) =>
        prev.map((item) =>
          claimedIds.has(item.id)
            ? {
                ...item,
                assignedStaffId: staffRecord.id,
                assignedStaffName,
                assignedStaffEmailLower: signedInEmail,
                status: item.status === 'Pending' ? 'In Progress' : item.status,
              }
            : item
        )
      );
      setSelectedTaskIds([]);
      setNotice(`Claimed ${claimable.length} unassigned task(s) into your queue.`);
    } catch (err) {
      console.error('Staff bulk claim failed:', err instanceof Error ? err.message : err);
      setError('Could not claim selected tasks. Refresh and try again.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleBulkStatusUpdate = async (nextStatus: TaskStatus) => {
    if (!access.canWork) return;
    const ownedIds = tasks
      .filter((t) => selectedTaskIds.includes(t.id) && isTaskAssignedToMe(t))
      .map((t) => t.id);
    if (ownedIds.length === 0) return;
    setBusyKey('bulk_status');
    setError('');
    setNotice('');
    try {
      const batch = writeBatch(db);
      for (const id of ownedIds) {
        batch.update(doc(db, 'admin_tasks', id), {
          status: nextStatus,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      setTasks((prev) =>
        prev.map((item) =>
          ownedIds.includes(item.id) ? { ...item, status: nextStatus } : item
        )
      );
      setSelectedTaskIds([]);
      setNotice(`Updated ${ownedIds.length} selected task(s) to ${nextStatus}.`);
    } catch (err) {
      console.error('Staff bulk status update failed:', err instanceof Error ? err.message : err);
      setError('Could not bulk-update selected tasks.');
    } finally {
      setBusyKey(null);
    }
  };

  // --- Gate 1: Not signed in via Staff Login ---
  if (!user || activeRole !== 'staff') {
    return (
      <div className="max-w-xl mx-auto py-10 px-4">
        <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-5 shadow-xs">
          <div className="w-12 h-12 rounded-2xl bg-indigo-50 text-indigo-700 mx-auto flex items-center justify-center">
            <UserCheck className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h1 className="font-display text-2xl font-bold text-slate-900">
              INZO Staff Work Portal
            </h1>
            <p className="text-sm text-slate-600 leading-relaxed">
              Sign in with the work email created by your Admin. Once Admin authorizes your account,
              all assigned multi-tasks will unlock here.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-left text-xs bg-slate-50 border border-slate-200 rounded-xl p-3.5">
            <div>
              <p className="font-semibold text-slate-900">1. Admin Adds Email</p>
              <p className="text-slate-500 mt-0.5">Staff account created with tasks &amp; scope.</p>
            </div>
            <div>
              <p className="font-semibold text-slate-900">2. Staff Email Login</p>
              <p className="text-slate-500 mt-0.5">Sign in using your verified Google email.</p>
            </div>
            <div>
              <p className="font-semibold text-slate-900">3. Admin Authorizes</p>
              <p className="text-slate-500 mt-0.5">Tasks unlock immediately after approval.</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onSignInStaff}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3 text-sm font-semibold text-white bg-indigo-700 hover:bg-indigo-800 rounded-xl transition-colors"
          >
            <UserCheck className="w-4 h-4" />
            Staff Login with Work Email
          </button>
        </div>
      </div>
    );
  }

  // --- Gate 2: Checking authorization ---
  if (loading && !staffRecord) {
    return (
      <div className="max-w-xl mx-auto py-16 text-center space-y-3">
        <Loader2 className="w-7 h-7 animate-spin text-indigo-700 mx-auto" />
        <p className="text-sm font-medium text-slate-600">
          Checking your Admin authorization status...
        </p>
      </div>
    );
  }

  // --- Gate 3: Unregistered / Pending Approval / Suspended / Inactive ---
  if (!access.canWork) {
    const authStatus = staffRecord ? getEffectiveAuthorizationStatus(staffRecord) : null;
    const isPending = access.state === 'pending_approval';
    const isBlocked = access.state === 'suspended' || access.state === 'inactive';

    return (
      <div className="max-w-xl mx-auto py-10 px-4">
        <div className="bg-white border border-slate-200 rounded-2xl p-8 space-y-5 shadow-xs">
          <div className="flex items-start gap-3.5">
            <div
              className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${
                isPending
                  ? 'bg-amber-50 text-amber-700'
                  : isBlocked
                  ? 'bg-red-50 text-red-700'
                  : 'bg-slate-100 text-slate-700'
              }`}
            >
              {isPending ? (
                <Clock className="w-5 h-5" />
              ) : isBlocked ? (
                <ShieldAlert className="w-5 h-5" />
              ) : (
                <Lock className="w-5 h-5" />
              )}
            </div>
            <div className="space-y-1">
              <h1 className="font-display text-xl font-bold text-slate-900">
                {isPending
                  ? 'Waiting for Admin Authorization'
                  : access.state === 'suspended'
                  ? 'Staff Access Suspended'
                  : access.state === 'inactive'
                  ? 'Account Currently Inactive'
                  : 'Staff Account Not Found'}
              </h1>
              <p className="text-xs font-mono text-slate-500">{user.email}</p>
            </div>
          </div>

          <p className="text-sm text-slate-700 leading-relaxed">{access.message}</p>

          {staffRecord && (
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <p className="text-slate-500">Staff Name</p>
                <p className="font-semibold text-slate-900">{staffRecord.name}</p>
              </div>
              <div>
                <p className="text-slate-500">Assigned Role</p>
                <p className="font-semibold text-slate-900">{staffRecord.role}</p>
              </div>
              <div>
                <p className="text-slate-500">Assigned Territory</p>
                <p className="font-semibold text-slate-900">
                  {formatTerritoryLabel(staffRecord.city, staffRecord.region)}
                </p>
              </div>
              <div>
                <p className="text-slate-500">Authorization Status</p>
                <p
                  className={`font-semibold ${
                    authStatus === 'Authorized'
                      ? 'text-emerald-700'
                      : authStatus === 'Suspended'
                      ? 'text-red-700'
                      : 'text-amber-700'
                  }`}
                >
                  {authStatus}
                </p>
              </div>
            </div>
          )}

          {error && (
            <p className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
              {error}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2.5 pt-2">
            <button
              type="button"
              disabled={loading}
              onClick={() => void loadStaffAndTasks()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-700 hover:bg-indigo-800 disabled:opacity-50 rounded-xl"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Check Approval Status
            </button>
            <button
              type="button"
              onClick={onSignOut}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  // --- Gate 4: Authorized Staff Workspace ---
  const visibleIds = filteredTasks.map((t) => t.id);
  const allVisibleSelected =
    visibleIds.length > 0 && visibleIds.every((id) => selectedTaskIds.includes(id));

  const toggleAll = () => {
    if (allVisibleSelected) {
      setSelectedTaskIds((prev) => prev.filter((id) => !visibleIds.includes(id)));
    } else {
      setSelectedTaskIds((prev) => Array.from(new Set([...prev, ...visibleIds])));
    }
  };

  const toggleOne = (id: string) => {
    setSelectedTaskIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const pendingCount = tasks.filter((t) => t.status === 'Pending').length;
  const inProgressCount = tasks.filter((t) => t.status === 'In Progress').length;
  const reviewCount = tasks.filter((t) => t.status === 'Review').length;
  const completedCount = tasks.filter((t) => t.status === 'Completed').length;

  return (
    <div className="space-y-6">
      {/* Staff Workspace Header */}
      <div className="bg-white border border-slate-200 rounded-2xl px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
            <ShieldCheck className="w-3.5 h-3.5" />
            Admin Authorized Staff Workspace
          </p>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            {staffRecord?.name} · {staffRecord?.role}
          </h1>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
            <span className="font-mono">{user.email}</span>
            <span className="text-slate-300">·</span>
            <span className="inline-flex items-center gap-1">
              <MapPin className="w-3.5 h-3.5 text-slate-400" />
              {formatTerritoryLabel(staffRecord?.city || '', staffRecord?.region || '')}
            </span>
            {staffRecord?.permissions && staffRecord.permissions.length > 0 && (
              <>
                <span className="text-slate-300">·</span>
                <span>
                  Scope:{' '}
                  {staffRecord.permissions.length >= 7
                    ? 'All Operational Scope'
                    : staffRecord.permissions.join(', ')}
                </span>
              </>
            )}
          </div>
        </div>

        <button
          type="button"
          disabled={loading}
          onClick={() => void loadStaffAndTasks()}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-xl shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          {loading ? 'Syncing...' : 'Refresh Tasks'}
        </button>
      </div>

      {notice && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 text-sm px-4 py-3 rounded-xl flex items-center justify-between gap-3">
          <span className="inline-flex items-center gap-2 font-medium">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
            {notice}
          </span>
          <button type="button" onClick={() => setNotice('')} className="text-xs font-semibold underline">
            Dismiss
          </button>
        </div>
      )}

      {error && (
        <div className="bg-red-50 border border-red-200 text-red-800 text-sm px-4 py-3 rounded-xl flex items-center justify-between gap-3">
          <span>{error}</span>
          <button type="button" onClick={() => setError('')} className="text-xs font-semibold underline">
            Dismiss
          </button>
        </div>
      )}

      {/* KPIs */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3.5">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">My Open Tasks</p>
          <p className="mt-1 font-mono text-2xl font-bold text-indigo-700 tabular-nums">
            {myTasks.filter((t) => t.status !== 'Completed').length}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Unassigned Queue</p>
          <p className="mt-1 font-mono text-2xl font-bold text-amber-700 tabular-nums">
            {unassignedTasks.length}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Pending</p>
          <p className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums">
            {pendingCount}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">In Progress / Review</p>
          <p className="mt-1 font-mono text-2xl font-bold text-blue-700 tabular-nums">
            {inProgressCount + reviewCount}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4 col-span-2 sm:col-span-1">
          <p className="text-xs text-slate-500">Completed</p>
          <p className="mt-1 font-mono text-2xl font-bold text-emerald-700 tabular-nums">
            {completedCount}
          </p>
        </div>
      </div>

      {/* Staff Portal Section Switcher: Tasks vs Room & Hostel Requests */}
      <div className="inline-flex flex-wrap items-center gap-1.5 bg-slate-100 border border-slate-200 rounded-xl p-1">
        <button
          type="button"
          onClick={() => setPortalTab('tasks')}
          className={`px-4 py-2 text-xs font-semibold rounded-lg transition-colors ${
            portalTab === 'tasks'
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Operational Tasks ({tasks.length})
        </button>
        <button
          type="button"
          onClick={() => setPortalTab('requests')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg transition-colors ${
            portalTab === 'requests'
              ? 'bg-white text-blue-700 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <MapPin className="w-3.5 h-3.5" />
          Room &amp; Hostel Requests
          {openRequestsCount > 0 && (
            <span className="font-mono text-[11px] font-bold text-blue-700 bg-blue-50 border border-blue-200 rounded-full px-1.5 py-0.25 tabular-nums">
              {openRequestsCount}
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => setPortalTab('activations')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg transition-colors ${
            portalTab === 'activations'
              ? 'bg-white text-indigo-700 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <UserCheck className="w-3.5 h-3.5" />
          Partner Activations
          {activePartnersCount > 0 && (
            <span className="font-mono text-[11px] font-bold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-full px-1.5 py-0.25 tabular-nums">
              {activePartnersCount}
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => setPortalTab('earnings')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg transition-colors ${
            portalTab === 'earnings'
              ? 'bg-white text-emerald-700 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Wallet className="w-3.5 h-3.5" />
          Partner Earnings
          {pendingEarningsCount > 0 && (
            <span className="font-mono text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-full px-1.5 py-0.25 tabular-nums">
              {pendingEarningsCount}
            </span>
          )}
        </button>
      </div>

      {portalTab === 'requests' ? (
        <AdminStayRequestsPanel
          mode="staff"
          currentStaff={staffRecord}
          onOpenCountChange={setOpenRequestsCount}
        />
      ) : portalTab === 'activations' ? (
        <PartnerActivationsPanel
          reviewerEmail={user?.email || ''}
          onActiveCountChange={setActivePartnersCount}
        />
      ) : portalTab === 'earnings' ? (
        <AdminPartnerEarningsPanel
          mode="staff"
          onPendingCountChange={setPendingEarningsCount}
        />
      ) : (
      /* Multi-Task Workspace */
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-bold text-slate-900">
              {taskViewMode === 'mine'
                ? `My Assigned Tasks (${filteredTasks.length})`
                : taskViewMode === 'unassigned'
                ? `Unassigned Work Queue (${filteredTasks.length})`
                : `All Operational Tasks (${filteredTasks.length})`}
            </h2>
            <p className="text-xs text-slate-500">
              {taskViewMode === 'mine'
                ? 'Update task progress, save work notes for Admin review, or bulk-update multiple assigned tasks.'
                : taskViewMode === 'unassigned'
                ? 'Claim unassigned tasks to move them into your active queue and start working.'
                : 'View all platform tasks. Update your assigned tasks directly or claim unassigned tasks to handle them.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg bg-slate-100 p-1 border border-slate-200 text-xs font-semibold">
              <button
                type="button"
                onClick={() => {
                  setTaskViewMode('mine');
                  setSelectedTaskIds([]);
                }}
                className={`px-3 py-1 rounded-md transition-colors ${
                  taskViewMode === 'mine'
                    ? 'bg-white text-indigo-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                My Tasks ({myTasks.length})
              </button>
              <button
                type="button"
                onClick={() => {
                  setTaskViewMode('unassigned');
                  setSelectedTaskIds([]);
                }}
                className={`px-3 py-1 rounded-md transition-colors ${
                  taskViewMode === 'unassigned'
                    ? 'bg-white text-amber-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Unassigned ({unassignedTasks.length})
              </button>
              <button
                type="button"
                onClick={() => {
                  setTaskViewMode('all');
                  setSelectedTaskIds([]);
                }}
                className={`px-3 py-1 rounded-md transition-colors ${
                  taskViewMode === 'all'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                All Tasks ({tasks.length})
              </button>
            </div>
            <button
              type="button"
              onClick={toggleAll}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
            >
              {allVisibleSelected ? (
                <CheckSquare className="w-3.5 h-3.5 text-indigo-700" />
              ) : (
                <Square className="w-3.5 h-3.5" />
              )}
              {allVisibleSelected ? 'Deselect All' : 'Select All'}
            </button>
          </div>
        </div>

        {/* Filters */}
        <div className="px-6 py-3 border-b border-slate-200 bg-slate-50/60 flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[180px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={taskQuery}
              onChange={(e) => setTaskQuery(e.target.value)}
              placeholder="Search tasks, city, category, assignee..."
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-700"
            />
          </div>
          <select
            aria-label="Filter tasks by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | TaskStatus)}
            className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
          >
            <option value="all">All Status</option>
            {TASK_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          <select
            aria-label="Filter tasks by priority"
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value as 'all' | TaskPriority)}
            className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
          >
            <option value="all">All Priority</option>
            {TASK_PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </div>

        {/* Bulk Update / Claim Bar */}
        {selectedTaskIds.length > 0 && (() => {
          const selectedOwnedCount = tasks.filter(
            (t) => selectedTaskIds.includes(t.id) && isTaskAssignedToMe(t)
          ).length;
          const selectedClaimableCount = tasks.filter(
            (t) => selectedTaskIds.includes(t.id) && !t.assignedStaffId
          ).length;
          return (
            <div className="px-6 py-3 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-3 text-xs">
              <span className="font-mono font-semibold tabular-nums">
                {selectedTaskIds.length} task(s) selected
              </span>
              <div className="flex flex-wrap items-center gap-2">
                {selectedClaimableCount > 0 && (
                  <button
                    type="button"
                    disabled={busyKey === 'bulk_claim'}
                    onClick={() => void handleBulkClaimTasks()}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 font-semibold bg-amber-600 hover:bg-amber-500 rounded-md"
                  >
                    <Hand className="w-3.5 h-3.5" />
                    Claim Selected ({selectedClaimableCount})
                  </button>
                )}
                {selectedOwnedCount > 0 && (
                  <>
                    <button
                      type="button"
                      disabled={busyKey === 'bulk_status'}
                      onClick={() => void handleBulkStatusUpdate('In Progress')}
                      className="px-2.5 py-1.5 font-semibold bg-blue-700 hover:bg-blue-600 rounded-md"
                    >
                      Start Work
                    </button>
                    <button
                      type="button"
                      disabled={busyKey === 'bulk_status'}
                      onClick={() => void handleBulkStatusUpdate('Review')}
                      className="px-2.5 py-1.5 font-semibold bg-indigo-600 hover:bg-indigo-500 rounded-md"
                    >
                      Send for Review
                    </button>
                    <button
                      type="button"
                      disabled={busyKey === 'bulk_status'}
                      onClick={() => void handleBulkStatusUpdate('Completed')}
                      className="px-2.5 py-1.5 font-semibold bg-emerald-700 hover:bg-emerald-600 rounded-md"
                    >
                      Mark Completed
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => setSelectedTaskIds([])}
                  className="px-2 py-1 text-slate-300 hover:text-white"
                >
                  Clear
                </button>
              </div>
            </div>
          );
        })()}

        {filteredTasks.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <p className="text-sm font-semibold text-slate-700">
              {taskViewMode === 'mine'
                ? 'No tasks assigned directly to you yet.'
                : taskViewMode === 'unassigned'
                ? 'No unassigned tasks waiting right now.'
                : 'No tasks match your filters.'}
            </p>
            <p className="text-xs text-slate-500">
              {taskViewMode === 'mine' && tasks.length > 0
                ? 'Switch to All Tasks or Unassigned to view and claim open operational work.'
                : `When Admin creates new multi-tasks or assigns work to ${user.email}, they will appear here.`}
            </p>
            {taskViewMode === 'mine' && tasks.length > 0 && (
              <button
                type="button"
                onClick={() => setTaskViewMode('all')}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-indigo-700 hover:bg-indigo-800 rounded-lg mt-1"
              >
                Show All Tasks ({tasks.length})
              </button>
            )}
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filteredTasks.map((task) => {
              const checked = selectedTaskIds.includes(task.id);
              const isMine = isTaskAssignedToMe(task);
              const isUnassigned = !task.assignedStaffId;
              const busy = busyKey === `upd_${task.id}` || busyKey === `claim_${task.id}`;
              const noteVal = noteDrafts[task.id] ?? task.staffWorkNote ?? '';
              return (
                <div
                  key={task.id}
                  className={`p-5 space-y-3 transition-colors ${
                    checked ? 'bg-indigo-50/40' : 'hover:bg-slate-50/60'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <button
                        type="button"
                        onClick={() => toggleOne(task.id)}
                        aria-label={`Select task ${task.title}`}
                        className="mt-0.5 text-slate-500 hover:text-slate-900 shrink-0"
                      >
                        {checked ? (
                          <CheckSquare className="w-4 h-4 text-indigo-700" />
                        ) : (
                          <Square className="w-4 h-4" />
                        )}
                      </button>
                      <div className="space-y-1">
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
                            {task.priority} Priority
                          </span>
                          <span className="text-slate-300">·</span>
                          <span className="text-slate-600">{task.category}</span>
                          <span className="text-slate-300">·</span>
                          <span className="text-slate-600">{task.city}</span>
                          <span className="text-slate-300">·</span>
                          <span className="font-mono text-slate-500 tabular-nums">
                            Due {task.dueDate}
                          </span>
                          <span className="text-slate-300">·</span>
                          <span
                            className={
                              isMine
                                ? 'text-indigo-700'
                                : isUnassigned
                                ? 'text-amber-700'
                                : 'text-slate-500'
                            }
                          >
                            {isMine
                              ? 'Assigned to You'
                              : isUnassigned
                              ? 'Unassigned'
                              : `Assigned to ${task.assignedStaffName}`}
                          </span>
                        </div>
                        <h3
                          className={`text-sm font-bold ${
                            task.status === 'Completed'
                              ? 'line-through text-slate-400'
                              : 'text-slate-900'
                          }`}
                        >
                          {task.title}
                        </h3>
                        {task.description && (
                          <p className="text-xs text-slate-600 leading-relaxed">
                            {task.description}
                          </p>
                        )}
                      </div>
                    </div>

                    {isMine ? (
                      <select
                        aria-label={`Update status for ${task.title}`}
                        value={task.status}
                        disabled={busy}
                        onChange={(e) =>
                          void handleUpdateTask(task, e.target.value as TaskStatus)
                        }
                        className={`px-3 py-1.5 text-xs font-semibold bg-white border border-slate-300 rounded-lg shrink-0 ${
                          task.status === 'Completed'
                            ? 'text-emerald-700'
                            : task.status === 'In Progress'
                            ? 'text-blue-700'
                            : task.status === 'Review'
                            ? 'text-amber-700'
                            : 'text-slate-700'
                        }`}
                      >
                        {TASK_STATUSES.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                    ) : isUnassigned ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleClaimTask(task)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 disabled:opacity-50 rounded-lg shrink-0"
                      >
                        <Hand className="w-3.5 h-3.5" />
                        {busy ? 'Claiming...' : 'Claim & Handle'}
                      </button>
                    ) : (
                      <span className="px-2.5 py-1 text-[11px] font-semibold text-slate-600 bg-slate-100 border border-slate-200 rounded-lg shrink-0">
                        {task.status}
                      </span>
                    )}
                  </div>

                  {/* Staff Work Update Note (editable for assigned tasks) */}
                  {isMine ? (
                    <div className="pl-7 flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        maxLength={500}
                        value={noteVal}
                        onChange={(e) =>
                          setNoteDrafts((prev) => ({
                            ...prev,
                            [task.id]: e.target.value,
                          }))
                        }
                        placeholder="Add your work update, inspection summary, or completion note for Admin..."
                        className="flex-1 px-3 py-1.5 text-xs text-slate-900 bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-700"
                      />
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleUpdateTask(task, task.status, noteVal)}
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-indigo-700 hover:bg-indigo-800 disabled:opacity-50 rounded-lg shrink-0"
                      >
                        <Save className="w-3.5 h-3.5" />
                        {busy ? 'Saving...' : 'Save Note'}
                      </button>
                    </div>
                  ) : task.staffWorkNote ? (
                    <p className="pl-7 text-[11px] text-slate-600">
                      <span className="font-semibold">Latest note:</span> {task.staffWorkNote}
                    </p>
                  ) : null}

                  {(task.adminReviewStatus || task.adminReviewNote) && (
                    <div
                      className={`ml-7 rounded-xl px-3.5 py-2.5 text-xs border ${
                        task.adminReviewStatus === 'Approved'
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                          : task.adminReviewStatus === 'Changes Requested'
                          ? 'bg-amber-50 border-amber-200 text-amber-950'
                          : 'bg-slate-50 border-slate-200 text-slate-800'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-0.5">
                        <span className="font-semibold">
                          Admin Review:{' '}
                          {task.adminReviewStatus === 'Approved'
                            ? 'Approved'
                            : task.adminReviewStatus === 'Changes Requested'
                            ? 'Changes Requested'
                            : 'Pending Review'}
                        </span>
                        {task.reviewedAtIso && (
                          <span className="font-mono text-[10px] opacity-80 tabular-nums">
                            {task.reviewedAtIso.slice(0, 16).replace('T', ' ')}
                          </span>
                        )}
                      </div>
                      {task.adminReviewNote && (
                        <p className="leading-relaxed whitespace-pre-wrap">{task.adminReviewNote}</p>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
      )}
    </div>
  );
}
