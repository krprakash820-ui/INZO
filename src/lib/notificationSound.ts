import type { BookingNotification } from '../types/campus';

export type BookingSoundEventType = 'booking_confirmed' | 'booking_cancelled';

export interface SoundNoteSpec {
  freqHz: number;
  startOffsetSec: number;
  durationSec: number;
  wave: OscillatorType;
  peakGain: number;
}

export const NOTIFICATION_SOUND_STORAGE_KEY = 'inzo_notif_sound_enabled';
const DUPLICATE_SUPPRESSION_MS = 10_000;

let sharedAudioCtx: AudioContext | null = null;
let audioUnlockAttached = false;
const recentlyPlayedIds = new Map<string, number>();

export function getBookingSoundTone(
  eventType: BookingSoundEventType
): readonly SoundNoteSpec[] {
  if (eventType === 'booking_cancelled') {
    return [
      { freqHz: 392.0, startOffsetSec: 0, durationSec: 0.16, wave: 'triangle', peakGain: 0.14 },
      { freqHz: 293.66, startOffsetSec: 0.14, durationSec: 0.28, wave: 'sine', peakGain: 0.13 },
    ];
  }

  // Bright, crisp ascending chime for confirmed hostel & room bookings
  return [
    { freqHz: 523.25, startOffsetSec: 0, durationSec: 0.18, wave: 'triangle', peakGain: 0.15 },
    { freqHz: 659.25, startOffsetSec: 0.11, durationSec: 0.2, wave: 'triangle', peakGain: 0.16 },
    { freqHz: 783.99, startOffsetSec: 0.22, durationSec: 0.26, wave: 'sine', peakGain: 0.18 },
    { freqHz: 1046.5, startOffsetSec: 0.32, durationSec: 0.42, wave: 'sine', peakGain: 0.14 },
  ];
}

export function detectNewUnreadNotifications<
  T extends Pick<BookingNotification, 'id' | 'read' | 'eventType'>
>(previousSeenIds: ReadonlySet<string>, nextItems: readonly T[]): T[] {
  return nextItems.filter((item) => !item.read && !previousSeenIds.has(item.id));
}

export function shouldPlayNotificationSound(params: {
  enabled: boolean;
  force?: boolean;
  notificationId?: string;
  nowMs?: number;
  playedMap?: Map<string, number>;
}): boolean {
  if (!params.enabled && !params.force) {
    return false;
  }

  if (params.notificationId) {
    const map = params.playedMap ?? recentlyPlayedIds;
    const now = params.nowMs ?? Date.now();
    const lastPlayedAt = map.get(params.notificationId);
    if (lastPlayedAt !== undefined && now - lastPlayedAt < DUPLICATE_SUPPRESSION_MS) {
      return false;
    }
    map.set(params.notificationId, now);
    // Prune stale IDs so the map stays tiny
    if (map.size > 100) {
      for (const [id, ts] of map) {
        if (now - ts >= DUPLICATE_SUPPRESSION_MS) {
          map.delete(id);
        }
      }
    }
  }

  return true;
}

export function isNotificationSoundEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const raw = window.localStorage.getItem(NOTIFICATION_SOUND_STORAGE_KEY);
    if (raw === '0' || raw === 'false') return false;
    return true;
  } catch {
    return true;
  }
}

export function setNotificationSoundEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(NOTIFICATION_SOUND_STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    // Ignore storage write errors in restricted contexts
  }
}

function getOrCreateAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const win = window as Window & {
    webkitAudioContext?: typeof AudioContext;
  };
  const AudioCtx = window.AudioContext || win.webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
    try {
      sharedAudioCtx = new AudioCtx();
    } catch {
      return null;
    }
  }
  return sharedAudioCtx;
}

export function unlockNotificationAudio(): void {
  const ctx = getOrCreateAudioContext();
  if (!ctx) return;
  if (ctx.state === 'suspended') {
    void ctx.resume().catch(() => {});
  }
}

export function attachNotificationAudioUnlockListeners(): () => void {
  if (typeof window === 'undefined' || audioUnlockAttached) {
    return () => {};
  }
  audioUnlockAttached = true;

  const handleFirstGesture = () => {
    unlockNotificationAudio();
    window.removeEventListener('pointerdown', handleFirstGesture);
    window.removeEventListener('keydown', handleFirstGesture);
    audioUnlockAttached = false;
  };

  window.addEventListener('pointerdown', handleFirstGesture, { passive: true });
  window.addEventListener('keydown', handleFirstGesture, { passive: true });

  return () => {
    window.removeEventListener('pointerdown', handleFirstGesture);
    window.removeEventListener('keydown', handleFirstGesture);
    audioUnlockAttached = false;
  };
}

export function playBookingNotificationSound(
  eventType: BookingSoundEventType = 'booking_confirmed',
  options?: { notificationId?: string; force?: boolean }
): boolean {
  const enabled = isNotificationSoundEnabled();
  if (
    !shouldPlayNotificationSound({
      enabled,
      force: options?.force,
      notificationId: options?.notificationId,
    })
  ) {
    return false;
  }

  const ctx = getOrCreateAudioContext();
  if (!ctx) return false;

  const scheduleNotes = () => {
    const now = ctx.currentTime + 0.01;
    const notes = getBookingSoundTone(eventType);

    for (const note of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = note.wave;
      osc.frequency.setValueAtTime(note.freqHz, now + note.startOffsetSec);

      const start = now + note.startOffsetSec;
      const attackEnd = start + 0.018;
      const releaseEnd = start + note.durationSec;

      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(note.peakGain, attackEnd);
      gain.gain.exponentialRampToValueAtTime(0.0001, releaseEnd);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(releaseEnd + 0.02);
    }
  };

  try {
    if (ctx.state === 'suspended') {
      void ctx
        .resume()
        .then(scheduleNotes)
        .catch(() => {});
    } else {
      scheduleNotes();
    }
    return true;
  } catch {
    return false;
  }
}
