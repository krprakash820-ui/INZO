import { useState } from 'react';
import {
  Building2,
  CalendarCheck,
  Home,
  LayoutDashboard,
  Loader2,
  Menu,
  ShieldCheck,
  TrendingUp,
  User,
  UserCheck,
  X,
} from 'lucide-react';
import type {
  AppAuthUser,
  BookingNotification,
  LoginRole,
  NavTab,
} from '../types/campus';
import { NotificationBell } from './NotificationBell';
import { InzoLogo } from './InzoLogo';

interface HeaderProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  user: AppAuthUser | null;
  activeRole: LoginRole | null;
  authReady: boolean;
  signingInRole?: LoginRole | null;
  onSignInRole: (role: LoginRole) => void;
  onSignOut: () => void;
  bookingCount: number;
  ownerHostelCount?: number;
  isAdmin: boolean;
  notifications?: BookingNotification[];
  onMarkNotificationRead?: (id: string) => void | Promise<void>;
  onMarkAllNotificationsRead?: () => void | Promise<void>;
  onOpenNotification?: (notification: BookingNotification) => void;
}

const PUBLIC_AND_PORTAL_NAV: { id: NavTab; label: string }[] = [
  { id: 'hostels', label: 'Hostels' },
  { id: 'rentals', label: 'Home & Room Rent' },
  { id: 'partner', label: 'INZO Partner' },
  { id: 'bookings', label: 'Bookings' },
  { id: 'profile', label: 'Profile' },
];

const USER_NAV: { id: NavTab; label: string }[] = [
  { id: 'hostels', label: 'Hostels' },
  { id: 'rentals', label: 'Home & Room Rent' },
  { id: 'partner', label: 'INZO Partner' },
  { id: 'bookings', label: 'Bookings' },
  { id: 'profile', label: 'Profile' },
];

const OWNER_NAV: { id: NavTab; label: string }[] = [
  { id: 'owner', label: 'Owner Dashboard' },
  { id: 'partner', label: 'INZO Partner' },
  { id: 'hostels', label: 'Hostels' },
  { id: 'rentals', label: 'Home & Room Rent' },
];

const STAFF_NAV: { id: NavTab; label: string }[] = [
  { id: 'staff', label: 'Staff Portal' },
];

const ADMIN_NAV: { id: NavTab; label: string }[] = [
  { id: 'admin', label: 'Admin Control' },
];

