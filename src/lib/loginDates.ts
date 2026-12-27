import type { AppSettings } from '../types/campus';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Returns local calendar date formatted as YYYY-MM-DD.
 */
export function getTodayIsoDate(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Returns local 24-hour HH:mm time label for audit logs.
 */
export function getCurrentTimeLabel(date: Date = new Date()): string {
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
}

/**
 * Adds or subtracts whole calendar days from a YYYY-MM-DD date string.
 */
export function shiftIsoDate(baseIso: string, deltaDays: number): string {
  const [y, m, d] = baseIso.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, (d || 1) + deltaDays);
  return getTodayIsoDate(dt);
}

/**
 * Formats YYYY-MM-DD as a clean readable date (e.g., "15 Dec 2026").
 */
export function formatDateFriendly(isoDate: string): string {
  if (!ISO_DATE_RE.test(isoDate)) return isoDate || 'Not set';
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export type LoginScheduleStatus = 'always-open' | 'open' | 'upcoming' | 'expired';

export interface LoginDateAccessEvaluation {
  allowed: boolean;
  status: LoginScheduleStatus;
  todayIso: string;
  startDate: string;
  endDate: string;
  daysUntilOpen: number | null;
  daysRemaining: number | null;
  windowLabel: string;
  closedMessage: string;
}

function diffDays(fromIso: string, toIso: string): number {
  const [fy, fm, fd] = fromIso.split('-').map(Number);
  const [ty, tm, td] = toIso.split('-').map(Number);
  const fromUtc = Date.UTC(fy, fm - 1, fd);
  const toUtc = Date.UTC(ty, tm - 1, td);
  return Math.round((toUtc - fromUtc) / (24 * 60 * 60 * 1000));
}

/**
 * Evaluates whether non-admin users are currently permitted to sign in
 * based on the Admin-configured date window.
 */
export function evaluateLoginDateAccess(
  settings: Pick<
    AppSettings,
    | 'loginDateControlEnabled'
    | 'loginAccessStartDate'
    | 'loginAccessEndDate'
    | 'loginClosedMessage'
  >,
  todayIso: string = getTodayIsoDate()
): LoginDateAccessEvaluation {
  const startDate = ISO_DATE_RE.test(settings.loginAccessStartDate || '')
    ? settings.loginAccessStartDate
    : '';
  const endDate = ISO_DATE_RE.test(settings.loginAccessEndDate || '')
    ? settings.loginAccessEndDate
    : '';
  const closedMessage =
    (settings.loginClosedMessage || '').trim() ||
    'App login is currently outside the scheduled access dates. Please return during the open window.';

  if (!settings.loginDateControlEnabled || (!startDate && !endDate)) {
    return {
      allowed: true,
      status: 'always-open',
      todayIso,
      startDate,
      endDate,
      daysUntilOpen: null,
      daysRemaining: null,
      windowLabel: 'Open on all dates',
      closedMessage,
    };
  }

  const windowLabel =
    startDate && endDate
      ? `${formatDateFriendly(startDate)} – ${formatDateFriendly(endDate)}`
      : startDate
      ? `From ${formatDateFriendly(startDate)} onwards`
      : `Until ${formatDateFriendly(endDate)}`;

  if (startDate && todayIso < startDate) {
    return {
      allowed: false,
      status: 'upcoming',
      todayIso,
      startDate,
      endDate,
      daysUntilOpen: Math.max(1, diffDays(todayIso, startDate)),
      daysRemaining: null,
      windowLabel,
      closedMessage,
    };
  }

  if (endDate && todayIso > endDate) {
    return {
      allowed: false,
      status: 'expired',
      todayIso,
      startDate,
      endDate,
      daysUntilOpen: null,
      daysRemaining: 0,
      windowLabel,
      closedMessage,
    };
  }

  return {
    allowed: true,
    status: 'open',
    todayIso,
    startDate,
    endDate,
    daysUntilOpen: 0,
    daysRemaining: endDate ? Math.max(0, diffDays(todayIso, endDate)) : null,
    windowLabel,
    closedMessage,
  };
}
