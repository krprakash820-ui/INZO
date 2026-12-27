import type { StayRequest, StayRequestPropertyType, StayRequestStatus } from '../types/campus';
import { isOpenStayRequest } from './stayRequests';

export const PARTNER_STATE_ALERT_STORAGE_PREFIX = 'inzo_partner_state_alerts_';
const MAX_TRACKED_SEEN_IDS = 200;

export interface PartnerStateAlertPrefs {
  preferredState: string;
  alertsEnabled: boolean;
  soundEnabled: boolean;
  seenRequestIds: string[];
}

export const DEFAULT_PARTNER_STATE_ALERT_PREFS: PartnerStateAlertPrefs = {
  preferredState: '',
  alertsEnabled: true,
  soundEnabled: true,
  seenRequestIds: [],
};

export type PartnerLeadScopeFilter = 'all' | 'unclaimed' | 'mine' | 'same_state';

export function normalizeStateKey(state: string | null | undefined): string {
  return (state ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

export function isSameState(
  requestState: string | null | undefined,
  targetState: string | null | undefined
): boolean {
  const reqKey = normalizeStateKey(requestState);
  const targetKey = normalizeStateKey(targetState);
  if (!reqKey || !targetKey || targetKey === 'all' || targetKey === 'all states') {
    return false;
  }
  return reqKey === targetKey;
}

export function detectNewSameStateRequests<
  T extends Pick<StayRequest, 'id' | 'state' | 'status'>
>(
  previousSeenIds: ReadonlySet<string>,
  requests: readonly T[],
  preferredState: string
): T[] {
  const stateKey = normalizeStateKey(preferredState);
  if (!stateKey || stateKey === 'all' || stateKey === 'all states') {
    return [];
  }
  return requests.filter(
    (req) =>
      isOpenStayRequest(req.status) &&
      isSameState(req.state, preferredState) &&
      !previousSeenIds.has(req.id)
  );
}

export function countOpenRequestsByState<
  T extends Pick<StayRequest, 'state' | 'status'>
>(requests: readonly T[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const req of requests) {
    if (!isOpenStayRequest(req.status)) continue;
    const key = normalizeStateKey(req.state);
    if (!key) continue;
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

export function mergeSeenRequestIds(
  existing: readonly string[],
  incoming: readonly string[]
): string[] {
  const merged = new Set<string>();
  for (const id of incoming) {
    if (id) merged.add(id);
  }
  for (const id of existing) {
    if (id) merged.add(id);
    if (merged.size >= MAX_TRACKED_SEEN_IDS) break;
  }
  return Array.from(merged).slice(0, MAX_TRACKED_SEEN_IDS);
}

export interface PartnerLeadFilterCriteria {
  partnerUid: string;
  searchQuery: string;
  stateFilter: string;
  cityFilter: string;
  scopeFilter: PartnerLeadScopeFilter;
  preferredState: string;
  statusFilter: 'All' | StayRequestStatus;
  typeFilter: 'All' | StayRequestPropertyType;
}

export function filterPartnerStayRequests<
  T extends Pick<
    StayRequest,
    | 'requestRef'
    | 'city'
    | 'state'
    | 'locality'
    | 'propertyType'
    | 'requesterName'
    | 'notes'
    | 'partnerNote'
    | 'status'
    | 'claimedPartnerId'
  >
>(requests: readonly T[], criteria: PartnerLeadFilterCriteria): T[] {
  const q = criteria.searchQuery.trim().toLowerCase();
  const cityKey = criteria.cityFilter.trim().toLowerCase();
  const hasStateFilter =
    criteria.stateFilter !== '' && criteria.stateFilter !== 'All';
  const hasCityFilter = cityKey !== '' && cityKey !== 'all';

  return requests.filter((r) => {
    if (criteria.scopeFilter === 'mine' && r.claimedPartnerId !== criteria.partnerUid) {
      return false;
    }
    if (criteria.scopeFilter === 'unclaimed' && r.claimedPartnerId) {
      return false;
    }
    if (
      criteria.scopeFilter === 'same_state' &&
      !isSameState(r.state, criteria.preferredState)
    ) {
      return false;
    }
    if (hasStateFilter && !isSameState(r.state, criteria.stateFilter)) {
      return false;
    }
    if (hasCityFilter && r.city.trim().toLowerCase() !== cityKey) {
      return false;
    }
    if (criteria.statusFilter !== 'All' && r.status !== criteria.statusFilter) {
      return false;
    }
    if (criteria.typeFilter !== 'All' && r.propertyType !== criteria.typeFilter) {
      return false;
    }
    if (!q) return true;
    return `${r.requestRef} ${r.city} ${r.state} ${r.locality} ${r.propertyType} ${r.requesterName} ${r.notes} ${r.partnerNote || ''}`
      .toLowerCase()
      .includes(q);
  });
}

function getStorageKey(uid: string): string {
  return `${PARTNER_STATE_ALERT_STORAGE_PREFIX}${uid.trim()}`;
}

export function readPartnerStateAlertPrefs(uid: string): PartnerStateAlertPrefs {
  if (typeof window === 'undefined' || !uid.trim()) {
    return { ...DEFAULT_PARTNER_STATE_ALERT_PREFS };
  }
  try {
    const raw = window.localStorage.getItem(getStorageKey(uid));
    if (!raw) return { ...DEFAULT_PARTNER_STATE_ALERT_PREFS };
    const parsed = JSON.parse(raw) as Partial<PartnerStateAlertPrefs>;
    return {
      preferredState: typeof parsed.preferredState === 'string' ? parsed.preferredState.trim() : '',
      alertsEnabled: parsed.alertsEnabled !== false,
      soundEnabled: parsed.soundEnabled !== false,
      seenRequestIds: Array.isArray(parsed.seenRequestIds)
        ? parsed.seenRequestIds
            .filter((item): item is string => typeof item === 'string' && item.length > 0)
            .slice(0, MAX_TRACKED_SEEN_IDS)
        : [],
    };
  } catch {
    return { ...DEFAULT_PARTNER_STATE_ALERT_PREFS };
  }
}

export function writePartnerStateAlertPrefs(
  uid: string,
  prefs: PartnerStateAlertPrefs
): void {
  if (typeof window === 'undefined' || !uid.trim()) return;
  try {
    window.localStorage.setItem(
      getStorageKey(uid),
      JSON.stringify({
        preferredState: prefs.preferredState.trim(),
        alertsEnabled: Boolean(prefs.alertsEnabled),
        soundEnabled: Boolean(prefs.soundEnabled),
        seenRequestIds: prefs.seenRequestIds.slice(0, MAX_TRACKED_SEEN_IDS),
      })
    );
  } catch {
    // Ignore storage write errors in restricted contexts
  }
}
