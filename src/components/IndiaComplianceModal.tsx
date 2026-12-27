import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  FileText,
  Lock,
  Phone,
  Scale,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  collection,
  doc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { db, clampText } from '../lib/firebase';
import {
  GRIEVANCE_CATEGORIES,
  INDIA_COMPLIANCE_LAST_UPDATED,
  INDIA_COMPLIANCE_VERSION,
  INDIA_EMERGENCY_HELPLINES,
  INDIA_GRIEVANCE_OFFICER,
  INDIAN_REGULATIONS_CHECKLIST,
  generateGrievanceRef,
  validateGrievanceDraft,
} from '../lib/indiaCompliance';
import { sanitizeMailtoHref, sanitizeTelHref } from '../lib/securityGuards';
import type {
  AppAuthUser,
  GrievanceCategory,
  GrievanceStatus,
  GrievanceTicket,
  LoginRole,
} from '../types/campus';

export type ComplianceTab = 'privacy' | 'terms' | 'safety' | 'grievance' | 'security';

interface IndiaComplianceModalProps {
  initialTab?: ComplianceTab;
  initialCategory?: GrievanceCategory;
  initialListingId?: string;
  initialSubject?: string;
  user: AppAuthUser | null;
  activeRole: LoginRole | null;
  supportContact?: string;
  onClose: () => void;
  onSignIn?: () => void;
}

const STATUS_STYLES: Record<GrievanceStatus, string> = {
  Submitted: 'bg-blue-50 text-blue-800 border-blue-200',
  Acknowledged: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  'In Review': 'bg-amber-50 text-amber-800 border-amber-200',
  Resolved: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  Dismissed: 'bg-slate-100 text-slate-700 border-slate-200',
};

