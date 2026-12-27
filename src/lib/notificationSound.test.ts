import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectNewUnreadNotifications,
  getBookingSoundTone,
  shouldPlayNotificationSound,
} from './notificationSound';

test('getBookingSoundTone returns ascending chime for confirmation and descending alert for cancellation', () => {
  const confirmed = getBookingSoundTone('booking_confirmed');
  assert.ok(confirmed.length >= 3);
  assert.ok(confirmed[confirmed.length - 1].freqHz > confirmed[0].freqHz);

  const cancelled = getBookingSoundTone('booking_cancelled');
  assert.ok(cancelled.length >= 2);
  assert.ok(cancelled[cancelled.length - 1].freqHz < cancelled[0].freqHz);
});

test('detectNewUnreadNotifications only returns brand-new unread notifications', () => {
  const seen = new Set(['ntf_1', 'ntf_2']);
  const next = [
    { id: 'ntf_1', read: false, eventType: 'booking_confirmed' as const },
    { id: 'ntf_2', read: true, eventType: 'booking_confirmed' as const },
    { id: 'ntf_3', read: true, eventType: 'booking_confirmed' as const },
    { id: 'ntf_4', read: false, eventType: 'booking_confirmed' as const },
    { id: 'ntf_5', read: false, eventType: 'booking_cancelled' as const },
  ];

  const added = detectNewUnreadNotifications(seen, next);
  assert.deepEqual(
    added.map((item) => item.id),
    ['ntf_4', 'ntf_5']
  );
});

test('shouldPlayNotificationSound respects enabled flag, force flag, and deduplicates repeat IDs', () => {
  const map = new Map<string, number>();

  assert.equal(
    shouldPlayNotificationSound({ enabled: false, notificationId: 'a', nowMs: 1000, playedMap: map }),
    false
  );
  assert.equal(
    shouldPlayNotificationSound({ enabled: false, force: true, nowMs: 1000, playedMap: map }),
    true
  );

  // First play succeeds, immediate repeat is suppressed, after window succeeds again
  assert.equal(
    shouldPlayNotificationSound({ enabled: true, notificationId: 'ntf_10', nowMs: 1000, playedMap: map }),
    true
  );
  assert.equal(
    shouldPlayNotificationSound({ enabled: true, notificationId: 'ntf_10', nowMs: 2500, playedMap: map }),
    false
  );
  assert.equal(
    shouldPlayNotificationSound({ enabled: true, notificationId: 'ntf_10', nowMs: 15000, playedMap: map }),
    true
  );
});
