import { useEffect, useState, type FormEvent } from 'react';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import {
  CheckCircle2,
  Crosshair,
  Loader2,
  MapPin,
  Send,
  ShieldCheck,
  X,
} from 'lucide-react';
import { clampText, db, handleFirestoreError, OperationType, sanitizeId } from '../lib/firebase';
import {
  STAY_REQUEST_DURATIONS,
  STAY_REQUEST_FACILITIES,
  STAY_REQUEST_GENDER_PREFS,
  STAY_REQUEST_PROPERTY_TYPES,
  STAY_REQUEST_ROOM_PREFS,
  buildSafeMapsUrl,
  clampStayRequestPayloadText,
  generateStayRequestRef,
  isShortStayDuration,
  validateStayRequestInput,
} from '../lib/stayRequests';
import { findIndianLocationMeta } from '../data/indiaDistricts';
import type {
  AppAuthUser,
  StayRequestDuration,
  StayRequestGenderPreference,
  StayRequestPropertyType,
  StayRequestRoomPreference,
} from '../types/campus';
import { IndiaDistrictForStateSelect, IndiaStateSelect } from './IndiaCitySelect';

interface StayRequestModalProps {
  open: boolean;
  onClose: () => void;
  user: AppAuthUser | null;
  defaultPropertyType?: StayRequestPropertyType;
  defaultState?: string;
  defaultCity?: string;
  defaultName?: string;
  defaultPhone?: string;
  onSignIn: () => void;
  onSubmitted?: (requestRef: string) => void;
}

function getDefaultMoveInDate(): string {
  const dt = new Date();
  dt.setDate(dt.getDate() + 2);
  return dt.toISOString().slice(0, 10);
}