export function IndiaComplianceModal({
  initialTab = 'privacy',
  initialCategory = 'Fake or Misleading Listing',
  initialListingId = '',
  initialSubject = '',
  user,
  activeRole,
  supportContact,
  onClose,
  onSignIn,
}: IndiaComplianceModalProps) {
  const [tab, setTab] = useState<ComplianceTab>(initialTab);
  const [category, setCategory] = useState<GrievanceCategory>(initialCategory);
  const [subject, setSubject] = useState(initialSubject);
  const [description, setDescription] = useState('');
  const [contactEmail, setContactEmail] = useState(user?.email || '');
  const [contactPhone, setContactPhone] = useState(user?.phoneNumber || '');
  const [targetListingId, setTargetListingId] = useState(initialListingId);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [createdRef, setCreatedRef] = useState('');
  const [myTickets, setMyTickets] = useState<GrievanceTicket[]>([]);
  const [loadingTickets, setLoadingTickets] = useState(false);

  const effectiveSupportEmail = supportContact?.includes('@')
    ? supportContact
    : INDIA_GRIEVANCE_OFFICER.supportEmail;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    setCategory(initialCategory);
  }, [initialCategory]);

  useEffect(() => {
    setTargetListingId(initialListingId);
  }, [initialListingId]);

  useEffect(() => {
    setSubject(initialSubject);
  }, [initialSubject]);

  useEffect(() => {
    if (user?.email) setContactEmail(user.email);
  }, [user?.email]);

  useEffect(() => {
    if (tab !== 'grievance' || !user?.uid) return;
    let active = true;
    const loadMyTickets = async () => {
      setLoadingTickets(true);
      try {
        const snap = await getDocs(
          query(collection(db, 'grievance_tickets'), where('reporterUid', '==', user.uid))
        );
        if (!active) return;
        const rows = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<GrievanceTicket, 'id'>) }))
          .sort((a, b) => {
            const am = a.createdAt?.toMillis?.() ?? 0;
            const bm = b.createdAt?.toMillis?.() ?? 0;
            return bm - am;
          });
        setMyTickets(rows);
      } catch (err) {
        console.error('Failed to load grievance tickets:', err);
      } finally {
        if (active) setLoadingTickets(false);
      }
    };
    void loadMyTickets();
    return () => {
      active = false;
    };
  }, [tab, user?.uid, createdRef]);

  const handleSubmitGrievance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.uid) {
      onSignIn?.();
      return;
    }

    const check = validateGrievanceDraft({
      category,
      subject,
      description,
      contactEmail,
      contactPhone,
      targetListingId,
    });
    if (!check.valid) {
      setSubmitError(check.error || 'Please review your grievance details.');
      return;
    }

    setSubmitting(true);
    setSubmitError('');
    setCreatedRef('');

    try {
      const refCode = generateGrievanceRef();
      const ticketRef = doc(collection(db, 'grievance_tickets'));
      const cleanListingId = clampText(targetListingId, 80);
      await setDoc(ticketRef, {
        ticketRef: refCode,
        reporterUid: user.uid,
        reporterRole: activeRole || 'user',
        reporterEmail: clampText(contactEmail, 160).toLowerCase(),
        reporterPhone: clampText(contactPhone, 24),
        category,
        subject: clampText(subject, 140),
        description: clampText(description, 1500),
        ...(cleanListingId ? { targetListingId: cleanListingId } : {}),
        status: 'Submitted',
        adminNote: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setCreatedRef(refCode);
      setSubject('');
      setDescription('');
      setTargetListingId('');
    } catch (err) {
      console.error('Grievance ticket submission failed:', err);
      setSubmitError(
        'Could not submit your grievance ticket right now. Please try again or email our Grievance Officer directly.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const tabs: { id: ComplianceTab; label: string; icon: typeof ShieldCheck }[] = [
    { id: 'privacy', label: 'DPDP & Privacy', icon: Lock },
    { id: 'terms', label: 'Terms & Refund', icon: FileText },
    { id: 'safety', label: 'Safety & Helplines', icon: Phone },
    { id: 'grievance', label: 'Grievance Officer', icon: Scale },
    { id: 'security', label: 'Security & Rules', icon: ShieldCheck },
  ];

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="compliance-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl max-h-[90vh] bg-white border border-slate-200 rounded-2xl shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 sm:px-7 py-4 border-b border-slate-200 flex items-start justify-between gap-4 bg-slate-50/70">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-blue-700">
              India Safety, Privacy &amp; Regulatory Center · v{INDIA_COMPLIANCE_VERSION}
            </p>
            <h2
              id="compliance-modal-title"
              className="font-display text-xl sm:text-2xl font-bold text-slate-900 mt-0.5"
            >
              Safety, Privacy &amp; Compliance
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Updated {INDIA_COMPLIANCE_LAST_UPDATED} · Aligned with DPDP Act 2023, IT Rules 2021,
              Consumer Protection (E-Commerce) Rules 2020 &amp; CERT-In Directions
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close safety and compliance dialog"
            className="p-2 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 transition-colors shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="px-5 sm:px-7 py-2.5 border-b border-slate-200 bg-white flex items-center gap-1.5 overflow-x-auto">
          {tabs.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                  active
                    ? 'bg-blue-700 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {item.label}
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="p-5 sm:p-7 overflow-y-auto space-y-6 text-sm text-slate-700 leading-relaxed">
          {tab === 'privacy' && (
            <div className="space-y-5">
              <section className="space-y-2">
                <h3 className="font-display text-base font-bold text-slate-900">
                  Privacy Notice (DPDP Act, 2023)
                </h3>
                <p>
                  INZO acts as a Data Fiduciary for personal data submitted on this platform. We
                  collect only the minimum information required to discover verified stays,
                  facilitate roommate matching, confirm bookings, notify property owners, and
                  support grievance redressal.
                </p>
              </section>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-1.5">
                  <p className="text-xs font-bold text-slate-900">Data We Collect</p>
                  <ul className="text-xs text-slate-600 space-y-1 list-disc pl-4">
                    <li>Verified Google email, display name, and profile photo.</li>
                    <li>Phone number &amp; optional college roll/university email (kept private).</li>
                    <li>Booking move-in date, room preference, and optional emergency contact.</li>
                    <li>Owner GST/registration number (optional, business invoicing only).</li>
                  </ul>
                </div>

                <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-4 space-y-1.5">
                  <p className="text-xs font-bold text-emerald-950">Data We Never Collect</p>
                  <ul className="text-xs text-emerald-900 space-y-1 list-disc pl-4">
                    <li>Raw 12-digit Aadhaar numbers (blocked by automated input checks).</li>
                    <li>Credit/debit card numbers, CVVs, netbanking passwords, or UPI PINs.</li>
                    <li>Biometric data, PAN card images, or background location tracking.</li>
                    <li>Sale or unauthorized brokerage of student/tenant personal data.</li>
                  </ul>
                </div>
              </div>

              <section className="space-y-2">
                <h3 className="font-display text-sm font-bold text-slate-900">
                  Your Rights as a Data Principal
                </h3>
                <ul className="text-xs text-slate-600 space-y-1.5 list-disc pl-4">
                  <li>
                    <strong>Access &amp; Portability:</strong> Download a complete JSON copy of your
                    profile, bookings, login history, and grievances anytime from your Profile page.
                  </li>
                  <li>
                    <strong>Correction &amp; Updating:</strong> Edit your public and private profile
                    details directly in your Profile.
                  </li>
                  <li>
                    <strong>Consent Withdrawal &amp; Erasure:</strong> Submit a{' '}
                    <em>DPDP Data / Erasure Request</em> in the Grievance Officer tab (actioned
                    within 15 days, subject to mandatory statutory accounting/safety retention).
                  </li>
                  <li>
                    <strong>Students Under 18 (Minors):</strong> Users under 18 years of age must
                    use INZO only with verifiable consent from a parent or lawful guardian.
                  </li>
                </ul>
              </section>

              <p className="text-xs text-slate-500 border-t border-slate-200 pt-3">
                Purpose-limited sharing: Your mobile number and move-in details are shared only with
                the specific hostel or home owner whose listing you choose to book after you give
                affirmative consent during checkout.
              </p>
            </div>
          )}

          {tab === 'terms' && (
            <div className="space-y-5">
              <section className="space-y-2">
                <h3 className="font-display text-base font-bold text-slate-900">
                  Terms of Use &amp; Intermediary Disclosure (IT Rules, 2021)
                </h3>
                <p>
                  INZO operates as an online discovery and booking intermediary connecting students
                  and tenants with independent hostel, PG, and residential property owners across
                  India. Property owners remain solely responsible for physical premises safety,
                  statutory municipal/fire licences, tenancy agreements, and house rules.
                </p>
              </section>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-1.5">
                  <p className="font-bold text-slate-900">
                    Pricing Transparency (E-Commerce Rules, 2020)
                  </p>
                  <p className="text-slate-600">
                    Every listing shows itemized monthly rent, monthly maintenance (where
                    applicable), and refundable security deposit upfront. Student/tenant brokerage
                    fee on INZO is <strong>₹0</strong>. Partner subscriptions show clear INR pricing
                    and billing cycles before checkout.
                  </p>
                </div>

                <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-1.5">
                  <p className="font-bold text-slate-900">Cancellation &amp; Refund Policy</p>
                  <p className="text-slate-600">
                    Room and bed reservations can be cancelled directly from <strong>Bookings</strong>{' '}
                    with immediate contact-access revocation. Security deposits and rent paid
                    directly to property owners are governed by the written agreement signed with
                    the owner. For disputes or subscription billing issues, file a ticket under
                    Grievance Officer.
                  </p>
                </div>
              </div>

              <section className="space-y-2">
                <h3 className="font-display text-sm font-bold text-slate-900">
                  Prohibited Content &amp; Conduct (Rule 3(1)(b), IT Rules 2021)
                </h3>
                <p className="text-xs text-slate-600">
                  Users and owners may not post fake or deceptive listings, impersonate others,
                  upload unlawful/harmful/obscene media, solicit advance scams outside agreed terms,
                  harass residents, or upload another person&apos;s private ID documents without
                  consent. Verified unlawful content complaints are reviewed for removal within{' '}
                  <strong>{INDIA_GRIEVANCE_OFFICER.takedownSlaHours} hours</strong>.
                </p>
              </section>

              <p className="text-xs text-slate-500 border-t border-slate-200 pt-3">
                Governing law &amp; jurisdiction: Laws of India. Jurisdiction:{' '}
                {INDIA_GRIEVANCE_OFFICER.jurisdiction}. Customer Support:{' '}
                <a
                  href={sanitizeMailtoHref(effectiveSupportEmail)}
                  className="text-blue-700 font-semibold hover:underline"
                >
                  {effectiveSupportEmail}
                </a>
                .
              </p>
            </div>
          )}

          {tab === 'safety' && (
            <div className="space-y-5">
              <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex items-start gap-3">
                <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
                <div className="text-xs text-amber-950 space-y-1">
                  <p className="font-bold">Safety Advisory Before Paying Any Rent or Deposit</p>
                  <p>
                    Always visit the property or verify via live video call before transferring
                    money. Never share OTPs, UPI PINs, or raw Aadhaar numbers over chat or phone.
                  </p>
                </div>
              </div>

              <section className="space-y-3">
                <h3 className="font-display text-base font-bold text-slate-900">
                  All-India Emergency &amp; Cyber Safety Helplines
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {INDIA_EMERGENCY_HELPLINES.map((item) => (
                    <div
                      key={item.number}
                      className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-900">{item.label}</span>
                        <a
                          href={sanitizeTelHref(item.number)}
                          className="font-mono text-sm font-bold text-blue-700 hover:underline"
                        >
                          {item.number}
                        </a>
                      </div>
                      <p className="text-[11px] text-slate-600">{item.description}</p>
                      {item.href && (
                        <a
                          href={item.href}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 hover:underline"
                        >
                          cybercrime.gov.in
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </div>
                  ))}
                </div>
              </section>

              <section className="space-y-2">
                <h3 className="font-display text-sm font-bold text-slate-900">
                  Model Tenancy &amp; Local Police Verification Checklist
                </h3>
                <ul className="text-xs text-slate-600 space-y-1.5 list-disc pl-4">
                  <li>
                    Execute a written hostel/rental agreement covering rent, maintenance, notice
                    period, and deposit refund timeline.
                  </li>
                  <li>
                    Complete mandatory <strong>local police tenant verification</strong> in states
                    and cities where required by local authorities.
                  </li>
                  <li>
                    Request signed or digital receipts for all rent and security deposit payments.
                  </li>
                  <li>
                    Inspect emergency exits, fire extinguishers, CCTV coverage, clean drinking water,
                    and biometric/gate security before move-in.
                  </li>
                  <li>
                    Verify identity directly in person using masked ID copies or official DigiLocker
                    verification rather than sending unmasked ID photos over messaging apps.
                  </li>
                </ul>
              </section>
            </div>
          )}

          {tab === 'grievance' && (
            <div className="space-y-6">
              {/* Officer Card */}
              <div className="bg-blue-50/70 border border-blue-200 rounded-xl p-4 sm:p-5 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                <div className="space-y-1">
                  <p className="font-bold text-blue-950">{INDIA_GRIEVANCE_OFFICER.designation}</p>
                  <p className="text-blue-900">
                    Email:{' '}
                    <a
                      href={sanitizeMailtoHref(INDIA_GRIEVANCE_OFFICER.email)}
                      className="font-semibold underline"
                    >
                      {INDIA_GRIEVANCE_OFFICER.email}
                    </a>
                  </p>
                  <p className="text-blue-900">
                    Support:{' '}
                    <a
                      href={sanitizeMailtoHref(effectiveSupportEmail)}
                      className="font-semibold underline"
                    >
                      {effectiveSupportEmail}
                    </a>
                  </p>
                  <p className="text-blue-800">{INDIA_GRIEVANCE_OFFICER.jurisdiction}</p>
                </div>
                <div className="space-y-1 md:text-right">
                  <p className="text-blue-950 font-semibold">Statutory Redressal Timelines</p>
                  <p className="text-blue-900">
                    Acknowledgement: within{' '}
                    <strong>{INDIA_GRIEVANCE_OFFICER.acknowledgementSlaHours} hours</strong>
                  </p>
                  <p className="text-blue-900">
                    Resolution: within{' '}
                    <strong>{INDIA_GRIEVANCE_OFFICER.resolutionSlaDays} days</strong>
                  </p>
                  <p className="text-blue-900">
                    Unlawful content review:{' '}
                    <strong>{INDIA_GRIEVANCE_OFFICER.takedownSlaHours} hours</strong>
                  </p>
                </div>
              </div>

              {/* Ticket Submission Form */}
              <form
                onSubmit={handleSubmitGrievance}
                className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4"
              >
                <div>
                  <h3 className="font-display text-base font-bold text-slate-900">
                    Submit a Grievance, Listing Report, or DPDP Request
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Every submission receives a tracked reference ID (`GRV-YYYYMMDD-XXXX`). Do not
                    include 12-digit Aadhaar numbers or payment PINs.
                  </p>
                </div>

                {!user ? (
                  <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <p className="text-xs text-slate-600">
                      Sign in with Google to submit and track grievance tickets online, or email{' '}
                      <a
                        href={sanitizeMailtoHref(INDIA_GRIEVANCE_OFFICER.email)}
                        className="text-blue-700 font-semibold underline"
                      >
                        {INDIA_GRIEVANCE_OFFICER.email}
                      </a>{' '}
                      directly.
                    </p>
                    {onSignIn && (
                      <button
                        type="button"
                        onClick={onSignIn}
                        className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap shrink-0"
                      >
                        Sign In to Submit
                      </button>
                    )}
                  </div>
                ) : (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label
                          htmlFor="grv-category"
                          className="block text-xs font-semibold text-slate-700 mb-1"
                        >
                          Category *
                        </label>
                        <select
                          id="grv-category"
                          value={category}
                          onChange={(e) => setCategory(e.target.value as GrievanceCategory)}
                          className="w-full px-3 py-2 text-xs sm:text-sm text-slate-900 bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                        >
                          {GRIEVANCE_CATEGORIES.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label
                          htmlFor="grv-listing-id"
                          className="block text-xs font-semibold text-slate-700 mb-1"
                        >
                          Listing / Booking Ref (optional)
                        </label>
                        <input
                          id="grv-listing-id"
                          type="text"
                          maxLength={80}
                          value={targetListingId}
                          onChange={(e) => setTargetListingId(e.target.value)}
                          placeholder="e.g., hst-pune-01 or booking ref"
                          className="w-full px-3 py-2 text-xs sm:text-sm text-slate-900 bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="grv-email"
                          className="block text-xs font-semibold text-slate-700 mb-1"
                        >
                          Contact Email *
                        </label>
                        <input
                          id="grv-email"
                          type="email"
                          required
                          maxLength={160}
                          value={contactEmail}
                          onChange={(e) => setContactEmail(e.target.value)}
                          className="w-full px-3 py-2 text-xs sm:text-sm text-slate-900 bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="grv-phone"
                          className="block text-xs font-semibold text-slate-700 mb-1"
                        >
                          Contact Phone (optional)
                        </label>
                        <input
                          id="grv-phone"
                          type="tel"
                          maxLength={24}
                          value={contactPhone}
                          onChange={(e) => setContactPhone(e.target.value)}
                          placeholder="+91 98765 43210"
                          className="w-full px-3 py-2 text-xs sm:text-sm font-mono text-slate-900 bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                        />
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="grv-subject"
                        className="block text-xs font-semibold text-slate-700 mb-1"
                      >
                        Subject *
                      </label>
                      <input
                        id="grv-subject"
                        type="text"
                        required
                        minLength={5}
                        maxLength={140}
                        value={subject}
                        onChange={(e) => setSubject(e.target.value)}
                        placeholder="Short summary of your complaint or data request"
                        className="w-full px-3 py-2 text-xs sm:text-sm text-slate-900 bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="grv-desc"
                        className="block text-xs font-semibold text-slate-700 mb-1"
                      >
                        Detailed Description *
                      </label>
                      <textarea
                        id="grv-desc"
                        rows={3}
                        required
                        minLength={15}
                        maxLength={1500}
                        value={description}
                        onChange={(e) => setDescription(e.target.value)}
                        placeholder="Describe what happened, relevant dates, and requested resolution (never include Aadhaar numbers or passwords)..."
                        className="w-full px-3 py-2 text-xs sm:text-sm text-slate-900 bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                      />
                    </div>

                    {submitError && (
                      <p className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                        {submitError}
                      </p>
                    )}

                    {createdRef && (
                      <div className="flex items-center gap-2 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                        <span>
                          Grievance logged with reference{' '}
                          <strong className="font-mono">{createdRef}</strong>. Our Grievance Officer
                          will acknowledge within 24 hours.
                        </span>
                      </div>
                    )}

                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={submitting}
                        className="px-5 py-2.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg transition-colors"
                      >
                        {submitting ? 'Submitting Ticket...' : 'Submit Grievance Ticket'}
                      </button>
                    </div>
                  </>
                )}
              </form>

              {/* My Tickets */}
              {user && (
                <section className="space-y-3">
                  <h4 className="font-display text-sm font-bold text-slate-900">
                    Your Submitted Grievance Tickets
                  </h4>
                  {loadingTickets ? (
                    <p className="text-xs text-slate-500">Loading your tickets...</p>
                  ) : myTickets.length === 0 ? (
                    <p className="text-xs text-slate-500">No grievance tickets submitted yet.</p>
                  ) : (
                    <div className="space-y-2.5">
                      {myTickets.map((t) => (
                        <div
                          key={t.id}
                          className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 text-xs space-y-1.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-mono font-bold text-slate-900">
                              {t.ticketRef}
                            </span>
                            <span
                              className={`px-2 py-0.5 border rounded-full font-semibold ${
                                STATUS_STYLES[t.status]
                              }`}
                            >
                              {t.status}
                            </span>
                          </div>
                          <p className="font-semibold text-slate-900">
                            {t.subject}{' '}
                            <span className="font-normal text-slate-500">· {t.category}</span>
                          </p>
                          <p className="text-slate-600">{t.description}</p>
                          {t.adminNote && (
                            <p className="text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1.5">
                              <strong>Officer Update:</strong> {t.adminNote}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              )}
            </div>
          )}

          {tab === 'security' && (
            <div className="space-y-4">
              <div className="space-y-1">
                <h3 className="font-display text-base font-bold text-slate-900">
                  Indian Regulatory &amp; Security Readiness Checklist
                </h3>
                <p className="text-xs text-slate-500">
                  Overview of technical, privacy, and operational safeguards currently active on
                  INZO. Legal entities should also complete independent legal counsel review before
                  broad commercial launch.
                </p>
              </div>
              <div className="space-y-3">
                {INDIAN_REGULATIONS_CHECKLIST.map((reg) => (
                  <div
                    key={reg.id}
                    className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-1"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs font-bold text-slate-900">{reg.act}</p>
                      <span
                        className={`text-[11px] font-semibold px-2 py-0.5 rounded-full border ${
                          reg.statusLabel === 'Active'
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            : 'bg-blue-50 text-blue-800 border-blue-200'
                        }`}
                      >
                        {reg.statusLabel}
                      </span>
                    </div>
                    <p className="text-[11px] font-medium text-slate-500">{reg.scope}</p>
                    <p className="text-xs text-slate-600">{reg.summary}</p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
