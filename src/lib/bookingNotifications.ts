import type {
  BookingNotification,
  BookingNotificationKind,
  BookingNotificationRecipientRole,
  RoomType,
} from '../types/campus';

export interface BookingNotificationDraft {
  id: string;
  recipientId: string;
  recipientRole: BookingNotificationRecipientRole;
  actorUserId: string;
  bookingId: string;
  bookingKind: BookingNotificationKind;
  eventType: 'booking_confirmed' | 'booking_cancelled';
  title: string;
  message: string;
  propertyId: string;
  propertyName: string;
  city: string;
  counterpartyName: string;
  counterpartyPhone: string;
  counterpartyEmail: string;
  moveInDate: string;
  amountINR: number;
  read: false;
}

function clamp(raw: string, maxLen: number): string {
  return raw.trim().slice(0, maxLen);
}

function sanitizeNotifId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  return cleaned.length > 0 ? cleaned : `ntf_${Date.now()}`;
}

function formatRupees(amount: number): string {
  return `₹${Math.max(0, Math.round(amount)).toLocaleString('en-IN')}`;
}

export function buildHostelBookingNotifications(params: {
  bookingId: string;
  customerUid: string;
  customerName: string;
  customerPhone: string;
  customerEmail: string;
  ownerId: string;
  ownerName: string;
  ownerPhone: string;
  ownerEmail: string;
  hostelId: string;
  hostelName: string;
  city: string;
  roomType: RoomType;
  monthlyRent: number;
  moveInDate: string;
}): {
  customerNotification: BookingNotificationDraft;
  ownerNotification: BookingNotificationDraft;
} {
  const ref = params.bookingId.slice(-6).toUpperCase();
  const safeHostelName = clamp(params.hostelName, 140) || 'Hostel Stay';
  const safeCity = clamp(params.city, 60) || 'India';
  const safeStudent = clamp(params.customerName, 80) || 'Student';
  const safeOwnerName = clamp(params.ownerName, 80) || 'Hostel Owner';

  const customerNotification: BookingNotificationDraft = {
    id: sanitizeNotifId(`ntf_c_${params.bookingId}`),
    recipientId: sanitizeNotifId(params.customerUid),
    recipientRole: 'customer',
    actorUserId: sanitizeNotifId(params.customerUid),
    bookingId: sanitizeNotifId(params.bookingId),
    bookingKind: 'hostel',
    eventType: 'booking_confirmed',
    title: clamp(`Booking Confirmed · #${ref}`, 140),
    message: clamp(
      `${params.roomType} bed at ${safeHostelName} (${safeCity}) is confirmed for move-in ${params.moveInDate} at ${formatRupees(params.monthlyRent)}/mo. Hostel owner ${safeOwnerName} has been notified.`,
      400
    ),
    propertyId: sanitizeNotifId(params.hostelId).slice(0, 64),
    propertyName: safeHostelName,
    city: safeCity,
    counterpartyName: safeOwnerName,
    counterpartyPhone: clamp(params.ownerPhone, 24),
    counterpartyEmail: clamp(params.ownerEmail, 160),
    moveInDate: clamp(params.moveInDate, 32),
    amountINR: Math.max(0, Math.round(params.monthlyRent)),
    read: false,
  };

  const ownerNotification: BookingNotificationDraft = {
    id: sanitizeNotifId(`ntf_o_${params.bookingId}`),
    recipientId: sanitizeNotifId(params.ownerId),
    recipientRole: 'hostel_owner',
    actorUserId: sanitizeNotifId(params.customerUid),
    bookingId: sanitizeNotifId(params.bookingId),
    bookingKind: 'hostel',
    eventType: 'booking_confirmed',
    title: clamp(`New Hostel Bed Booking · #${ref}`, 140),
    message: clamp(
      `${safeStudent} booked ${params.roomType} at ${safeHostelName} (${safeCity}) for move-in ${params.moveInDate} at ${formatRupees(params.monthlyRent)}/mo.`,
      400
    ),
    propertyId: sanitizeNotifId(params.hostelId).slice(0, 64),
    propertyName: safeHostelName,
    city: safeCity,
    counterpartyName: safeStudent,
    counterpartyPhone: clamp(params.customerPhone, 24),
    counterpartyEmail: clamp(params.customerEmail, 160),
    moveInDate: clamp(params.moveInDate, 32),
    amountINR: Math.max(0, Math.round(params.monthlyRent)),
    read: false,
  };

  return { customerNotification, ownerNotification };
}