export function StayRequestModal({
  open,
  onClose,
  user,
  defaultPropertyType = 'Any Hostel or Room',
  defaultState = 'All States',
  defaultCity = 'All Cities',
  defaultName = '',
  defaultPhone = '',
  onSignIn,
  onSubmitted,
}: StayRequestModalProps) {
  const [propertyType, setPropertyType] = useState<StayRequestPropertyType>(defaultPropertyType);
  const [stayDuration, setStayDuration] = useState<StayRequestDuration>('Monthly (1-5 months)');
  const [stateVal, setStateVal] = useState('');
  const [cityVal, setCityVal] = useState('');
  const [locality, setLocality] = useState('');
  const [locationLat, setLocationLat] = useState<number | undefined>(undefined);
  const [locationLng, setLocationLng] = useState<number | undefined>(undefined);
  const [locationAccuracyM, setLocationAccuracyM] = useState<number | undefined>(undefined);
  const [locating, setLocating] = useState(false);
  const [locationMsg, setLocationMsg] = useState('');

  const [genderPreference, setGenderPreference] = useState<StayRequestGenderPreference>('Any');
  const [roomPreference, setRoomPreference] = useState<StayRequestRoomPreference>('Any');
  const [budgetMaxINR, setBudgetMaxINR] = useState<number>(10000);
  const [occupantsCount, setOccupantsCount] = useState<number>(1);
  const [moveInDate, setMoveInDate] = useState<string>(getDefaultMoveInDate());
  const [facilities, setFacilities] = useState<string[]>(['High-Speed Wi-Fi']);
  const [notes, setNotes] = useState('');

  const [requesterName, setRequesterName] = useState('');
  const [requesterPhone, setRequesterPhone] = useState('');
  const [requesterEmail, setRequesterEmail] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [submittedRef, setSubmittedRef] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setPropertyType(defaultPropertyType);
    setSubmittedRef(null);
    setErrorMsg('');
    setLocationMsg('');

    const resolvedMeta =
      defaultCity && defaultCity !== 'All Cities' ? findIndianLocationMeta(defaultCity) : null;
    const initState =
      defaultState && defaultState !== 'All States'
        ? defaultState
        : resolvedMeta?.state || '';
    const initCity = defaultCity && defaultCity !== 'All Cities' ? defaultCity : '';

    setStateVal(initState);
    setCityVal(initCity);
    setRequesterName(defaultName || user?.displayName || '');
    setRequesterPhone(defaultPhone || user?.phoneNumber || '');
    setRequesterEmail(user?.email || '');
  }, [open, defaultPropertyType, defaultState, defaultCity, defaultName, defaultPhone, user]);

  useEffect(() => {
    if (!open) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [open, onClose]);

  if (!open) return null;

  const isShortStay = isShortStayDuration(stayDuration);
  const mapsPreviewUrl = buildSafeMapsUrl(locationLat, locationLng);

  const toggleFacility = (facility: string) => {
    setFacilities((prev) => {
      if (prev.includes(facility)) {
        return prev.filter((item) => item !== facility);
      }
      if (prev.length >= 10) return prev;
      return [...prev, facility];
    });
  };

  const handleUseCurrentLocation = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setLocationMsg('Location service is not supported on this device. Please type your area manually.');
      return;
    }
    setLocating(true);
    setLocationMsg('');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        const acc = Math.max(0, Math.min(100000, Math.round(pos.coords.accuracy || 0)));
        setLocationLat(lat);
        setLocationLng(lng);
        setLocationAccuracyM(acc);
        setLocationMsg(`GPS location captured (±${acc}m). Shared with Admin & Staff to match nearby stays.`);
        setLocating(false);
      },
      (err) => {
        const msg =
          err.code === err.PERMISSION_DENIED
            ? 'Location permission denied. You can still type your state, city, and locality manually.'
            : 'Could not detect GPS location right now. Please enter your locality manually.';
        setLocationMsg(msg);
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
    );
  };

  const handleDurationChange = (nextDuration: StayRequestDuration) => {
    setStayDuration(nextDuration);
    if (isShortStayDuration(nextDuration) && budgetMaxINR >= 2000) {
      setBudgetMaxINR(500);
    } else if (!isShortStayDuration(nextDuration) && budgetMaxINR < 1000) {
      setBudgetMaxINR(10000);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) {
      onSignIn();
      return;
    }
    setErrorMsg('');

    const validationError = validateStayRequestInput({
      requesterName,
      requesterPhone,
      requesterEmail,
      state: stateVal,
      city: cityVal,
      locality,
      stayDuration,
      budgetMaxINR,
      occupantsCount,
      moveInDate,
      facilities,
      notes,
    });
    if (validationError) {
      setErrorMsg(validationError);
      return;
    }

    setSubmitting(true);
    const requestRef = generateStayRequestRef();
    const requestId = sanitizeId(`req_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);

    try {
      const payload: Record<string, unknown> = {
        requestRef,
        userId: user.uid,
        requesterName: clampStayRequestPayloadText(requesterName, 80),
        requesterPhone: clampStayRequestPayloadText(requesterPhone, 24),
        requesterEmail: clampStayRequestPayloadText(requesterEmail || user.email || '', 160),
        propertyType,
        stayDuration,
        state: clampStayRequestPayloadText(stateVal, 60),
        city: clampStayRequestPayloadText(cityVal, 60),
        locality: clampStayRequestPayloadText(locality, 160),
        genderPreference,
        roomPreference,
        budgetMaxINR: Math.round(budgetMaxINR),
        occupantsCount: Math.round(occupantsCount),
        moveInDate: clampText(moveInDate, 32),
        facilities: facilities.slice(0, 10).map((f) => clampText(f, 60)),
        notes: clampStayRequestPayloadText(notes, 600),
        status: 'New',
        assignedStaffId: '',
        assignedStaffName: '',
        staffNote: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      if (
        typeof locationLat === 'number' &&
        typeof locationLng === 'number' &&
        Number.isFinite(locationLat) &&
        Number.isFinite(locationLng)
      ) {
        payload.locationLat = locationLat;
        payload.locationLng = locationLng;
        payload.locationAccuracyM =
          typeof locationAccuracyM === 'number' && Number.isFinite(locationAccuracyM)
            ? Math.max(0, Math.min(100000, Math.round(locationAccuracyM)))
            : 0;
      }

      await setDoc(doc(db, 'stay_requests', requestId), payload);
      setSubmittedRef(requestRef);
      onSubmitted?.(requestRef);
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.CREATE, `stay_requests/${requestId}`);
      } catch {
        // surfaced cleanly below
      }
      setErrorMsg('Could not submit your request. Please make sure you are signed in with a verified email and try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="stay-request-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-3 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white w-full max-w-2xl max-h-[92vh] rounded-2xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col">
        {/* Header */}
        <div className="px-5 sm:px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-4 bg-slate-50/70">
          <div className="space-y-0.5">
            <h2
              id="stay-request-modal-title"
              className="font-display text-lg sm:text-xl font-bold text-slate-900"
            >
              Request a Room or Hostel at Your Location
            </h2>
            <p className="text-xs text-slate-600">
              Share your exact location and requirements — our Admin &amp; Staff team will match you directly.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close room request form"
            className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 rounded-xl transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 sm:px-6 py-5">
          {!user ? (
            <div className="py-8 text-center space-y-4">
              <div className="w-12 h-12 rounded-2xl bg-blue-50 text-blue-700 mx-auto flex items-center justify-center">
                <MapPin className="w-6 h-6" />
              </div>
              <div className="space-y-1 max-w-md mx-auto">
                <h3 className="text-base font-bold text-slate-900">
                  Sign in to send your room &amp; hostel request
                </h3>
                <p className="text-sm text-slate-600">
                  Your request, location, and contact details are shared only with verified INZO Admin &amp; Staff so you can track live status updates in your Bookings tab.
                </p>
              </div>
              <button
                type="button"
                onClick={onSignIn}
                className="inline-flex items-center gap-2 px-6 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-xl transition-colors"
              >
                Sign In with Google
              </button>
            </div>
          ) : submittedRef ? (
            <div className="py-8 text-center space-y-4">
              <div className="w-14 h-14 rounded-full bg-emerald-50 text-emerald-700 mx-auto flex items-center justify-center">
                <CheckCircle2 className="w-7 h-7" />
              </div>
              <div className="space-y-1.5 max-w-md mx-auto">
                <h3 className="font-display text-xl font-bold text-slate-900">
                  Request Shared with Admin &amp; Staff
                </h3>
                <p className="text-sm text-slate-600">
                  Reference ID:{' '}
                  <span className="font-mono font-bold text-slate-900">{submittedRef}</span>
                </p>
                <p className="text-xs text-slate-500 leading-relaxed">
                  All your location, budget, room preference, and contact details are now visible in the Admin Panel and Staff Portal. Track status updates anytime inside your <strong>Bookings</strong> tab.
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="px-6 py-2.5 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-xl transition-colors"
              >
                Done
              </button>
            </div>
          ) : (
            <form id="stay-request-form" onSubmit={(e) => void handleSubmit(e)} className="space-y-5">
              {errorMsg && (
                <div className="bg-red-50 border border-red-200 text-red-800 text-xs font-medium rounded-xl px-4 py-3">
                  {errorMsg}
                </div>
              )}

              {/* Property & Duration */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="req-property-type" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    What do you need? *
                  </label>
                  <select
                    id="req-property-type"
                    value={propertyType}
                    onChange={(e) => setPropertyType(e.target.value as StayRequestPropertyType)}
                    className="w-full px-3 py-2.5 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                  >
                    {STAY_REQUEST_PROPERTY_TYPES.map((type) => (
                      <option key={type} value={type}>
                        {type}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="req-duration" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Stay Duration *
                  </label>
                  <select
                    id="req-duration"
                    value={stayDuration}
                    onChange={(e) => handleDurationChange(e.target.value as StayRequestDuration)}
                    className="w-full px-3 py-2.5 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                  >
                    {STAY_REQUEST_DURATIONS.map((dur) => (
                      <option key={dur} value={dur}>
                        {dur}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Location Section */}
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-900">
                    <MapPin className="w-4 h-4 text-blue-700" />
                    Your Location &amp; Area Details
                  </div>
                  <button
                    type="button"
                    disabled={locating}
                    onClick={handleUseCurrentLocation}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-700 bg-white border border-blue-200 hover:bg-blue-50 disabled:opacity-60 rounded-lg transition-colors"
                  >
                    {locating ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Crosshair className="w-3.5 h-3.5" />
                    )}
                    {locating ? 'Detecting...' : locationLat ? 'Update Current GPS' : 'Use My Current Location'}
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="req-state" className="block text-[11px] font-semibold text-slate-600 mb-1">
                      State / Union Territory *
                    </label>
                    <IndiaStateSelect
                      id="req-state"
                      value={stateVal}
                      includeAllOption={false}
                      ariaLabel="Select state for required room or hostel"
                      onChange={(nextState) => {
                        setStateVal(nextState);
                        setCityVal('');
                      }}
                      className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-700"
                    />
                  </div>
                  <div>
                    <label htmlFor="req-city" className="block text-[11px] font-semibold text-slate-600 mb-1">
                      City / District *
                    </label>
                    <IndiaDistrictForStateSelect
                      id="req-city"
                      selectedState={stateVal}
                      value={cityVal}
                      includeAllOption={false}
                      required
                      ariaLabel="Select city or district for required room or hostel"
                      onChange={setCityVal}
                      className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-700"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="req-locality" className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Locality, Landmark, College or Office Area *
                  </label>
                  <input
                    id="req-locality"
                    type="text"
                    required
                    minLength={2}
                    maxLength={160}
                    value={locality}
                    onChange={(e) => setLocality(e.target.value)}
                    placeholder="e.g., Boring Road near NIT Patna, or HSR Sector 2 metro"
                    className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-700"
                  />
                </div>

                {(locationMsg || mapsPreviewUrl) && (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] bg-white border border-slate-200 rounded-lg px-3 py-2">
                    <span className="text-slate-700">
                      {locationMsg || `GPS saved: ${locationLat?.toFixed(5)}, ${locationLng?.toFixed(5)}`}
                    </span>
                    <div className="flex items-center gap-3">
                      {mapsPreviewUrl && (
                        <a
                          href={mapsPreviewUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-semibold text-blue-700 hover:underline"
                        >
                          View Pin
                        </a>
                      )}
                      {locationLat !== undefined && (
                        <button
                          type="button"
                          onClick={() => {
                            setLocationLat(undefined);
                            setLocationLng(undefined);
                            setLocationAccuracyM(undefined);
                            setLocationMsg('');
                          }}
                          className="font-semibold text-slate-500 hover:text-red-700"
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Budget & Room Preferences */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                <div>
                  <label htmlFor="req-budget" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Max Budget ({isShortStay ? '₹/night' : '₹/month'}) *
                  </label>
                  <input
                    id="req-budget"
                    type="number"
                    required
                    min={isShortStay ? 100 : 1000}
                    max={isShortStay ? 50000 : 250000}
                    step={isShortStay ? 50 : 500}
                    value={budgetMaxINR}
                    onChange={(e) => setBudgetMaxINR(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm font-semibold text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700 tabular-nums"
                  />
                </div>

                <div>
                  <label htmlFor="req-movein" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Move-in Date *
                  </label>
                  <input
                    id="req-movein"
                    type="date"
                    required
                    value={moveInDate}
                    onChange={(e) => setMoveInDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                  />
                </div>

                <div>
                  <label htmlFor="req-occupants" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Persons / Beds *
                  </label>
                  <input
                    id="req-occupants"
                    type="number"
                    required
                    min={1}
                    max={8}
                    value={occupantsCount}
                    onChange={(e) => setOccupantsCount(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700 tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label htmlFor="req-gender" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Resident / Gender Policy
                  </label>
                  <select
                    id="req-gender"
                    value={genderPreference}
                    onChange={(e) => setGenderPreference(e.target.value as StayRequestGenderPreference)}
                    className="w-full px-3 py-2 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                  >
                    {STAY_REQUEST_GENDER_PREFS.map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="req-room-pref" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Room / Sharing Preference
                  </label>
                  <select
                    id="req-room-pref"
                    value={roomPreference}
                    onChange={(e) => setRoomPreference(e.target.value as StayRequestRoomPreference)}
                    className="w-full px-3 py-2 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                  >
                    {STAY_REQUEST_ROOM_PREFS.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Required Facilities */}
              <div>
                <p className="text-xs font-semibold text-slate-700 mb-2">
                  Required Facilities (optional, max 10)
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {STAY_REQUEST_FACILITIES.map((item) => {
                    const selected = facilities.includes(item);
                    return (
                      <button
                        key={item}
                        type="button"
                        onClick={() => toggleFacility(item)}
                        aria-pressed={selected}
                        className={`px-3 py-2 text-xs font-semibold rounded-lg border text-left transition-colors ${
                          selected
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        {item}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Contact Info */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                <div>
                  <label htmlFor="req-name" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Your Full Name *
                  </label>
                  <input
                    id="req-name"
                    type="text"
                    required
                    minLength={2}
                    maxLength={80}
                    value={requesterName}
                    onChange={(e) => setRequesterName(e.target.value)}
                    placeholder="Full name"
                    className="w-full px-3 py-2 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                  />
                </div>
                <div>
                  <label htmlFor="req-phone" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Mobile Number *
                  </label>
                  <input
                    id="req-phone"
                    type="tel"
                    required
                    minLength={7}
                    maxLength={24}
                    value={requesterPhone}
                    onChange={(e) => setRequesterPhone(e.target.value)}
                    placeholder="+91 98765 43210"
                    className="w-full px-3 py-2 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                  />
                </div>
                <div>
                  <label htmlFor="req-email" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Email
                  </label>
                  <input
                    id="req-email"
                    type="email"
                    maxLength={160}
                    value={requesterEmail}
                    onChange={(e) => setRequesterEmail(e.target.value)}
                    placeholder="you@email.com"
                    className="w-full px-3 py-2 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                  />
                </div>
              </div>

              {/* Notes */}
              <div>
                <label htmlFor="req-notes" className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Additional Details (optional)
                </label>
                <textarea
                  id="req-notes"
                  rows={3}
                  maxLength={600}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Share exam dates, meal preference, timing constraints, or anything else Admin & Staff should know..."
                  className="w-full px-3 py-2 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                />
              </div>

              <div className="flex items-start gap-2 text-[11px] text-slate-600 bg-blue-50/70 border border-blue-200/80 rounded-xl px-3.5 py-2.5">
                <ShieldCheck className="w-4 h-4 text-blue-700 shrink-0 mt-0.5" />
                <span>
                  Your submitted request, location, and contact details are shared strictly with verified <strong>INZO Admin &amp; authorized Staff</strong> so they can find matching rooms or hostels for you.
                </span>
              </div>
            </form>
          )}
        </div>

        {/* Footer */}
        {user && !submittedRef && (
          <div className="px-5 sm:px-6 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-xl transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="stay-request-form"
              disabled={submitting}
              className="inline-flex items-center gap-2 px-5 py-2 text-xs sm:text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-xl transition-colors"
            >
              {submitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Send className="w-4 h-4" />
              )}
              {submitting ? 'Sending Request...' : 'Send to Admin & Staff'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
