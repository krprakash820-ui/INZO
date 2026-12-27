import type {
  StayRequestDuration,
  StayRequestGenderPreference,
  StayRequestPropertyType,
  StayRequestRoomPreference,
  StayRequestStatus,
} from '../types/campus';

export const STAY_REQUEST_REF_REGEX = /^REQ-[0-9]{8}-[A-Z0-9]{4}$/;

export const STAY_REQUEST_PROPERTY_TYPES: StayRequestPropertyType[] = [
  'Any Hostel or Room',
  'Hostel',
  'Private Room',
  'Shared Room',
  '1 BHK Home',
  '2 BHK Flat',
  'Studio Apartment',
];

export const STAY_REQUEST_DURATIONS: StayRequestDuration[] = [
  'Short Stay (1-29 days)',
  'Monthly (1-5 months)',
  'Long Term (6+ months)',
];

export const STAY_REQUEST_GENDER_PREFS: StayRequestGenderPreference[] = [
  'Any',
  'Boys Only',
  'Girls Only',
  'Co-ed',
];

export const STAY_REQUEST_ROOM_PREFS: StayRequestRoomPreference[] = [
  'Any',
  'Single Room',
  'Twin Sharing',
  'Triple Sharing',
  'Full Home / Flat',
];

export const STAY_REQUEST_FACILITIES: string[] = [
  'High-Speed Wi-Fi',
  'Meals / Mess',
  'AC Rooms',
  'Attached Washroom',
  'Laundry Service',
  'Power Backup',
  'CCTV / Biometric',
  'Study Desk',
  'Parking',
  'Fully Furnished',
];

export const STAY_REQUEST_STATUSES: StayRequestStatus[] = [
  'New',
  'Reviewing',
  'Contacted',
  'Matched',
  'Closed',
  'Cancelled',
];

export function generateStayRequestRef(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let suffix = '';
  for (let i = 0; i < 4; i += 1) {
    suffix += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return `REQ-${y}${m}${d}-${suffix}`;
}

export function isShortStayDuration(duration: StayRequestDuration): boolean {
  return duration === 'Short Stay (1-29 days)';
}

export function formatStayRequestBudget(amountINR: number, duration: StayRequestDuration): string {
  const safe = Number.isFinite(amountINR) ? Math.max(0, Math.round(amountINR)) : 0;
  const formatted = new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(safe);
  return isShortStayDuration(duration) ? `${formatted}/night` : `${formatted}/mo`;
}

export function isOpenStayRequest(status: StayRequestStatus): boolean {
  return status !== 'Closed' && status !== 'Cancelled';
}

export function buildSafeMapsUrl(lat?: number, lng?: number): string | null {
  if (
    typeof lat !== 'number' ||
    typeof lng !== 'number' ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  ) {
    return null;
  }
  const latStr = lat.toFixed(6);
  const lngStr = lng.toFixed(6);
  return `https://www.google.com/maps?q=${latStr},${lngStr}`;
}

export interface StayRequestValidationInput {
  requesterName: string;
  requesterPhone: string;
  requesterEmail: string;
  state: string;
  city: string;
  locality: string;
  stayDuration: StayRequestDuration;
  budgetMaxINR: number;
  occupantsCount: number;
  moveInDate: string;
  facilities: string[];
  notes: string;
}

export function validateStayRequestInput(input: StayRequestValidationInput): string | null {
  const name = input.requesterName.trim();
  const phone = input.requesterPhone.trim();
  const email = input.requesterEmail.trim();
  const state = input.state.trim();
  const city = input.city.trim();
  const locality = input.locality.trim();
  const moveIn = input.moveInDate.trim();
  const notes = input.notes.trim();

  if (name.length < 2 || name.length > 80) {
    return 'Please enter your full name (2–80 characters).';
  }
  if (phone.length < 7 || phone.length > 24 || !/^[0-9+\-\s()]+$/.test(phone)) {
    return 'Please enter a valid contact mobile number.';
  }
  if (email.length > 160 || (email.length > 0 && !email.includes('@'))) {
    return 'Please enter a valid email address.';
  }
  if (!state || state === 'All States' || state.length < 2 || state.length > 60) {
    return 'Please select your state or union territory.';
  }
  if (!city || city === 'All Cities' || city.length < 2 || city.length > 60) {
    return 'Please select your city or district.';
  }
  if (locality.length < 2 || locality.length > 160) {
    return 'Please enter your preferred locality, area, or nearby campus.';
  }
  const minBudget = isShortStayDuration(input.stayDuration) ? 100 : 1000;
  const maxBudget = isShortStayDuration(input.stayDuration) ? 50000 : 250000;
  if (
    !Number.isFinite(input.budgetMaxINR) ||
    input.budgetMaxINR < minBudget ||
    input.budgetMaxINR > maxBudget
  ) {
    return isShortStayDuration(input.stayDuration)
      ? 'Short stay budget must be between ₹100 and ₹50,000 per night.'
      : 'Monthly budget must be between ₹1,000 and ₹2,50,000 per month.';
  }
  if (!Number.isFinite(input.occupantsCount) || input.occupantsCount < 1 || input.occupantsCount > 8) {
    return 'Occupants count must be between 1 and 8.';
  }
  if (moveIn.length < 4 || moveIn.length > 32) {
    return 'Please select a valid move-in date.';
  }
  if (input.facilities.length > 10) {
    return 'Please select at most 10 required facilities.';
  }
  if (notes.length > 600) {
    return 'Notes must be 600 characters or fewer.';
  }
  return null;
}

export function clampStayRequestPayloadText(value: string, maxLen: number): string {
  return value.trim().slice(0, maxLen);
}