export function buildRentalBookingNotifications(params: {
  bookingId: string;
  customerUid: string;
  customerName: string;
  customerPhone: string;
  customerEmail: string;
  ownerId: string;
  ownerName: string;
  ownerPhone: string;
  ownerEmail: string;
  rentalId: string;
  rentalTitle: string;
  category: string;
  city: string;
  monthlyRent: number;
  leaseMonths: number;
  moveInDate: string;
}): {
  customerNotification: BookingNotificationDraft;
  ownerNotification: BookingNotificationDraft;
} {
  const ref = params.bookingId.slice(-6).toUpperCase();
  const safeTitle = clamp(params.rentalTitle, 140) || 'Room / Home Rental';
  const safeCity = clamp(params.city, 60) || 'India';
  const safeTenant = clamp(params.customerName, 80) || 'Tenant';
  const safeOwnerName = clamp(params.ownerName, 80) || 'Room Owner';

  const customerNotification: BookingNotificationDraft = {
    id: sanitizeNotifId(`ntf_c_${params.bookingId}`),
    recipientId: sanitizeNotifId(params.customerUid),
    recipientRole: 'customer',
    actorUserId: sanitizeNotifId(params.customerUid),
    bookingId: sanitizeNotifId(params.bookingId),
    bookingKind: 'rental',
    eventType: 'booking_confirmed',
    title: clamp(`Room Booking Confirmed · #${ref}`, 140),
    message: clamp(
      `${params.category} "${safeTitle}" (${safeCity}) is confirmed for ${params.leaseMonths} months starting ${params.moveInDate} at ${formatRupees(params.monthlyRent)}/mo. Owner ${safeOwnerName} has been notified.`,
      400
    ),
    propertyId: sanitizeNotifId(params.rentalId).slice(0, 64),
    propertyName: safeTitle,
    city: safeCity,
    counterpartyName: safeOwnerName,
    counterpartyPhone: clamp(params.ownerPhone, 24),
    counterpartyEmail: clamp(params.ownerEmail, 160),
    moveInDate: clamp(params.moveInDate, 32),
    amountINR: Math.max(0, Math.round(params.monthlyRent)),
    read: false,
  };

  const ownerNotification: BookingNotificationDraft = {
    id: sanitizeNotifId(`ntf_o_${params.bookingId}`),
    recipientId: sanitizeNotifId(params.ownerId),
    recipientRole: 'room_owner',
    actorUserId: sanitizeNotifId(params.customerUid),
    bookingId: sanitizeNotifId(params.bookingId),
    bookingKind: 'rental',
    eventType: 'booking_confirmed',
    title: clamp(`New ${params.category} Booking · #${ref}`, 140),
    message: clamp(
      `${safeTenant} booked "${safeTitle}" (${safeCity}) for ${params.leaseMonths} months starting ${params.moveInDate} at ${formatRupees(params.monthlyRent)}/mo.`,
      400
    ),
    propertyId: sanitizeNotifId(params.rentalId).slice(0, 64),
    propertyName: safeTitle,
    city: safeCity,
    counterpartyName: safeTenant,
    counterpartyPhone: clamp(params.customerPhone, 24),
    counterpartyEmail: clamp(params.customerEmail, 160),
    moveInDate: clamp(params.moveInDate, 32),
    amountINR: Math.max(0, Math.round(params.monthlyRent)),
    read: false,
  };

  return { customerNotification, ownerNotification };
}