export function Header({
  activeTab,
  onSelectTab,
  user,
  activeRole,
  authReady,
  signingInRole = null,
  onSignInRole,
  onSignOut,
  bookingCount,
  ownerHostelCount = 0,
  isAdmin,
  notifications = [],
  onMarkNotificationRead,
  onMarkAllNotificationsRead,
  onOpenNotification,
}: HeaderProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const isSignedInWithRole = Boolean(user && activeRole);

  const navItems = !isSignedInWithRole
    ? PUBLIC_AND_PORTAL_NAV
    : activeRole === 'admin' && isAdmin
    ? ADMIN_NAV
    : activeRole === 'staff'
    ? STAFF_NAV
    : activeRole === 'owner'
    ? OWNER_NAV
    : USER_NAV;

  const handleNavClick = (tab: NavTab) => {
    onSelectTab(tab);
    setMobileMenuOpen(false);
  };

  const roleBadgeLabel =
    activeRole === 'admin'
      ? 'Admin'
      : activeRole === 'staff'
      ? 'Staff'
      : activeRole === 'owner'
      ? 'Owner'
      : activeRole === 'user'
      ? 'User'
      : '';

  const roleBadgeClasses =
    activeRole === 'admin'
      ? 'bg-slate-900 text-white border-slate-900'
      : activeRole === 'staff'
      ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
      : activeRole === 'owner'
      ? 'bg-amber-50 text-amber-800 border-amber-200'
      : 'bg-emerald-50 text-emerald-800 border-emerald-200';

  return (
    <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-md border-b border-slate-200/90">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-6">
        {/* Zone 1: Crisp Brand Wordmark */}
        <button
          type="button"
          aria-label="INZO"
          onClick={() =>
            handleNavClick(
              activeRole === 'admin' && isAdmin
                ? 'admin'
                : activeRole === 'staff'
                ? 'staff'
                : activeRole === 'owner'
                ? 'owner'
                : 'hostels'
            )
          }
          className="inline-flex items-center whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700 rounded-xl transition-transform hover:scale-[1.02] active:scale-[0.98]"
        >
          <InzoLogo tone="light" size="md" markVariant="sunset" showTagline />
        </button>

        {/* Zone 2: Clean unboxed typography navigation with active underline */}
        <nav
          aria-label="Primary navigation"
          className="hidden lg:flex items-center gap-6 xl:gap-8 h-full"
        >
          {navItems.map((item) => {
            const isActive = activeTab === item.id;
            const count =
              item.id === 'bookings' && activeRole === 'user'
                ? bookingCount
                : item.id === 'owner' && activeRole === 'owner'
                ? ownerHostelCount
                : 0;
            const NavIcon =
              item.id === 'hostels'
                ? Building2
                : item.id === 'rentals'
                ? Home
                : item.id === 'partner'
                ? TrendingUp
                : item.id === 'bookings'
                ? CalendarCheck
                : item.id === 'profile'
                ? User
                : item.id === 'owner'
                ? LayoutDashboard
                : ShieldCheck;

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavClick(item.id)}
                className={`group relative h-full inline-flex items-center gap-1.5 text-sm font-semibold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700 rounded-sm ${
                  isActive
                    ? 'text-blue-700'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <NavIcon
                  className={`w-4 h-4 transition-colors ${
                    isActive ? 'text-blue-600' : 'text-slate-400 group-hover:text-slate-700'
                  }`}
                />
                <span>{item.label}</span>
                {count > 0 && (
                  <span
                    className={`ml-0.5 text-[11px] font-mono tabular-nums font-bold ${
                      isActive ? 'text-blue-700' : 'text-slate-500'
                    }`}
                  >
                    ({count})
                  </span>
                )}
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 bottom-0 h-[3px] rounded-t-full bg-blue-600"
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Session / Primary Action */}
        <div className="flex items-center gap-2.5 shrink-0">
          {!authReady ? (
            <div className="w-28 h-9 rounded-xl bg-slate-100 animate-pulse" />
          ) : isSignedInWithRole ? (
            <div className="flex items-center gap-2.5">
              {(activeRole === 'user' || activeRole === 'owner') && (
                <NotificationBell
                  notifications={notifications}
                  onMarkRead={(id) => onMarkNotificationRead?.(id)}
                  onMarkAllRead={() => onMarkAllNotificationsRead?.()}
                  onOpenDestination={(item) =>
                    onOpenNotification
                      ? onOpenNotification(item)
                      : onSelectTab(activeRole === 'owner' ? 'owner' : 'bookings')
                  }
                />
              )}
              <span
                className={`hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-lg border whitespace-nowrap ${roleBadgeClasses}`}
              >
                {activeRole === 'admin' ? (
                  <ShieldCheck className="w-3.5 h-3.5" />
                ) : activeRole === 'owner' ? (
                  <Building2 className="w-3.5 h-3.5" />
                ) : (
                  <UserCheck className="w-3.5 h-3.5" />
                )}
                {roleBadgeLabel} Login
              </span>
              <button
                type="button"
                onClick={onSignOut}
                className="px-3.5 py-2 text-xs sm:text-sm font-semibold text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
              >
                Sign Out
              </button>
            </div>
          ) : (
            <div className="hidden sm:flex items-center gap-2">
              <button
                type="button"
                disabled={Boolean(signingInRole)}
                onClick={() => onSignInRole('user')}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-70 rounded-xl shadow-xs transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
              >
                {signingInRole === 'user' ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <UserCheck className="w-4 h-4" />
                )}
                {signingInRole === 'user' ? 'Signing in...' : 'User Login'}
              </button>
            </div>
          )}

          <button
            type="button"
            aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            className="lg:hidden p-2 text-slate-700 hover:text-slate-900 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
          >
            {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {/* Compact Top Switcher for Hostels & Home & Room Rent on smaller viewports */}
      {!(activeRole === 'admin' && isAdmin) && activeRole !== 'staff' && (
        <div className="lg:hidden border-t border-slate-100 bg-white px-4 py-1.5 flex items-center gap-2">
          <button
            type="button"
            onClick={() => handleNavClick('hostels')}
            className={`flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
              activeTab === 'hostels'
                ? 'bg-slate-900 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <Building2 className="w-3.5 h-3.5" />
            Hostels
          </button>
          <button
            type="button"
            onClick={() => handleNavClick('rentals')}
            className={`flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
              activeTab === 'rentals'
                ? 'bg-slate-900 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <Home className="w-3.5 h-3.5" />
            Home &amp; Room Rent
          </button>
        </div>
      )}

      {mobileMenuOpen && (
        <nav
          aria-label="Mobile navigation"
          className="lg:hidden bg-white border-t border-slate-200 px-4 py-3 flex flex-col gap-1.5"
        >
          {navItems.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavClick(item.id)}
                className={`w-full text-left px-3 py-2.5 rounded-xl text-sm font-semibold transition-colors ${
                  isActive
                    ? 'bg-blue-50 text-blue-700'
                    : 'text-slate-700 hover:bg-slate-50'
                }`}
              >
                {item.label}
              </button>
            );
          })}

          {!isSignedInWithRole && authReady && (
            <div className="pt-2 mt-1 border-t border-slate-100 grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={Boolean(signingInRole)}
                onClick={() => {
                  setMobileMenuOpen(false);
                  onSignInRole('user');
                }}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-70 rounded-xl"
              >
                {signingInRole === 'user' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <UserCheck className="w-3.5 h-3.5" />
                )}
                {signingInRole === 'user' ? 'Signing in...' : 'User Login'}
              </button>
              <button
                type="button"
                disabled={Boolean(signingInRole)}
                onClick={() => {
                  setMobileMenuOpen(false);
                  onSignInRole('owner');
                }}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2.5 text-xs font-semibold text-slate-900 bg-amber-100 hover:bg-amber-200 disabled:opacity-70 border border-amber-300 rounded-xl"
              >
                {signingInRole === 'owner' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-800" />
                ) : (
                  <Building2 className="w-3.5 h-3.5 text-amber-800" />
                )}
                {signingInRole === 'owner' ? 'Signing in...' : 'Owner Login'}
              </button>
              <button
                type="button"
                disabled={Boolean(signingInRole)}
                onClick={() => {
                  setMobileMenuOpen(false);
                  onSignInRole('staff');
                }}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2.5 text-xs font-semibold text-white bg-indigo-700 hover:bg-indigo-800 disabled:opacity-70 rounded-xl"
              >
                {signingInRole === 'staff' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <UserCheck className="w-3.5 h-3.5" />
                )}
                {signingInRole === 'staff' ? 'Signing in...' : 'Staff Login'}
              </button>
              <button
                type="button"
                disabled={Boolean(signingInRole)}
                onClick={() => {
                  setMobileMenuOpen(false);
                  onSignInRole('admin');
                }}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-70 rounded-xl"
              >
                {signingInRole === 'admin' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ShieldCheck className="w-3.5 h-3.5" />
                )}
                {signingInRole === 'admin' ? 'Signing in...' : 'Admin Login'}
              </button>
            </div>
          )}
        </nav>
      )}
    </header>
  );
}
