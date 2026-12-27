import { useEffect, useRef, useState } from 'react';
import {
  Bell,
  Building2,
  Check,
  CheckCheck,
  CheckCircle2,
  Home,
  Phone,
  Volume2,
  VolumeX,
  XCircle,
} from 'lucide-react';
import { countUnreadNotifications } from '../lib/bookingNotifications';
import {
  isNotificationSoundEnabled,
  playBookingNotificationSound,
  setNotificationSoundEnabled,
  unlockNotificationAudio,
} from '../lib/notificationSound';
import { formatINR } from '../data/hostels';
import { sanitizeTelHref } from '../lib/securityGuards';
import type { BookingNotification } from '../types/campus';

interface NotificationBellProps {
  notifications: BookingNotification[];
  onMarkRead: (id: string) => void | Promise<void>;
  onMarkAllRead: () => void | Promise<void>;
  onOpenDestination: (notification: BookingNotification) => void;
}

function getRoleTagLabel(role: BookingNotification['recipientRole']): string {
  if (role === 'hostel_owner') return 'Hostel Owner';
  if (role === 'room_owner') return 'Room / Home Owner';
  return 'Customer';
}

export function NotificationBell({
  notifications,
  onMarkRead,
  onMarkAllRead,
  onOpenDestination,
}: NotificationBellProps) {
  const [open, setOpen] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() =>
    isNotificationSoundEnabled()
  );
  const containerRef = useRef<HTMLDivElement | null>(null);
  const unreadCount = countUnreadNotifications(notifications);

  const handleToggleSound = () => {
    const next = !soundEnabled;
    setSoundEnabled(next);
    setNotificationSoundEnabled(next);
    if (next) {
      unlockNotificationAudio();
      playBookingNotificationSound('booking_confirmed', { force: true });
    }
  };

  const handleTestSound = () => {
    unlockNotificationAudio();
    playBookingNotificationSound('booking_confirmed', { force: true });
  };

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-label={
          unreadCount > 0
            ? `Notifications (${unreadCount} unread)`
            : 'Booking notifications'
        }
        aria-expanded={open}
        aria-haspopup="dialog"
        className="relative inline-flex items-center justify-center w-9 h-9 rounded-xl border border-slate-200 bg-white text-slate-700 hover:text-slate-900 hover:bg-slate-50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
      >
        <Bell className="w-4 h-4" />
        {unreadCount > 0 && (
          <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 inline-flex items-center justify-center text-[10px] font-mono font-bold text-white bg-blue-700 rounded-md ring-2 ring-white tabular-nums">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Booking notifications"
          className="absolute right-0 mt-2 w-[340px] sm:w-[390px] bg-white border border-slate-200 rounded-2xl shadow-xl z-50 overflow-hidden"
        >
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-xs font-bold text-slate-900">Booking Alerts</p>
                <p className="text-[11px] text-slate-500 tabular-nums">
                  {unreadCount > 0
                    ? `${unreadCount} unread ${unreadCount === 1 ? 'alert' : 'alerts'}`
                    : 'All caught up'}
                </p>
              </div>
              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={() => void onMarkAllRead()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-blue-700 bg-white border border-blue-200 hover:bg-blue-50 rounded-lg transition-colors whitespace-nowrap"
                >
                  <CheckCheck className="w-3.5 h-3.5" />
                  Mark all read
                </button>
              )}
            </div>

            <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-200/70">
              <button
                type="button"
                onClick={handleToggleSound}
                aria-pressed={soundEnabled}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold rounded-lg border transition-colors whitespace-nowrap ${
                  soundEnabled
                    ? 'text-emerald-800 bg-emerald-50 border-emerald-200 hover:bg-emerald-100'
                    : 'text-slate-600 bg-white border-slate-200 hover:bg-slate-100'
                }`}
              >
                {soundEnabled ? (
                  <Volume2 className="w-3.5 h-3.5" />
                ) : (
                  <VolumeX className="w-3.5 h-3.5" />
                )}
                {soundEnabled ? 'Alert Sound: On' : 'Alert Sound: Muted'}
              </button>

              <button
                type="button"
                onClick={handleTestSound}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap"
              >
                Test Sound
              </button>
            </div>
          </div>

          <div className="max-h-[380px] overflow-y-auto divide-y divide-slate-100">
            {notifications.length === 0 ? (
              <div className="p-6 text-center space-y-1.5">
                <Bell className="w-6 h-6 text-slate-300 mx-auto" />
                <p className="text-xs font-semibold text-slate-800">No notifications yet</p>
                <p className="text-[11px] text-slate-500">
                  Instant alerts appear here for customers, room owners, and hostel owners after every booking.
                </p>
              </div>
            ) : (
              notifications.slice(0, 12).map((item) => {
                const isConfirmed = item.eventType === 'booking_confirmed';
                const KindIcon = item.bookingKind === 'rental' ? Home : Building2;
                return (
                  <div
                    key={item.id}
                    className={`p-3.5 space-y-2 transition-colors ${
                      item.read ? 'bg-white' : 'bg-blue-50/45'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-[11px] font-semibold">
                        <KindIcon className="w-3.5 h-3.5 text-blue-700 shrink-0" />
                        <span className="text-slate-600">
                          {getRoleTagLabel(item.recipientRole)}
                        </span>
                        <span className="text-slate-300">·</span>
                        <span
                          className={
                            isConfirmed ? 'text-emerald-700' : 'text-red-700'
                          }
                        >
                          {isConfirmed ? 'Confirmed' : 'Cancelled'}
                        </span>
                      </div>
                      {!item.read && (
                        <span
                          aria-label="Unread alert"
                          className="w-2 h-2 rounded-sm bg-blue-700 mt-1 shrink-0"
                        />
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        if (!item.read) {
                          void onMarkRead(item.id);
                        }
                        setOpen(false);
                        onOpenDestination(item);
                      }}
                      className="block w-full text-left space-y-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700 rounded"
                    >
                      <p className="text-xs font-bold text-slate-900">{item.title}</p>
                      <p className="text-xs text-slate-600 leading-relaxed">
                        {item.message}
                      </p>
                    </button>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px]">
                      <div className="flex items-center gap-2 text-slate-600 min-w-0">
                        <span className="truncate font-medium text-slate-800">
                          {item.counterpartyName}
                        </span>
                        {item.counterpartyPhone && (
                          <span className="font-mono text-slate-500">
                            {item.counterpartyPhone}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-mono font-semibold text-slate-800 tabular-nums">
                          {formatINR(item.amountINR)}/mo
                        </span>
                        {!item.read && (
                          <button
                            type="button"
                            onClick={() => void onMarkRead(item.id)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md"
                          >
                            <Check className="w-3 h-3" />
                            Read
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}

interface BookingNotificationsPanelProps {
  heading: string;
  subtitle: string;
  notifications: BookingNotification[];
  onMarkRead: (id: string) => void | Promise<void>;
  onMarkAllRead: () => void | Promise<void>;
}

export function BookingNotificationsPanel({
  heading,
  subtitle,
  notifications,
  onMarkRead,
  onMarkAllRead,
}: BookingNotificationsPanelProps) {
  if (notifications.length === 0) return null;
  const unreadCount = countUnreadNotifications(notifications);

  return (
    <section
      aria-label={heading}
      className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-700 shrink-0">
            <Bell className="w-4 h-4" />
          </div>
          <div>
            <h2 className="font-display text-base font-bold text-slate-900 flex items-center gap-2">
              {heading}
              {unreadCount > 0 && (
                <span className="px-2 py-0.5 text-[11px] font-mono font-bold text-white bg-blue-700 rounded-md tabular-nums">
                  {unreadCount} new
                </span>
              )}
            </h2>
            <p className="text-xs text-slate-500">{subtitle}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              unlockNotificationAudio();
              playBookingNotificationSound('booking_confirmed', { force: true });
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Volume2 className="w-3.5 h-3.5 text-emerald-700" />
            Test Sound
          </button>

          {unreadCount > 0 && (
            <button
              type="button"
              onClick={() => void onMarkAllRead()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <CheckCheck className="w-3.5 h-3.5" />
              Mark all read
            </button>
          )}
        </div>
      </div>

      <div className="space-y-2.5">
        {notifications.slice(0, 6).map((item) => {
          const isConfirmed = item.eventType === 'booking_confirmed';
          const safeTelHref = sanitizeTelHref(item.counterpartyPhone || '');
          return (
            <div
              key={item.id}
              className={`rounded-xl border p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                item.read
                  ? 'bg-slate-50/70 border-slate-200'
                  : 'bg-blue-50/50 border-blue-200'
              }`}
            >
              <div className="space-y-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span
                    className={`inline-flex items-center gap-1 font-semibold ${
                      isConfirmed ? 'text-emerald-700' : 'text-red-700'
                    }`}
                  >
                    {isConfirmed ? (
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    ) : (
                      <XCircle className="w-3.5 h-3.5" />
                    )}
                    {item.title}
                  </span>
                  <span className="text-slate-300">·</span>
                  <span className="font-medium text-slate-600">
                    {item.bookingKind === 'rental' ? 'Home / Room Rent' : 'Hostel Bed'}
                  </span>
                  {!item.read && (
                    <span className="px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-blue-800 bg-blue-100 rounded">
                      New
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-700 leading-relaxed">{item.message}</p>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500">
                  <span>
                    Contact:{' '}
                    <strong className="text-slate-800">{item.counterpartyName}</strong>
                  </span>
                  {item.counterpartyPhone && (
                    <a
                      href={safeTelHref}
                      className="inline-flex items-center gap-1 font-mono font-semibold text-blue-700 hover:underline"
                    >
                      <Phone className="w-3 h-3" />
                      {item.counterpartyPhone}
                    </a>
                  )}
                  <span className="font-mono tabular-nums">
                    Move-in {item.moveInDate} · {formatINR(item.amountINR)}/mo
                  </span>
                </div>
              </div>

              {!item.read && (
                <button
                  type="button"
                  onClick={() => void onMarkRead(item.id)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0 self-start sm:self-center"
                >
                  <Check className="w-3.5 h-3.5" />
                  Mark read
                </button>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