export function buildCancellationBookingNotifications(params: {
  bookingId: string;
  bookingKind: BookingNotificationKind;
  customerUid: string;
  customerName: string;
  customerPhone: string;
  customerEmail: string;
  ownerId: string;
  ownerName: string;
  ownerPhone: string;
  ownerEmail: string;
  propertyId: string;
  propertyName: string;
  city: string;
  moveInDate: string;
  monthlyRent: number;
}): {
  customerNotification: BookingNotificationDraft;
  ownerNotification: BookingNotificationDraft;
} {
  const ref = params.bookingId.slice(-6).toUpperCase();
  const safeProp = clamp(params.propertyName, 140) || 'Property';
  const safeCity = clamp(params.city, 60) || 'India';
  const safeCustomer = clamp(params.customerName, 80) || 'Customer';
  const safeOwner = clamp(params.ownerName, 80) || 'Owner';
  const ownerRole: BookingNotificationRecipientRole =
    params.bookingKind === 'hostel' ? 'hostel_owner' : 'room_owner';

  const customerNotification: BookingNotificationDraft = {
    id: sanitizeNotifId(`ntf_xc_${params.bookingId}`),
    recipientId: sanitizeNotifId(params.customerUid),
    recipientRole: 'customer',
    actorUserId: sanitizeNotifId(params.customerUid),
    bookingId: sanitizeNotifId(params.bookingId),
    bookingKind: params.bookingKind,
    eventType: 'booking_cancelled',
    title: clamp(`Booking Cancelled · #${ref}`, 140),
    message: clamp(
      `Your reservation at ${safeProp} (${safeCity}) for move-in ${params.moveInDate} has been cancelled. The owner has been notified.`,
      400
    ),
    propertyId: sanitizeNotifId(params.propertyId).slice(0, 64),
    propertyName: safeProp,
    city: safeCity,
    counterpartyName: safeOwner,
    counterpartyPhone: clamp(params.ownerPhone, 24),
    counterpartyEmail: clamp(params.ownerEmail, 160),
    moveInDate: clamp(params.moveInDate, 32),
    amountINR: Math.max(0, Math.round(params.monthlyRent)),
    read: false,
  };

  const ownerNotification: BookingNotificationDraft = {
    id: sanitizeNotifId(`ntf_xo_${params.bookingId}`),
    recipientId: sanitizeNotifId(params.ownerId),
    recipientRole: ownerRole,
    actorUserId: sanitizeNotifId(params.customerUid),
    bookingId: sanitizeNotifId(params.bookingId),
    bookingKind: params.bookingKind,
    eventType: 'booking_cancelled',
    title: clamp(`Booking Cancelled by ${safeCustomer} · #${ref}`, 140),
    message: clamp(
      `${safeCustomer} cancelled reservation #${ref} at ${safeProp} (${safeCity}) for move-in ${params.moveInDate}.`,
      400
    ),
    propertyId: sanitizeNotifId(params.propertyId).slice(0, 64),
    propertyName: safeProp,
    city: safeCity,
    counterpartyName: safeCustomer,
    counterpartyPhone: clamp(params.customerPhone, 24),
    counterpartyEmail: clamp(params.customerEmail, 160),
    moveInDate: clamp(params.moveInDate, 32),
    amountINR: Math.max(0, Math.round(params.monthlyRent)),
    read: false,
  };

  return { customerNotification, ownerNotification };
}

function getTimestampMillis(ts?: { toMillis?: () => number } | number): number {
  if (!ts) return 0;
  if (typeof ts === 'number') return ts;
  if (typeof ts.toMillis === 'function') {
    try {
      return ts.toMillis();
    } catch {
      return 0;
    }
  }
  return 0;
}

export function sortNotificationsNewestFirst<
  T extends Pick<BookingNotification, 'createdAt'>
>(items: T[]): T[] {
  return [...items].sort((a, b) => getTimestampMillis(b.createdAt) - getTimestampMillis(a.createdAt));
}

export function countUnreadNotifications(items: Pick<BookingNotification, 'read'>[]): number {
  return items.reduce((count, item) => (item.read ? count : count + 1), 0);
}
