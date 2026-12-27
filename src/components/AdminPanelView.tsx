import { useCallback, useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  Briefcase,
  Building2,
  CalendarCheck,
  Check,
  CheckCircle2,
  CheckSquare,
  ClipboardCheck,
  ClipboardList,
  CreditCard,
  Download,
  Edit3,
  Eye,
  EyeOff,
  Film,
  Image as ImageIcon,
  LayoutDashboard,
  Loader2,
  Mail,
  MapPin,
  MessageSquare,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Scale,
  Search,
  Settings,
  ShieldCheck,
  Square,
  Star,
  Trash2,
  UserCheck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { HOSTEL_CATALOG, formatINR, isSafeHostelMediaUrl } from '../data/hostels';
import {
  OperationType,
  clampText,
  db,
  handleFirestoreError,
} from '../lib/firebase';
import {
  formatHostelDurationLabel,
  getHostelBookingDueAmount,
  isShortStayBooking,
} from '../lib/hostelStayDuration';
import { buildActivePartnerAccessPayload } from '../lib/partnerAuthorization';
import {
  DEFAULT_APP_SETTINGS,
  type AdminStaffMember,
  type AdminTask,
  type AppSettings,
  type BillingCycle,
  type ChatConversation,
  type HostelBooking,
  type HostelReview,
  type LoginRole,
  type OwnerHostelRecord,
  type OwnerPlanTier,
  type OwnerSubscription,
  type RoommateProfile,
  type UploadedMediaItem,
  type UserPrivateProfile,
} from '../types/campus';
import {
  DEFAULT_ANNUAL_DISCOUNT_PERCENT,
  clampAnnualDiscountPercent,
  computePlanPricingBreakdown,
  parsePlansConfigMap,
  serializePlansConfigMap,
} from '../lib/subscriptionPlans';
import { AdminStaffTasksPanel } from './AdminStaffTasksPanel';
import { AdminStaffWorkReviewPanel } from './AdminStaffWorkReviewPanel';
import { AdminGrievancesPanel } from './AdminGrievancesPanel';
import { isTaskAwaitingAdminReview } from '../lib/staffWorkReview';
import { AdminStayRequestsPanel } from './AdminStayRequestsPanel';
import { SafeImage } from './SafeImage';
import { AdminPartnerEarningsPanel } from './AdminPartnerEarningsPanel';
import { PartnerKycQueuePanel } from './PartnerKycQueuePanel';
import { AdminRazorpayStatusCard } from './AdminRazorpayStatusCard';
import {
  AdminSubscriptionsOffersPanel,
  type ManualSubscriptionInput,
  type PartnerAccessSnapshot,
} from './AdminSubscriptionsOffersPanel';
import { GoogleWorkspaceHub } from './GoogleWorkspaceHub';

type AdminSection =
  | 'overview'
  | 'workspace'
  | 'requests'
  | 'partner_earnings'
  | 'tasks'
  | 'staff_review'
  | 'staff'
  | 'grievances'
  | 'hostels'
  | 'bookings'
  | 'subscriptions'
  | 'students'
  | 'reviews'
  | 'chats'
  | 'media'
  | 'controls';

interface AdminPanelViewProps {
  user: User | null;
  activeRole?: LoginRole | null;
  isAdmin: boolean;
  isPrimaryAdmin: boolean;
  appSettings: AppSettings;
  onSaveAppSettings: (next: Omit<AppSettings, 'updatedBy' | 'updatedAt'>) => Promise<void>;
  onOpenOwnerModal: () => void;
  onDataMutated: () => Promise<void>;
  onSignIn: () => void;
  onSwitchToAdminLogin?: () => void;
}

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

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function AdminPanelView({
  user,
  activeRole = 'admin',
  isAdmin,
  isPrimaryAdmin,
  appSettings,
  onSaveAppSettings,
  onOpenOwnerModal,
  onDataMutated,
  onSignIn,
  onSwitchToAdminLogin,
}: AdminPanelViewProps) {
  const [section, setSection] = useState<AdminSection>('overview');
  const [loading, setLoading] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState('');
  const [errorNotice, setErrorNotice] = useState('');

  // Live collections
  const [hostels, setHostels] = useState<OwnerHostelRecord[]>([]);
  const [bookings, setBookings] = useState<HostelBooking[]>([]);
  const [subscriptions, setSubscriptions] = useState<OwnerSubscription[]>([]);
  const [partnerAccessByUid, setPartnerAccessByUid] = useState<
    Record<string, PartnerAccessSnapshot>
  >({});
  const [profiles, setProfiles] = useState<RoommateProfile[]>([]);
  const [privateUsers, setPrivateUsers] = useState<UserPrivateProfile[]>([]);
  const [reviews, setReviews] = useState<HostelReview[]>([]);
  const [conversations, setConversations] = useState<ChatConversation[]>([]);
  const [staff, setStaff] = useState<AdminStaffMember[]>([]);
  const [tasks, setTasks] = useState<AdminTask[]>([]);
  const [openGrievancesCount, setOpenGrievancesCount] = useState<number>(0);
  const [openRequestsCount, setOpenRequestsCount] = useState<number>(0);
  const [pendingPartnerEarningsCount, setPendingPartnerEarningsCount] = useState<number>(0);
  const [taskStaffPreFilter, setTaskStaffPreFilter] = useState<string>('all');
  const [reviewStaffPreFilter, setReviewStaffPreFilter] = useState<string>('all');
  const [mediaItems, setMediaItems] = useState<UploadedMediaItem[]>([]);
  const [mediaError, setMediaError] = useState('');

  // Multi-select bulk action state
  const [selectedHostelIds, setSelectedHostelIds] = useState<string[]>([]);
  const [selectedBookingIds, setSelectedBookingIds] = useState<string[]>([]);

  // Search & filters
  const [hostelQuery, setHostelQuery] = useState('');
  const [hostelStatusFilter, setHostelStatusFilter] = useState<'all' | 'active' | 'paused'>('all');
  const [bookingQuery, setBookingQuery] = useState('');
  const [bookingStatusFilter, setBookingStatusFilter] = useState<'all' | 'Confirmed' | 'Cancelled'>('all');
  const [studentQuery, setStudentQuery] = useState('');
  const [reviewQuery, setReviewQuery] = useState('');

  // Inline hostel editor state
  const [editingHostel, setEditingHostel] = useState<{
    id: string;
    name: string;
    triplePrice: number;
    twinPrice: number;
    singlePrice: number;
    availableBeds: number;
  } | null>(null);

  // Inline booking editor state
  const [editingBooking, setEditingBooking] = useState<{
    id: string;
    moveInDate: string;
    durationMonths: number;
    monthlyRent: number;
  } | null>(null);

  // Global Platform Settings draft
  const [settingsDraft, setSettingsDraft] = useState<Omit<AppSettings, 'updatedBy' | 'updatedAt'>>({
    maintenanceBanner: appSettings.maintenanceBanner,
    allowNewBookings: appSettings.allowNewBookings,
    allowOwnerRegistrations: appSettings.allowOwnerRegistrations,
    allowReviews: appSettings.allowReviews,
    starterMonthlyINR: appSettings.starterMonthlyINR,
    growthMonthlyINR: appSettings.growthMonthlyINR,
    chainMonthlyINR: appSettings.chainMonthlyINR,
    supportContact: appSettings.supportContact,
    loginDateControlEnabled: appSettings.loginDateControlEnabled,
    loginAccessStartDate: appSettings.loginAccessStartDate,
    loginAccessEndDate: appSettings.loginAccessEndDate,
    loginClosedMessage: appSettings.loginClosedMessage,
    annualDiscountPercent: appSettings.annualDiscountPercent ?? DEFAULT_ANNUAL_DISCOUNT_PERCENT,
    offersBannerText: appSettings.offersBannerText ?? '',
    plansConfigJson: appSettings.plansConfigJson ?? '',
    promoCodesJson: appSettings.promoCodesJson ?? '',
  });

  useEffect(() => {
    setSettingsDraft({
      maintenanceBanner: appSettings.maintenanceBanner,
      allowNewBookings: appSettings.allowNewBookings,
      allowOwnerRegistrations: appSettings.allowOwnerRegistrations,
      allowReviews: appSettings.allowReviews,
      starterMonthlyINR: appSettings.starterMonthlyINR,
      growthMonthlyINR: appSettings.growthMonthlyINR,
      chainMonthlyINR: appSettings.chainMonthlyINR,
      supportContact: appSettings.supportContact,
      loginDateControlEnabled: appSettings.loginDateControlEnabled,
      loginAccessStartDate: appSettings.loginAccessStartDate,
      loginAccessEndDate: appSettings.loginAccessEndDate,
      loginClosedMessage: appSettings.loginClosedMessage,
      annualDiscountPercent: appSettings.annualDiscountPercent ?? DEFAULT_ANNUAL_DISCOUNT_PERCENT,
      offersBannerText: appSettings.offersBannerText ?? '',
      plansConfigJson: appSettings.plansConfigJson ?? '',
      promoCodesJson: appSettings.promoCodesJson ?? '',
    });
  }, [appSettings]);

  const loadAllAdminData = useCallback(async () => {
    if (!user || !isAdmin || activeRole !== 'admin') return;
    setLoading(true);
    setErrorNotice('');
    setMediaError('');

    try {
      const [
        hostelsSnap,
        bookingsSnap,
        subsSnap,
        profilesSnap,
        usersSnap,
        reviewsSnap,
        convsSnap,
        staffSnap,
        tasksSnap,
      ] = await Promise.all([
        getDocs(query(collection(db, 'owner_hostels'), limit(100))),
        getDocs(query(collection(db, 'bookings'), limit(100))),
        getDocs(query(collection(db, 'owner_subscriptions'), limit(100))),
        getDocs(query(collection(db, 'roommate_profiles'), limit(100))),
        getDocs(query(collection(db, 'users'), limit(100))),
        getDocs(query(collection(db, 'reviews'), limit(100))),
        getDocs(query(collection(db, 'conversations'), limit(100))),
        getDocs(query(collection(db, 'admin_staff'), limit(100))),
        getDocs(query(collection(db, 'admin_tasks'), limit(100))),
      ]);

      setHostels(
        hostelsSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<OwnerHostelRecord, 'id'>) }))
          .sort((a, b) => getMillis(b.createdAt) - getMillis(a.createdAt))
      );
      setBookings(
        bookingsSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<HostelBooking, 'id'>) }))
          .sort((a, b) => getMillis(b.createdAt) - getMillis(a.createdAt))
      );
      setSubscriptions(
        subsSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<OwnerSubscription, 'id'>) }))
          .sort((a, b) => getMillis(b.createdAt) - getMillis(a.createdAt))
      );
      setProfiles(
        profilesSnap.docs
          .map((d) => d.data() as RoommateProfile)
          .sort((a, b) => getMillis(b.updatedAt) - getMillis(a.updatedAt))
      );
      setPrivateUsers(usersSnap.docs.map((d) => d.data() as UserPrivateProfile));
      setReviews(
        reviewsSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<HostelReview, 'id'>) }))
          .sort((a, b) => getMillis(b.createdAt) - getMillis(a.createdAt))
      );
      setConversations(
        convsSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<ChatConversation, 'id'>) }))
          .sort((a, b) => getMillis(b.updatedAt) - getMillis(a.updatedAt))
      );
      setStaff(
        staffSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<AdminStaffMember, 'id'>) }))
          .sort((a, b) => getMillis(b.createdAt) - getMillis(a.createdAt))
      );
      setTasks(
        tasksSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<AdminTask, 'id'>) }))
          .sort((a, b) => getMillis(b.createdAt) - getMillis(a.createdAt))
      );

      // Load open user room/hostel requests count for sidebar badge
      try {
        const reqSnap = await getDocs(query(collection(db, 'stay_requests'), limit(100)));
        setOpenRequestsCount(
          reqSnap.docs.filter((d) => {
            const st = String(d.data()?.status || '');
            return st !== 'Closed' && st !== 'Cancelled';
          }).length
        );
      } catch {
        // non-blocking badge count
      }

      try {
        const earnSnap = await getDocs(query(collection(db, 'partner_earnings'), limit(100)));
        setPendingPartnerEarningsCount(
          earnSnap.docs.filter((d) => String(d.data()?.status || '') === 'Pending Review').length
        );
      } catch {
        // non-blocking badge count
      }

      try {
        const accessSnap = await getDocs(
          query(collection(db, 'active_partner_access'), limit(100))
        );
        const accessMap: Record<string, PartnerAccessSnapshot> = {};
        for (const docSnap of accessSnap.docs) {
          const data = docSnap.data();
          accessMap[docSnap.id] = {
            uid: docSnap.id,
            subscriptionId: String(data.subscriptionId || ''),
            planTier: (data.planTier as OwnerPlanTier) || 'Starter',
            active: Boolean(data.active),
            renewalDate: String(data.renewalDate || ''),
          };
        }
        setPartnerAccessByUid(accessMap);
      } catch {
        // non-blocking live access sync indicator
      }

      // Load server media directory for primary admin
      if (isPrimaryAdmin) {
        try {
          const token = await user.getIdToken();
          const res = await fetch('/api/admin/media', {
            headers: { Authorization: `Bearer ${token}` },
          });
          const data = (await res.json().catch(() => ({}))) as {
            items?: UploadedMediaItem[];
            error?: string;
          };
          if (res.ok && Array.isArray(data.items)) {
            setMediaItems(data.items);
          } else {
            setMediaError(data.error || 'Could not load uploaded server media.');
          }
        } catch {
          setMediaError('Could not connect to server media directory.');
        }
      }
    } catch (error) {
      setErrorNotice('Could not load some admin collections. Verify your admin session.');
      console.error('Admin load error:', error);
    } finally {
      setLoading(false);
    }
  }, [user, isAdmin, isPrimaryAdmin]);

  useEffect(() => {
    void loadAllAdminData();
  }, [loadAllAdminData]);

  const privateByUid = useMemo(() => {
    const map = new Map<string, UserPrivateProfile>();
    for (const u of privateUsers) {
      map.set(u.uid, u);
    }
    return map;
  }, [privateUsers]);

  // Derived KPI metrics
  const confirmedBookings = useMemo(
    () => bookings.filter((b) => b.status === 'Confirmed'),
    [bookings]
  );
  const bookingMonthlyVolume = useMemo(
    () => confirmedBookings.reduce((sum, b) => sum + (Number(b.monthlyRent) || 0), 0),
    [confirmedBookings]
  );
  const activeSubs = useMemo(
    () => subscriptions.filter((s) => s.status === 'Active'),
    [subscriptions]
  );
  const subRevenueTotal = useMemo(
    () => activeSubs.reduce((sum, s) => sum + (Number(s.amountINR) || 0), 0),
    [activeSubs]
  );

  // Filtered lists
  const filteredHostels = useMemo(() => {
    const q = hostelQuery.trim().toLowerCase();
    return hostels.filter((h) => {
      if (hostelStatusFilter === 'active' && !h.active) return false;
      if (hostelStatusFilter === 'paused' && h.active) return false;
      if (!q) return true;
      return `${h.name} ${h.city} ${h.state} ${h.area} ${h.wardenName}`.toLowerCase().includes(q);
    });
  }, [hostels, hostelQuery, hostelStatusFilter]);

  const filteredBookings = useMemo(() => {
    const q = bookingQuery.trim().toLowerCase();
    return bookings.filter((b) => {
      if (bookingStatusFilter !== 'all' && b.status !== bookingStatusFilter) return false;
      if (!q) return true;
      return `${b.studentName} ${b.hostelName} ${b.city} ${b.roomType}`.toLowerCase().includes(q);
    });
  }, [bookings, bookingQuery, bookingStatusFilter]);

  const filteredStudents = useMemo(() => {
    const q = studentQuery.trim().toLowerCase();
    if (!q) return profiles;
    return profiles.filter((p) => {
      const priv = privateByUid.get(p.uid);
      return `${p.displayName} ${p.college} ${p.city} ${priv?.email || ''} ${priv?.phone || ''}`
        .toLowerCase()
        .includes(q);
    });
  }, [profiles, privateByUid, studentQuery]);

  const filteredReviews = useMemo(() => {
    const q = reviewQuery.trim().toLowerCase();
    if (!q) return reviews;
    return reviews.filter((r) =>
      `${r.authorName} ${r.authorCollege} ${r.hostelId} ${r.comment}`.toLowerCase().includes(q)
    );
  }, [reviews, reviewQuery]);

  // Helper to run admin actions safely
  const runAction = async (key: string, fn: () => Promise<void>, successMessage: string) => {
    setBusyKey(key);
    setErrorNotice('');
    setStatusNotice('');
    try {
      await fn();
      setStatusNotice(successMessage);
      await Promise.all([loadAllAdminData(), onDataMutated()]);
    } catch (err) {
      setErrorNotice(err instanceof Error ? err.message : 'Action could not be completed.');
    } finally {
      setBusyKey(null);
    }
  };

  // --- Admin Mutation Handlers ---
  const handleToggleHostelActive = (h: OwnerHostelRecord) =>
    runAction(
      `hostel_toggle_${h.id}`,
      async () => {
        const path = `owner_hostels/${h.id}`;
        try {
          await updateDoc(doc(db, 'owner_hostels', h.id), {
            active: !h.active,
            updatedAt: serverTimestamp(),
          });
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, path);
        }
      },
      `${h.name} is now ${h.active ? 'paused' : 'live in All-India search'}.`
    );

  const handleSaveHostelEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingHostel) return;
    const target = editingHostel;
    await runAction(
      `hostel_edit_${target.id}`,
      async () => {
        const path = `owner_hostels/${target.id}`;
        try {
          await updateDoc(doc(db, 'owner_hostels', target.id), {
            triplePrice: Math.min(100000, Math.max(2000, Number(target.triplePrice) || 7500)),
            twinPrice: Math.min(120000, Math.max(2000, Number(target.twinPrice) || 9800)),
            singlePrice: Math.min(150000, Math.max(2000, Number(target.singlePrice) || 13800)),
            availableBeds: Math.min(500, Math.max(1, Number(target.availableBeds) || 1)),
            updatedAt: serverTimestamp(),
          });
          setEditingHostel(null);
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, path);
        }
      },
      `Updated rates & bed inventory for ${target.name}.`
    );
  };

  const handleDeleteHostel = (h: OwnerHostelRecord) =>
    runAction(
      `hostel_del_${h.id}`,
      async () => {
        const path = `owner_hostels/${h.id}`;
        try {
          const batch = writeBatch(db);
          batch.delete(doc(db, 'owner_hostels', h.id));
          batch.delete(doc(db, 'hostel_owner_contacts', h.id));
          await batch.commit();
          setSelectedHostelIds((prev) => prev.filter((id) => id !== h.id));
        } catch (error) {
          handleFirestoreError(error, OperationType.DELETE, path);
        }
      },
      `Removed hostel listing "${h.name}".`
    );

  const handleBulkHostelsActive = (active: boolean) => {
    if (selectedHostelIds.length === 0) return;
    const ids = [...selectedHostelIds];
    return runAction(
      'bulk_hostels_active',
      async () => {
        try {
          const batch = writeBatch(db);
          for (const id of ids) {
            batch.update(doc(db, 'owner_hostels', id), {
              active,
              updatedAt: serverTimestamp(),
            });
          }
          await batch.commit();
          setSelectedHostelIds([]);
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, 'owner_hostels (bulk status)');
        }
      },
      `${active ? 'Activated' : 'Paused'} ${ids.length} selected hostel listing(s).`
    );
  };

  const handleBulkHostelsDelete = () => {
    if (selectedHostelIds.length === 0) return;
    const ids = [...selectedHostelIds];
    return runAction(
      'bulk_hostels_delete',
      async () => {
        try {
          const batch = writeBatch(db);
          for (const id of ids) {
            batch.delete(doc(db, 'owner_hostels', id));
            batch.delete(doc(db, 'hostel_owner_contacts', id));
          }
          await batch.commit();
          setSelectedHostelIds([]);
        } catch (error) {
          handleFirestoreError(error, OperationType.DELETE, 'owner_hostels (bulk delete)');
        }
      },
      `Deleted ${ids.length} selected hostel listing(s).`
    );
  };

  const handleToggleBookingStatus = (b: HostelBooking) =>
    runAction(
      `booking_status_${b.id}`,
      async () => {
        const path = `bookings/${b.id}`;
        const nextStatus = b.status === 'Confirmed' ? 'Cancelled' : 'Confirmed';
        try {
          await updateDoc(doc(db, 'bookings', b.id), {
            status: nextStatus,
            updatedAt: serverTimestamp(),
          });
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, path);
        }
      },
      `Booking for ${b.studentName} marked ${b.status === 'Confirmed' ? 'Cancelled' : 'Confirmed'}.`
    );

  const handleSaveBookingEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingBooking) return;
    const target = editingBooking;
    await runAction(
      `booking_edit_${target.id}`,
      async () => {
        const path = `bookings/${target.id}`;
        try {
          await updateDoc(doc(db, 'bookings', target.id), {
            moveInDate: clampText(target.moveInDate, 32),
            durationMonths: Math.min(24, Math.max(1, Number(target.durationMonths) || 6)),
            monthlyRent: Math.min(150000, Math.max(1000, Number(target.monthlyRent) || 8000)),
            updatedAt: serverTimestamp(),
          });
          setEditingBooking(null);
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, path);
        }
      },
      'Updated booking move-in date, duration, and rent.'
    );
  };

  const handleDeleteBooking = (b: HostelBooking) =>
    runAction(
      `booking_del_${b.id}`,
      async () => {
        const path = `bookings/${b.id}`;
        try {
          await deleteDoc(doc(db, 'bookings', b.id));
          setSelectedBookingIds((prev) => prev.filter((id) => id !== b.id));
        } catch (error) {
          handleFirestoreError(error, OperationType.DELETE, path);
        }
      },
      `Deleted booking record for ${b.studentName}.`
    );

  const handleBulkBookingsStatus = (status: 'Confirmed' | 'Cancelled') => {
    if (selectedBookingIds.length === 0) return;
    const ids = [...selectedBookingIds];
    return runAction(
      'bulk_bookings_status',
      async () => {
        try {
          const batch = writeBatch(db);
          for (const id of ids) {
            batch.update(doc(db, 'bookings', id), {
              status,
              updatedAt: serverTimestamp(),
            });
          }
          await batch.commit();
          setSelectedBookingIds([]);
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, 'bookings (bulk status)');
        }
      },
      `Marked ${ids.length} selected booking(s) as ${status}.`
    );
  };

  const handleBulkBookingsDelete = () => {
    if (selectedBookingIds.length === 0) return;
    const ids = [...selectedBookingIds];
    return runAction(
      'bulk_bookings_delete',
      async () => {
        try {
          const batch = writeBatch(db);
          for (const id of ids) {
            batch.delete(doc(db, 'bookings', id));
          }
          await batch.commit();
          setSelectedBookingIds([]);
        } catch (error) {
          handleFirestoreError(error, OperationType.DELETE, 'bookings (bulk delete)');
        }
      },
      `Deleted ${ids.length} selected booking record(s).`
    );
  };

  const handleUpdateSubscription = (
    sub: OwnerSubscription,
    updates: Partial<Pick<OwnerSubscription, 'status' | 'planTier' | 'billingCycle' | 'amountINR' | 'renewalDate'>>
  ) =>
    runAction(
      `sub_upd_${sub.id}`,
      async () => {
        const path = `owner_subscriptions/${sub.id}`;
        try {
          const nextStatus = updates.status ?? sub.status;
          const nextPlanTier = updates.planTier ?? sub.planTier;
          const nextRenewalDate = updates.renewalDate ?? sub.renewalDate;
          const markVerifiedPaid =
            updates.status === 'Active' &&
            sub.paymentStatus === 'Pending' &&
            Boolean(sub.paymentId && sub.paymentId.trim());
          const batch = writeBatch(db);
          batch.update(doc(db, 'owner_subscriptions', sub.id), {
            ...updates,
            ...(markVerifiedPaid
              ? {
                  paymentStatus: 'Paid' as const,
                  lastPaidAt: new Date().toISOString(),
                }
              : {}),
            updatedAt: serverTimestamp(),
          });
          const accessPayload = buildActivePartnerAccessPayload({
            subscriptionId: sub.id,
            planTier: nextPlanTier,
            partnerName: sub.ownerName,
            email: sub.email,
            status: nextStatus,
            renewalDate: nextRenewalDate,
          });
          batch.set(doc(db, 'active_partner_access', sub.ownerId), {
            ...accessPayload,
            updatedAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, path);
        }
      },
      updates.status === 'Active'
        ? sub.paymentStatus === 'Pending' && sub.paymentId
          ? `Verified payment (${sub.paymentId}) & activated ${sub.businessName}.`
          : `Authorized & activated partner access for ${sub.businessName}.`
        : updates.status === 'Rejected'
        ? `Rejected subscription request for ${sub.businessName}.`
        : updates.status === 'Cancelled'
        ? `Suspended partner access for ${sub.businessName}.`
        : `Updated subscription & partner access for ${sub.businessName}.`
    );

  const handleSyncPartnerAccess = (sub: OwnerSubscription) =>
    runAction(
      `sub_sync_${sub.id}`,
      async () => {
        const path = `active_partner_access/${sub.ownerId}`;
        try {
          const payload = buildActivePartnerAccessPayload({
            subscriptionId: sub.id,
            planTier: sub.planTier,
            partnerName: sub.ownerName,
            email: sub.email,
            status: sub.status,
            renewalDate: sub.renewalDate,
          });
          await setDoc(doc(db, 'active_partner_access', sub.ownerId), {
            ...payload,
            updatedAt: serverTimestamp(),
          });
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, path);
        }
      },
      `Synced live lead access pointer for ${sub.businessName}.`
    );

  const handleDeleteSubscription = (sub: OwnerSubscription) =>
    runAction(
      `sub_del_${sub.id}`,
      async () => {
        const path = `owner_subscriptions/${sub.id}`;
        try {
          await deleteDoc(doc(db, 'owner_subscriptions', sub.id));
          try {
            const accessRef = doc(db, 'active_partner_access', sub.ownerId);
            const accessSnap = await getDoc(accessRef);
            if (accessSnap.exists() && accessSnap.data()?.subscriptionId === sub.id) {
              await deleteDoc(accessRef);
            }
          } catch {
            // non-blocking cleanup
          }
        } catch (error) {
          handleFirestoreError(error, OperationType.DELETE, path);
        }
      },
      `Deleted subscription record for ${sub.businessName}.`
    );

  const handleCreateManualSubscription = async (input: ManualSubscriptionInput) => {
    const newRef = doc(collection(db, 'owner_subscriptions'));
    const path = `owner_subscriptions/${newRef.id}`;
    setBusyKey('sub_create_manual');
    setErrorNotice('');
    setStatusNotice('');
    try {
      const ownerId = clampText(input.ownerId, 128);
      const ownerName = clampText(input.ownerName, 80);
      const businessName = clampText(input.businessName, 120);
      const email = clampText(input.email, 160);
      const phone = clampText(input.phone, 24);
      const gstOrRegNo = clampText(input.gstOrRegNo || '', 40);
      const amountINR = Math.min(200000, Math.max(99, Math.round(Number(input.amountINR) || 99)));
      const renewalDate = clampText(input.renewalDate, 32);

      const batch = writeBatch(db);
      batch.set(newRef, {
        ownerId,
        ownerName,
        businessName,
        email,
        phone,
        gstOrRegNo,
        planTier: input.planTier,
        billingCycle: input.billingCycle,
        amountINR,
        status: 'Active',
        renewalDate,
        paymentStatus: 'Pending',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      const accessPayload = buildActivePartnerAccessPayload({
        subscriptionId: newRef.id,
        planTier: input.planTier,
        partnerName: ownerName,
        email,
        status: 'Active',
        renewalDate,
      });
      batch.set(doc(db, 'active_partner_access', ownerId), {
        ...accessPayload,
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      setStatusNotice(
        `Authorized & granted ${input.planTier} (${input.billingCycle}) partner access to ${businessName}.`
      );
      await Promise.all([loadAllAdminData(), onDataMutated()]);
    } catch (error) {
      const fallbackMsg =
        error instanceof Error ? error.message : 'Could not grant manual subscription.';
      let surfaced = new Error(fallbackMsg);
      try {
        handleFirestoreError(error, OperationType.CREATE, path);
      } catch (wrapped) {
        surfaced = wrapped instanceof Error ? wrapped : new Error(fallbackMsg);
      }
      setErrorNotice(surfaced.message);
      throw surfaced;
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleStudentField = (
    profile: RoommateProfile,
    field: 'verifiedStudent' | 'lookingForRoommate'
  ) =>
    runAction(
      `stu_${field}_${profile.uid}`,
      async () => {
        const path = `roommate_profiles/${profile.uid}`;
        try {
          await updateDoc(doc(db, 'roommate_profiles', profile.uid), {
            [field]: !profile[field],
            updatedAt: serverTimestamp(),
          });
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, path);
        }
      },
      `Updated ${profile.displayName}'s profile status.`
    );

  const handleDeleteStudentProfile = (profile: RoommateProfile) =>
    runAction(
      `stu_del_${profile.uid}`,
      async () => {
        const path = `roommate_profiles/${profile.uid}`;
        try {
          await deleteDoc(doc(db, 'roommate_profiles', profile.uid));
        } catch (error) {
          handleFirestoreError(error, OperationType.DELETE, path);
        }
      },
      `Removed public roommate profile for ${profile.displayName}.`
    );

  const handleToggleReviewVerified = (rev: HostelReview) =>
    runAction(
      `rev_ver_${rev.id}`,
      async () => {
        const path = `reviews/${rev.id}`;
        try {
          await updateDoc(doc(db, 'reviews', rev.id), {
            verifiedStay: !rev.verifiedStay,
          });
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, path);
        }
      },
      `Updated review verification status for ${rev.authorName}.`
    );

  const handleDeleteReview = (rev: HostelReview) =>
    runAction(
      `rev_del_${rev.id}`,
      async () => {
        const path = `reviews/${rev.id}`;
        try {
          await deleteDoc(doc(db, 'reviews', rev.id));
        } catch (error) {
          handleFirestoreError(error, OperationType.DELETE, path);
        }
      },
      `Deleted review by ${rev.authorName}.`
    );

  const handleDeleteConversation = (conv: ChatConversation) =>
    runAction(
      `conv_del_${conv.id}`,
      async () => {
        const path = `conversations/${conv.id}`;
        try {
          const msgSnap = await getDocs(
            collection(db, 'conversations', conv.id, 'messages')
          );
          await Promise.all(msgSnap.docs.map((m) => deleteDoc(m.ref)));
          await deleteDoc(doc(db, 'conversations', conv.id));
        } catch (error) {
          handleFirestoreError(error, OperationType.DELETE, path);
        }
      },
      `Removed conversation between ${conv.creatorName} and ${conv.peerName}.`
    );

  const handleDeleteMediaFile = (item: UploadedMediaItem) =>
    runAction(
      `media_del_${item.filename}`,
      async () => {
        if (!user) return;
        const token = await user.getIdToken();
        const res = await fetch(`/api/admin/media/${encodeURIComponent(item.filename)}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) {
          const data = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(data.error || 'Could not delete media file.');
        }
      },
      `Deleted ${item.kind} file ${item.filename} from server storage.`
    );

  const handleSaveGlobalControls = async (e: React.FormEvent) => {
    e.preventDefault();
    await runAction(
      'save_global_settings',
      async () => {
        const starterPrice = Math.min(50000, Math.max(99, Number(settingsDraft.starterMonthlyINR) || 999));
        const growthPrice = Math.min(100000, Math.max(99, Number(settingsDraft.growthMonthlyINR) || 2499));
        const chainPrice = Math.min(200000, Math.max(99, Number(settingsDraft.chainMonthlyINR) || 5999));
        const syncedPlans = parsePlansConfigMap({
          ...appSettings,
          plansConfigJson: settingsDraft.plansConfigJson ?? appSettings.plansConfigJson ?? '',
          starterMonthlyINR: starterPrice,
          growthMonthlyINR: growthPrice,
          chainMonthlyINR: chainPrice,
        });
        syncedPlans.Starter.monthlyPrice = starterPrice;
        syncedPlans.Growth.monthlyPrice = growthPrice;
        syncedPlans['Campus Chain'].monthlyPrice = chainPrice;
        await onSaveAppSettings({
          maintenanceBanner: clampText(settingsDraft.maintenanceBanner, 240),
          allowNewBookings: Boolean(settingsDraft.allowNewBookings),
          allowOwnerRegistrations: Boolean(settingsDraft.allowOwnerRegistrations),
          allowReviews: Boolean(settingsDraft.allowReviews),
          starterMonthlyINR: starterPrice,
          growthMonthlyINR: growthPrice,
          chainMonthlyINR: chainPrice,
          supportContact: clampText(settingsDraft.supportContact, 120),
          loginDateControlEnabled: Boolean(settingsDraft.loginDateControlEnabled),
          loginAccessStartDate: clampText(settingsDraft.loginAccessStartDate || '', 32),
          loginAccessEndDate: clampText(settingsDraft.loginAccessEndDate || '', 32),
          loginClosedMessage: clampText(settingsDraft.loginClosedMessage || '', 240),
          annualDiscountPercent: clampAnnualDiscountPercent(
            settingsDraft.annualDiscountPercent ?? appSettings.annualDiscountPercent
          ),
          offersBannerText: clampText(
            settingsDraft.offersBannerText ?? appSettings.offersBannerText ?? '',
            160
          ),
          plansConfigJson: serializePlansConfigMap(syncedPlans),
          promoCodesJson: settingsDraft.promoCodesJson ?? appSettings.promoCodesJson ?? '',
        });
      },
      'Saved global platform settings and feature controls.'
    );
  };

  const handleExportAllJson = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      appSettings,
      counts: {
        curatedCatalogHostels: HOSTEL_CATALOG.length,
        ownerHostels: hostels.length,
        bookings: bookings.length,
        subscriptions: subscriptions.length,
        roommateProfiles: profiles.length,
        privateUsers: privateUsers.length,
        reviews: reviews.length,
        conversations: conversations.length,
        uploadedMedia: mediaItems.length,
        adminStaff: staff.length,
        adminTasks: tasks.length,
      },
      data: {
        owner_hostels: hostels,
        bookings,
        owner_subscriptions: subscriptions,
        roommate_profiles: profiles,
        users: privateUsers,
        reviews,
        conversations,
        admin_staff: staff,
        admin_tasks: tasks,
        uploaded_media: mediaItems,
      },
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `inzo-admin-export-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    setStatusNotice('Downloaded full platform JSON data snapshot.');
  };

  // Access Gate
  if (!user || !activeRole) {
    return (
      <div className="max-w-xl mx-auto bg-white border border-slate-200 rounded-2xl p-10 text-center space-y-4">
        <ShieldCheck className="w-9 h-9 text-slate-900 mx-auto" />
        <h1 className="font-display text-2xl font-bold text-slate-900">
          Separate Admin Login Required
        </h1>
        <p className="text-sm text-slate-600">
          Sign in via <strong className="text-slate-900">Admin Login</strong> with your authorized
          administrator Google account to access platform controls, listings, bookings, and
          subscriptions.
        </p>
        <button
          type="button"
          onClick={onSignIn}
          className="px-5 py-2.5 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-xl transition-colors"
        >
          Admin Login with Google
        </button>
      </div>
    );
  }

  if (activeRole !== 'admin') {
    return (
      <div className="max-w-xl mx-auto bg-white border border-slate-200 rounded-2xl p-10 text-center space-y-4">
        <ShieldCheck className="w-9 h-9 text-amber-700 mx-auto" />
        <h1 className="font-display text-2xl font-bold text-slate-900">
          Separate Admin Login Required
        </h1>
        <p className="text-sm text-slate-600">
          You are currently signed in with{' '}
          <strong className="text-slate-900">
            {activeRole === 'owner' ? 'Owner Login' : 'User Login'}
          </strong>{' '}
          ({user.email}). Admin Control uses a separate{' '}
          <strong className="text-slate-900">Admin Login</strong> and is never merged.
        </p>
        {onSwitchToAdminLogin && (
          <button
            type="button"
            onClick={onSwitchToAdminLogin}
            className="px-5 py-2.5 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-xl transition-colors"
          >
            Sign Out &amp; Open Admin Login
          </button>
        )}
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="max-w-xl mx-auto bg-white border border-slate-200 rounded-2xl p-10 text-center space-y-3">
        <ShieldCheck className="w-9 h-9 text-red-700 mx-auto" />
        <h1 className="font-display text-2xl font-bold text-slate-900">
          Single-Person Administrator Access Only
        </h1>
        <p className="text-sm text-slate-600">
          Signed in as <strong className="font-mono text-slate-900">{user.email}</strong>. Admin
          Panel access is strictly locked to the single primary administrator account.
        </p>
      </div>
    );
  }

  const openTasksCount = tasks.filter((t) => t.status !== 'Completed').length;
  const awaitingReviewCount = tasks.filter((t) => isTaskAwaitingAdminReview(t)).length;

  const NAV_SECTIONS: {
    id: AdminSection;
    label: string;
    icon: typeof LayoutDashboard;
    count?: number;
  }[] = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'workspace', label: 'Gmail, Tasks & Contacts', icon: Mail },
    { id: 'requests', label: 'Room Requests', icon: MapPin, count: openRequestsCount },
    { id: 'partner_earnings', label: 'Partner Earnings', icon: Wallet, count: pendingPartnerEarningsCount },
    { id: 'tasks', label: 'Tasks & Bulk Ops', icon: ClipboardList, count: openTasksCount },
    { id: 'staff_review', label: 'Staff Work Review', icon: ClipboardCheck, count: awaitingReviewCount },
    { id: 'staff', label: 'Staff Directory', icon: Briefcase, count: staff.length },
    { id: 'grievances', label: 'Grievances & DPDP', icon: Scale, count: openGrievancesCount },
    { id: 'hostels', label: 'Owner Hostels', icon: Building2, count: hostels.length },
    { id: 'bookings', label: 'Bookings', icon: CalendarCheck, count: bookings.length },
    { id: 'subscriptions', label: 'Partner Plans & Subs', icon: CreditCard, count: subscriptions.length },
    { id: 'students', label: 'Students & PII', icon: Users, count: profiles.length },
    { id: 'reviews', label: 'Reviews', icon: Star, count: reviews.length },
    { id: 'chats', label: 'Conversations', icon: MessageSquare, count: conversations.length },
    { id: 'media', label: 'Uploaded Media', icon: ImageIcon, count: mediaItems.length },
    { id: 'controls', label: 'App Controls & Access', icon: Settings },
  ];

  const getPlanPrice = (tier: OwnerPlanTier, cycle: BillingCycle): number => {
    const planMap = parsePlansConfigMap(appSettings);
    return computePlanPricingBreakdown({
      plan: planMap[tier],
      billingCycle: cycle,
      annualDiscountPercent: clampAnnualDiscountPercent(appSettings.annualDiscountPercent),
    }).finalINR;
  };
  void getPlanPrice;

  return (
    <div className="space-y-6">
      {/* Admin Top Bar */}
      <div className="bg-white border border-slate-200 rounded-2xl px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-blue-700">
            INZO · All-Access Data Control Console
          </p>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            Admin Control Panel
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Signed in as <span className="font-mono text-slate-700">{user.email}</span> · Single
            Authorized Administrator
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={handleExportAllJson}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            Export JSON
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadAllAdminData()}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            {loading ? 'Syncing...' : 'Refresh All Data'}
          </button>
        </div>
      </div>

      {statusNotice && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 text-sm px-4 py-3 rounded-xl flex items-center justify-between gap-3">
          <span className="inline-flex items-center gap-2 font-medium">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
            {statusNotice}
          </span>
          <button
            type="button"
            onClick={() => setStatusNotice('')}
            className="text-xs font-semibold underline shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {errorNotice && (
        <div className="bg-red-50 border border-red-200 text-red-800 text-sm px-4 py-3 rounded-xl flex items-center justify-between gap-3">
          <span>{errorNotice}</span>
          <button
            type="button"
            onClick={() => setErrorNotice('')}
            className="text-xs font-semibold underline shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Workspace Layout: Sidebar + Main Viewport */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <aside
          aria-label="Admin sections"
          className="lg:col-span-3 bg-white border border-slate-200 rounded-2xl p-2 flex lg:flex-col gap-1 overflow-x-auto lg:overflow-visible"
        >
          {NAV_SECTIONS.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                className={`flex items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 lg:w-full ${
                  active
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <span className="inline-flex items-center gap-2.5">
                  <Icon className="w-4 h-4 shrink-0" />
                  {item.label}
                </span>
                {typeof item.count === 'number' && (
                  <span
                    className={`font-mono tabular-nums text-[11px] ${
                      active ? 'text-slate-300' : 'text-slate-500'
                    }`}
                  >
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </aside>

        <div className="lg:col-span-9 space-y-6 min-w-0">
          {/* 1. OVERVIEW */}
          {section === 'overview' && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <p className="text-xs text-slate-500">Total Live Hostels</p>
                  <p className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                    {HOSTEL_CATALOG.length + hostels.filter((h) => h.active).length}
                  </p>
                  <p className="mt-1 text-xs text-slate-500 tabular-nums">
                    {hostels.length} partner · {HOSTEL_CATALOG.length} curated
                  </p>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <p className="text-xs text-slate-500">Confirmed Bookings</p>
                  <p className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                    {confirmedBookings.length}
                  </p>
                  <p className="mt-1 text-xs text-emerald-700 font-mono tabular-nums">
                    {formatINR(bookingMonthlyVolume)}/mo vol
                  </p>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <p className="text-xs text-slate-500">Owner Subscriptions</p>
                  <p className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                    {activeSubs.length}
                  </p>
                  <p className="mt-1 text-xs text-emerald-700 font-mono tabular-nums">
                    {formatINR(subRevenueTotal)} active billing
                  </p>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <p className="text-xs text-slate-500">Student Profiles</p>
                  <p className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                    {profiles.length}
                  </p>
                  <p className="mt-1 text-xs text-slate-500 tabular-nums">
                    {profiles.filter((p) => p.verifiedStudent).length} verified · {reviews.length} reviews
                  </p>
                </div>
              </div>

              {/* Active Feature Switches Summary */}
              <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="font-display text-lg font-bold text-slate-900">
                      Live Platform Switchboard
                    </h2>
                    <p className="text-xs text-slate-500">
                      Current real-time rules enforced across INZO for all students and owners.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSection('controls')}
                    className="px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    Edit Platform Controls
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-slate-100 text-xs">
                  <div>
                    <p className="text-slate-500">Student Bookings</p>
                    <p
                      className={`mt-1 font-semibold ${
                        appSettings.allowNewBookings ? 'text-emerald-700' : 'text-red-700'
                      }`}
                    >
                      {appSettings.allowNewBookings ? 'Open Nationwide' : 'Paused by Admin'}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500">Hostel Owner Signups</p>
                    <p
                      className={`mt-1 font-semibold ${
                        appSettings.allowOwnerRegistrations ? 'text-emerald-700' : 'text-red-700'
                      }`}
                    >
                      {appSettings.allowOwnerRegistrations ? 'Open Nationwide' : 'Paused by Admin'}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500">Student Reviews</p>
                    <p
                      className={`mt-1 font-semibold ${
                        appSettings.allowReviews ? 'text-emerald-700' : 'text-red-700'
                      }`}
                    >
                      {appSettings.allowReviews ? 'Enabled' : 'Paused by Admin'}
                    </p>
                  </div>
                </div>

                {appSettings.maintenanceBanner && (
                  <div className="pt-3 border-t border-slate-100 text-xs text-slate-700">
                    <span className="font-semibold text-slate-900">Active Banner: </span>
                    {appSettings.maintenanceBanner}
                  </div>
                )}
              </div>

              {/* Quick Data Collections Jump Table */}
              <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
                <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
                  <h2 className="font-display text-base font-bold text-slate-900">
                    Database Collections Control Matrix
                  </h2>
                  <span className="text-xs text-slate-500 font-mono tabular-nums">
                    {mediaItems.length} server media files
                  </span>
                </div>
                <div className="divide-y divide-slate-100 text-sm">
                  {[
                    {
                      name: 'Multi-Task Control Queue',
                      desc: 'Assign verification, KYC, and onboarding tasks to staff with bulk status and reassignment controls.',
                      count: openTasksCount,
                      target: 'tasks' as AdminSection,
                    },
                    {
                      name: 'Operations Staff Directory',
                      desc: 'Manage city managers, hostel inspectors, KYC officers, and regional staff workloads.',
                      count: staff.length,
                      target: 'staff' as AdminSection,
                    },
                    {
                      name: 'Owner Hostels',
                      desc: 'Edit rents & beds, bulk activate/pause listings, inspect photos/videos, or delete.',
                      count: hostels.length,
                      target: 'hostels' as AdminSection,
                    },
                    {
                      name: 'Student Bookings',
                      desc: 'Bulk confirm/cancel bookings, edit move-in dates, or remove test entries.',
                      count: bookings.length,
                      target: 'bookings' as AdminSection,
                    },
                    {
                      name: 'INZO Partner Plans & Subscriptions',
                      desc: 'Edit Starter/Growth/Campus Chain pricing, offers, promo codes, KYC, and live lead access.',
                      count: subscriptions.length,
                      target: 'subscriptions' as AdminSection,
                    },
                    {
                      name: 'Student Profiles & Private Contact Data',
                      desc: 'Verify students, toggle roommate visibility, inspect private university IDs.',
                      count: profiles.length,
                      target: 'students' as AdminSection,
                    },
                    {
                      name: 'Reviews, Conversations & Uploaded Media',
                      desc: 'Moderate student reviews, clean abusive chats, and delete server photos/videos.',
                      count: reviews.length + conversations.length + mediaItems.length,
                      target: 'reviews' as AdminSection,
                    },
                  ].map((row) => (
                    <div
                      key={row.name}
                      className="px-6 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70"
                    >
                      <div>
                        <p className="font-semibold text-slate-900">{row.name}</p>
                        <p className="text-xs text-slate-500">{row.desc}</p>
                      </div>
                      <div className="flex items-center gap-4 shrink-0">
                        <span className="font-mono text-xs text-slate-600 tabular-nums">
                          {row.count} records
                        </span>
                        <button
                          type="button"
                          onClick={() => setSection(row.target)}
                          className="text-xs font-semibold text-blue-700 hover:underline whitespace-nowrap"
                        >
                          Manage
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* 1B. MULTI-TASK OPERATIONS CONTROL */}
          {section === 'tasks' && (
            <AdminStaffTasksPanel
              mode="tasks"
              user={user}
              staff={staff}
              tasks={tasks}
              initialStaffFilter={taskStaffPreFilter}
              onRefresh={loadAllAdminData}
              onNotice={setStatusNotice}
              onError={setErrorNotice}
            />
          )}

          {/* 1B-2. ADMIN STAFF WORK REVIEW */}
          {section === 'staff_review' && (
            <AdminStaffWorkReviewPanel
              user={user}
              staff={staff}
              tasks={tasks}
              initialStaffId={reviewStaffPreFilter}
              onRefresh={loadAllAdminData}
              onNotice={setStatusNotice}
              onError={setErrorNotice}
            />
          )}

          {/* 1C. OPERATIONS STAFF DIRECTORY */}
          {section === 'staff' && (
            <AdminStaffTasksPanel
              mode="staff"
              user={user}
              staff={staff}
              tasks={tasks}
              onViewStaffTasks={(staffId) => {
                setTaskStaffPreFilter(staffId);
                setSection('tasks');
              }}
              onReviewStaffWork={(staffId) => {
                setReviewStaffPreFilter(staffId);
                setSection('staff_review');
              }}
              onRefresh={loadAllAdminData}
              onNotice={setStatusNotice}
              onError={setErrorNotice}
            />
          )}

          {/* 2. OWNER HOSTELS */}
          {section === 'hostels' && (
            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-lg font-bold text-slate-900">
                    Partner Hostel Listings ({filteredHostels.length})
                  </h2>
                  <p className="text-xs text-slate-500">
                    Full control over every owner-registered hostel across India.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={hostelQuery}
                      onChange={(e) => setHostelQuery(e.target.value)}
                      placeholder="Search hostel, city, warden..."
                      className="pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                    />
                  </div>
                  <select
                    value={hostelStatusFilter}
                    onChange={(e) =>
                      setHostelStatusFilter(e.target.value as 'all' | 'active' | 'paused')
                    }
                    className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
                  >
                    <option value="all">All Status</option>
                    <option value="active">Live Only</option>
                    <option value="paused">Paused Only</option>
                  </select>
                  <button
                    type="button"
                    onClick={onOpenOwnerModal}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Hostel
                  </button>
                </div>
              </div>

              {editingHostel && (
                <form
                  onSubmit={(e) => void handleSaveHostelEdit(e)}
                  className="px-6 py-4 bg-blue-50/40 border-b border-blue-200 space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-semibold text-slate-900">
                      Editing Rates &amp; Beds: {editingHostel.name}
                    </p>
                    <button
                      type="button"
                      onClick={() => setEditingHostel(null)}
                      className="text-slate-500 hover:text-slate-900"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <label className="text-xs text-slate-700">
                      Triple (₹/mo)
                      <input
                        type="number"
                        min={2000}
                        max={100000}
                        value={editingHostel.triplePrice}
                        onChange={(e) =>
                          setEditingHostel({ ...editingHostel, triplePrice: Number(e.target.value) })
                        }
                        className="mt-1 w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                      />
                    </label>
                    <label className="text-xs text-slate-700">
                      Twin (₹/mo)
                      <input
                        type="number"
                        min={2000}
                        max={120000}
                        value={editingHostel.twinPrice}
                        onChange={(e) =>
                          setEditingHostel({ ...editingHostel, twinPrice: Number(e.target.value) })
                        }
                        className="mt-1 w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                      />
                    </label>
                    <label className="text-xs text-slate-700">
                      Single (₹/mo)
                      <input
                        type="number"
                        min={2000}
                        max={150000}
                        value={editingHostel.singlePrice}
                        onChange={(e) =>
                          setEditingHostel({ ...editingHostel, singlePrice: Number(e.target.value) })
                        }
                        className="mt-1 w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                      />
                    </label>
                    <label className="text-xs text-slate-700">
                      Available Beds
                      <input
                        type="number"
                        min={1}
                        max={500}
                        value={editingHostel.availableBeds}
                        onChange={(e) =>
                          setEditingHostel({
                            ...editingHostel,
                            availableBeds: Number(e.target.value),
                          })
                        }
                        className="mt-1 w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                      />
                    </label>
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setEditingHostel(null)}
                      className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={busyKey === `hostel_edit_${editingHostel.id}`}
                      className="px-4 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
                    >
                      Save Changes
                    </button>
                  </div>
                </form>
              )}

              {selectedHostelIds.length > 0 && (
                <div className="px-6 py-3 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-3 text-xs">
                  <span className="font-semibold font-mono tabular-nums">
                    {selectedHostelIds.length} hostel(s) selected
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={busyKey === 'bulk_hostels_active'}
                      onClick={() => void handleBulkHostelsActive(true)}
                      className="px-2.5 py-1.5 font-semibold bg-emerald-700 hover:bg-emerald-600 rounded-md whitespace-nowrap"
                    >
                      Activate Selected
                    </button>
                    <button
                      type="button"
                      disabled={busyKey === 'bulk_hostels_active'}
                      onClick={() => void handleBulkHostelsActive(false)}
                      className="px-2.5 py-1.5 font-semibold bg-slate-800 hover:bg-slate-700 rounded-md whitespace-nowrap"
                    >
                      Pause Selected
                    </button>
                    <button
                      type="button"
                      disabled={busyKey === 'bulk_hostels_delete'}
                      onClick={() => void handleBulkHostelsDelete()}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 font-semibold bg-red-700 hover:bg-red-600 rounded-md whitespace-nowrap"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Delete Selected
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedHostelIds([])}
                      className="px-2 py-1 text-slate-300 hover:text-white"
                    >
                      Clear
                    </button>
                  </div>
                </div>
              )}

              {filteredHostels.length === 0 ? (
                <div className="p-10 text-center text-sm text-slate-500">
                  No owner-registered hostels match the current filter.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[780px] text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                        <th className="px-4 py-3 w-10">
                          <button
                            type="button"
                            aria-label="Toggle select all hostels"
                            onClick={() => {
                              const ids = filteredHostels.map((h) => h.id);
                              const allSelected =
                                ids.length > 0 && ids.every((id) => selectedHostelIds.includes(id));
                              if (allSelected) {
                                setSelectedHostelIds((prev) => prev.filter((id) => !ids.includes(id)));
                              } else {
                                setSelectedHostelIds((prev) => Array.from(new Set([...prev, ...ids])));
                              }
                            }}
                            className="text-slate-600 hover:text-slate-900"
                          >
                            {filteredHostels.length > 0 &&
                            filteredHostels.every((h) => selectedHostelIds.includes(h.id)) ? (
                              <CheckSquare className="w-4 h-4 text-blue-700" />
                            ) : (
                              <Square className="w-4 h-4" />
                            )}
                          </button>
                        </th>
                        <th className="px-4 py-3 font-semibold">Hostel &amp; Location</th>
                        <th className="px-4 py-3 font-semibold">Status &amp; Plan</th>
                        <th className="px-4 py-3 font-semibold text-right">Starting Rent</th>
                        <th className="px-4 py-3 font-semibold text-right">Beds</th>
                        <th className="px-4 py-3 font-semibold">Media</th>
                        <th className="px-4 py-3 font-semibold text-right">Controls</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredHostels.map((h) => {
                        const checked = selectedHostelIds.includes(h.id);
                        return (
                          <tr
                            key={h.id}
                            className={checked ? 'bg-blue-50/40' : 'hover:bg-slate-50/60'}
                          >
                            <td className="px-4 py-3">
                              <button
                                type="button"
                                aria-label={`Select hostel ${h.name}`}
                                onClick={() =>
                                  setSelectedHostelIds((prev) =>
                                    prev.includes(h.id)
                                      ? prev.filter((item) => item !== h.id)
                                      : [...prev, h.id]
                                  )
                                }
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
                              <p className="font-semibold text-slate-900">{h.name}</p>
                              <p className="text-slate-500">
                                {h.city}, {h.state} · {h.area} · {h.genderPolicy}
                              </p>
                            </td>
                            <td className="px-4 py-3">
                              <p
                                className={`font-semibold ${
                                  h.active ? 'text-emerald-700' : 'text-amber-700'
                                }`}
                              >
                                {h.active ? 'Live' : 'Paused'}
                              </p>
                              <p className="text-slate-500">{h.planTier}</p>
                            </td>
                            <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                              {formatINR(Math.min(h.triplePrice, h.twinPrice, h.singlePrice))}/mo
                            </td>
                            <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700">
                              {h.availableBeds}
                            </td>
                            <td className="px-4 py-3 text-slate-600 tabular-nums">
                              {(h.photoUrls?.length ?? 0)} photos
                              {h.videoUrl ? ' · Video' : ''}
                            </td>
                            <td className="px-4 py-3">
                              <div className="flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setEditingHostel({
                                      id: h.id,
                                      name: h.name,
                                      triplePrice: h.triplePrice,
                                      twinPrice: h.twinPrice,
                                      singlePrice: h.singlePrice,
                                      availableBeds: h.availableBeds,
                                    })
                                  }
                                  title="Edit rent and beds"
                                  className="p-1.5 text-slate-600 hover:text-blue-700 hover:bg-slate-100 rounded-lg"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={busyKey === `hostel_toggle_${h.id}`}
                                  onClick={() => void handleToggleHostelActive(h)}
                                  title={h.active ? 'Pause listing' : 'Activate listing'}
                                  className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg"
                                >
                                  {h.active ? (
                                    <Pause className="w-3.5 h-3.5" />
                                  ) : (
                                    <Play className="w-3.5 h-3.5" />
                                  )}
                                </button>
                                <button
                                  type="button"
                                  disabled={busyKey === `hostel_del_${h.id}`}
                                  onClick={() => void handleDeleteHostel(h)}
                                  title="Delete hostel listing"
                                  className="p-1.5 text-red-700 hover:bg-red-50 rounded-lg"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* 3. BOOKINGS */}
          {section === 'bookings' && (
            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-lg font-bold text-slate-900">
                    All Student Bookings ({filteredBookings.length})
                  </h2>
                  <p className="text-xs text-slate-500">
                    Override booking statuses, update move-in dates, or remove test/cancelled entries.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={bookingQuery}
                      onChange={(e) => setBookingQuery(e.target.value)}
                      placeholder="Search student, hostel, city..."
                      className="pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                    />
                  </div>
                  <select
                    value={bookingStatusFilter}
                    onChange={(e) =>
                      setBookingStatusFilter(e.target.value as 'all' | 'Confirmed' | 'Cancelled')
                    }
                    className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
                  >
                    <option value="all">All Status</option>
                    <option value="Confirmed">Confirmed</option>
                    <option value="Cancelled">Cancelled</option>
                  </select>
                </div>
              </div>

              {editingBooking && (
                <form
                  onSubmit={(e) => void handleSaveBookingEdit(e)}
                  className="px-6 py-4 bg-blue-50/40 border-b border-blue-200 space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-semibold text-slate-900">
                      Edit Booking Terms ({editingBooking.id})
                    </p>
                    <button
                      type="button"
                      onClick={() => setEditingBooking(null)}
                      className="text-slate-500 hover:text-slate-900"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <label className="text-xs text-slate-700">
                      Move-in Date
                      <input
                        type="date"
                        value={editingBooking.moveInDate}
                        onChange={(e) =>
                          setEditingBooking({ ...editingBooking, moveInDate: e.target.value })
                        }
                        className="mt-1 w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                      />
                    </label>
                    <label className="text-xs text-slate-700">
                      Duration (Months)
                      <input
                        type="number"
                        min={1}
                        max={24}
                        value={editingBooking.durationMonths}
                        onChange={(e) =>
                          setEditingBooking({
                            ...editingBooking,
                            durationMonths: Number(e.target.value),
                          })
                        }
                        className="mt-1 w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                      />
                    </label>
                    <label className="text-xs text-slate-700">
                      Monthly Rent (₹)
                      <input
                        type="number"
                        min={1000}
                        max={150000}
                        value={editingBooking.monthlyRent}
                        onChange={(e) =>
                          setEditingBooking({
                            ...editingBooking,
                            monthlyRent: Number(e.target.value),
                          })
                        }
                        className="mt-1 w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                      />
                    </label>
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setEditingBooking(null)}
                      className="px-3 py-1.5 text-xs font-medium text-slate-600"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={busyKey === `booking_edit_${editingBooking.id}`}
                      className="px-4 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
                    >
                      Save Booking
                    </button>
                  </div>
                </form>
              )}

              {selectedBookingIds.length > 0 && (
                <div className="px-6 py-3 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-3 text-xs">
                  <span className="font-semibold font-mono tabular-nums">
                    {selectedBookingIds.length} booking(s) selected
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={busyKey === 'bulk_bookings_status'}
                      onClick={() => void handleBulkBookingsStatus('Confirmed')}
                      className="px-2.5 py-1.5 font-semibold bg-emerald-700 hover:bg-emerald-600 rounded-md whitespace-nowrap"
                    >
                      Confirm Selected
                    </button>
                    <button
                      type="button"
                      disabled={busyKey === 'bulk_bookings_status'}
                      onClick={() => void handleBulkBookingsStatus('Cancelled')}
                      className="px-2.5 py-1.5 font-semibold bg-slate-800 hover:bg-slate-700 rounded-md whitespace-nowrap"
                    >
                      Cancel Selected
                    </button>
                    <button
                      type="button"
                      disabled={busyKey === 'bulk_bookings_delete'}
                      onClick={() => void handleBulkBookingsDelete()}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 font-semibold bg-red-700 hover:bg-red-600 rounded-md whitespace-nowrap"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Delete Selected
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedBookingIds([])}
                      className="px-2 py-1 text-slate-300 hover:text-white"
                    >
                      Clear
                    </button>
                  </div>
                </div>
              )}

              {filteredBookings.length === 0 ? (
                <div className="p-10 text-center text-sm text-slate-500">
                  No bookings found.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[800px] text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                        <th className="px-4 py-3 w-10">
                          <button
                            type="button"
                            aria-label="Toggle select all bookings"
                            onClick={() => {
                              const ids = filteredBookings.map((b) => b.id);
                              const allSelected =
                                ids.length > 0 &&
                                ids.every((id) => selectedBookingIds.includes(id));
                              if (allSelected) {
                                setSelectedBookingIds((prev) =>
                                  prev.filter((id) => !ids.includes(id))
                                );
                              } else {
                                setSelectedBookingIds((prev) =>
                                  Array.from(new Set([...prev, ...ids]))
                                );
                              }
                            }}
                            className="text-slate-600 hover:text-slate-900"
                          >
                            {filteredBookings.length > 0 &&
                            filteredBookings.every((b) => selectedBookingIds.includes(b.id)) ? (
                              <CheckSquare className="w-4 h-4 text-blue-700" />
                            ) : (
                              <Square className="w-4 h-4" />
                            )}
                          </button>
                        </th>
                        <th className="px-4 py-3 font-semibold">Student</th>
                        <th className="px-4 py-3 font-semibold">Hostel &amp; Room</th>
                        <th className="px-4 py-3 font-semibold">Move-In</th>
                        <th className="px-4 py-3 font-semibold text-right">Rent</th>
                        <th className="px-4 py-3 font-semibold">Status</th>
                        <th className="px-4 py-3 font-semibold text-right">Controls</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredBookings.map((b) => {
                        const checked = selectedBookingIds.includes(b.id);
                        return (
                          <tr
                            key={b.id}
                            className={checked ? 'bg-blue-50/40' : 'hover:bg-slate-50/60'}
                          >
                            <td className="px-4 py-3">
                              <button
                                type="button"
                                aria-label={`Select booking for ${b.studentName}`}
                                onClick={() =>
                                  setSelectedBookingIds((prev) =>
                                    prev.includes(b.id)
                                      ? prev.filter((item) => item !== b.id)
                                      : [...prev, b.id]
                                  )
                                }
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
                              <p className="font-semibold text-slate-900">{b.studentName}</p>
                              <p className="text-[11px] font-mono text-slate-400 truncate max-w-[140px]">
                                {b.userId}
                              </p>
                            </td>
                            <td className="px-4 py-3">
                              <p className="font-semibold text-slate-900">{b.hostelName}</p>
                              <p className="text-slate-500">
                                {b.city} · {b.roomType} · {formatHostelDurationLabel(b)}
                              </p>
                            </td>
                            <td className="px-4 py-3 font-mono tabular-nums text-slate-700">
                              {b.moveInDate}
                            </td>
                            <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                              {isShortStayBooking(b)
                                ? `${formatINR(getHostelBookingDueAmount(b))} total`
                                : `${formatINR(b.monthlyRent)}/mo`}
                            </td>
                            <td className="px-4 py-3">
                              <span
                                className={`font-semibold ${
                                  b.status === 'Confirmed' ? 'text-emerald-700' : 'text-red-700'
                                }`}
                              >
                                {b.status}
                              </span>
                            </td>
                            <td className="px-4 py-3">
                              <div className="flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setEditingBooking({
                                      id: b.id,
                                      moveInDate: b.moveInDate,
                                      durationMonths: b.durationMonths,
                                      monthlyRent: b.monthlyRent,
                                    })
                                  }
                                  title="Edit booking terms"
                                  className="p-1.5 text-slate-600 hover:text-blue-700 hover:bg-slate-100 rounded-lg"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={busyKey === `booking_status_${b.id}`}
                                  onClick={() => void handleToggleBookingStatus(b)}
                                  className="px-2 py-1 text-[11px] font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md whitespace-nowrap"
                                >
                                  {b.status === 'Confirmed' ? 'Cancel' : 'Restore'}
                                </button>
                                <button
                                  type="button"
                                  disabled={busyKey === `booking_del_${b.id}`}
                                  onClick={() => void handleDeleteBooking(b)}
                                  title="Delete booking"
                                  className="p-1.5 text-red-700 hover:bg-red-50 rounded-lg"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* 4. OWNER SUBSCRIPTIONS, PLANS, OPTIONS & OFFERS */}
          {section === 'subscriptions' && (
            <div className="space-y-6">
              <AdminRazorpayStatusCard />
              <PartnerKycQueuePanel
                reviewerEmail={user.email || ''}
                onActivated={async () => {
                  await Promise.all([loadAllAdminData(), onDataMutated()]);
                }}
              />
              <AdminSubscriptionsOffersPanel
                appSettings={appSettings}
                subscriptions={subscriptions}
                partnerAccessByUid={partnerAccessByUid}
                busyKey={busyKey}
                onSaveAppSettings={onSaveAppSettings}
                onUpdateSubscription={handleUpdateSubscription}
                onSyncPartnerAccess={handleSyncPartnerAccess}
                onDeleteSubscription={handleDeleteSubscription}
                onCreateSubscription={handleCreateManualSubscription}
              />
            </div>
          )}

          {/* 5. STUDENTS & PRIVATE PII */}
          {section === 'students' && (
            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-lg font-bold text-slate-900">
                    Students &amp; Verification Control ({filteredStudents.length})
                  </h2>
                  <p className="text-xs text-slate-500">
                    Verify student badges, control roommate directory visibility, and inspect private
                    university contact records.
                  </p>
                </div>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={studentQuery}
                    onChange={(e) => setStudentQuery(e.target.value)}
                    placeholder="Search student, college, city, email..."
                    className="pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                  />
                </div>
              </div>

              {filteredStudents.length === 0 ? (
                <div className="p-10 text-center text-sm text-slate-500">
                  No student profiles created yet.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[820px] text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                        <th className="px-4 py-3 font-semibold">Student &amp; College</th>
                        <th className="px-4 py-3 font-semibold">Private Contact (Admin Only)</th>
                        <th className="px-4 py-3 font-semibold">City &amp; Budget</th>
                        <th className="px-4 py-3 font-semibold">Status</th>
                        <th className="px-4 py-3 font-semibold text-right">Controls</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredStudents.map((p) => {
                        const priv = privateByUid.get(p.uid);
                        return (
                          <tr key={p.uid} className="hover:bg-slate-50/60">
                            <td className="px-4 py-3">
                              <p className="font-semibold text-slate-900">{p.displayName}</p>
                              {(p.college || p.courseYear) && (
                                <p className="text-slate-500">
                                  {[p.college, p.courseYear].filter(Boolean).join(' · ')}
                                </p>
                              )}
                              <p className="text-[11px] font-mono text-slate-400">{p.uid}</p>
                            </td>
                            <td className="px-4 py-3">
                              <p className="font-mono text-slate-800">{priv?.email || '—'}</p>
                              <p className="font-mono text-slate-500">
                                {priv?.phone || 'No phone'}
                                {priv?.studentIdCode ? ` · ID: ${priv.studentIdCode}` : ''}
                              </p>
                            </td>
                            <td className="px-4 py-3">
                              <p className="text-slate-800">{p.city}</p>
                              <p className="font-mono tabular-nums text-slate-500">
                                Max {formatINR(p.budgetMax)}/mo
                              </p>
                            </td>
                            <td className="px-4 py-3">
                              <p
                                className={`font-semibold ${
                                  p.verifiedStudent ? 'text-emerald-700' : 'text-amber-700'
                                }`}
                              >
                                {p.verifiedStudent ? 'Verified Student' : 'Unverified'}
                              </p>
                              <p className="text-slate-500">
                                {p.lookingForRoommate ? 'Visible in Directory' : 'Hidden'}
                              </p>
                            </td>
                            <td className="px-4 py-3">
                              <div className="flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  disabled={busyKey === `stu_verifiedStudent_${p.uid}`}
                                  onClick={() =>
                                    void handleToggleStudentField(p, 'verifiedStudent')
                                  }
                                  title="Toggle Verified Student status"
                                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md whitespace-nowrap"
                                >
                                  <UserCheck className="w-3 h-3" />
                                  {p.verifiedStudent ? 'Unverify' : 'Verify'}
                                </button>
                                <button
                                  type="button"
                                  disabled={busyKey === `stu_lookingForRoommate_${p.uid}`}
                                  onClick={() =>
                                    void handleToggleStudentField(p, 'lookingForRoommate')
                                  }
                                  title="Toggle Roommate Directory visibility"
                                  className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg"
                                >
                                  {p.lookingForRoommate ? (
                                    <EyeOff className="w-3.5 h-3.5" />
                                  ) : (
                                    <Eye className="w-3.5 h-3.5" />
                                  )}
                                </button>
                                <button
                                  type="button"
                                  disabled={busyKey === `stu_del_${p.uid}`}
                                  onClick={() => void handleDeleteStudentProfile(p)}
                                  title="Delete roommate profile"
                                  className="p-1.5 text-red-700 hover:bg-red-50 rounded-lg"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* 6. REVIEWS MODERATION */}
          {section === 'reviews' && (
            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-lg font-bold text-slate-900">
                    Reviews Moderation ({filteredReviews.length})
                  </h2>
                  <p className="text-xs text-slate-500">
                    Verify or remove live student reviews across all hostels.
                  </p>
                </div>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={reviewQuery}
                    onChange={(e) => setReviewQuery(e.target.value)}
                    placeholder="Search author, hostel ID, text..."
                    className="pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                  />
                </div>
              </div>

              {filteredReviews.length === 0 ? (
                <div className="p-10 text-center text-sm text-slate-500">
                  No live student reviews posted yet.
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {filteredReviews.map((rev) => (
                    <div
                      key={rev.id}
                      className="px-6 py-4 flex flex-col sm:flex-row sm:items-start justify-between gap-4"
                    >
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-semibold text-slate-900">{rev.authorName}</span>
                          <span className="text-slate-400">·</span>
                          <span className="text-slate-600">{rev.authorCollege}</span>
                          <span className="text-slate-400">·</span>
                          <span className="font-mono text-slate-500">{rev.hostelId}</span>
                          <span className="text-slate-400">·</span>
                          <span className="inline-flex items-center gap-1 font-semibold text-slate-900 tabular-nums">
                            <Star className="w-3.5 h-3.5 fill-amber-500 text-amber-500" />
                            {rev.rating.toFixed(1)}
                          </span>
                        </div>
                        <p className="text-sm text-slate-700">{rev.comment}</p>
                        <p className="text-xs text-slate-500">
                          Status:{' '}
                          <span
                            className={
                              rev.verifiedStay
                                ? 'text-emerald-700 font-medium'
                                : 'text-amber-700 font-medium'
                            }
                          >
                            {rev.verifiedStay ? 'Verified Stay' : 'Unverified'}
                          </span>
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={busyKey === `rev_ver_${rev.id}`}
                          onClick={() => void handleToggleReviewVerified(rev)}
                          className="px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap"
                        >
                          {rev.verifiedStay ? 'Unverify' : 'Verify Stay'}
                        </button>
                        <button
                          type="button"
                          disabled={busyKey === `rev_del_${rev.id}`}
                          onClick={() => void handleDeleteReview(rev)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-red-700 bg-white border border-red-200 hover:bg-red-50 rounded-lg whitespace-nowrap"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Remove
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 7. CONVERSATIONS OVERSIGHT */}
          {section === 'chats' && (
            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200">
                <h2 className="font-display text-lg font-bold text-slate-900">
                  Secure Chat Oversight ({conversations.length})
                </h2>
                <p className="text-xs text-slate-500">
                  Safety moderation for active 1-to-1 roommate conversations across the platform.
                </p>
              </div>
              {conversations.length === 0 ? (
                <div className="p-10 text-center text-sm text-slate-500">
                  No active conversations recorded yet.
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {conversations.map((conv) => (
                    <div
                      key={conv.id}
                      className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="space-y-0.5 min-w-0">
                        <p className="text-sm font-semibold text-slate-900">
                          {conv.creatorName} &amp; {conv.peerName}
                        </p>
                        <p className="text-xs text-slate-500">
                          {conv.peerCollege} · {conv.peerCity}
                        </p>
                        <p className="text-xs text-slate-700 truncate">
                          Last message: {conv.lastMessage || '(No messages yet)'}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={busyKey === `conv_del_${conv.id}`}
                        onClick={() => void handleDeleteConversation(conv)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-red-700 bg-white border border-red-200 hover:bg-red-50 rounded-lg whitespace-nowrap shrink-0 self-start sm:self-auto"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Delete Chat
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 8. SERVER MEDIA MANAGEMENT */}
          {section === 'media' && (
            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-lg font-bold text-slate-900">
                    Uploaded Hostel Photos &amp; Videos ({mediaItems.length})
                  </h2>
                  <p className="text-xs text-slate-500">
                    Inspect and remove uploaded media files stored on the server.
                  </p>
                </div>
              </div>

              {!isPrimaryAdmin ? (
                <div className="p-8 text-sm text-slate-600">
                  Server file deletion is restricted to the primary administrator account.
                </div>
              ) : mediaError ? (
                <div className="p-8 text-sm text-red-700">{mediaError}</div>
              ) : mediaItems.length === 0 ? (
                <div className="p-10 text-center text-sm text-slate-500">
                  No hostel photos or walkthrough videos have been uploaded to server storage yet.
                </div>
              ) : (
                <div className="p-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {mediaItems.map((item) => {
                    const safeUrl = isSafeHostelMediaUrl(item.url) ? item.url : '';
                    return (
                      <div
                        key={item.filename}
                        className="border border-slate-200 rounded-xl overflow-hidden bg-slate-50 flex flex-col justify-between"
                      >
                        <div className="aspect-[16/10] bg-slate-950 overflow-hidden">
                          {item.kind === 'video' && safeUrl ? (
                            <video
                              src={safeUrl}
                              controls
                              playsInline
                              preload="metadata"
                              className="w-full h-full object-contain"
                            />
                          ) : safeUrl ? (
                            <SafeImage
                              src={safeUrl}
                              alt={item.filename}
                              fallbackTitle={item.filename}
                              className="w-full h-full object-cover"
                            />
                          ) : null}
                        </div>
                        <div className="p-3.5 bg-white space-y-2">
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="inline-flex items-center gap-1 font-semibold text-slate-900">
                              {item.kind === 'video' ? (
                                <Film className="w-3.5 h-3.5 text-blue-700" />
                              ) : (
                                <ImageIcon className="w-3.5 h-3.5 text-blue-700" />
                              )}
                              {item.kind === 'video' ? 'Video' : 'Photo'}
                            </span>
                            <span className="font-mono text-slate-500 tabular-nums">
                              {formatBytes(item.sizeBytes)}
                            </span>
                          </div>
                          <p className="text-[11px] font-mono text-slate-500 truncate">
                            {item.filename}
                          </p>
                          <button
                            type="button"
                            disabled={busyKey === `media_del_${item.filename}`}
                            onClick={() => void handleDeleteMediaFile(item)}
                            className="w-full inline-flex items-center justify-center gap-1.5 py-1.5 px-3 text-xs font-semibold text-red-700 bg-white border border-red-200 hover:bg-red-50 rounded-lg transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Delete File
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* 8B. USER ROOM & HOSTEL REQUIREMENT REQUESTS */}
          {section === 'requests' && (
            <AdminStayRequestsPanel
              mode="admin"
              staffDirectory={staff}
              onOpenCountChange={setOpenRequestsCount}
            />
          )}

          {/* 8C. INZO PARTNER EARNINGS & PAYOUTS */}
          {section === 'partner_earnings' && (
            <AdminPartnerEarningsPanel
              mode="admin"
              onPendingCountChange={setPendingPartnerEarningsCount}
              onManagePlans={() => setSection('subscriptions')}
            />
          )}

          {/* 9. GRIEVANCE REDRESSAL & DPDP REQUESTS */}
          {section === 'grievances' && (
            <AdminGrievancesPanel onTicketCountChange={setOpenGrievancesCount} />
          )}

          {/* 9B. GOOGLE WORKSPACE HUB (GMAIL, TASKS, CONTACTS) */}
          {section === 'workspace' && <GoogleWorkspaceHub />}

          {/* 10. GLOBAL APP CONTROLS & ADMIN ACCESS */}
          {section === 'controls' && (
            <div className="space-y-6">
              <form
                onSubmit={(e) => void handleSaveGlobalControls(e)}
                className="bg-white border border-slate-200 rounded-2xl p-6 space-y-6"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="font-display text-lg font-bold text-slate-900">
                      Global Platform Controls &amp; Pricing
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Changes apply live across the entire INZO application immediately.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSection('subscriptions')}
                    className="px-3 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-lg whitespace-nowrap"
                  >
                    Full Plan, Offer &amp; Promo Control
                  </button>
                </div>

                {/* Feature Switches */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {[
                    {
                      key: 'allowNewBookings' as const,
                      title: 'Student Bookings',
                      desc: 'Allow students to book hostel beds',
                    },
                    {
                      key: 'allowOwnerRegistrations' as const,
                      title: 'Owner Signups',
                      desc: 'Allow new hostel owner subscriptions',
                    },
                    {
                      key: 'allowReviews' as const,
                      title: 'Hostel Reviews',
                      desc: 'Allow students to publish ratings',
                    },
                  ].map((toggle) => {
                    const enabled = settingsDraft[toggle.key];
                    return (
                      <button
                        key={toggle.key}
                        type="button"
                        onClick={() =>
                          setSettingsDraft((prev) => ({ ...prev, [toggle.key]: !prev[toggle.key] }))
                        }
                        className={`text-left p-4 rounded-xl border transition-colors ${
                          enabled
                            ? 'bg-emerald-50/40 border-emerald-300'
                            : 'bg-slate-50 border-slate-200'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-900">
                            {toggle.title}
                          </span>
                          <span
                            className={`text-xs font-semibold ${
                              enabled ? 'text-emerald-700' : 'text-red-700'
                            }`}
                          >
                            {enabled ? 'Enabled' : 'Paused'}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 mt-1">{toggle.desc}</p>
                      </button>
                    );
                  })}
                </div>

                {/* Announcement / Maintenance Banner */}
                <div>
                  <label
                    htmlFor="admin-banner"
                    className="block text-xs font-semibold text-slate-700 mb-1.5"
                  >
                    Global Top Announcement / Notice Banner (Leave blank to hide)
                  </label>
                  <input
                    id="admin-banner"
                    type="text"
                    maxLength={240}
                    value={settingsDraft.maintenanceBanner}
                    onChange={(e) =>
                      setSettingsDraft((prev) => ({ ...prev, maintenanceBanner: e.target.value }))
                    }
                    placeholder="e.g., Admissions 2027 intake open — zero brokerage on all verified hostels."
                    className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                  />
                </div>

                {/* Live Subscription Pricing */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <label className="text-xs font-semibold text-slate-700">
                    Starter Plan (₹ / month)
                    <input
                      type="number"
                      min={99}
                      max={50000}
                      value={settingsDraft.starterMonthlyINR}
                      onChange={(e) =>
                        setSettingsDraft((prev) => ({
                          ...prev,
                          starterMonthlyINR: Number(e.target.value),
                        }))
                      }
                      className="mt-1.5 w-full px-3 py-2 text-sm font-mono tabular-nums text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                    />
                  </label>
                  <label className="text-xs font-semibold text-slate-700">
                    Growth Plan (₹ / month)
                    <input
                      type="number"
                      min={99}
                      max={100000}
                      value={settingsDraft.growthMonthlyINR}
                      onChange={(e) =>
                        setSettingsDraft((prev) => ({
                          ...prev,
                          growthMonthlyINR: Number(e.target.value),
                        }))
                      }
                      className="mt-1.5 w-full px-3 py-2 text-sm font-mono tabular-nums text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                    />
                  </label>
                  <label className="text-xs font-semibold text-slate-700">
                    Campus Chain (₹ / month)
                    <input
                      type="number"
                      min={99}
                      max={200000}
                      value={settingsDraft.chainMonthlyINR}
                      onChange={(e) =>
                        setSettingsDraft((prev) => ({
                          ...prev,
                          chainMonthlyINR: Number(e.target.value),
                        }))
                      }
                      className="mt-1.5 w-full px-3 py-2 text-sm font-mono tabular-nums text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                    />
                  </label>
                </div>

                <div>
                  <label
                    htmlFor="admin-support"
                    className="block text-xs font-semibold text-slate-700 mb-1.5"
                  >
                    Official Support Contact (Displayed in Footer)
                  </label>
                  <input
                    id="admin-support"
                    type="text"
                    maxLength={120}
                    value={settingsDraft.supportContact}
                    onChange={(e) =>
                      setSettingsDraft((prev) => ({ ...prev, supportContact: e.target.value }))
                    }
                    placeholder={DEFAULT_APP_SETTINGS.supportContact}
                    className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                  />
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={busyKey === 'save_global_settings'}
                    className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-xl transition-colors"
                  >
                    {busyKey === 'save_global_settings' ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Check className="w-4 h-4" />
                    )}
                    Save Global Controls
                  </button>
                </div>
              </form>

              {/* Single-Administrator Access Lock */}
              <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-2">
                <div className="inline-flex items-center gap-2 text-xs font-semibold text-emerald-700">
                  <ShieldCheck className="w-4 h-4" />
                  Single-Admin Mode Enforced
                </div>
                <h2 className="font-display text-lg font-bold text-slate-900">
                  Administrator Access Control
                </h2>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Admin Panel access is permanently restricted to one verified administrator account
                  (<span className="font-mono font-semibold text-slate-900">krprakash820@gmail.com</span>).
                  Delegated or secondary admin accounts are disabled at both the app and database
                  security rules levels.
                </p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
