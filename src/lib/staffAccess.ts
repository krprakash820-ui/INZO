import type {
  AdminStaffMember,
  AdminTask,
  StaffAuthorizationStatus,
  TaskStatus,
} from '../types/campus';

const EMAIL_SIMPLE_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function normalizeStaffEmail(email: string | null | undefined): string {
  return (email ?? '').trim().toLowerCase().slice(0, 160);
}

export function isValidStaffEmail(email: string | null | undefined): boolean {
  const clean = normalizeStaffEmail(email);
  return clean.length >= 5 && clean.length <= 160 && EMAIL_SIMPLE_RE.test(clean);
}

export function getEffectiveAuthorizationStatus(
  member: Pick<AdminStaffMember, 'authorizationStatus'>
): StaffAuthorizationStatus {
  if (
    member.authorizationStatus === 'Authorized' ||
    member.authorizationStatus === 'Pending Approval' ||
    member.authorizationStatus === 'Suspended'
  ) {
    return member.authorizationStatus;
  }
  return 'Pending Approval';
}

export type StaffAccessStateKind =
  | 'unverified'
  | 'unregistered'
  | 'pending_approval'
  | 'suspended'
  | 'inactive'
  | 'authorized';

export interface StaffAccessEvaluation {
  state: StaffAccessStateKind;
  canWork: boolean;
  message: string;
}

/**
 * Evaluates whether a signed-in user email is registered by Admin,
 * explicitly authorized, and active to handle assigned multi-tasks.
 */
export function resolveStaffAccessState(params: {
  emailVerified: boolean;
  signedInEmail: string | null | undefined;
  staffMember: AdminStaffMember | null;
}): StaffAccessEvaluation {
  const normalized = normalizeStaffEmail(params.signedInEmail);
  if (!params.emailVerified || !normalized) {
    return {
      state: 'unverified',
      canWork: false,
      message: 'Sign in with a verified Google work email to access the Staff Portal.',
    };
  }

  const member = params.staffMember;
  if (!member) {
    return {
      state: 'unregistered',
      canWork: false,
      message: `${normalized} is not registered in the INZO staff directory. Ask the Admin to create your staff account first.`,
    };
  }

  const memberEmail = normalizeStaffEmail(member.emailLower || member.email);
  if (memberEmail !== normalized) {
    return {
      state: 'unregistered',
      canWork: false,
      message: 'Signed-in email does not match the registered staff account.',
    };
  }

  const authStatus = getEffectiveAuthorizationStatus(member);
  if (authStatus === 'Suspended') {
    return {
      state: 'suspended',
      canWork: false,
      message: 'Your staff access has been suspended by Admin. Please contact your administrator.',
    };
  }

  if (authStatus !== 'Authorized') {
    return {
      state: 'pending_approval',
      canWork: false,
      message:
        'Your email account is registered and waiting for Admin authorization. Once Admin approves your access, your assigned tasks will appear here.',
    };
  }

  if (member.status !== 'Active') {
    return {
      state: 'inactive',
      canWork: false,
      message: `Your staff status is currently "${member.status}". Ask Admin to mark your account Active to work on tasks.`,
    };
  }

  return {
    state: 'authorized',
    canWork: true,
    message: 'Authorized by Admin. You can update progress and complete your assigned tasks.',
  };
}

export function findStaffDuplicateByEmail(
  staffList: AdminStaffMember[],
  email: string
): AdminStaffMember | null {
  const target = normalizeStaffEmail(email);
  if (!target) return null;
  return (
    staffList.find(
      (member) => normalizeStaffEmail(member.emailLower || member.email) === target
    ) ?? null
  );
}

export function filterTasksForStaff(
  tasks: AdminTask[],
  staffId: string,
  staffEmail: string
): AdminTask[] {
  const emailLower = normalizeStaffEmail(staffEmail);
  return tasks.filter(
    (task) =>
      task.assignedStaffId === staffId ||
      (Boolean(emailLower) &&
        normalizeStaffEmail(task.assignedStaffEmailLower) === emailLower)
  );
}

export function isAllowedStaffTaskStatus(status: string): status is TaskStatus {
  return (
    status === 'Pending' ||
    status === 'In Progress' ||
    status === 'Review' ||
    status === 'Completed'
  );
}
