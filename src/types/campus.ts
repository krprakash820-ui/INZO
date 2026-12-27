import type { Timestamp } from 'firebase/firestore';

export type NavTab = 'hostels' | 'rentals' | 'partner' | 'owner' | 'bookings' | 'profile' | 'staff' | 'admin';
export type LoginRole = 'user' | 'owner' | 'staff' | 'admin';

export type RoomType = 'Single Studio' | 'Twin Sharing' | 'Triple Sharing';
export type GenderPolicy = 'Co-ed' | 'Boys Only' | 'Girls Only';
export type IndiaRegion = 'All India' | 'North' | 'South' | 'West' | 'East' | 'Central & NE';

export interface HostelRoomOption {
  type: RoomType;
  monthlyRent: number;
  nightlyRate?: number;
  availableBeds: number;
  sizeSqFt: number;
}

export interface StaticReview {
  id: string;
  authorName: string;
  authorCollege: string;
  rating: number;
  comment: string;
  dateLabel: string;
  verifiedStay: boolean;
}

export interface HostelListing {
  id: string;
  ownerId?: string;
  name: string;
  city: string;
  state: string;
  region: Exclude<IndiaRegion, 'All India'>;
  area: string;
  address: string;
  nearbyCampus: string;
  distanceToCampusKm: number;
  lat: number;
  lng: number;
  genderPolicy: GenderPolicy;
  rating: number;
  reviewCount: number;
  startingPrice: number;
  startingNightlyPrice?: number;
  securityDeposit: number;
  curfew: string;
  wardenName: string;
  description: string;
  facilities: string[];
  rooms: HostelRoomOption[];
  image: string;
  gallery: string[];
  videoUrl?: string;
  baseReviews: StaticReview[];
}

export interface UserPrivateProfile {
  uid: string;
  email: string;
  phone: string;
  universityEmail: string;
  studentIdCode: string;
  emergencyContact: string;
  createdAt?: Timestamp | number;
  updatedAt?: Timestamp | number;
}

export interface RoommateProfile {
  uid: string;
  displayName: string;
  college: string;
  courseYear: string;
  city: string;
  area: string;
  budgetMax: number;
  gender: 'Male' | 'Female' | 'Non-binary';
  preferredGender: 'Any' | 'Male' | 'Female';
  sleepSchedule: 'Early Bird' | 'Night Owl' | 'Flexible';
  foodPreference: 'Veg' | 'Non-Veg' | 'Eggetarian' | 'Flexible';
  cleanliness: 'Neat & Tidy' | 'Moderate' | 'Relaxed';
  studyHabit: 'Quiet Room' | 'Library' | 'Collaborative';
  moveInMonth: string;
  bio: string;
  verifiedStudent: boolean;
  photoUrl: string;
  lookingForRoommate: boolean;
  isCommunityDirectory?: boolean;
  createdAt?: Timestamp | number;
  updatedAt?: Timestamp | number;
}

export interface HostelBooking {
  id: string;
  userId: string;
  studentName: string;
  hostelId: string;
  hostelName: string;
  city: string;
  area: string;
  roomType: RoomType;
  monthlyRent: number;
  securityDeposit: number;
  durationMonths: number;
  stayType?: 'monthly' | 'short_stay';
  durationDays?: number;
  durationLabel?: string;
  nightlyRate?: number;
  stayTotalINR?: number;
  moveInDate: string;
  roommateNote: string;
  ownerId?: string;
  studentPhone?: string;
  studentEmail?: string;
  studentCollege?: string;
  hostelAddress?: string;
  wardenName?: string;
  status: 'Confirmed' | 'Cancelled';
  createdAt?: Timestamp | number;
  updatedAt?: Timestamp | number;
}

