import { useEffect, useRef, useState } from 'react';
import {
  Building2,
  ChevronDown,
  LayoutGrid,
  Loader2,
  ShieldCheck,
  TrendingUp,
  UserCog,
} from 'lucide-react';
import type { LoginRole } from '../types/campus';

interface FooterPortalMenuProps {
  signingInRole: LoginRole | null;
  onOpenPartner: () => void;
  onSignInRole: (role: 'owner' | 'staff' | 'admin') => void;
}

export function FooterPortalMenu({
  signingInRole,
  onOpenPartner,
  onSignInRole,
}: FooterPortalMenuProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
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

  const busy = signingInRole !== null;

  return (
    <div ref={containerRef} className="relative inline-block">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-haspopup="menu"
        className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-slate-800/90 border border-slate-600/90 hover:border-slate-400 hover:bg-slate-800 text-slate-100 font-semibold text-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer"
      >
        <LayoutGrid className="w-3.5 h-3.5 text-orange-300 shrink-0" aria-hidden="true" />
        <span>Partner &amp; Login</span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-slate-400 transition-transform duration-150 shrink-0 ${
            open ? 'rotate-180 text-white' : ''
          }`}
          aria-hidden="true"
        />
      </button>

      {open && (
        <div
          role="menu"
          aria-label="Partner and login options"
          className="absolute bottom-full left-0 sm:left-auto sm:right-0 mb-2 w-56 rounded-xl bg-slate-900 border border-slate-700 shadow-2xl p-1.5 z-50"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onOpenPartner();
            }}
            className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-left text-xs font-semibold text-orange-300 hover:bg-slate-800 hover:text-orange-200 transition-colors cursor-pointer"
          >
            <TrendingUp className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>INZO Partner</span>
          </button>

          <div className="my-1 border-t border-slate-800" />

          <button
            type="button"
            role="menuitem"
            disabled={busy}
            onClick={() => {
              setOpen(false);
              onSignInRole('owner');
            }}
            className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-left text-xs font-semibold text-blue-300 hover:bg-slate-800 hover:text-blue-200 disabled:opacity-60 transition-colors cursor-pointer"
          >
            {signingInRole === 'owner' ? (
              <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
            ) : (
              <Building2 className="w-4 h-4 shrink-0" aria-hidden="true" />
            )}
            <span>{signingInRole === 'owner' ? 'Signing in...' : 'Owner Login'}</span>
          </button>

          <button
            type="button"
            role="menuitem"
            disabled={busy}
            onClick={() => {
              setOpen(false);
              onSignInRole('staff');
            }}
            className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-left text-xs font-semibold text-indigo-300 hover:bg-slate-800 hover:text-indigo-200 disabled:opacity-60 transition-colors cursor-pointer"
          >
            {signingInRole === 'staff' ? (
              <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
            ) : (
              <UserCog className="w-4 h-4 shrink-0" aria-hidden="true" />
            )}
            <span>{signingInRole === 'staff' ? 'Signing in...' : 'Staff Login'}</span>
          </button>

          <button
            type="button"
            role="menuitem"
            disabled={busy}
            onClick={() => {
              setOpen(false);
              onSignInRole('admin');
            }}
            className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-left text-xs font-semibold text-amber-300 hover:bg-slate-800 hover:text-amber-200 disabled:opacity-60 transition-colors cursor-pointer"
          >
            {signingInRole === 'admin' ? (
              <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
            ) : (
              <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
            )}
            <span>{signingInRole === 'admin' ? 'Signing in...' : 'Admin Login'}</span>
          </button>
        </div>
      )}
    </div>
  );
}
