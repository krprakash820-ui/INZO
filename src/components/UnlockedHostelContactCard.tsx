import { useState } from 'react';
import {
  Building2,
  Check,
  Clock,
  Copy,
  FileText,
  Mail,
  MapPin,
  Phone,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import type { HostelOwnerContact } from '../types/campus';
import { sanitizeMailtoHref, sanitizeTelHref } from '../lib/securityGuards';

interface UnlockedHostelContactCardProps {
  contact: HostelOwnerContact | null;
  loading?: boolean;
  bookingRef?: string;
  studentPhoneShared?: string;
  compact?: boolean;
}

export function UnlockedHostelContactCard({
  contact,
  loading = false,
  bookingRef,
  studentPhoneShared,
  compact = false,
}: UnlockedHostelContactCardProps) {
  const [copiedField, setCopiedField] = useState<'owner' | 'warden' | null>(null);

  const handleCopy = async (value: string, field: 'owner' | 'warden') => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      window.setTimeout(() => setCopiedField(null), 1800);
    } catch {
      // Clipboard may be restricted in iframe previews
    }
  };

  if (loading) {
    return (
      <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-2.5 animate-pulse">
        <div className="h-3.5 w-48 bg-slate-200 rounded" />
        <div className="h-4 w-64 bg-slate-200 rounded" />
        <div className="h-9 w-full bg-slate-200 rounded-lg" />
      </div>
    );
  }

  if (!contact) {
    return null;
  }

  return (
    <div className="bg-white border border-emerald-200 rounded-xl overflow-hidden">
      {/* Header */}
      <div className="px-4 py-3 bg-emerald-50/70 border-b border-emerald-200/80 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
          <div>
            <p className="text-xs font-semibold text-emerald-900">
              Hostel Owner &amp; Check-In Details Unlocked
            </p>
            <p className="text-[11px] text-emerald-800/80">
              Direct verified contact available exclusively after bed confirmation
            </p>
          </div>
        </div>
        {bookingRef && (
          <span className="font-mono text-[11px] font-semibold text-emerald-900 tabular-nums">
            Ref #{bookingRef}
          </span>
        )}
      </div>

      {/* Contact Body */}
      <div className={`p-4 space-y-3.5 ${compact ? 'text-xs' : 'text-sm'}`}>
        {/* Primary Owner & Mobile Highlight */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-1.5">
            <p className="text-[11px] font-semibold text-slate-500 flex items-center gap-1.5">
              <Building2 className="w-3.5 h-3.5 text-slate-400" />
              Hostel Owner / Manager
            </p>
            <p className="text-sm font-bold text-slate-900">{contact.ownerName}</p>
            <p className="text-xs text-slate-600">{contact.businessName}</p>
            <div className="pt-1.5 flex flex-wrap items-center gap-2">
              <a
                href={sanitizeTelHref(contact.ownerPhone)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-mono font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-md transition-colors tabular-nums"
              >
                <Phone className="w-3 h-3" />
                {contact.ownerPhone}
              </a>
              <button
                type="button"
                onClick={() => void handleCopy(contact.ownerPhone, 'owner')}
                className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md transition-colors"
              >
                {copiedField === 'owner' ? (
                  <Check className="w-3 h-3 text-emerald-700" />
                ) : (
                  <Copy className="w-3 h-3" />
                )}
                {copiedField === 'owner' ? 'Copied' : 'Copy'}
              </button>
            </div>
          </div>

          <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-1.5">
            <p className="text-[11px] font-semibold text-slate-500 flex items-center gap-1.5">
              <UserCheck className="w-3.5 h-3.5 text-slate-400" />
              On-Site Warden &amp; Support Desk
            </p>
            <p className="text-sm font-bold text-slate-900">{contact.wardenName}</p>
            {contact.ownerEmail && (
              <a
                href={sanitizeMailtoHref(contact.ownerEmail)}
                className="inline-flex items-center gap-1 text-xs text-blue-700 hover:underline break-all"
              >
                <Mail className="w-3 h-3 shrink-0" />
                {contact.ownerEmail}
              </a>
            )}
            {contact.wardenPhone && (
              <div className="pt-1 flex flex-wrap items-center gap-2">
                <a
                  href={sanitizeTelHref(contact.wardenPhone)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-mono font-semibold text-slate-900 bg-white border border-slate-300 hover:bg-slate-100 rounded-md transition-colors tabular-nums"
                >
                  <Phone className="w-3 h-3 text-blue-700" />
                  {contact.wardenPhone}
                </a>
                <button
                  type="button"
                  onClick={() => void handleCopy(contact.wardenPhone, 'warden')}
                  className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md transition-colors"
                >
                  {copiedField === 'warden' ? (
                    <Check className="w-3 h-3 text-emerald-700" />
                  ) : (
                    <Copy className="w-3 h-3" />
                  )}
                  {copiedField === 'warden' ? 'Copied' : 'Copy'}
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Full Address, Curfew & Check-In Instructions */}
        <div className="pt-2 border-t border-slate-100 space-y-2 text-xs text-slate-700">
          <div className="flex items-start gap-2">
            <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
            <span>
              <strong className="text-slate-900">Full Hostel Address:</strong> {contact.address}
            </span>
          </div>
          <div className="flex items-start gap-2">
            <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
            <span>
              <strong className="text-slate-900">Gate &amp; Curfew Policy:</strong> {contact.curfew}
            </span>
          </div>
          {contact.checkInInstructions && (
            <div className="flex items-start gap-2">
              <FileText className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
              <span>
                <strong className="text-slate-900">Move-In Checklist:</strong>{' '}
                {contact.checkInInstructions}
              </span>
            </div>
          )}
          {studentPhoneShared && (
            <div className="pt-1.5 text-[11px] text-slate-500">
              Your contact number{' '}
              <span className="font-mono font-semibold text-slate-700 tabular-nums">
                {studentPhoneShared}
              </span>{' '}
              has been shared with the hostel owner for check-in coordination.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