export interface HostelOwnerContact {
  hostelId: string;
  ownerId: string;
  ownerName: string;
  businessName: string;
  ownerPhone: string;
  ownerEmail: string;
  wardenName: string;
  wardenPhone: string;
  address: string;
  curfew: string;
  checkInInstructions: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface HostelReview {
  id: string;
  userId: string;
  authorName: string;
  authorCollege: string;
  hostelId: string;
  rating: number;
  comment: string;
  verifiedStay: boolean;
  createdAt?: Timestamp | number;
}

export interface ChatConversation {
  id: string;
  participantIds: [string, string];
  creatorId: string;
  peerId: string;
  creatorName: string;
  peerName: string;
  peerCollege: string;
  peerCity: string;
  peerVerified: boolean;
  lastMessage: string;
  lastSenderId: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  senderId: string;
  senderName: string;
  text: string;
  createdAt?: Timestamp;
}

export type OwnerPlanTier = 'Starter' | 'Growth' | 'Campus Chain';
export type BillingCycle = 'Monthly' | 'Annual';
export type PaymentGatewayMode = 'razorpay' | 'stripe' | 'sandbox';
export type PaymentMethodType = 'UPI' | 'Card' | 'NetBanking';

export interface PaymentVerificationResult {
  verified: boolean;
  paymentId: string;
  orderId: string;
  receiptNo: string;
  amountINR: number;
  planTier: OwnerPlanTier;
  billingCycle: BillingCycle;
  paymentGateway: PaymentGatewayMode;
  paymentMethod: PaymentMethodType;
  paymentDetailLabel: string;
  paymentStatus: 'Paid';
  paidAtIso: string;
}

export interface PendingRazorpayMePayment {
  paymentId: string;
  paymentGateway: 'razorpay';
  paymentMethod: PaymentMethodType;
  paymentStatus: 'Pending';
  amountINR: number;
  planTier: OwnerPlanTier;
  billingCycle: BillingCycle;
  renewalDate: string;
}

export interface SubscriptionPaymentRecord {
  id: string;
  subscriptionId: string;
  ownerId: string;
  ownerName: string;
  businessName: string;
  email: string;
  planTier: OwnerPlanTier;
  billingCycle: BillingCycle;
  amountINR: number;
  purpose: 'new_subscription' | 'plan_switch';
  paymentGateway: PaymentGatewayMode;
  paymentMethod: PaymentMethodType;
  paymentDetailLabel: string;
  orderId: string;
  paymentId: string;
  receiptNo: string;
  status: 'Paid';
  paidAtIso: string;
  createdAt?: Timestamp | number;
}

export interface OwnerSubscription {
  id: string;
  ownerId: string;
  ownerName: string;
  businessName: string;
  email: string;
  phone: string;
  gstOrRegNo: string;
  planTier: OwnerPlanTier;
  billingCycle: BillingCycle;
  amountINR: number;
  status: 'Active' | 'Pending Verification' | 'Rejected' | 'Cancelled';
  renewalDate: string;
  paymentId?: string;
  orderId?: string;
  paymentGateway?: PaymentGatewayMode;
  paymentMethod?: PaymentMethodType;
  paymentStatus?: 'Paid' | 'Pending' | 'Failed';
  receiptNo?: string;
  lastPaidAt?: string;
  createdAt?: Timestamp | number;
  updatedAt?: Timestamp | number;
}

export interface OwnerHostelRecord {
  id: string;
  ownerId: string;
  name: string;
  city: string;
  state: string;
  region: Exclude<IndiaRegion, 'All India'>;
  area: string;
  address: string;
  nearbyCampus: string;
  distanceToCampusKm: number;
  genderPolicy: GenderPolicy;
  triplePrice: number;
  twinPrice: number;
  singlePrice: number;
  shortStayTriplePrice?: number;
  shortStayTwinPrice?: number;
  shortStaySinglePrice?: number;
  securityDeposit: number;
  availableBeds: number;
  curfew: string;
  wardenName: string;
  description: string;
  facilities: string[];
  photoUrls?: string[];
  videoUrl?: string;
  planTier: OwnerPlanTier;
  active: boolean;
  createdAt?: Timestamp | number;
  updatedAt?: Timestamp | number;
}

export interface AdminRoleRecord {
  uid: string;
  email: string;
  label: string;
  grantedBy: string;
  createdAt?: Timestamp;
}

export interface AppSettings {
  maintenanceBanner: string;
  allowNewBookings: boolean;
  allowOwnerRegistrations: boolean;
  allowReviews: boolean;
  starterMonthlyINR: number;
  growthMonthlyINR: number;
  chainMonthlyINR: number;
  supportContact: string;
  loginDateControlEnabled: boolean;
  loginAccessStartDate: string;
  loginAccessEndDate: string;
  loginClosedMessage: string;
  annualDiscountPercent?: number;
  offersBannerText?: string;
  plansConfigJson?: string;
  promoCodesJson?: string;
  updatedBy?: string;
  updatedAt?: Timestamp;
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  maintenanceBanner: '',
  allowNewBookings: true,
  allowOwnerRegistrations: true,
  allowReviews: true,
  starterMonthlyINR: 999,
  growthMonthlyINR: 2499,
  chainMonthlyINR: 5999,
  supportContact: 'support@inzo.in',
  loginDateControlEnabled: false,
  loginAccessStartDate: '',
  loginAccessEndDate: '',
  loginClosedMessage:
    'App login is currently outside the scheduled access dates. Please return during the open window or contact support.',
  annualDiscountPercent: 20,
  offersBannerText: '',
  plansConfigJson: '',
  promoCodesJson: '[]',
};

export interface LoginLogRecord {
  id: string;
  userId: string;
  email: string;
  displayName: string;
  phone: string;
  loginMethod: 'Google' | 'Google + OTP' | 'WhatsApp OTP';
  loginDate: string; // YYYY-MM-DD
  loginTime: string; // e.g., 14:35
  status: 'Allowed' | 'Blocked';
  createdAt?: Timestamp | number;
}

export interface UploadedMediaItem {
  filename: string;
  url: string;
  kind: 'photo' | 'video';
  mimeType: string;
  sizeBytes: number;
  uploadedAt: string;
}

export type StaffRole =
  | 'City Manager'
  | 'Verification Officer'
  | 'Hostel Inspector'
  | 'Support Lead'
  | 'Operations Staff';

export type StaffStatus = 'Active' | 'On Leave' | 'Inactive';
export type StaffAuthorizationStatus = 'Pending Approval' | 'Authorized' | 'Suspended';

export type StaffPermission =
  | 'Hostels'
  | 'Home & Room Rent'
  | 'Bookings'
  | 'Students'
  | 'Subscriptions'
  | 'Reviews'
  | 'Media';

export interface AdminStaffMember {
  id: string;
  name: string;
  email: string;
  emailLower?: string;
  phone: string;
  role: StaffRole;
  city: string;
  region: IndiaRegion;
  status: StaffStatus;
  authorizationStatus?: StaffAuthorizationStatus;
  authUid?: string;
  authorizedBy?: string;
  authorizedAtIso?: string;
  permissions: string[];
  createdBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type TaskCategory =
  | 'Hostel Verification'
  | 'Booking Support'
  | 'Owner Onboarding'
  | 'Student KYC'
  | 'Media Audit'
  | 'Maintenance'
  | 'General';

export type TaskPriority = 'Low' | 'Medium' | 'High' | 'Urgent';
export type TaskStatus = 'Pending' | 'In Progress' | 'Review' | 'Completed';
export type TaskAdminReviewStatus = 'Pending Review' | 'Approved' | 'Changes Requested';

export interface AdminTask {
  id: string;
  title: string;
  description: string;
  category: TaskCategory;
  priority: TaskPriority;
  status: TaskStatus;
  city: string;
  assignedStaffId: string;
  assignedStaffName: string;
  assignedStaffEmailLower?: string;
  staffWorkNote?: string;
  adminReviewStatus?: TaskAdminReviewStatus;
  adminReviewNote?: string;
  reviewedByEmail?: string;
  reviewedAtIso?: string;
  dueDate: string;
  createdBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface OwnerEmailDispatchResult {
  sent: boolean;
  configured: boolean;
  ownerEmail: string;
  providerLabel?: string;
  mailtoUrl?: string;
  message?: string;
  error?: string;
  customerEmail?: string;
  customerEmailSent?: boolean;
  customerMailtoUrl?: string;
  customerMessage?: string;
}

export type BookingNotificationRecipientRole = 'customer' | 'hostel_owner' | 'room_owner';
export type BookingNotificationKind = 'hostel' | 'rental';
export type BookingNotificationEventType = 'booking_confirmed' | 'booking_cancelled';

export interface BookingNotification {
  id: string;
  recipientId: string;
  recipientRole: BookingNotificationRecipientRole;
  actorUserId: string;
  bookingId: string;
  bookingKind: BookingNotificationKind;
  eventType: BookingNotificationEventType;
  title: string;
  message: string;
  propertyId: string;
  propertyName: string;
  city: string;
  counterpartyName: string;
  counterpartyPhone: string;
  counterpartyEmail: string;
  moveInDate: string;
  amountINR: number;
  read: boolean;
  createdAt?: Timestamp | number;
  updatedAt?: Timestamp | number;
}

export type RentalCategory =
  | 'Private Room'
  | '1 BHK Home'
  | '2 BHK Flat'
  | 'Studio Apartment'
  | 'Shared Apartment Room';

export type FurnishingStatus = 'Fully Furnished' | 'Semi-Furnished' | 'Unfurnished';

export type RentalTenantPreference =
  | 'Students & Working'
  | 'Families & Students'
  | 'Bachelors Only'
  | 'Girls Only'
  | 'Boys Only';

export interface RentalListing {
  id: string;
  ownerId: string;
  title: string;
  category: RentalCategory;
  city: string;
  state: string;
  region: Exclude<IndiaRegion, 'All India'>;
  area: string;
  address: string;
  nearbyLandmark: string;
  lat: number;
  lng: number;
  furnishing: FurnishingStatus;
  tenantPreference: RentalTenantPreference;
  bedrooms: number;
  bathrooms: number;
  areaSqFt: number;
  monthlyRent: number;
  securityDeposit: number;
  maintenanceMonthly: number;
  minLeaseMonths: number;
  availableFrom: string;
  amenities: string[];
  description: string;
  ownerName: string;
  ownerPhone: string;
  ownerEmail: string;
  rating: number;
  reviewCount: number;
  image: string;
  gallery: string[];
}

export interface RentalBooking {
  id: string;
  userId: string;
  tenantName: string;
  tenantEmail: string;
  tenantPhone: string;
  rentalId: string;
  rentalTitle: string;
  category: RentalCategory;
  city: string;
  area: string;
  address: string;
  monthlyRent: number;
  securityDeposit: number;
  maintenanceMonthly: number;
  leaseMonths: number;
  moveInDate: string;
  occupantsCount: number;
  notes: string;
  ownerId: string;
  ownerName: string;
  ownerPhone: string;
  ownerEmail: string;
  status: 'Confirmed' | 'Cancelled';
  createdAt?: Timestamp | number;
  updatedAt?: Timestamp | number;
}

export interface OwnerRentalRecord {
  id: string;
  ownerId: string;
  ownerDisplayName: string;
  title: string;
  category: RentalCategory;
  city: string;
  state: string;
  region: Exclude<IndiaRegion, 'All India'>;
  area: string;
  address: string;
  nearbyLandmark: string;
  furnishing: FurnishingStatus;
  tenantPreference: RentalTenantPreference;
  bedrooms: number;
  bathrooms: number;
  areaSqFt: number;
  monthlyRent: number;
  securityDeposit: number;
  maintenanceMonthly: number;
  minLeaseMonths: number;
  availableFrom: string;
  amenities: string[];
  description: string;
  photoUrls?: string[];
  planTier: OwnerPlanTier;
  active: boolean;
  createdAt?: Timestamp | number;
  updatedAt?: Timestamp | number;
}

export interface OwnerRentalContact {
  rentalId: string;
  ownerId: string;
  ownerName: string;
  ownerPhone: string;
  ownerEmail: string;
  address: string;
  checkInInstructions: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface AppAuthUser {
  uid: string;
  email: string | null;
  displayName: string | null;
  phoneNumber?: string | null;
  photoURL?: string | null;
  emailVerified: boolean;
  authProvider?: 'google';
  role?: LoginRole;
  getIdToken: () => Promise<string>;
}

export type GrievanceCategory =
  | 'Fake or Misleading Listing'
  | 'Safety or Harassment Concern'
  | 'Booking or Refund Dispute'
  | 'DPDP Data / Erasure Request'
  | 'Illegal or Prohibited Content'
  | 'Technical or Security Issue';

export type GrievanceStatus =
  | 'Submitted'
  | 'Acknowledged'
  | 'In Review'
  | 'Resolved'
  | 'Dismissed';

export interface GrievanceTicket {
  id: string;
  ticketRef: string;
  reporterUid: string;
  reporterRole: LoginRole;
  reporterEmail: string;
  reporterPhone: string;
  category: GrievanceCategory;
  subject: string;
  description: string;
  targetListingId?: string;
  status: GrievanceStatus;
  adminNote: string;
  resolvedAtIso?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type StayRequestPropertyType =
  | 'Any Hostel or Room'
  | 'Hostel'
  | 'Private Room'
  | 'Shared Room'
  | '1 BHK Home'
  | '2 BHK Flat'
  | 'Studio Apartment';

export type StayRequestDuration =
  | 'Short Stay (1-29 days)'
  | 'Monthly (1-5 months)'
  | 'Long Term (6+ months)';

export type StayRequestGenderPreference = 'Any' | 'Boys Only' | 'Girls Only' | 'Co-ed';

export type StayRequestRoomPreference =
  | 'Any'
  | 'Single Room'
  | 'Twin Sharing'
  | 'Triple Sharing'
  | 'Full Home / Flat';

export type StayRequestStatus =
  | 'New'
  | 'Reviewing'
  | 'Contacted'
  | 'Matched'
  | 'Closed'
  | 'Cancelled';

export interface StayRequest {
  id: string;
  requestRef: string;
  userId: string;
  requesterName: string;
  requesterPhone: string;
  requesterEmail: string;
  propertyType: StayRequestPropertyType;
  stayDuration: StayRequestDuration;
  state: string;
  city: string;
  locality: string;
  locationLat?: number;
  locationLng?: number;
  locationAccuracyM?: number;
  genderPreference: StayRequestGenderPreference;
  roomPreference: StayRequestRoomPreference;
  budgetMaxINR: number;
  occupantsCount: number;
  moveInDate: string;
  facilities: string[];
  notes: string;
  status: StayRequestStatus;
  assignedStaffId: string;
  assignedStaffName: string;
  assignedStaffEmailLower?: string;
  staffNote: string;
  claimedPartnerId?: string;
  claimedPartnerName?: string;
  partnerNote?: string;
  createdAt?: Timestamp | number;
  updatedAt?: Timestamp | number;
}

export interface ActivePartnerAccess {
  subscriptionId: string;
  planTier: OwnerPlanTier;
  partnerName: string;
  partnerEmailLower: string;
  active: boolean;
  renewalDate: string;
  updatedAt?: Timestamp | number;
}

export type PartnerEarningStatus = 'Pending Review' | 'Approved' | 'Paid' | 'Rejected';

export interface PartnerEarningRecord {
  id: string;
  partnerId: string;
  partnerName: string;
  partnerEmail: string;
  subscriptionId: string;
  planTier: OwnerPlanTier;
  requestId: string;
  requestRef: string;
  city: string;
  propertyType: StayRequestPropertyType;
  stayDuration: StayRequestDuration;
  bookingValueINR: number;
  commissionPercent: number;
  earningAmountINR: number;
  status: PartnerEarningStatus;
  partnerNote: string;
  adminNote: string;
  payoutRef: string;
  createdAt?: Timestamp | number;
  updatedAt?: Timestamp | number;
}

export type PartnerApplicationStatus =
  | 'Pending Verification'
  | 'Approved'
  | 'Rejected';

export type PartnerAccountType =
  | 'Hostel / PG Owner'
  | 'Room / Home Landlord'
  | 'Property Manager'
  | 'Verified Agent / Broker';

export interface PartnerApplication {
  uid: string;
  fullName: string;
  fatherOrGuardianName?: string;
  dob?: string; // YYYY-MM-DD (18+ required)
  partnerType?: PartnerAccountType;
  businessName: string;
  phone: string;
  emergencyContactName?: string;
  emergencyContactPhone?: string;
  email: string;
  state: string;
  city: string;
  pinCode?: string;
  address: string;
  gstOrRegNo: string;
  aadhaarLast4: string;
  panLast4?: string;
  aadhaarFrontUrl: string;
  aadhaarBackUrl: string;
  selfieUrl?: string;
  safetyDeclarationAccepted?: boolean;
  planTier: OwnerPlanTier;
  billingCycle: BillingCycle;
  amountINR: number;
  subscriptionId: string;
  verificationStatus: PartnerApplicationStatus;
  reviewNote: string;
  reviewedByEmail: string;
  reviewedAtIso: string;
  submittedAtIso: string;
  createdAt?: Timestamp | number;
  updatedAt?: Timestamp | number;
}
