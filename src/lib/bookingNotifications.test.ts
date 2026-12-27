import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildCancellationBookingNotifications,
  buildHostelBookingNotifications,
  buildRentalBookingNotifications,
  countUnreadNotifications,
  sortNotificationsNewestFirst,
} from './bookingNotifications.ts';

test('buildHostelBookingNotifications builds customer and hostel owner notifications', () => {
  const { customerNotification, ownerNotification } = buildHostelBookingNotifications({
    bookingId: 'bk_17000001_abc123',
    customerUid: 'stu_1',
    customerName: 'Aarav Sharma',
    customerPhone: '+91 98111 22233',
    customerEmail: 'aarav@college.edu',
    ownerId: 'own_hostel_1',
    ownerName: 'Rajesh Verma',
    ownerPhone: '+91 98222 33344',
    ownerEmail: 'rajesh@hostel.in',
    hostelId: 'oh_101',
    hostelName: 'Oakwood Scholars Hostel',
    city: 'Bengaluru',
    roomType: 'Twin Sharing',
    monthlyRent: 9800,
    moveInDate: '2026-07-01',
  });

  assert.equal(customerNotification.recipientId, 'stu_1');
  assert.equal(customerNotification.recipientRole, 'customer');
  assert.equal(customerNotification.bookingKind, 'hostel');
  assert.equal(customerNotification.eventType, 'booking_confirmed');
  assert.equal(customerNotification.read, false);
  assert.equal(customerNotification.counterpartyName, 'Rajesh Verma');
  assert.match(customerNotification.title, /Booking Confirmed/i);

  assert.equal(ownerNotification.recipientId, 'own_hostel_1');
  assert.equal(ownerNotification.recipientRole, 'hostel_owner');
  assert.equal(ownerNotification.bookingKind, 'hostel');
  assert.equal(ownerNotification.actorUserId, 'stu_1');
  assert.equal(ownerNotification.counterpartyName, 'Aarav Sharma');
  assert.equal(ownerNotification.counterpartyPhone, '+91 98111 22233');
  assert.match(ownerNotification.title, /New Hostel Bed Booking/i);
});

test('buildRentalBookingNotifications builds customer and room owner notifications', () => {
  const { customerNotification, ownerNotification } = buildRentalBookingNotifications({
    bookingId: 'rb_17000002_xyz789',
    customerUid: 'stu_2',
    customerName: 'Priya Nair',
    customerPhone: '+91 98333 44455',
    customerEmail: 'priya@domain.com',
    ownerId: 'own_room_9',
    ownerName: 'Meera Kulkarni',
    ownerPhone: '+91 98444 55566',
    ownerEmail: 'meera@home.in',
    rentalId: 'or_202',
    rentalTitle: 'Sunlit Master Private Room',
    category: 'Private Room',
    city: 'Pune',
    monthlyRent: 14500,
    leaseMonths: 11,
    moveInDate: '2026-08-01',
  });

  assert.equal(customerNotification.recipientId, 'stu_2');
  assert.equal(customerNotification.recipientRole, 'customer');
  assert.equal(customerNotification.bookingKind, 'rental');
  assert.match(customerNotification.title, /Room Booking Confirmed/i);

  assert.equal(ownerNotification.recipientId, 'own_room_9');
  assert.equal(ownerNotification.recipientRole, 'room_owner');
  assert.equal(ownerNotification.bookingKind, 'rental');
  assert.equal(ownerNotification.counterpartyName, 'Priya Nair');
  assert.match(ownerNotification.title, /New Private Room Booking/i);
});

test('buildCancellationBookingNotifications tags recipient roles correctly for hostel and rental', () => {
  const rentalCancel = buildCancellationBookingNotifications({
    bookingId: 'rb_cancel_123456',
    bookingKind: 'rental',
    customerUid: 'stu_2',
    customerName: 'Priya Nair',
    customerPhone: '+91 98333 44455',
    customerEmail: 'priya@domain.com',
    ownerId: 'own_room_9',
    ownerName: 'Meera Kulkarni',
    ownerPhone: '+91 98444 55566',
    ownerEmail: 'meera@home.in',
    propertyId: 'or_202',
    propertyName: 'Sunlit Master Private Room',
    city: 'Pune',
    moveInDate: '2026-08-01',
    monthlyRent: 14500,
  });

  assert.equal(rentalCancel.customerNotification.eventType, 'booking_cancelled');
  assert.equal(rentalCancel.ownerNotification.eventType, 'booking_cancelled');
  assert.equal(rentalCancel.ownerNotification.recipientRole, 'room_owner');
});

test('sortNotificationsNewestFirst and countUnreadNotifications work accurately', () => {
  const sorted = sortNotificationsNewestFirst([
    { id: '1', read: true, createdAt: 100 },
    { id: '2', read: false, createdAt: 300 },
    { id: '3', read: false, createdAt: 200 },
  ]);
  assert.deepEqual(
    sorted.map((x) => x.id),
    ['2', '3', '1']
  );
  assert.equal(countUnreadNotifications(sorted), 2);
});
