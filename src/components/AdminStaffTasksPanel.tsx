import { useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  Check,
  CheckSquare,
  Pencil,
  Plus,
  Search,
  ShieldAlert,
  ShieldCheck,
  Square,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { INDIA_REGIONS } from '../data/hostels';
import {
  OperationType,
  clampText,
  db,
  handleFirestoreError,
  sanitizeId,
} from '../lib/firebase';
import {
  findStaffDuplicateByEmail,
  getEffectiveAuthorizationStatus,
  isValidStaffEmail,
  normalizeStaffEmail,
} from '../lib/staffAccess';
import {
  ALL_DISTRICTS_OPTION,
  ALL_INDIA_TERRITORY,
  ALL_INDIAN_STATES_AND_UTS,
  formatAssignedTerritory,
  formatTerritoryLabel,
  getTerritoryDistrictOptions,
  matchesTerritoryState,
  parseAssignedTerritory,
  resolveTerritoryRegion,
} from '../lib/staffLocation';
import type {
  AdminStaffMember,
  AdminTask,
  IndiaRegion,
  StaffAuthorizationStatus,
  StaffPermission,
  StaffRole,
  StaffStatus,
  TaskCategory,
  TaskPriority,
  TaskStatus,
} from '../types/campus';

const STAFF_ROLES: StaffRole[] = [
  'City Manager',
  'Verification Officer',
  'Hostel Inspector',
  'Support Lead',
  'Operations Staff',
];

const STAFF_STATUSES: StaffStatus[] = ['Active', 'On Leave', 'Inactive'];

const STAFF_PERMISSIONS: StaffPermission[] = [
  'Hostels',
  'Home & Room Rent',
  'Bookings',
  'Students',
  'Subscriptions',
  'Reviews',
  'Media',
];

const TASK_CATEGORIES: TaskCategory[] = [
  'Hostel Verification',
  'Booking Support',
  'Owner Onboarding',
  'Student KYC',
  'Media Audit',
  'Maintenance',
  'General',
];

const TASK_PRIORITIES: TaskPriority[] = ['Low', 'Medium', 'High', 'Urgent'];
const TASK_STATUSES: TaskStatus[] = ['Pending', 'In Progress', 'Review', 'Completed'];

interface AdminStaffTasksPanelProps {
  mode: 'tasks' | 'staff';
  user: User;
  staff: AdminStaffMember[];
  tasks: AdminTask[];
  initialStaffFilter?: string;
  onViewStaffTasks?: (staffId: string) => void;
  onReviewStaffWork?: (staffId: string) => void;
  onRefresh: () => Promise<void>;
  onNotice: (message: string) => void;
  onError: (message: string) => void;
}

export function AdminStaffTasksPanel({
  mode,
  user,
  staff,
  tasks,
  initialStaffFilter,
  onViewStaffTasks,
  onReviewStaffWork,
  onRefresh,
  onNotice,
  onError,
}: AdminStaffTasksPanelProps) {
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // --- Tasks state ---
  const [showTaskForm, setShowTaskForm] = useState(false);
  const [taskTitle, setTaskTitle] = useState('');
  const [taskDesc, setTaskDesc] = useState('');
  const [taskCategory, setTaskCategory] = useState<TaskCategory>('Hostel Verification');
  const [taskPriority, setTaskPriority] = useState<TaskPriority>('High');
  const [taskState, setTaskState] = useState<string>(ALL_INDIA_TERRITORY);
  const [taskDistrict, setTaskDistrict] = useState<string>(ALL_DISTRICTS_OPTION);
  const [taskAssigneeId, setTaskAssigneeId] = useState('');
  const [taskDueDate, setTaskDueDate] = useState(
    new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10)
  );
  const [taskQuery, setTaskQuery] = useState('');
  const [taskStatusFilter, setTaskStatusFilter] = useState<'all' | TaskStatus>('all');
  const [taskPriorityFilter, setTaskPriorityFilter] = useState<'all' | TaskPriority>('all');
  const [taskStaffFilter, setTaskStaffFilter] = useState<string>(initialStaffFilter || 'all');
  const [taskTerritoryFilter, setTaskTerritoryFilter] = useState<string>('all');
  const [selectedTaskIds, setSelectedTaskIds] = useState<string[]>([]);

  useEffect(() => {
    if (initialStaffFilter) {
      setTaskStaffFilter(initialStaffFilter);
    }
  }, [initialStaffFilter]);

  // --- Staff state ---
  const [showStaffForm, setShowStaffForm] = useState(false);
  const [staffName, setStaffName] = useState('');
  const [staffEmail, setStaffEmail] = useState('');
  const [staffPhone, setStaffPhone] = useState('');
  const [staffRole, setStaffRole] = useState<StaffRole>('City Manager');
  const [staffState, setStaffState] = useState<string>(ALL_INDIA_TERRITORY);
  const [staffDistrict, setStaffDistrict] = useState<string>(ALL_DISTRICTS_OPTION);
  const [staffRegion, setStaffRegion] = useState<IndiaRegion>('All India');
  const [staffPerms, setStaffPerms] = useState<StaffPermission[]>(['Hostels', 'Bookings']);
  const [staffAuthorizeNow, setStaffAuthorizeNow] = useState(false);
  const [staffQuery, setStaffQuery] = useState('');
  const [staffStatusFilter, setStaffStatusFilter] = useState<'all' | StaffStatus>('all');
  const [staffRoleFilter, setStaffRoleFilter] = useState<'all' | StaffRole>('all');
  const [staffTerritoryFilter, setStaffTerritoryFilter] = useState<string>('all');
  const [selectedStaffIds, setSelectedStaffIds] = useState<string[]>([]);

  // --- Inline territory edit for existing staff ---
  const [editingTerritoryId, setEditingTerritoryId] = useState<string | null>(null);
  const [editState, setEditState] = useState<string>(ALL_INDIA_TERRITORY);
  const [editDistrict, setEditDistrict] = useState<string>(ALL_DISTRICTS_OPTION);
  const [editRegion, setEditRegion] = useState<IndiaRegion>('All India');

  // --- Inline operational scope edit for existing staff ---
  const [editingScopeId, setEditingScopeId] = useState<string | null>(null);
  const [editPerms, setEditPerms] = useState<StaffPermission[]>(['Hostels']);

  const taskDistrictOptions = useMemo(() => getTerritoryDistrictOptions(taskState), [taskState]);
  const staffDistrictOptions = useMemo(() => getTerritoryDistrictOptions(staffState), [staffState]);
  const editDistrictOptions = useMemo(() => getTerritoryDistrictOptions(editState), [editState]);

  const staffById = useMemo(() => {
    const map = new Map<string, AdminStaffMember>();
    for (const s of staff) map.set(s.id, s);
    return map;
  }, [staff]);

  const openTaskCountByStaff = useMemo(() => {
    const counts = new Map<string, number>();
    for (const t of tasks) {
      if (t.status !== 'Completed' && t.assignedStaffId) {
        counts.set(t.assignedStaffId, (counts.get(t.assignedStaffId) ?? 0) + 1);
      }
    }
    return counts;
  }, [tasks]);

  const filteredTasks = useMemo(() => {
    const q = taskQuery.trim().toLowerCase();
    return tasks.filter((t) => {
      if (taskStatusFilter !== 'all' && t.status !== taskStatusFilter) return false;
      if (taskPriorityFilter !== 'all' && t.priority !== taskPriorityFilter) return false;
      if (taskStaffFilter === 'unassigned' && t.assignedStaffId) return false;
      if (
        taskStaffFilter !== 'all' &&
        taskStaffFilter !== 'unassigned' &&
        t.assignedStaffId !== taskStaffFilter
      ) {
        return false;
      }
      if (!matchesTerritoryState(t.city, '', taskTerritoryFilter)) return false;
      if (!q) return true;
      return `${t.title} ${t.description} ${t.category} ${t.city} ${t.assignedStaffName}`
        .toLowerCase()
        .includes(q);
    });
  }, [tasks, taskQuery, taskStatusFilter, taskPriorityFilter, taskStaffFilter, taskTerritoryFilter]);

  const filteredStaff = useMemo(() => {
    const q = staffQuery.trim().toLowerCase();
    return staff.filter((s) => {
      if (staffStatusFilter !== 'all' && s.status !== staffStatusFilter) return false;
      if (staffRoleFilter !== 'all' && s.role !== staffRoleFilter) return false;
      if (!matchesTerritoryState(s.city, s.region, staffTerritoryFilter)) return false;
      if (!q) return true;
      return `${s.name} ${s.email} ${s.phone} ${s.role} ${s.city} ${s.region}`
        .toLowerCase()
        .includes(q);
    });
  }, [staff, staffQuery, staffStatusFilter, staffRoleFilter, staffTerritoryFilter]);

  const runMut = async (key: string, fn: () => Promise<void>, message: string) => {
    setBusyKey(key);
    onError('');
    try {
      await fn();
      onNotice(message);
      await onRefresh();
    } catch (err) {
      let friendly = 'Unable to complete operation. Please try again.';
      if (err instanceof Error && err.message) {
        try {
          const parsed = JSON.parse(err.message) as { error?: string };
          if (typeof parsed.error === 'string' && parsed.error.trim()) {
            friendly = parsed.error.trim();
          } else {
            friendly = err.message;
          }
        } catch {
          friendly = err.message;
        }
      }
      onError(friendly);
    } finally {
      setBusyKey(null);
    }
  };

  const cleanupStaffUidPointer = async (authUid: string | undefined | null) => {
    const cleanUid = (authUid ?? '').trim();
    if (!cleanUid) return;
    try {
      await deleteDoc(doc(db, 'authorized_staff_uids', cleanUid));
    } catch {
      // Best-effort cleanup; security rules also re-verify admin_staff live on every query
    }
  };

  // --- Task Mutations ---
  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = clampText(taskTitle, 140);
    const city = clampText(formatAssignedTerritory(taskState, taskDistrict), 60);
    if (title.length < 3 || city.length < 2) {
      onError('Please enter a task title (at least 3 characters) and assigned territory.');
      return;
    }

    const assignee = taskAssigneeId ? staffById.get(taskAssigneeId) : null;
    const taskId = sanitizeId(`tsk_${Date.now()}_${user.uid.slice(0, 5)}`);

    await runMut(
      'create_task',
      async () => {
        const path = `admin_tasks/${taskId}`;
        try {
          await setDoc(doc(db, 'admin_tasks', taskId), {
            title,
            description: clampText(taskDesc, 500),
            category: taskCategory,
            priority: taskPriority,
            status: 'Pending' as TaskStatus,
            city,
            assignedStaffId: assignee ? assignee.id : '',
            assignedStaffName: assignee ? clampText(assignee.name, 80) : 'Unassigned',
            assignedStaffEmailLower: assignee
              ? normalizeStaffEmail(assignee.emailLower || assignee.email)
              : '',
            staffWorkNote: '',
            dueDate: clampText(taskDueDate, 32) || new Date().toISOString().slice(0, 10),
            createdBy: user.uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          setTaskTitle('');
          setTaskDesc('');
          setShowTaskForm(false);
        } catch (error) {
          handleFirestoreError(error, OperationType.CREATE, path);
        }
      },
      `Created task "${title}".`
    );
  };

  const handleUpdateTask = (
    task: AdminTask,
    updates: Partial<
      Pick<
        AdminTask,
        'status' | 'priority' | 'assignedStaffId' | 'assignedStaffName' | 'assignedStaffEmailLower'
      >
    >
  ) =>
    runMut(
      `task_upd_${task.id}`,
      async () => {
        const path = `admin_tasks/${task.id}`;
        try {
          await updateDoc(doc(db, 'admin_tasks', task.id), {
            ...updates,
            updatedAt: serverTimestamp(),
          });
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, path);
        }
      },
      `Updated "${task.title}".`
    );

  const handleDeleteTask = (task: AdminTask) =>
    runMut(
      `task_del_${task.id}`,
      async () => {
        const path = `admin_tasks/${task.id}`;
        try {
          await deleteDoc(doc(db, 'admin_tasks', task.id));
          setSelectedTaskIds((prev) => prev.filter((id) => id !== task.id));
        } catch (error) {
          handleFirestoreError(error, OperationType.DELETE, path);
        }
      },
      `Deleted task "${task.title}".`
    );

  // Atomic multi-task bulk actions
  const handleBulkTaskUpdate = (
    updates: Partial<
      Pick<
        AdminTask,
        'status' | 'priority' | 'assignedStaffId' | 'assignedStaffName' | 'assignedStaffEmailLower'
      >
    >,
    label: string
  ) => {
    if (selectedTaskIds.length === 0) return;
    const ids = [...selectedTaskIds];
    return runMut(
      'bulk_task_update',
      async () => {
        try {
          const batch = writeBatch(db);
          for (const id of ids) {
            batch.update(doc(db, 'admin_tasks', id), {
              ...updates,
              updatedAt: serverTimestamp(),
            });
          }
          await batch.commit();
          setSelectedTaskIds([]);
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, 'admin_tasks (bulk update)');
        }
      },
      `${label} for ${ids.length} selected task(s).`
    );
  };

  const handleBulkTaskDelete = () => {
    if (selectedTaskIds.length === 0) return;
    const ids = [...selectedTaskIds];
    return runMut(
      'bulk_task_delete',
      async () => {
        try {
          const batch = writeBatch(db);
          for (const id of ids) {
            batch.delete(doc(db, 'admin_tasks', id));
          }
          await batch.commit();
          setSelectedTaskIds([]);
        } catch (error) {
          handleFirestoreError(error, OperationType.DELETE, 'admin_tasks (bulk delete)');
        }
      },
      `Deleted ${ids.length} selected task(s).`
    );
  };

  // --- Staff Mutations ---
  const toggleStaffPerm = (perm: StaffPermission) => {
    setStaffPerms((prev) => {
      if (prev.includes(perm)) {
        return prev.length > 1 ? prev.filter((p) => p !== perm) : prev;
      }
      return [...prev, perm];
    });
  };

  const hasAllStaffPerms = STAFF_PERMISSIONS.every((p) => staffPerms.includes(p));

  const toggleAllStaffPerms = () => {
    setStaffPerms((prev) =>
      STAFF_PERMISSIONS.every((p) => prev.includes(p)) ? ['Hostels'] : [...STAFF_PERMISSIONS]
    );
  };

  const handleCreateStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = clampText(staffName, 80);
    const email = clampText(staffEmail, 160);
    const emailLower = normalizeStaffEmail(email);
    const phone = clampText(staffPhone, 24);
    const city = clampText(formatAssignedTerritory(staffState, staffDistrict), 60);
    if (name.length < 2 || !isValidStaffEmail(email) || phone.length < 7 || city.length < 2) {
      onError('Please enter staff name, valid login email, phone number, and assigned territory.');
      return;
    }
    const existing = findStaffDuplicateByEmail(staff, emailLower);
    if (existing) {
      onError(`${emailLower} is already registered to ${existing.name}.`);
      return;
    }

    const staffId = sanitizeId(`stf_${Date.now()}_${user.uid.slice(0, 5)}`);
    const initialAuth: StaffAuthorizationStatus = staffAuthorizeNow
      ? 'Authorized'
      : 'Pending Approval';
    await runMut(
      'create_staff',
      async () => {
        const path = `admin_staff/${staffId}`;
        try {
          await setDoc(doc(db, 'admin_staff', staffId), {
            name,
            email,
            emailLower,
            phone,
            role: staffRole,
            city,
            region: staffRegion,
            status: 'Active' as StaffStatus,
            authorizationStatus: initialAuth,
            authUid: '',
            authorizedBy: staffAuthorizeNow ? user.uid : '',
            authorizedAtIso: staffAuthorizeNow ? new Date().toISOString() : '',
            permissions: staffPerms.length > 0 ? staffPerms : ['Hostels'],
            createdBy: user.uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          setStaffName('');
          setStaffEmail('');
          setStaffPhone('');
          setStaffAuthorizeNow(false);
          setShowStaffForm(false);
        } catch (error) {
          handleFirestoreError(error, OperationType.CREATE, path);
        }
      },
      staffAuthorizeNow
        ? `Created & authorized ${name} (${emailLower}) to work immediately.`
        : `Created ${name} (${emailLower}) as Pending Approval. Click Authorize when ready.`
    );
  };

  const handleUpdateStaffAuth = (
    member: AdminStaffMember,
    nextAuth: StaffAuthorizationStatus
  ) =>
    runMut(
      `staff_auth_${member.id}`,
      async () => {
        const path = `admin_staff/${member.id}`;
        try {
          await updateDoc(doc(db, 'admin_staff', member.id), {
            emailLower: normalizeStaffEmail(member.emailLower || member.email),
            authorizationStatus: nextAuth,
            authorizedBy: user.uid,
            authorizedAtIso: new Date().toISOString(),
            updatedAt: serverTimestamp(),
          });
          if (nextAuth !== 'Authorized') {
            await cleanupStaffUidPointer(member.authUid);
          }
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, path);
        }
      },
      nextAuth === 'Authorized'
        ? `Authorized ${member.name} (${member.email}) to access assigned tasks.`
        : `Set ${member.name}'s access to ${nextAuth}.`
    );

  const handleBulkStaffAuth = (nextAuth: StaffAuthorizationStatus) => {
    if (selectedStaffIds.length === 0) return;
    const ids = [...selectedStaffIds];
    return runMut(
      'bulk_staff_auth',
      async () => {
        try {
          const batch = writeBatch(db);
          const iso = new Date().toISOString();
          for (const id of ids) {
            const member = staffById.get(id);
            batch.update(doc(db, 'admin_staff', id), {
              emailLower: normalizeStaffEmail(member?.emailLower || member?.email),
              authorizationStatus: nextAuth,
              authorizedBy: user.uid,
              authorizedAtIso: iso,
              updatedAt: serverTimestamp(),
            });
            if (nextAuth !== 'Authorized' && member?.authUid) {
              batch.delete(doc(db, 'authorized_staff_uids', member.authUid));
            }
          }
          await batch.commit();
          setSelectedStaffIds([]);
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, 'admin_staff (bulk auth)');
        }
      },
      `${nextAuth === 'Authorized' ? 'Authorized' : 'Suspended'} ${ids.length} staff member(s).`
    );
  };

  const handleUpdateStaffStatus = (member: AdminStaffMember, nextStatus: StaffStatus) =>
    runMut(
      `staff_upd_${member.id}`,
      async () => {
        const path = `admin_staff/${member.id}`;
        try {
          await updateDoc(doc(db, 'admin_staff', member.id), {
            status: nextStatus,
            updatedAt: serverTimestamp(),
          });
          if (nextStatus !== 'Active') {
            await cleanupStaffUidPointer(member.authUid);
          }
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, path);
        }
      },
      `Updated ${member.name}'s status to ${nextStatus}.`
    );

  const startEditTerritory = (member: AdminStaffMember) => {
    const parsed = parseAssignedTerritory(member.city);
    setEditingTerritoryId(member.id);
    setEditState(parsed.state);
    setEditDistrict(parsed.district);
    setEditRegion(member.region);
  };

  const handleSaveStaffTerritory = (member: AdminStaffMember) => {
    const nextCity = clampText(formatAssignedTerritory(editState, editDistrict), 60);
    if (nextCity.length < 2) {
      onError('Please select All India or a valid State / District.');
      return;
    }
    return runMut(
      `staff_territory_${member.id}`,
      async () => {
        const path = `admin_staff/${member.id}`;
        try {
          await updateDoc(doc(db, 'admin_staff', member.id), {
            city: nextCity,
            region: editRegion,
            updatedAt: serverTimestamp(),
          });
          setEditingTerritoryId(null);
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, path);
        }
      },
      `Updated ${member.name}'s assigned territory to ${formatTerritoryLabel(nextCity, editRegion)}.`
    );
  };

  const startEditScope = (member: AdminStaffMember) => {
    const valid = member.permissions.filter((p): p is StaffPermission =>
      STAFF_PERMISSIONS.includes(p as StaffPermission)
    );
    setEditingScopeId(member.id);
    setEditPerms(valid.length > 0 ? valid : ['Hostels']);
  };

  const toggleEditPerm = (perm: StaffPermission) => {
    setEditPerms((prev) => {
      if (prev.includes(perm)) {
        return prev.length > 1 ? prev.filter((p) => p !== perm) : prev;
      }
      return [...prev, perm];
    });
  };

  const handleSaveStaffScope = (member: AdminStaffMember) => {
    const nextPerms = editPerms.length > 0 ? editPerms : (['Hostels'] as StaffPermission[]);
    const isAll = STAFF_PERMISSIONS.every((p) => nextPerms.includes(p));
    return runMut(
      `staff_scope_${member.id}`,
      async () => {
        const path = `admin_staff/${member.id}`;
        try {
          await updateDoc(doc(db, 'admin_staff', member.id), {
            permissions: nextPerms,
            updatedAt: serverTimestamp(),
          });
          setEditingScopeId(null);
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, path);
        }
      },
      isAll
        ? `Granted All Operational Scope to ${member.name}.`
        : `Updated ${member.name}'s operational scope (${nextPerms.length} selected).`
    );
  };

  const handleBulkGrantAllScopes = () => {
    if (selectedStaffIds.length === 0) return;
    const ids = [...selectedStaffIds];
    return runMut(
      'bulk_staff_scope',
      async () => {
        try {
          const batch = writeBatch(db);
          for (const id of ids) {
            batch.update(doc(db, 'admin_staff', id), {
              permissions: [...STAFF_PERMISSIONS],
              updatedAt: serverTimestamp(),
            });
          }
          await batch.commit();
          setSelectedStaffIds([]);
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, 'admin_staff (bulk scope)');
        }
      },
      `Granted All Operational Scope to ${ids.length} staff member(s).`
    );
  };

  const handleDeleteStaff = (member: AdminStaffMember) =>
    runMut(
      `staff_del_${member.id}`,
      async () => {
        const path = `admin_staff/${member.id}`;
        try {
          await deleteDoc(doc(db, 'admin_staff', member.id));
          await cleanupStaffUidPointer(member.authUid);
          setSelectedStaffIds((prev) => prev.filter((id) => id !== member.id));
        } catch (error) {
          handleFirestoreError(error, OperationType.DELETE, path);
        }
      },
      `Removed ${member.name} from staff directory.`
    );

  const handleBulkStaffStatus = (nextStatus: StaffStatus) => {
    if (selectedStaffIds.length === 0) return;
    const ids = [...selectedStaffIds];
    return runMut(
      'bulk_staff_status',
      async () => {
        try {
          const batch = writeBatch(db);
          for (const id of ids) {
            const member = staffById.get(id);
            batch.update(doc(db, 'admin_staff', id), {
              status: nextStatus,
              updatedAt: serverTimestamp(),
            });
            if (nextStatus !== 'Active' && member?.authUid) {
              batch.delete(doc(db, 'authorized_staff_uids', member.authUid));
            }
          }
          await batch.commit();
          setSelectedStaffIds([]);
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, 'admin_staff (bulk update)');
        }
      },
      `Updated ${ids.length} staff member(s) to ${nextStatus}.`
    );
  };

  const handleBulkStaffDelete = () => {
    if (selectedStaffIds.length === 0) return;
    const ids = [...selectedStaffIds];
    return runMut(
      'bulk_staff_delete',
      async () => {
        try {
          const batch = writeBatch(db);
          for (const id of ids) {
            const member = staffById.get(id);
            batch.delete(doc(db, 'admin_staff', id));
            if (member?.authUid) {
              batch.delete(doc(db, 'authorized_staff_uids', member.authUid));
            }
          }
          await batch.commit();
          setSelectedStaffIds([]);
        } catch (error) {
          handleFirestoreError(error, OperationType.DELETE, 'admin_staff (bulk delete)');
        }
      },
      `Removed ${ids.length} selected staff member(s).`
    );
  };

  // =========================================================================
  // RENDER: MULTI-TASK CONTROL CENTER
  // =========================================================================
  if (mode === 'tasks') {
    const visibleIds = filteredTasks.map((t) => t.id);
    const allVisibleSelected =
      visibleIds.length > 0 && visibleIds.every((id) => selectedTaskIds.includes(id));

    const toggleAllTasks = () => {
      if (allVisibleSelected) {
        setSelectedTaskIds((prev) => prev.filter((id) => !visibleIds.includes(id)));
      } else {
        setSelectedTaskIds((prev) => Array.from(new Set([...prev, ...visibleIds])));
      }
    };

    const toggleOneTask = (id: string) => {
      setSelectedTaskIds((prev) =>
        prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
      );
    };

    const pendingCount = tasks.filter((t) => t.status === 'Pending').length;
    const inProgressCount = tasks.filter((t) => t.status === 'In Progress').length;
    const urgentCount = tasks.filter(
      (t) => t.priority === 'Urgent' && t.status !== 'Completed'
    ).length;
    const completedCount = tasks.filter((t) => t.status === 'Completed').length;

    return (
      <div className="space-y-5">
        {/* Task KPIs */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <p className="text-xs text-slate-500">Pending Queue</p>
            <p className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums">
              {pendingCount}
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <p className="text-xs text-slate-500">In Progress</p>
            <p className="mt-1 font-mono text-2xl font-bold text-blue-700 tabular-nums">
              {inProgressCount}
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <p className="text-xs text-slate-500">Urgent Open</p>
            <p className="mt-1 font-mono text-2xl font-bold text-red-700 tabular-nums">
              {urgentCount}
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <p className="text-xs text-slate-500">Completed</p>
            <p className="mt-1 font-mono text-2xl font-bold text-emerald-700 tabular-nums">
              {completedCount}
            </p>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-lg font-bold text-slate-900">
                Multi-Task Operations Control ({filteredTasks.length})
              </h2>
              <p className="text-xs text-slate-500">
                Create, assign to staff, and select multiple tasks for instant bulk status, priority,
                or reassignment control.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowTaskForm((prev) => !prev)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              {showTaskForm ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
              {showTaskForm ? 'Close Form' : 'New Task'}
            </button>
          </div>

          {/* Create Task Form */}
          {showTaskForm && (
            <form
              onSubmit={(e) => void handleCreateTask(e)}
              className="px-6 py-5 bg-slate-50 border-b border-slate-200 space-y-4"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                <div className="sm:col-span-2 lg:col-span-1">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Task Title *
                  </label>
                  <input
                    type="text"
                    required
                    minLength={3}
                    maxLength={140}
                    value={taskTitle}
                    onChange={(e) => setTaskTitle(e.target.value)}
                    placeholder="e.g., Inspect Kota hostel fire safety & photos"
                    className="w-full px-3 py-2 text-xs text-slate-900 bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Category
                  </label>
                  <select
                    value={taskCategory}
                    onChange={(e) => setTaskCategory(e.target.value as TaskCategory)}
                    className="w-full px-3 py-2 text-xs text-slate-900 bg-white border border-slate-200 rounded-lg"
                  >
                    {TASK_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Priority
                  </label>
                  <select
                    value={taskPriority}
                    onChange={(e) => setTaskPriority(e.target.value as TaskPriority)}
                    className="w-full px-3 py-2 text-xs text-slate-900 bg-white border border-slate-200 rounded-lg"
                  >
                    {TASK_PRIORITIES.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    State / UT *
                  </label>
                  <select
                    aria-label="Task State or Union Territory"
                    value={taskState}
                    onChange={(e) => {
                      setTaskState(e.target.value);
                      setTaskDistrict(ALL_DISTRICTS_OPTION);
                    }}
                    className="w-full px-3 py-2 text-xs text-slate-900 bg-white border border-slate-200 rounded-lg"
                  >
                    <option value={ALL_INDIA_TERRITORY}>All India</option>
                    {ALL_INDIAN_STATES_AND_UTS.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    District / City
                  </label>
                  <select
                    aria-label="Task District or City"
                    value={taskState === ALL_INDIA_TERRITORY ? ALL_DISTRICTS_OPTION : taskDistrict}
                    disabled={taskState === ALL_INDIA_TERRITORY}
                    onChange={(e) => setTaskDistrict(e.target.value)}
                    className="w-full px-3 py-2 text-xs text-slate-900 bg-white border border-slate-200 rounded-lg disabled:bg-slate-100 disabled:text-slate-500"
                  >
                    <option value={ALL_DISTRICTS_OPTION}>
                      {taskState === ALL_INDIA_TERRITORY ? 'All of India' : 'All Districts'}
                    </option>
                    {taskDistrictOptions.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Assign Staff Member
                  </label>
                  <select
                    value={taskAssigneeId}
                    onChange={(e) => setTaskAssigneeId(e.target.value)}
                    className="w-full px-3 py-2 text-xs text-slate-900 bg-white border border-slate-200 rounded-lg"
                  >
                    <option value="">Unassigned</option>
                    {staff.map((s) => {
                      const authSt = getEffectiveAuthorizationStatus(s);
                      return (
                        <option key={s.id} value={s.id}>
                          {s.name} ({s.role} · {authSt === 'Authorized' ? 'Authorized' : authSt})
                        </option>
                      );
                    })}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Due Date
                  </label>
                  <input
                    type="date"
                    value={taskDueDate}
                    onChange={(e) => setTaskDueDate(e.target.value)}
                    className="w-full px-3 py-2 text-xs text-slate-900 bg-white border border-slate-200 rounded-lg"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Instructions / Checklist Notes
                </label>
                <input
                  type="text"
                  maxLength={500}
                  value={taskDesc}
                  onChange={(e) => setTaskDesc(e.target.value)}
                  placeholder="Optional instructions for the assigned staff member..."
                  className="w-full px-3 py-2 text-xs text-slate-900 bg-white border border-slate-200 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowTaskForm(false)}
                  className="px-3 py-1.5 text-xs font-medium text-slate-600"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busyKey === 'create_task'}
                  className="px-4 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg"
                >
                  {busyKey === 'create_task' ? 'Saving...' : 'Create Task'}
                </button>
              </div>
            </form>
          )}

          {/* Filter Bar */}
          <div className="px-6 py-3 border-b border-slate-200 bg-slate-50/60 flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 min-w-[180px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={taskQuery}
                onChange={(e) => setTaskQuery(e.target.value)}
                placeholder="Search tasks, city, category, assignee..."
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
            </div>
            <select
              aria-label="Filter tasks by status"
              value={taskStatusFilter}
              onChange={(e) => setTaskStatusFilter(e.target.value as 'all' | TaskStatus)}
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
              value={taskPriorityFilter}
              onChange={(e) => setTaskPriorityFilter(e.target.value as 'all' | TaskPriority)}
              className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
            >
              <option value="all">All Priority</option>
              {TASK_PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter tasks by staff assignee"
              value={taskStaffFilter}
              onChange={(e) => setTaskStaffFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
            >
              <option value="all">All Staff</option>
              <option value="unassigned">Unassigned Only</option>
              {staff.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter tasks by territory"
              value={taskTerritoryFilter}
              onChange={(e) => setTaskTerritoryFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
            >
              <option value="all">All Territories</option>
              <option value={ALL_INDIA_TERRITORY}>All India</option>
              {ALL_INDIAN_STATES_AND_UTS.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
          </div>

          {/* Multi-Select Bulk Action Bar */}
          {selectedTaskIds.length > 0 && (
            <div className="px-6 py-3 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-3 text-xs">
              <span className="font-semibold font-mono tabular-nums">
                {selectedTaskIds.length} task(s) selected
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={busyKey === 'bulk_task_update'}
                  onClick={() =>
                    void handleBulkTaskUpdate({ status: 'In Progress' }, 'Moved to In Progress')
                  }
                  className="px-2.5 py-1.5 font-semibold bg-slate-800 hover:bg-slate-700 rounded-md whitespace-nowrap"
                >
                  Mark In Progress
                </button>
                <button
                  type="button"
                  disabled={busyKey === 'bulk_task_update'}
                  onClick={() =>
                    void handleBulkTaskUpdate({ status: 'Completed' }, 'Marked Completed')
                  }
                  className="px-2.5 py-1.5 font-semibold bg-emerald-700 hover:bg-emerald-600 rounded-md whitespace-nowrap"
                >
                  Mark Completed
                </button>
                <select
                  aria-label="Bulk assign staff to selected tasks"
                  defaultValue=""
                  disabled={busyKey === 'bulk_task_update'}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (!val) return;
                    if (val === '__unassigned__') {
                      void handleBulkTaskUpdate(
                        {
                          assignedStaffId: '',
                          assignedStaffName: 'Unassigned',
                          assignedStaffEmailLower: '',
                        },
                        'Cleared staff assignment'
                      );
                    } else {
                      const member = staffById.get(val);
                      if (member) {
                        void handleBulkTaskUpdate(
                          {
                            assignedStaffId: member.id,
                            assignedStaffName: member.name,
                            assignedStaffEmailLower: normalizeStaffEmail(
                              member.emailLower || member.email
                            ),
                          },
                          `Assigned to ${member.name}`
                        );
                      }
                    }
                    e.target.value = '';
                  }}
                  className="px-2.5 py-1.5 font-semibold text-white bg-slate-800 border border-slate-700 rounded-md"
                >
                  <option value="" disabled>
                    Bulk Assign Staff...
                  </option>
                  <option value="__unassigned__">Unassigned</option>
                  {staff.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.city})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={busyKey === 'bulk_task_delete'}
                  onClick={() => void handleBulkTaskDelete()}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 font-semibold bg-red-700 hover:bg-red-600 rounded-md whitespace-nowrap"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete Selected
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedTaskIds([])}
                  className="px-2 py-1 text-slate-300 hover:text-white"
                >
                  Clear
                </button>
              </div>
            </div>
          )}

          {/* Tasks Table */}
          {filteredTasks.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <p className="text-sm font-medium text-slate-700">No tasks in this view yet.</p>
              <p className="text-xs text-slate-500">
                Create operational tasks for hostel verifications, booking follow-ups, or student
                KYC and assign them to your staff team.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[820px] text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="px-4 py-3 w-10">
                      <button
                        type="button"
                        onClick={toggleAllTasks}
                        aria-label={allVisibleSelected ? 'Deselect all tasks' : 'Select all tasks'}
                        className="text-slate-600 hover:text-slate-900"
                      >
                        {allVisibleSelected ? (
                          <CheckSquare className="w-4 h-4 text-blue-700" />
                        ) : (
                          <Square className="w-4 h-4" />
                        )}
                      </button>
                    </th>
                    <th className="px-4 py-3 font-semibold">Task &amp; Category</th>
                    <th className="px-4 py-3 font-semibold">Assigned Staff</th>
                    <th className="px-4 py-3 font-semibold">Priority</th>
                    <th className="px-4 py-3 font-semibold">Status</th>
                    <th className="px-4 py-3 font-semibold">Due</th>
                    <th className="px-4 py-3 font-semibold text-right">Remove</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredTasks.map((t) => {
                    const checked = selectedTaskIds.includes(t.id);
                    return (
                      <tr
                        key={t.id}
                        className={checked ? 'bg-blue-50/40' : 'hover:bg-slate-50/60'}
                      >
                        <td className="px-4 py-3">
                          <button
                            type="button"
                            onClick={() => toggleOneTask(t.id)}
                            aria-label={`Select task ${t.title}`}
                            className="text-slate-500 hover:text-slate-900"
                          >
                            {checked ? (
                              <CheckSquare className="w-4 h-4 text-blue-700" />
                            ) : (
                              <Square className="w-4 h-4" />
                            )}
                          </button>
                        </td>
                        <td className="px-4 py-3 max-w-[260px]">
                          <p
                            className={`font-semibold ${
                              t.status === 'Completed'
                                ? 'line-through text-slate-400'
                                : 'text-slate-900'
                            }`}
                          >
                            {t.title}
                          </p>
                          <p className="text-slate-500">
                            {t.category} · {t.city}
                          </p>
                          {t.description && (
                            <p className="text-[11px] text-slate-500 truncate mt-0.5">
                              {t.description}
                            </p>
                          )}
                          {t.staffWorkNote && (
                            <p className="text-[11px] text-indigo-700 bg-indigo-50 border border-indigo-100 rounded px-1.5 py-0.5 mt-1 truncate">
                              Staff note: {t.staffWorkNote}
                            </p>
                          )}
                          {t.adminReviewStatus === 'Approved' && (
                            <p className="text-[11px] font-semibold text-emerald-700 mt-0.5">
                              Admin Approved{t.adminReviewNote ? `: ${t.adminReviewNote}` : ''}
                            </p>
                          )}
                          {t.adminReviewStatus === 'Changes Requested' && (
                            <p className="text-[11px] font-semibold text-amber-800 mt-0.5 truncate">
                              Changes Requested{t.adminReviewNote ? `: ${t.adminReviewNote}` : ''}
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <select
                            aria-label={`Assign staff for ${t.title}`}
                            value={t.assignedStaffId}
                            disabled={busyKey === `task_upd_${t.id}`}
                            onChange={(e) => {
                              const nextId = e.target.value;
                              const member = nextId ? staffById.get(nextId) : null;
                              void handleUpdateTask(t, {
                                assignedStaffId: member ? member.id : '',
                                assignedStaffName: member ? member.name : 'Unassigned',
                                assignedStaffEmailLower: member
                                  ? normalizeStaffEmail(member.emailLower || member.email)
                                  : '',
                              });
                            }}
                            className="px-2 py-1 text-xs bg-white border border-slate-200 rounded-md max-w-[155px]"
                          >
                            <option value="">Unassigned</option>
                            {staff.map((s) => {
                              const authSt = getEffectiveAuthorizationStatus(s);
                              return (
                                <option key={s.id} value={s.id}>
                                  {s.name} ({authSt === 'Authorized' ? 'Authorized' : authSt})
                                </option>
                              );
                            })}
                          </select>
                        </td>
                        <td className="px-4 py-3">
                          <select
                            aria-label={`Priority for ${t.title}`}
                            value={t.priority}
                            disabled={busyKey === `task_upd_${t.id}`}
                            onChange={(e) =>
                              void handleUpdateTask(t, {
                                priority: e.target.value as TaskPriority,
                              })
                            }
                            className={`px-2 py-1 text-xs font-semibold bg-white border border-slate-200 rounded-md ${
                              t.priority === 'Urgent'
                                ? 'text-red-700'
                                : t.priority === 'High'
                                ? 'text-amber-700'
                                : 'text-slate-700'
                            }`}
                          >
                            {TASK_PRIORITIES.map((p) => (
                              <option key={p} value={p}>
                                {p}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="px-4 py-3">
                          <select
                            aria-label={`Status for ${t.title}`}
                            value={t.status}
                            disabled={busyKey === `task_upd_${t.id}`}
                            onChange={(e) =>
                              void handleUpdateTask(t, {
                                status: e.target.value as TaskStatus,
                              })
                            }
                            className={`px-2 py-1 text-xs font-semibold bg-white border border-slate-200 rounded-md ${
                              t.status === 'Completed'
                                ? 'text-emerald-700'
                                : t.status === 'In Progress'
                                ? 'text-blue-700'
                                : 'text-slate-700'
                            }`}
                          >
                            {TASK_STATUSES.map((s) => (
                              <option key={s} value={s}>
                                {s}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="px-4 py-3 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                          {t.dueDate}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            disabled={busyKey === `task_del_${t.id}`}
                            onClick={() => void handleDeleteTask(t)}
                            title="Delete task"
                            className="p-1.5 text-red-700 hover:bg-red-50 rounded-lg"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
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

  // =========================================================================
  // RENDER: STAFF MANAGEMENT DIRECTORY
  // =========================================================================
  const visibleStaffIds = filteredStaff.map((s) => s.id);
  const allVisibleStaffSelected =
    visibleStaffIds.length > 0 && visibleStaffIds.every((id) => selectedStaffIds.includes(id));

  const toggleAllStaff = () => {
    if (allVisibleStaffSelected) {
      setSelectedStaffIds((prev) => prev.filter((id) => !visibleStaffIds.includes(id)));
    } else {
      setSelectedStaffIds((prev) => Array.from(new Set([...prev, ...visibleStaffIds])));
    }
  };

  const toggleOneStaff = (id: string) => {
    setSelectedStaffIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const activeStaffCount = staff.filter(
    (s) => s.status === 'Active' && getEffectiveAuthorizationStatus(s) === 'Authorized'
  ).length;
  const pendingApprovalCount = staff.filter(
    (s) => getEffectiveAuthorizationStatus(s) === 'Pending Approval'
  ).length;
  const totalOpenAssigned = tasks.filter(
    (t) => t.status !== 'Completed' && Boolean(t.assignedStaffId)
  ).length;

  return (
    <div className="space-y-5">
      {/* Staff KPIs */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Total Staff</p>
          <p className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums">
            {staff.length}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Authorized Active</p>
          <p className="mt-1 font-mono text-2xl font-bold text-emerald-700 tabular-nums">
            {activeStaffCount}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Pending Approval</p>
          <p className="mt-1 font-mono text-2xl font-bold text-amber-700 tabular-nums">
            {pendingApprovalCount}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Assigned Open Tasks</p>
          <p className="mt-1 font-mono text-2xl font-bold text-blue-700 tabular-nums">
            {totalOpenAssigned}
          </p>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-bold text-slate-900">
              Operations Staff Directory ({filteredStaff.length})
            </h2>
            <p className="text-xs text-slate-500">
              Manage city managers, hostel inspectors, KYC verification officers, and support staff
              across India.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowStaffForm((prev) => !prev)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            {showStaffForm ? <X className="w-3.5 h-3.5" /> : <UserPlus className="w-3.5 h-3.5" />}
            {showStaffForm ? 'Close Form' : 'Add Staff Member'}
          </button>
        </div>

        {/* Add Staff Member Form */}
        {showStaffForm && (
          <form
            onSubmit={(e) => void handleCreateStaff(e)}
            className="px-6 py-5 bg-slate-50 border-b border-slate-200 space-y-4"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Full Name *
                </label>
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={80}
                  value={staffName}
                  onChange={(e) => setStaffName(e.target.value)}
                  placeholder="e.g., Rohit Sharma"
                  className="w-full px-3 py-2 text-xs text-slate-900 bg-white border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Work Email *
                </label>
                <input
                  type="email"
                  required
                  maxLength={160}
                  value={staffEmail}
                  onChange={(e) => setStaffEmail(e.target.value)}
                  placeholder="rohit@inzo.in"
                  className="w-full px-3 py-2 text-xs text-slate-900 bg-white border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Phone Number *
                </label>
                <input
                  type="tel"
                  required
                  minLength={7}
                  maxLength={24}
                  value={staffPhone}
                  onChange={(e) => setStaffPhone(e.target.value)}
                  placeholder="+91 98765 43210"
                  className="w-full px-3 py-2 text-xs font-mono text-slate-900 bg-white border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Staff Role
                </label>
                <select
                  value={staffRole}
                  onChange={(e) => setStaffRole(e.target.value as StaffRole)}
                  className="w-full px-3 py-2 text-xs text-slate-900 bg-white border border-slate-200 rounded-lg"
                >
                  {STAFF_ROLES.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Assigned State / UT *
                </label>
                <select
                  aria-label="Staff Assigned State or Union Territory"
                  value={staffState}
                  onChange={(e) => {
                    const nextState = e.target.value;
                    setStaffState(nextState);
                    setStaffDistrict(ALL_DISTRICTS_OPTION);
                    setStaffRegion(resolveTerritoryRegion(nextState));
                  }}
                  className="w-full px-3 py-2 text-xs text-slate-900 bg-white border border-slate-200 rounded-lg"
                >
                  <option value={ALL_INDIA_TERRITORY}>All India</option>
                  {ALL_INDIAN_STATES_AND_UTS.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Assigned District / City
                </label>
                <select
                  aria-label="Staff Assigned District or City"
                  value={staffState === ALL_INDIA_TERRITORY ? ALL_DISTRICTS_OPTION : staffDistrict}
                  disabled={staffState === ALL_INDIA_TERRITORY}
                  onChange={(e) => setStaffDistrict(e.target.value)}
                  className="w-full px-3 py-2 text-xs text-slate-900 bg-white border border-slate-200 rounded-lg disabled:bg-slate-100 disabled:text-slate-500"
                >
                  <option value={ALL_DISTRICTS_OPTION}>
                    {staffState === ALL_INDIA_TERRITORY ? 'All of India' : 'All Districts'}
                  </option>
                  {staffDistrictOptions.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Region Scope
                </label>
                <select
                  value={staffRegion}
                  onChange={(e) => setStaffRegion(e.target.value as IndiaRegion)}
                  className="w-full px-3 py-2 text-xs text-slate-900 bg-white border border-slate-200 rounded-lg"
                >
                  {INDIA_REGIONS.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <p className="text-[11px] text-slate-600">
              Assigned territory:{' '}
              <span className="font-semibold text-slate-900">
                {formatTerritoryLabel(
                  formatAssignedTerritory(staffState, staffDistrict),
                  staffRegion
                )}
              </span>
            </p>

            <div>
              <span className="block text-xs font-semibold text-slate-700 mb-1.5">
                Operational Scope ({hasAllStaffPerms ? 'All' : `${staffPerms.length}/${STAFF_PERMISSIONS.length}`} selected)
              </span>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={toggleAllStaffPerms}
                  aria-pressed={hasAllStaffPerms}
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${
                    hasAllStaffPerms
                      ? 'bg-emerald-700 text-white border-emerald-700'
                      : 'bg-slate-900 text-white border-slate-900 hover:bg-slate-800'
                  }`}
                >
                  {hasAllStaffPerms && <Check className="w-3 h-3" />}
                  All Scope
                </button>
                {STAFF_PERMISSIONS.map((perm) => {
                  const active = staffPerms.includes(perm);
                  return (
                    <button
                      key={perm}
                      type="button"
                      onClick={() => toggleStaffPerm(perm)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                        active
                          ? 'bg-blue-700 text-white border-blue-700'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {active && <Check className="w-3 h-3" />}
                      {perm}
                    </button>
                  );
                })}
              </div>
            </div>

            <label className="flex items-start gap-2.5 p-3 bg-white border border-slate-200 rounded-xl cursor-pointer">
              <input
                type="checkbox"
                checked={staffAuthorizeNow}
                onChange={(e) => setStaffAuthorizeNow(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-indigo-700 focus:ring-indigo-700"
              />
              <span className="text-xs text-slate-700">
                <span className="font-semibold text-slate-900 block">
                  Authorize this staff email immediately
                </span>
                Leave unchecked to create the account in <strong>Pending Approval</strong> status so staff can log in and wait for your explicit authorization before accessing tasks.
              </span>
            </label>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowStaffForm(false)}
                className="px-3 py-1.5 text-xs font-medium text-slate-600"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyKey === 'create_staff'}
                className="px-4 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg"
              >
                {busyKey === 'create_staff' ? 'Saving...' : 'Create Staff Account'}
              </button>
            </div>
          </form>
        )}

        {/* Filter Bar */}
        <div className="px-6 py-3 border-b border-slate-200 bg-slate-50/60 flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[180px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={staffQuery}
              onChange={(e) => setStaffQuery(e.target.value)}
              placeholder="Search staff name, email, city, role..."
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
            />
          </div>
          <select
            aria-label="Filter staff by status"
            value={staffStatusFilter}
            onChange={(e) => setStaffStatusFilter(e.target.value as 'all' | StaffStatus)}
            className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
          >
            <option value="all">All Status</option>
            {STAFF_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          <select
            aria-label="Filter staff by role"
            value={staffRoleFilter}
            onChange={(e) => setStaffRoleFilter(e.target.value as 'all' | StaffRole)}
            className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
          >
            <option value="all">All Roles</option>
            {STAFF_ROLES.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
          <select
            aria-label="Filter staff by territory"
            value={staffTerritoryFilter}
            onChange={(e) => setStaffTerritoryFilter(e.target.value)}
            className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
          >
            <option value="all">All Territories</option>
            <option value={ALL_INDIA_TERRITORY}>All India</option>
            {ALL_INDIAN_STATES_AND_UTS.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>
        </div>

        {/* Multi-Select Bulk Staff Bar */}
        {selectedStaffIds.length > 0 && (
          <div className="px-6 py-3 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-3 text-xs">
            <span className="font-semibold font-mono tabular-nums">
              {selectedStaffIds.length} staff member(s) selected
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={busyKey === 'bulk_staff_auth'}
                onClick={() => void handleBulkStaffAuth('Authorized')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 font-semibold bg-emerald-700 hover:bg-emerald-600 rounded-md whitespace-nowrap"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                Authorize Selected
              </button>
              <button
                type="button"
                disabled={busyKey === 'bulk_staff_auth'}
                onClick={() => void handleBulkStaffAuth('Suspended')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 font-semibold bg-amber-600 hover:bg-amber-500 rounded-md whitespace-nowrap"
              >
                <ShieldAlert className="w-3.5 h-3.5" />
                Suspend Selected
              </button>
              <button
                type="button"
                disabled={busyKey === 'bulk_staff_scope'}
                onClick={() => void handleBulkGrantAllScopes()}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 font-semibold bg-blue-700 hover:bg-blue-600 rounded-md whitespace-nowrap"
              >
                <Check className="w-3.5 h-3.5" />
                Grant All Scopes
              </button>
              <button
                type="button"
                disabled={busyKey === 'bulk_staff_status'}
                onClick={() => void handleBulkStaffStatus('Active')}
                className="px-2.5 py-1.5 font-semibold bg-slate-700 hover:bg-slate-600 rounded-md whitespace-nowrap"
              >
                Set Active
              </button>
              <button
                type="button"
                disabled={busyKey === 'bulk_staff_status'}
                onClick={() => void handleBulkStaffStatus('Inactive')}
                className="px-2.5 py-1.5 font-semibold bg-slate-700 hover:bg-slate-600 rounded-md whitespace-nowrap"
              >
                Set Inactive
              </button>
              <button
                type="button"
                disabled={busyKey === 'bulk_staff_delete'}
                onClick={() => void handleBulkStaffDelete()}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 font-semibold bg-red-700 hover:bg-red-600 rounded-md whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Remove Selected
              </button>
              <button
                type="button"
                onClick={() => setSelectedStaffIds([])}
                className="px-2 py-1 text-slate-300 hover:text-white"
              >
                Clear
              </button>
            </div>
          </div>
        )}

        {/* Staff Table */}
        {filteredStaff.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <p className="text-sm font-medium text-slate-700">No staff members added yet.</p>
            <p className="text-xs text-slate-500">
              Add your city managers, hostel inspectors, and verification officers to assign and
              track multi-city operations tasks.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <th className="px-4 py-3 w-10">
                    <button
                      type="button"
                      onClick={toggleAllStaff}
                      aria-label={allVisibleStaffSelected ? 'Deselect all staff' : 'Select all staff'}
                      className="text-slate-600 hover:text-slate-900"
                    >
                      {allVisibleStaffSelected ? (
                        <CheckSquare className="w-4 h-4 text-blue-700" />
                      ) : (
                        <Square className="w-4 h-4" />
                      )}
                    </button>
                  </th>
                  <th className="px-4 py-3 font-semibold">Staff Member</th>
                  <th className="px-4 py-3 font-semibold">Role &amp; Territory</th>
                  <th className="px-4 py-3 font-semibold">Authorization</th>
                  <th className="px-4 py-3 font-semibold text-right">Open Tasks</th>
                  <th className="px-4 py-3 font-semibold">Status</th>
                  <th className="px-4 py-3 font-semibold text-right">Remove</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredStaff.map((s) => {
                  const checked = selectedStaffIds.includes(s.id);
                  const openCount = openTaskCountByStaff.get(s.id) ?? 0;
                  const authSt = getEffectiveAuthorizationStatus(s);
                  const isAuthorized = authSt === 'Authorized';
                  return (
                    <tr
                      key={s.id}
                      className={checked ? 'bg-blue-50/40' : 'hover:bg-slate-50/60'}
                    >
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() => toggleOneStaff(s.id)}
                          aria-label={`Select staff member ${s.name}`}
                          className="text-slate-500 hover:text-slate-900"
                        >
                          {checked ? (
                            <CheckSquare className="w-4 h-4 text-blue-700" />
                          ) : (
                            <Square className="w-4 h-4" />
                          )}
                        </button>
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-semibold text-slate-900">{s.name}</p>
                        <p className="font-mono text-slate-500">
                          {s.email} · {s.phone}
                        </p>
                        {editingScopeId === s.id ? (
                          <div className="mt-1.5 space-y-1.5">
                            <div className="flex flex-wrap gap-1">
                              <button
                                type="button"
                                onClick={() =>
                                  setEditPerms((prev) =>
                                    STAFF_PERMISSIONS.every((p) => prev.includes(p))
                                      ? ['Hostels']
                                      : [...STAFF_PERMISSIONS]
                                  )
                                }
                                className={`px-2 py-0.5 text-[11px] font-semibold rounded border ${
                                  STAFF_PERMISSIONS.every((p) => editPerms.includes(p))
                                    ? 'bg-emerald-700 text-white border-emerald-700'
                                    : 'bg-slate-900 text-white border-slate-900'
                                }`}
                              >
                                All
                              </button>
                              {STAFF_PERMISSIONS.map((perm) => {
                                const active = editPerms.includes(perm);
                                return (
                                  <button
                                    key={perm}
                                    type="button"
                                    onClick={() => toggleEditPerm(perm)}
                                    className={`px-2 py-0.5 text-[11px] font-medium rounded border ${
                                      active
                                        ? 'bg-blue-700 text-white border-blue-700'
                                        : 'bg-white text-slate-700 border-slate-200'
                                    }`}
                                  >
                                    {perm}
                                  </button>
                                );
                              })}
                            </div>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={busyKey === `staff_scope_${s.id}`}
                                onClick={() => void handleSaveStaffScope(s)}
                                className="px-2 py-0.5 text-[11px] font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded disabled:opacity-50"
                              >
                                Save
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingScopeId(null)}
                                className="px-2 py-0.5 text-[11px] text-slate-600 hover:text-slate-900"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="flex items-center gap-1.5 mt-0.5">
                            {STAFF_PERMISSIONS.every((p) => s.permissions.includes(p)) ? (
                              <span
                                title={s.permissions.join(' · ')}
                                className="text-[11px] font-semibold text-emerald-700"
                              >
                                All Operational Scope
                              </span>
                            ) : (
                              <span className="text-[11px] text-slate-500">
                                {s.permissions.join(' · ')}
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() => startEditScope(s)}
                              aria-label={`Edit operational scope for ${s.name}`}
                              title="Edit operational scope"
                              className="p-0.5 text-slate-400 hover:text-blue-700 rounded"
                            >
                              <Pencil className="w-3 h-3" />
                            </button>
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-semibold text-slate-900">{s.role}</p>
                        {editingTerritoryId === s.id ? (
                          <div className="mt-1.5 space-y-1.5 min-w-[185px]">
                            <select
                              aria-label={`Edit state for ${s.name}`}
                              value={editState}
                              onChange={(e) => {
                                const nextState = e.target.value;
                                setEditState(nextState);
                                setEditDistrict(ALL_DISTRICTS_OPTION);
                                setEditRegion(resolveTerritoryRegion(nextState));
                              }}
                              className="w-full px-2 py-1 text-[11px] bg-white border border-slate-300 rounded-md"
                            >
                              <option value={ALL_INDIA_TERRITORY}>All India</option>
                              {ALL_INDIAN_STATES_AND_UTS.map((st) => (
                                <option key={st} value={st}>
                                  {st}
                                </option>
                              ))}
                            </select>
                            <select
                              aria-label={`Edit district for ${s.name}`}
                              value={
                                editState === ALL_INDIA_TERRITORY
                                  ? ALL_DISTRICTS_OPTION
                                  : editDistrict
                              }
                              disabled={editState === ALL_INDIA_TERRITORY}
                              onChange={(e) => setEditDistrict(e.target.value)}
                              className="w-full px-2 py-1 text-[11px] bg-white border border-slate-300 rounded-md disabled:bg-slate-100 disabled:text-slate-500"
                            >
                              <option value={ALL_DISTRICTS_OPTION}>
                                {editState === ALL_INDIA_TERRITORY
                                  ? 'All of India'
                                  : 'All Districts'}
                              </option>
                              {editDistrictOptions.map((d) => (
                                <option key={d} value={d}>
                                  {d}
                                </option>
                              ))}
                            </select>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={busyKey === `staff_territory_${s.id}`}
                                onClick={() => void handleSaveStaffTerritory(s)}
                                className="px-2 py-0.5 text-[11px] font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded disabled:opacity-50"
                              >
                                Save
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingTerritoryId(null)}
                                className="px-2 py-0.5 text-[11px] text-slate-600 hover:text-slate-900"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="flex items-center gap-1.5 text-slate-500">
                            <span>{formatTerritoryLabel(s.city, s.region)}</span>
                            <button
                              type="button"
                              onClick={() => startEditTerritory(s)}
                              aria-label={`Edit assigned territory for ${s.name}`}
                              title="Change assigned city / state / district"
                              className="p-0.5 text-slate-400 hover:text-blue-700 rounded"
                            >
                              <Pencil className="w-3 h-3" />
                            </button>
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-col items-start gap-1.5">
                          <span
                            className={`text-[11px] font-semibold ${
                              isAuthorized
                                ? 'text-emerald-700'
                                : authSt === 'Suspended'
                                ? 'text-red-700'
                                : 'text-amber-700'
                            }`}
                          >
                            {authSt}
                            {s.authUid ? ' · Linked' : ''}
                          </span>
                          <div className="flex items-center gap-1.5">
                            {!isAuthorized ? (
                              <button
                                type="button"
                                disabled={busyKey === `staff_auth_${s.id}`}
                                onClick={() => void handleUpdateStaffAuth(s, 'Authorized')}
                                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-md"
                              >
                                <ShieldCheck className="w-3 h-3" />
                                Authorize
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={busyKey === `staff_auth_${s.id}`}
                                onClick={() => void handleUpdateStaffAuth(s, 'Suspended')}
                                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 disabled:opacity-50 rounded-md"
                              >
                                <ShieldAlert className="w-3 h-3" />
                                Revoke
                              </button>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                        <div className="inline-flex flex-col items-end gap-1">
                          {onViewStaffTasks ? (
                            <button
                              type="button"
                              onClick={() => onViewStaffTasks(s.id)}
                              title={`View all tasks assigned to ${s.name}`}
                              className="inline-flex items-center gap-1 px-2 py-1 text-xs font-semibold text-blue-700 hover:bg-blue-50 rounded-md"
                            >
                              <span>{openCount}</span>
                              <span className="font-sans text-[11px] font-medium underline">
                                View
                              </span>
                            </button>
                          ) : (
                            openCount
                          )}
                          {onReviewStaffWork && (
                            <button
                              type="button"
                              onClick={() => onReviewStaffWork(s.id)}
                              title={`Review all work completed by ${s.name}`}
                              className="font-sans px-2 py-0.5 text-[11px] font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-md whitespace-nowrap"
                            >
                              Review Work
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <select
                          aria-label={`Status for ${s.name}`}
                          value={s.status}
                          disabled={busyKey === `staff_upd_${s.id}`}
                          onChange={(e) =>
                            void handleUpdateStaffStatus(s, e.target.value as StaffStatus)
                          }
                          className={`px-2 py-1 text-xs font-semibold bg-white border border-slate-200 rounded-md ${
                            s.status === 'Active'
                              ? 'text-emerald-700'
                              : s.status === 'On Leave'
                              ? 'text-amber-700'
                              : 'text-slate-500'
                          }`}
                        >
                          {STAFF_STATUSES.map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          disabled={busyKey === `staff_del_${s.id}`}
                          onClick={() => void handleDeleteStaff(s)}
                          title="Remove staff member"
                          className="p-1.5 text-red-700 hover:bg-red-50 rounded-lg"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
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
