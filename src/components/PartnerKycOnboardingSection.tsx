import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  doc,
  getDoc,
  serverTimestamp,
  updateDoc,
} from 'firebase/firestore';
import {
  ArrowRight,
  Camera,
  CheckCircle2,
  Clock,
  FileCheck2,
  Loader2,
  Lock,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { formatINR } from '../data/hostels';
import { INDIA_STATES_AND_DISTRICTS, getDistrictsForState } from '../data/indiaDistricts';
import { auth, clampText, db } from '../lib/firebase';
import {
  PARTNER_ACCOUNT_TYPES,
  computeAgeYears,
  computeVerificationSla,
  extractDigits,
  formatMaskedAadhaar,
  formatMaskedPan,
  validatePartnerApplicationForm,
} from '../lib/partnerKyc';
import type {
  AppAuthUser,
  BillingCycle,
  OwnerPlanTier,
  PartnerAccountType,
  PartnerApplication,
} from '../types/campus';
import { KycProtectedImage } from './KycProtectedImage';

export interface VerifiedPartnerKycFormPayload {
  fullName: string;
  fatherOrGuardianName: string;
  dob: string;
  partnerType: PartnerAccountType;
  businessName: string;
  phone: string;
  emergencyContactName: string;
  emergencyContactPhone: string;
  email: string;
  state: string;
  city: string;
  pinCode: string;
  address: string;
  gstOrRegNo: string;
  aadhaarLast4: string;
  panLast4: string;
  aadhaarFrontUrl: string;
  aadhaarBackUrl: string;
  selfieUrl: string;
  safetyDeclarationAccepted: boolean;
}

interface PartnerKycOnboardingSectionProps {
  user: AppAuthUser | null;
  defaultPhone: string;
  selectedPlanLabel: string;
  selectedPlanTier: OwnerPlanTier;
  selectedCommissionPercent: number;
  billingCycle: BillingCycle;
  checkoutAmount: number;
  onSignIn: () => Promise<void> | void;
  onProceedToCheckout: (payload: VerifiedPartnerKycFormPayload) => void;
  onApplicationSubmitted?: () => Promise<void> | void;
  refreshSignal?: number;
}

export function PartnerKycOnboardingSection({
  user,
  defaultPhone,
  selectedPlanLabel,
  selectedCommissionPercent,
  billingCycle,
  checkoutAmount,
  onSignIn,
  onProceedToCheckout,
  onApplicationSubmitted,
  refreshSignal = 0,
}: PartnerKycOnboardingSectionProps) {
  const [existingApp, setExistingApp] = useState<PartnerApplication | null>(null);
  const [loadingApp, setLoadingApp] = useState(false);
  const [checkingStatus, setCheckingStatus] = useState(false);

  const [fullName, setFullName] = useState(user?.displayName || '');
  const [fatherOrGuardianName, setFatherOrGuardianName] = useState('');
  const [dob, setDob] = useState('');
  const [partnerType, setPartnerType] = useState<PartnerAccountType>('Hostel / PG Owner');
  const [businessName, setBusinessName] = useState('');
  const [phone, setPhone] = useState(defaultPhone || '');
  const [emergencyContactName, setEmergencyContactName] = useState('');
  const [emergencyContactPhone, setEmergencyContactPhone] = useState('');
  const [email, setEmail] = useState(user?.email || '');
  const [stateName, setStateName] = useState('');
  const [city, setCity] = useState('');
  const [pinCode, setPinCode] = useState('');
  const [address, setAddress] = useState('');
  const [gstOrRegNo, setGstOrRegNo] = useState('');
  const [selfieUrl, setSelfieUrl] = useState('');
  const [consentAccepted, setConsentAccepted] = useState(false);

  const [uploadingSelfie, setUploadingSelfie] = useState(false);
  const [resubmitting, setResubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [notice, setNotice] = useState('');

  const districtOptions = useMemo(() => getDistrictsForState(stateName), [stateName]);
  const ageYears = useMemo(() => computeAgeYears(dob), [dob]);

  const loadExistingApplication = useCallback(async () => {
    if (!user?.uid) {
      setExistingApp(null);
      return;
    }
    setLoadingApp(true);
    try {
      const snap = await getDoc(doc(db, 'partner_applications', user.uid));
      if (snap.exists()) {
        const data = {
          uid: snap.id,
          ...(snap.data() as Omit<PartnerApplication, 'uid'>),
        };
        setExistingApp(data);
        setFullName((prev) => prev || data.fullName);
        setFatherOrGuardianName((prev) => prev || data.fatherOrGuardianName || '');
        setDob((prev) => prev || data.dob || '');
        if (data.partnerType) {
          setPartnerType(data.partnerType);
        }
        setBusinessName((prev) => prev || data.businessName);
        setPhone((prev) => prev || data.phone);
        setEmergencyContactName((prev) => prev || data.emergencyContactName || '');
        setEmergencyContactPhone((prev) => prev || data.emergencyContactPhone || '');
        setEmail((prev) => prev || data.email);
        setStateName((prev) => prev || data.state);
        setCity((prev) => prev || data.city);
        setPinCode((prev) => prev || data.pinCode || '');
        setAddress((prev) => prev || data.address);
        setGstOrRegNo((prev) => prev || data.gstOrRegNo);
        setSelfieUrl((prev) => prev || data.selfieUrl || '');
      } else {
        setExistingApp(null);
      }
    } catch {
      // Non-fatal; allow fresh form display
    } finally {
      setLoadingApp(false);
    }
  }, [user?.uid]);

  useEffect(() => {
    void loadExistingApplication();
  }, [loadExistingApplication, refreshSignal]);

  useEffect(() => {
    if (!fullName && user?.displayName) setFullName(user.displayName);
    if (!email && user?.email) setEmail(user.email);
    if (!phone && defaultPhone) setPhone(defaultPhone);
  }, [user?.displayName, user?.email, defaultPhone, fullName, email, phone]);

  const handleUploadSelfie = async (file: File | null) => {
    if (!file) return;
    setErrorMsg('');
    setNotice('');

    if (!user) {
      await onSignIn();
      return;
    }

    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setErrorMsg('Upload a clear JPG, PNG, or WebP selfie photo.');
      return;
    }

    if (file.size > 8 * 1024 * 1024) {
      setErrorMsg('Photo must be 8 MB or smaller.');
      return;
    }

    const currentUser = auth.currentUser;
    if (!currentUser) {
      setErrorMsg('Please sign in with Google before uploading your selfie photo.');
      return;
    }

    setUploadingSelfie(true);
    try {
      const token = await currentUser.getIdToken();
      const buffer = await file.arrayBuffer();
      const res = await fetch('/api/partner-kyc/upload', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': file.type,
        },
        body: buffer,
      });

      const payload = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
      if (!res.ok || !payload.url) {
        throw new Error(payload.error || 'Could not upload selfie photo.');
      }

      setSelfieUrl(payload.url);
      setNotice('Live face selfie uploaded securely.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to upload selfie photo.');
    } finally {
      setUploadingSelfie(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setNotice('');

    if (!user) {
      await onSignIn();
      return;
    }

    const validation = validatePartnerApplicationForm({
      fullName,
      fatherOrGuardianName,
      dob,
      partnerType,
      businessName,
      phone,
      emergencyContactName,
      emergencyContactPhone,
      email,
      state: stateName,
      city,
      pinCode,
      address,
      gstOrRegNo,
      selfieUrl,
      consentAccepted,
      reuseExistingMaskedAadhaar:
        existingApp?.verificationStatus === 'Rejected' ? existingApp.aadhaarLast4 : undefined,
      reuseExistingMaskedPan:
        existingApp?.verificationStatus === 'Rejected' ? existingApp.panLast4 : undefined,
    });

    if (!validation.ok) {
      setErrorMsg(validation.error);
      return;
    }

    const preservedFrontUrl =
      existingApp?.verificationStatus === 'Rejected' ? existingApp.aadhaarFrontUrl || '' : '';
    const preservedBackUrl =
      existingApp?.verificationStatus === 'Rejected' ? existingApp.aadhaarBackUrl || '' : '';

    // If previously rejected after paying, allow free resubmission
    if (existingApp?.verificationStatus === 'Rejected' && existingApp.subscriptionId) {
      setResubmitting(true);
      try {
        await updateDoc(doc(db, 'partner_applications', user.uid), {
          fullName: clampText(fullName, 80),
          fatherOrGuardianName: clampText(fatherOrGuardianName, 80),
          dob: clampText(dob, 10),
          partnerType,
          businessName: clampText(businessName, 120),
          phone: clampText(phone, 24),
          emergencyContactName: clampText(emergencyContactName, 80),
          emergencyContactPhone: clampText(emergencyContactPhone, 24),
          email: clampText(email, 160),
          state: clampText(stateName, 60),
          city: clampText(city, 60),
          pinCode: validation.pinCode,
          address: clampText(address, 260),
          gstOrRegNo: clampText(gstOrRegNo, 40),
          aadhaarLast4: validation.aadhaarLast4,
          panLast4: validation.panLast4,
          aadhaarFrontUrl: preservedFrontUrl,
          aadhaarBackUrl: preservedBackUrl,
          selfieUrl,
          safetyDeclarationAccepted: true,
          verificationStatus: 'Pending Verification',
          reviewNote: '',
          reviewedByEmail: '',
          reviewedAtIso: '',
          submittedAtIso: new Date().toISOString(),
          updatedAt: serverTimestamp(),
        });
        setNotice(
          'Updated safety details and selfie submitted! Admin / Staff will verify and activate within 24 hours.'
        );
        await loadExistingApplication();
        await onApplicationSubmitted?.();
      } catch (err) {
        console.error('Could not resubmit partner safety profile:', err);
        setErrorMsg('Unable to resubmit verification right now. Please try again.');
      } finally {
        setResubmitting(false);
      }
      return;
    }

    onProceedToCheckout({
      fullName: clampText(fullName, 80),
      fatherOrGuardianName: clampText(fatherOrGuardianName, 80),
      dob: clampText(dob, 10),
      partnerType,
      businessName: clampText(businessName, 120),
      phone: clampText(phone, 24),
      emergencyContactName: clampText(emergencyContactName, 80),
      emergencyContactPhone: clampText(emergencyContactPhone, 24),
      email: clampText(email, 160),
      state: clampText(stateName, 60),
      city: clampText(city, 60),
      pinCode: validation.pinCode,
      address: clampText(address, 260),
      gstOrRegNo: clampText(gstOrRegNo, 40),
      aadhaarLast4: '',
      panLast4: '',
      aadhaarFrontUrl: '',
      aadhaarBackUrl: '',
      selfieUrl,
      safetyDeclarationAccepted: true,
    });
  };

  if (loadingApp && user) {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl p-6 text-xs text-slate-500 flex items-center justify-center gap-2">
        <Loader2 className="w-4 h-4 animate-spin" />
        Checking your partner verification status...
      </div>
    );
  }

  // Pending 24-Hour Verification Tracker
  if (existingApp && existingApp.verificationStatus === 'Pending Verification') {
    const sla = computeVerificationSla(existingApp.submittedAtIso);
    const hasLegacyIds = Boolean(existingApp.aadhaarLast4 || existingApp.panLast4);
    const hasLegacyDocs = Boolean(existingApp.aadhaarFrontUrl || existingApp.aadhaarBackUrl);

    return (
      <div className="bg-white border-2 border-amber-300 rounded-2xl overflow-hidden">
        <div className="bg-slate-900 text-white px-5 py-4 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <p className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-amber-400">
              <Clock className="w-3.5 h-3.5" />
              Safety Verification Under Review · 24-Hour Activation
            </p>
            <h3 className="font-display text-lg font-bold">
              {existingApp.businessName} — Almost Active!
            </h3>
          </div>
          <span
            className={`inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1.5 rounded-full ${
              sla.isOverdue ? 'bg-red-500 text-white' : 'bg-amber-400 text-slate-950'
            }`}
          >
            <Clock className="w-3.5 h-3.5" />
            {sla.label}
          </span>
        </div>

        <div className="p-5 space-y-5">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
            <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3">
              <p className="font-bold text-emerald-800 inline-flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" />
                1. Details Saved
              </p>
              <p className="text-[11px] text-emerald-700 mt-0.5">Safety profile &amp; selfie</p>
            </div>
            <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3">
              <p className="font-bold text-emerald-800 inline-flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" />
                2. Plan Paid
              </p>
              <p className="text-[11px] text-emerald-700 mt-0.5">
                {existingApp.planTier} · {formatINR(existingApp.amountINR)}
              </p>
            </div>
            <div className="rounded-xl bg-amber-50 border border-amber-300 p-3">
              <p className="font-bold text-amber-900 inline-flex items-center gap-1">
                <Clock className="w-3.5 h-3.5" />
                3. Checking Data
              </p>
              <p className="text-[11px] text-amber-800 mt-0.5">Admin &amp; Staff (24 hrs)</p>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
              <p className="font-bold text-slate-600 inline-flex items-center gap-1">
                <Lock className="w-3.5 h-3.5" />
                4. Live Leads
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">Unlocks after approval</p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs bg-slate-50 border border-slate-200 rounded-xl p-4">
            <div>
              <p className="text-slate-500">Full Name &amp; Guardian</p>
              <p className="font-semibold text-slate-900">{existingApp.fullName}</p>
              {existingApp.fatherOrGuardianName && (
                <p className="text-slate-600">Guardian: {existingApp.fatherOrGuardianName}</p>
              )}
            </div>
            <div>
              <p className="text-slate-500">Partner Role &amp; DOB</p>
              <p className="font-semibold text-slate-900">
                {existingApp.partnerType || 'Partner'}
              </p>
              {existingApp.dob && (
                <p className="font-mono text-slate-600">DOB: {existingApp.dob}</p>
              )}
            </div>
            <div>
              <p className="text-slate-500">Primary Contact</p>
              <p className="font-mono text-slate-900">{existingApp.phone}</p>
              <p className="text-slate-600">{existingApp.email}</p>
            </div>
            <div>
              <p className="text-slate-500">Emergency Safety Contact</p>
              <p className="font-semibold text-slate-900">
                {existingApp.emergencyContactName || 'Not provided'}
              </p>
              <p className="font-mono text-slate-600">
                {existingApp.emergencyContactPhone || '—'}
              </p>
            </div>
            <div className={hasLegacyIds ? '' : 'sm:col-span-2'}>
              <p className="text-slate-500">Location, PIN &amp; Address</p>
              <p className="font-semibold text-slate-900">
                {existingApp.city}, {existingApp.state}
                {existingApp.pinCode ? ` - ${existingApp.pinCode}` : ''}
              </p>
              <p className="text-slate-600">{existingApp.address}</p>
            </div>
            {hasLegacyIds && (
              <div>
                <p className="text-slate-500">Legacy IDs (Optional)</p>
                {existingApp.aadhaarLast4 && (
                  <p className="font-mono font-bold text-slate-900">
                    Aadhaar: {formatMaskedAadhaar(existingApp.aadhaarLast4)}
                  </p>
                )}
                {existingApp.panLast4 && (
                  <p className="font-mono text-slate-700">
                    PAN: {formatMaskedPan(existingApp.panLast4)}
                  </p>
                )}
              </div>
            )}
          </div>

          <div
            className={`grid grid-cols-1 gap-3 ${
              hasLegacyDocs ? 'sm:grid-cols-3' : 'max-w-xs'
            }`}
          >
            {existingApp.selfieUrl && (
              <div className="space-y-1">
                <p className="text-[11px] font-semibold text-slate-600">Uploaded Live Selfie</p>
                <KycProtectedImage
                  url={existingApp.selfieUrl}
                  alt="Your uploaded verification selfie"
                  className="h-32"
                />
              </div>
            )}
            {existingApp.aadhaarFrontUrl && (
              <div className="space-y-1">
                <p className="text-[11px] font-semibold text-slate-600">Aadhaar Front (Legacy)</p>
                <KycProtectedImage
                  url={existingApp.aadhaarFrontUrl}
                  alt="Your uploaded Aadhaar Front photo"
                  className="h-32"
                />
              </div>
            )}
            {existingApp.aadhaarBackUrl && (
              <div className="space-y-1">
                <p className="text-[11px] font-semibold text-slate-600">Aadhaar Back (Legacy)</p>
                <KycProtectedImage
                  url={existingApp.aadhaarBackUrl}
                  alt="Your uploaded Aadhaar Back photo"
                  className="h-32"
                />
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <p className="text-[11px] text-slate-500">
              Our Admin &amp; Authorized Staff team verifies your profile, address, emergency contact, and selfie, and activates your account within <strong>24 hours</strong>.
            </p>
            <button
              type="button"
              disabled={checkingStatus}
              onClick={async () => {
                setCheckingStatus(true);
                await loadExistingApplication();
                await onApplicationSubmitted?.();
                setCheckingStatus(false);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-xl shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${checkingStatus ? 'animate-spin' : ''}`} />
              Check Activation Status
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-5"
    >
      <div>
        <p className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-orange-700">
          <FileCheck2 className="w-3.5 h-3.5" />
          Step 1: Partner Account &amp; Safety Details
        </p>
        <h3 className="font-display text-lg font-bold text-slate-900 mt-0.5">
          {existingApp?.verificationStatus === 'Rejected'
            ? 'Update Safety Details & Resubmit'
            : `Create Partner Account (${selectedPlanLabel})`}
        </h3>
        <p className="text-xs text-slate-500 mt-0.5">
          <strong className="text-emerald-700">No Aadhaar or PAN card required.</strong> Fill your personal details, emergency contact, full address with PIN code, and live selfie. Admin/Staff activates your account within <strong>24 hours</strong>.
        </p>
      </div>

      {existingApp?.verificationStatus === 'Rejected' && (
        <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-xs text-red-900 space-y-1">
          <p className="font-bold inline-flex items-center gap-1.5">
            <ShieldAlert className="w-4 h-4" />
            Changes Requested by Admin / Staff
          </p>
          <p>{existingApp.reviewNote || 'Please re-check your safety details and upload a clearer selfie.'}</p>
        </div>
      )}

      {notice && (
        <div className="text-xs text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2">
          {notice}
        </div>
      )}

      {errorMsg && (
        <div className="text-xs text-red-800 bg-red-50 border border-red-200 rounded-xl px-3 py-2">
          {errorMsg}
        </div>
      )}

      {/* Section 1: Personal Identity */}
      <fieldset className="space-y-2.5 border-t border-slate-100 pt-3">
        <legend className="text-[11px] font-bold uppercase tracking-wider text-slate-500 px-1">
          1. Personal Identity &amp; Role
        </legend>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div>
            <label htmlFor="kyc-fullname" className="block font-semibold text-slate-700 mb-1">
              Full Legal Name *
            </label>
            <input
              id="kyc-fullname"
              type="text"
              required
              maxLength={80}
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="e.g., Rahul Sharma"
              className="w-full px-3 py-2 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
            />
          </div>
          <div>
            <label htmlFor="kyc-guardian" className="block font-semibold text-slate-700 mb-1">
              Father&apos;s / Guardian&apos;s Name *
            </label>
            <input
              id="kyc-guardian"
              type="text"
              required
              maxLength={80}
              value={fatherOrGuardianName}
              onChange={(e) => setFatherOrGuardianName(e.target.value)}
              placeholder="e.g., Ramesh Sharma"
              className="w-full px-3 py-2 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
            />
          </div>
          <div>
            <label htmlFor="kyc-dob" className="block font-semibold text-slate-700 mb-1">
              Date of Birth (18+ Required) *
            </label>
            <input
              id="kyc-dob"
              type="date"
              required
              value={dob}
              onChange={(e) => setDob(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
            />
            {dob && ageYears !== null && (
              <p
                className={`text-[10px] mt-1 font-semibold ${
                  ageYears >= 18 ? 'text-emerald-700' : 'text-red-700'
                }`}
              >
                {ageYears >= 18 ? `Verified age: ${ageYears} years` : `Must be 18+ (currently ${ageYears})`}
              </p>
            )}
          </div>
          <div>
            <label htmlFor="kyc-role" className="block font-semibold text-slate-700 mb-1">
              Partner Role / Type *
            </label>
            <select
              id="kyc-role"
              required
              value={partnerType}
              onChange={(e) => setPartnerType(e.target.value as PartnerAccountType)}
              className="w-full px-3 py-2 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
            >
              {PARTNER_ACCOUNT_TYPES.map((role) => (
                <option key={role} value={role}>
                  {role}
                </option>
              ))}
            </select>
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="kyc-business" className="block font-semibold text-slate-700 mb-1">
              Business / Hostel / Agency Name *
            </label>
            <input
              id="kyc-business"
              type="text"
              required
              maxLength={120}
              value={businessName}
              onChange={(e) => setBusinessName(e.target.value)}
              placeholder="e.g., Sharma Stay Partners"
              className="w-full px-3 py-2 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
            />
          </div>
        </div>
      </fieldset>

      {/* Section 2: Contact & Emergency Safety */}
      <fieldset className="space-y-2.5 border-t border-slate-100 pt-3">
        <legend className="text-[11px] font-bold uppercase tracking-wider text-slate-500 px-1">
          2. Contact &amp; Emergency Safety Number
        </legend>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div>
            <label htmlFor="kyc-phone" className="block font-semibold text-slate-700 mb-1">
              Primary Mobile Number *
            </label>
            <input
              id="kyc-phone"
              type="tel"
              required
              maxLength={24}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+91 98765 43210"
              className="w-full px-3 py-2 text-sm font-mono text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
            />
          </div>
          <div>
            <label htmlFor="kyc-email" className="block font-semibold text-slate-700 mb-1">
              Email Address *
            </label>
            <input
              id="kyc-email"
              type="email"
              required
              maxLength={160}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className="w-full px-3 py-2 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
            />
          </div>
          <div>
            <label htmlFor="kyc-emergency-name" className="block font-semibold text-slate-700 mb-1">
              Emergency Contact Name *
            </label>
            <input
              id="kyc-emergency-name"
              type="text"
              required
              maxLength={80}
              value={emergencyContactName}
              onChange={(e) => setEmergencyContactName(e.target.value)}
              placeholder="Family / co-manager"
              className="w-full px-3 py-2 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
            />
          </div>
          <div>
            <label htmlFor="kyc-emergency-phone" className="block font-semibold text-slate-700 mb-1">
              Emergency / Alternate Mobile *
            </label>
            <input
              id="kyc-emergency-phone"
              type="tel"
              required
              maxLength={24}
              value={emergencyContactPhone}
              onChange={(e) => setEmergencyContactPhone(e.target.value)}
              placeholder="Alternate mobile"
              className="w-full px-3 py-2 text-sm font-mono text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
            />
          </div>
        </div>
      </fieldset>

      {/* Section 3: Full Address */}
      <fieldset className="space-y-2.5 border-t border-slate-100 pt-3">
        <legend className="text-[11px] font-bold uppercase tracking-wider text-slate-500 px-1">
          3. Full Address &amp; Location
        </legend>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div>
            <label htmlFor="kyc-state" className="block font-semibold text-slate-700 mb-1">
              State / Union Territory *
            </label>
            <select
              id="kyc-state"
              required
              value={stateName}
              onChange={(e) => {
                setStateName(e.target.value);
                setCity('');
              }}
              className="w-full px-3 py-2 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
            >
              <option value="">Select State / UT</option>
              {INDIA_STATES_AND_DISTRICTS.map((st) => (
                <option key={st.state} value={st.state}>
                  {st.state}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="kyc-city" className="block font-semibold text-slate-700 mb-1">
              District / City *
            </label>
            {districtOptions.length > 0 ? (
              <select
                id="kyc-city"
                required
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="w-full px-3 py-2 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
              >
                <option value="">Select District / City</option>
                {districtOptions.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            ) : (
              <input
                id="kyc-city"
                type="text"
                required
                maxLength={60}
                value={city}
                onChange={(e) => setCity(e.target.value)}
                placeholder="Enter city / district"
                className="w-full px-3 py-2 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
            )}
          </div>
          <div>
            <label htmlFor="kyc-pincode" className="block font-semibold text-slate-700 mb-1">
              6-Digit PIN Code *
            </label>
            <input
              id="kyc-pincode"
              type="text"
              inputMode="numeric"
              required
              maxLength={6}
              value={pinCode}
              onChange={(e) => setPinCode(extractDigits(e.target.value).slice(0, 6))}
              placeholder="e.g., 800001"
              className="w-full px-3 py-2 text-sm font-mono tracking-wider text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
            />
          </div>
          <div>
            <label htmlFor="kyc-gst" className="block font-semibold text-slate-700 mb-1">
              GST / Business Reg. No (optional)
            </label>
            <input
              id="kyc-gst"
              type="text"
              maxLength={40}
              value={gstOrRegNo}
              onChange={(e) => setGstOrRegNo(e.target.value)}
              placeholder="Optional"
              className="w-full px-3 py-2 text-sm font-mono text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
            />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="kyc-address" className="block font-semibold text-slate-700 mb-1">
              Full Residential / Office Address *
            </label>
            <textarea
              id="kyc-address"
              required
              rows={2}
              maxLength={260}
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="House/Flat No, Building, Street, Nearby Landmark, Area"
              className="w-full px-3 py-2 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
            />
          </div>
        </div>
      </fieldset>

      {/* Section 4: Protected Live Face Selfie */}
      <fieldset className="space-y-2.5 border-t border-slate-100 pt-3">
        <legend className="text-[11px] font-bold uppercase tracking-wider text-slate-500 px-1">
          4. Live Face Selfie Photo *
        </legend>
        <p className="text-[11px] text-slate-600 inline-flex items-center gap-1.5">
          <Lock className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
          No Aadhaar or PAN upload needed. Upload one clear JPG, PNG, or WebP selfie (max 8 MB) kept privately for Admin &amp; Staff verification.
        </p>
        <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-3 flex flex-col sm:flex-row sm:items-center gap-3">
          {selfieUrl ? (
            <div className="w-28 shrink-0">
              <KycProtectedImage
                url={selfieUrl}
                alt="Your uploaded verification selfie"
                className="h-24"
              />
            </div>
          ) : (
            <div className="w-16 h-16 rounded-xl bg-white border border-slate-200 flex items-center justify-center text-slate-400 shrink-0">
              <Camera className="w-6 h-6" />
            </div>
          )}
          <div className="flex-1 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-800">
                Clear Front-Facing Selfie *
              </span>
              {selfieUrl && (
                <span className="text-[10px] font-bold text-emerald-700 inline-flex items-center gap-1">
                  <CheckCircle2 className="w-3 h-3" />
                  Uploaded
                </span>
              )}
            </div>
            <label className="cursor-pointer inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg transition-colors">
              {uploadingSelfie ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Uploading Selfie...
                </>
              ) : (
                <>
                  <Camera className="w-3.5 h-3.5" />
                  {selfieUrl ? 'Replace Face Selfie' : 'Take / Upload Face Selfie'}
                </>
              )}
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                capture="user"
                disabled={uploadingSelfie}
                onChange={(e) => {
                  const f = e.target.files?.[0] ?? null;
                  e.target.value = '';
                  void handleUploadSelfie(f);
                }}
                className="hidden"
              />
            </label>
          </div>
        </div>
      </fieldset>

      {/* Section 5: Safety Declaration */}
      <label className="flex items-start gap-2.5 text-[11px] text-slate-700 cursor-pointer bg-slate-50 border border-slate-200 rounded-xl p-3 leading-relaxed">
        <input
          type="checkbox"
          checked={consentAccepted}
          onChange={(e) => setConsentAccepted(e.target.checked)}
          className="mt-0.5 rounded border-slate-300 text-blue-700 focus:ring-blue-700"
        />
        <span>
          <strong>Safety &amp; Verification Declaration:</strong> I confirm I am 18+, all partner details, emergency contact, address, and selfie belong to me, I have no active criminal record, I will follow student/tenant safety rules (visitor register, CCTV/emergency 112 compliance), and I consent to Admin/Staff verification within <strong>24 hours</strong>.
        </span>
      </label>

      {existingApp?.verificationStatus !== 'Rejected' && (
        <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 flex items-center justify-between text-xs">
          <div>
            <p className="font-semibold text-slate-900">
              {selectedPlanLabel} · {billingCycle}
            </p>
            <p className="text-emerald-700 font-semibold">
              {selectedCommissionPercent}% commission · Activates within 24h after safety check
            </p>
          </div>
          <p className="font-mono text-lg font-bold text-slate-900 tabular-nums">
            {formatINR(checkoutAmount)}
          </p>
        </div>
      )}

      <button
        type="submit"
        disabled={resubmitting || uploadingSelfie}
        className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-bold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 rounded-xl transition-colors"
      >
        {resubmitting ? (
          <>
            <Loader2 className="w-4 h-4 animate-spin" />
            Resubmitting Safety Details...
          </>
        ) : !user ? (
          <>
            <ShieldCheck className="w-4 h-4" />
            Sign In to Create Partner Account
          </>
        ) : existingApp?.verificationStatus === 'Rejected' && existingApp.subscriptionId ? (
          <>
            Resubmit Details for 24h Verification
            <ArrowRight className="w-4 h-4" />
          </>
        ) : (
          <>
            Subscribe {formatINR(checkoutAmount)} &amp; Submit for 24h Verification
            <ArrowRight className="w-4 h-4" />
          </>
        )}
      </button>
      <p className="text-[11px] text-slate-500 text-center">
        UPI, Card &amp; NetBanking supported · Promo codes accepted inside checkout
      </p>
    </form>
  );
}
