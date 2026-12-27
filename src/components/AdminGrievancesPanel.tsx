import { useEffect, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  serverTimestamp,
  updateDoc,
} from 'firebase/firestore';
import { RefreshCw, Scale, Trash2 } from 'lucide-react';
import { clampText, db } from '../lib/firebase';
import {
  GRIEVANCE_STATUSES,
  INDIA_GRIEVANCE_OFFICER,
} from '../lib/indiaCompliance';
import { sanitizeMailtoHref, sanitizeTelHref } from '../lib/securityGuards';
import type { GrievanceStatus, GrievanceTicket } from '../types/campus';

const STATUS_STYLE: Record<GrievanceStatus, string> = {
  Submitted: 'bg-blue-50 text-blue-800 border-blue-200',
  Acknowledged: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  'In Review': 'bg-amber-50 text-amber-800 border-amber-200',
  Resolved: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  Dismissed: 'bg-slate-100 text-slate-700 border-slate-200',
};

interface AdminGrievancesPanelProps {
  onTicketCountChange?: (openCount: number) => void;
}

export function AdminGrievancesPanel({ onTicketCountChange }: AdminGrievancesPanelProps) {
  const [tickets, setTickets] = useState<GrievanceTicket[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterStatus, setFilterStatus] = useState<'All' | GrievanceStatus>('All');
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const loadTickets = async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const snap = await getDocs(collection(db, 'grievance_tickets'));
      const rows = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<GrievanceTicket, 'id'>) }))
        .sort((a, b) => {
          const am = a.createdAt?.toMillis?.() ?? 0;
          const bm = b.createdAt?.toMillis?.() ?? 0;
          return bm - am;
        });
      setTickets(rows);
      setNoteDrafts((prev) => {
        const next = { ...prev };
        for (const t of rows) {
          if (next[t.id] === undefined) next[t.id] = t.adminNote || '';
        }
        return next;
      });
      onTicketCountChange?.(
        rows.filter((t) => t.status !== 'Resolved' && t.status !== 'Dismissed').length
      );
    } catch (err) {
      console.error('Failed to load grievance tickets:', err);
      setErrorMsg('Unable to load grievance tickets right now.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadTickets();
  }, []);

  const handleUpdateTicket = async (ticket: GrievanceTicket, nextStatus: GrievanceStatus) => {
    setBusyId(ticket.id);
    setNotice('');
    setErrorMsg('');
    try {
      const cleanNote = clampText(noteDrafts[ticket.id] ?? ticket.adminNote ?? '', 500);
      const payload: Record<string, unknown> = {
        status: nextStatus,
        adminNote: cleanNote,
        updatedAt: serverTimestamp(),
      };
      if (nextStatus === 'Resolved' || nextStatus === 'Dismissed') {
        payload.resolvedAtIso = new Date().toISOString();
      }
      await updateDoc(doc(db, 'grievance_tickets', ticket.id), payload);
      const nextRows = tickets.map((item) =>
        item.id === ticket.id
          ? {
              ...item,
              status: nextStatus,
              adminNote: cleanNote,
              ...(payload.resolvedAtIso ? { resolvedAtIso: String(payload.resolvedAtIso) } : {}),
            }
          : item
      );
      setTickets(nextRows);
      onTicketCountChange?.(
        nextRows.filter((t) => t.status !== 'Resolved' && t.status !== 'Dismissed').length
      );
      setNotice(`Ticket ${ticket.ticketRef} updated to ${nextStatus}.`);
    } catch (err) {
      console.error('Failed to update grievance ticket:', err);
      setErrorMsg('Could not update ticket status. Please retry.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteTicket = async (ticket: GrievanceTicket) => {
    setBusyId(ticket.id);
    setNotice('');
    setErrorMsg('');
    try {
      await deleteDoc(doc(db, 'grievance_tickets', ticket.id));
      const nextRows = tickets.filter((item) => item.id !== ticket.id);
      setTickets(nextRows);
      onTicketCountChange?.(
        nextRows.filter((t) => t.status !== 'Resolved' && t.status !== 'Dismissed').length
      );
      setNotice(`Ticket ${ticket.ticketRef} removed.`);
    } catch (err) {
      console.error('Failed to delete grievance ticket:', err);
      setErrorMsg('Could not delete ticket.');
    } finally {
      setBusyId(null);
    }
  };

  const visibleTickets =
    filterStatus === 'All' ? tickets : tickets.filter((t) => t.status === filterStatus);

  const openCount = tickets.filter(
    (t) => t.status !== 'Resolved' && t.status !== 'Dismissed'
  ).length;

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 text-blue-700 text-xs font-semibold">
            <Scale className="w-4 h-4" />
            IT Rules 2021 · Consumer E-Commerce Rules · DPDP Act 2023
          </div>
          <h2 className="font-display text-xl font-bold text-slate-900">
            Grievance Redressal Queue ({openCount} Open)
          </h2>
          <p className="text-xs text-slate-500">
            Acknowledge within <strong>{INDIA_GRIEVANCE_OFFICER.acknowledgementSlaHours}h</strong>,
            resolve within <strong>{INDIA_GRIEVANCE_OFFICER.resolutionSlaDays} days</strong>, and
            review unlawful content takedowns within{' '}
            <strong>{INDIA_GRIEVANCE_OFFICER.takedownSlaHours}h</strong>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <select
            aria-label="Filter grievances by status"
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value as 'All' | GrievanceStatus)}
            className="px-3 py-2 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-lg"
          >
            <option value="All">All Statuses ({tickets.length})</option>
            {GRIEVANCE_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s} ({tickets.filter((t) => t.status === s).length})
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => void loadTickets()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {errorMsg && (
        <p className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-xl px-4 py-2.5">
          {errorMsg}
        </p>
      )}
      {notice && (
        <p className="text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-2.5">
          {notice}
        </p>
      )}

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-xs text-slate-500">
          Loading grievance tickets...
        </div>
      ) : visibleTickets.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-xs text-slate-500">
          No grievance tickets match this filter.
        </div>
      ) : (
        <div className="space-y-3">
          {visibleTickets.map((t) => (
            <article
              key={t.id}
              className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-3 text-xs"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-bold text-slate-900">{t.ticketRef}</span>
                    <span className="text-slate-400">·</span>
                    <span className="font-semibold text-slate-700">{t.category}</span>
                    <span
                      className={`px-2 py-0.5 border rounded-full font-semibold ${
                        STATUS_STYLE[t.status]
                      }`}
                    >
                      {t.status}
                    </span>
                  </div>
                  <h3 className="text-sm font-bold text-slate-900">{t.subject}</h3>
                  <p className="text-slate-600">{t.description}</p>
                </div>

                <button
                  type="button"
                  onClick={() => void handleDeleteTicket(t)}
                  disabled={busyId === t.id}
                  aria-label={`Delete ticket ${t.ticketRef}`}
                  className="p-2 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-lg transition-colors"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500 border-t border-slate-100 pt-2.5">
                <span>
                  Reporter: <strong className="text-slate-700">{t.reporterRole}</strong> (
                  <a
                    href={sanitizeMailtoHref(t.reporterEmail)}
                    className="text-blue-700 hover:underline"
                  >
                    {t.reporterEmail}
                  </a>
                  )
                </span>
                {t.reporterPhone && (
                  <span>
                    Phone:{' '}
                    <a
                      href={sanitizeTelHref(t.reporterPhone)}
                      className="font-mono text-blue-700 hover:underline"
                    >
                      {t.reporterPhone}
                    </a>
                  </span>
                )}
                {t.targetListingId && (
                  <span>
                    Ref: <span className="font-mono text-slate-700">{t.targetListingId}</span>
                  </span>
                )}
                {t.createdAt?.toDate && (
                  <span>Submitted: {t.createdAt.toDate().toLocaleString('en-IN')}</span>
                )}
              </div>

              <div className="space-y-2 pt-1">
                <label htmlFor={`note-${t.id}`} className="block text-[11px] font-semibold text-slate-700">
                  Grievance Officer Resolution Note (visible to reporter)
                </label>
                <textarea
                  id={`note-${t.id}`}
                  rows={2}
                  maxLength={500}
                  value={noteDrafts[t.id] ?? ''}
                  onChange={(e) =>
                    setNoteDrafts((prev) => ({ ...prev, [t.id]: e.target.value }))
                  }
                  placeholder="Enter acknowledgement, takedown action, refund update, or DPDP erasure confirmation..."
                  className="w-full px-3 py-2 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                />
                <div className="flex flex-wrap items-center gap-2">
                  {GRIEVANCE_STATUSES.map((st) => (
                    <button
                      key={st}
                      type="button"
                      disabled={busyId === t.id}
                      onClick={() => void handleUpdateTicket(t, st)}
                      className={`px-3 py-1.5 text-[11px] font-semibold rounded-lg border transition-colors disabled:opacity-50 ${
                        t.status === st
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      Mark {st}
                    </button>
                  ))}
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
