import type {
  AdminStaffMember,
  AdminTask,
  PartnerApplication,
  StayRequest,
  TaskAdminReviewStatus,
} from '../types/campus';
import { normalizeStaffEmail } from './staffAccess';

export interface StaffWorkSummary {
  staff: AdminStaffMember;
  totalTasks: number;
  pendingTasks: number;
  inProgressTasks: number;
  awaitingReviewTasks: number;
  completedTasks: number;
  overdueTasks: number;
  approvedTasks: number;
  changesRequestedTasks: number;
  completionRate: number;
  totalRequests: number;
  openRequests: number;
  resolvedRequests: number;
  totalKycReviews: number;
  approvedKyc: number;
  rejectedKyc: number;
  needsAdminAttention: number;
}

export type ReviewQueueFilter =
  | 'all'
  | 'awaiting_review'
  | 'changes_requested'
  | 'approved'
  | 'overdue'
  | 'open';

export function getTodayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export function isTaskOverdue(
  task: Pick<AdminTask, 'dueDate' | 'status'>,
  todayIso: string = getTodayIso()
): boolean {
  if (task.status === 'Completed') return false;
  const due = (task.dueDate ?? '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) return false;
  return due < todayIso;
}

export function getEffectiveTaskReviewStatus(
  task: Pick<AdminTask, 'status' | 'adminReviewStatus'>
): TaskAdminReviewStatus {
  if (
    task.adminReviewStatus === 'Approved' ||
    task.adminReviewStatus === 'Changes Requested' ||
    task.adminReviewStatus === 'Pending Review'
  ) {
    return task.adminReviewStatus;
  }
  return task.status === 'Completed' ? 'Approved' : 'Pending Review';
}

export function taskBelongsToStaff(
  task: Pick<AdminTask, 'assignedStaffId' | 'assignedStaffEmailLower'>,
  staff: Pick<AdminStaffMember, 'id' | 'email' | 'emailLower'>
): boolean {
  if (task.assignedStaffId && task.assignedStaffId === staff.id) return true;
  const staffEmail = normalizeStaffEmail(staff.emailLower || staff.email);
  const taskEmail = normalizeStaffEmail(task.assignedStaffEmailLower);
  return Boolean(staffEmail && taskEmail && staffEmail === taskEmail);
}

export function stayRequestBelongsToStaff(
  req: Pick<StayRequest, 'assignedStaffId' | 'assignedStaffEmailLower'>,
  staff: Pick<AdminStaffMember, 'id' | 'email' | 'emailLower'>
): boolean {
  if (req.assignedStaffId && req.assignedStaffId === staff.id) return true;
  const staffEmail = normalizeStaffEmail(staff.emailLower || staff.email);
  const reqEmail = normalizeStaffEmail(req.assignedStaffEmailLower);
  return Boolean(staffEmail && reqEmail && staffEmail === reqEmail);
}

export function kycReviewBelongsToStaff(
  app: Pick<PartnerApplication, 'reviewedByEmail' | 'verificationStatus'>,
  staff: Pick<AdminStaffMember, 'email' | 'emailLower'>
): boolean {
  if (app.verificationStatus === 'Pending Verification') return false;
  const staffEmail = normalizeStaffEmail(staff.emailLower || staff.email);
  const reviewerEmail = normalizeStaffEmail(app.reviewedByEmail);
  return Boolean(staffEmail && reviewerEmail && staffEmail === reviewerEmail);
}

export function isTaskAwaitingAdminReview(
  task: Pick<AdminTask, 'status' | 'adminReviewStatus'>
): boolean {
  if (task.status === 'Review') return true;
  if (task.status === 'Completed' && task.adminReviewStatus === 'Pending Review') return true;
  return false;
}

export function buildStaffWorkSummaries(params: {
  staff: AdminStaffMember[];
  tasks: AdminTask[];
  stayRequests: StayRequest[];
  partnerApplications: PartnerApplication[];
  todayIso?: string;
}): StaffWorkSummary[] {
  const todayIso = params.todayIso ?? getTodayIso();

  return params.staff
    .map((member) => {
      const memberTasks = params.tasks.filter((t) => taskBelongsToStaff(t, member));
      const pendingTasks = memberTasks.filter((t) => t.status === 'Pending').length;
      const inProgressTasks = memberTasks.filter((t) => t.status === 'In Progress').length;
      const awaitingReviewTasks = memberTasks.filter((t) => isTaskAwaitingAdminReview(t)).length;
      const completedTasks = memberTasks.filter((t) => t.status === 'Completed').length;
      const overdueTasks = memberTasks.filter((t) => isTaskOverdue(t, todayIso)).length;
      const approvedTasks = memberTasks.filter(
        (t) => t.adminReviewStatus === 'Approved'
      ).length;
      const changesRequestedTasks = memberTasks.filter(
        (t) => t.adminReviewStatus === 'Changes Requested'
      ).length;
      const completionRate =
        memberTasks.length > 0 ? Math.round((completedTasks / memberTasks.length) * 100) : 0;

      const memberRequests = params.stayRequests.filter((r) =>
        stayRequestBelongsToStaff(r, member)
      );
      const openRequests = memberRequests.filter(
        (r) => r.status !== 'Closed' && r.status !== 'Cancelled'
      ).length;
      const resolvedRequests = memberRequests.length - openRequests;

      const memberKycs = params.partnerApplications.filter((a) =>
        kycReviewBelongsToStaff(a, member)
      );
      const approvedKyc = memberKycs.filter((a) => a.verificationStatus === 'Approved').length;
      const rejectedKyc = memberKycs.filter((a) => a.verificationStatus === 'Rejected').length;

      return {
        staff: member,
        totalTasks: memberTasks.length,
        pendingTasks,
        inProgressTasks,
        awaitingReviewTasks,
        completedTasks,
        overdueTasks,
        approvedTasks,
        changesRequestedTasks,
        completionRate,
        totalRequests: memberRequests.length,
        openRequests,
        resolvedRequests,
        totalKycReviews: memberKycs.length,
        approvedKyc,
        rejectedKyc,
        needsAdminAttention: awaitingReviewTasks + overdueTasks,
      };
    })
    .sort(
      (a, b) =>
        b.needsAdminAttention - a.needsAdminAttention ||
        b.totalTasks - a.totalTasks ||
        a.staff.name.localeCompare(b.staff.name)
    );
}

export function filterTasksForAdminReview(params: {
  tasks: AdminTask[];
  staffMember: AdminStaffMember | null;
  filter: ReviewQueueFilter;
  query?: string;
  todayIso?: string;
}): AdminTask[] {
  const todayIso = params.todayIso ?? getTodayIso();
  const q = (params.query ?? '').trim().toLowerCase();

  return params.tasks
    .filter((t) => {
      if (params.staffMember && !taskBelongsToStaff(t, params.staffMember)) return false;

      if (params.filter === 'awaiting_review' && !isTaskAwaitingAdminReview(t)) return false;
      if (params.filter === 'changes_requested' && t.adminReviewStatus !== 'Changes Requested') {
        return false;
      }
      if (params.filter === 'approved' && t.adminReviewStatus !== 'Approved') return false;
      if (params.filter === 'overdue' && !isTaskOverdue(t, todayIso)) return false;
      if (params.filter === 'open' && t.status === 'Completed') return false;

      if (!q) return true;
      return `${t.title} ${t.description} ${t.category} ${t.city} ${t.assignedStaffName} ${
        t.staffWorkNote || ''
      } ${t.adminReviewNote || ''}`
        .toLowerCase()
        .includes(q);
    })
    .sort((a, b) => {
      const aWait = isTaskAwaitingAdminReview(a) ? 0 : 1;
      const bWait = isTaskAwaitingAdminReview(b) ? 0 : 1;
      if (aWait !== bWait) return aWait - bWait;
      const aOver = isTaskOverdue(a, todayIso) ? 0 : 1;
      const bOver = isTaskOverdue(b, todayIso) ? 0 : 1;
      if (aOver !== bOver) return aOver - bOver;
      return (a.dueDate || '').localeCompare(b.dueDate || '');
    });
}
