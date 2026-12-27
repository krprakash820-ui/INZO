import { useEffect, useState } from 'react';
import { Calendar, CheckCircle2, Clock, Download, Lock, ShieldCheck, Trash2 } from 'lucide-react';
import { containsPotentialAadhaarNumber } from '../lib/indiaCompliance';
import {
  findIndianLocationMeta,
  getDistrictsForState,
} from '../data/indiaDistricts';
import {
  IndiaDistrictForStateSelect,
  IndiaStateSelect,
} from './IndiaCitySelect';
import { evaluateLoginDateAccess, formatDateFriendly } from '../lib/loginDates';
import type {
  AppAuthUser,
  AppSettings,
  LoginLogRecord,
  LoginRole,
  RoommateProfile,
  UserPrivateProfile,
} from '../types/campus';

interface ProfileViewProps {
  user: AppAuthUser | null;
  activeRole?: LoginRole | null;
  myProfile: RoommateProfile | null;
  privateProfile: UserPrivateProfile | null;
  myLoginLogs: LoginLogRecord[];
  appSettings: AppSettings;
  onSignIn: () => void;
  onSwitchToUserLogin?: () => void;
  onSaveProfile: (
    publicData: Omit<RoommateProfile, 'uid' | 'createdAt' | 'updatedAt'>,
    privateData: Omit<UserPrivateProfile, 'uid' | 'createdAt' | 'updatedAt'>
  ) => Promise<void>;
  onExportMyData?: () => void;
  onRequestAccountDeletion?: () => void;
}

export function ProfileView({
  user,
  activeRole = 'user',
  myProfile,
  privateProfile,
  myLoginLogs,
  appSettings,
  onSignIn,
  onSwitchToUserLogin,
  onSaveProfile,
  onExportMyData,
  onRequestAccountDeletion,
}: ProfileViewProps) {
  const [displayName, setDisplayName] = useState('');
  const [college, setCollege] = useState('');
  const [courseYear, setCourseYear] = useState('');
  const [selectedState, setSelectedState] = useState<string>('Karnataka');
  const [city, setCity] = useState<string>('Bengaluru');
  const [area, setArea] = useState('');
  const [budgetMax, setBudgetMax] = useState<number>(12500);
  const [gender, setGender] = useState<RoommateProfile['gender']>('Male');
  const [preferredGender, setPreferredGender] =
    useState<RoommateProfile['preferredGender']>('Any');
  const [sleepSchedule, setSleepSchedule] =
    useState<RoommateProfile['sleepSchedule']>('Flexible');
  const [foodPreference, setFoodPreference] =
    useState<RoommateProfile['foodPreference']>('Flexible');
  const [cleanliness, setCleanliness] =
    useState<RoommateProfile['cleanliness']>('Neat & Tidy');
  const [studyHabit, setStudyHabit] =
    useState<RoommateProfile['studyHabit']>('Quiet Room');
  const [moveInMonth, setMoveInMonth] = useState('Jan 2027');
  const [bio, setBio] = useState('');
  const [lookingForRoommate, setLookingForRoommate] = useState(true);

  // Private PII fields (strictly stored in /users/{uid})
  const [phone, setPhone] = useState('');
  const [universityEmail, setUniversityEmail] = useState('');
  const [studentIdCode, setStudentIdCode] = useState('');
  const [emergencyContact, setEmergencyContact] = useState('');

  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (myProfile) {
      setDisplayName(myProfile.displayName);
      setCollege(myProfile.college);
      setCourseYear(myProfile.courseYear);
      setCity(myProfile.city);
      const matchedState = findIndianLocationMeta(myProfile.city)?.state;
      if (matchedState) {
        setSelectedState(matchedState);
      }
      setArea(myProfile.area);
      setBudgetMax(myProfile.budgetMax);
      setGender(myProfile.gender);
      setPreferredGender(myProfile.preferredGender);
      setSleepSchedule(myProfile.sleepSchedule);
      setFoodPreference(myProfile.foodPreference);
      setCleanliness(myProfile.cleanliness);
      setStudyHabit(myProfile.studyHabit);
      setMoveInMonth(myProfile.moveInMonth);
      setBio(myProfile.bio);
      setLookingForRoommate(myProfile.lookingForRoommate);
    } else if (user) {
      setDisplayName(user.displayName || '');
    }
  }, [myProfile, user]);

  useEffect(() => {
    if (privateProfile) {
      setPhone(privateProfile.phone);
      setUniversityEmail(privateProfile.universityEmail);
      setStudentIdCode(privateProfile.studentIdCode);
      setEmergencyContact(privateProfile.emergencyContact);
    }
  }, [privateProfile]);

  if (!user || !activeRole) {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl p-12 text-center max-w-2xl mx-auto my-8">
        <ShieldCheck className="w-8 h-8 text-emerald-700 mx-auto mb-3" />
        <h1 className="font-display text-2xl font-bold text-slate-900">
          User Login Required for Profile
        </h1>
        <p className="mt-2 text-sm text-slate-600 max-w-md mx-auto leading-relaxed">
          Sign in via <strong className="text-slate-900">User Login</strong> (Gmail) to set up
          your student/tenant profile, keep your phone and emergency contact private, and book
          stays.
        </p>
        <button
          type="button"
          onClick={onSignIn}
          className="mt-6 px-5 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-xl transition-colors"
        >
          User Login with Google
        </button>
      </div>
    );
  }

  if (activeRole !== 'user') {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl p-12 text-center max-w-2xl mx-auto my-8 space-y-4">
        <Lock className="w-8 h-8 text-amber-700 mx-auto" />
        <h1 className="font-display text-2xl font-bold text-slate-900">
          Separate User Login Required
        </h1>
        <p className="text-sm text-slate-600 max-w-md mx-auto">
          You are currently signed in with{' '}
          <strong className="text-slate-900">
            {activeRole === 'owner' ? 'Owner Login' : 'Admin Login'}
          </strong>{' '}
          ({user.email}). Student profiles use a separate{' '}
          <strong className="text-slate-900">User Login</strong> and are kept separate.
        </p>
        {onSwitchToUserLogin && (
          <button
            type="button"
            onClick={onSwitchToUserLogin}
            className="px-5 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-xl transition-colors"
          >
            Sign Out &amp; Open User Login
          </button>
        )}
      </div>
    );
  }

  const isAcademicVerified =
    Boolean(user.emailVerified) &&
    (universityEmail.trim().includes('@') || studentIdCode.trim().length >= 4);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (displayName.trim().length < 2) {
      setErrorMsg('Please enter your display name.');
      return;
    }
    if (
      containsPotentialAadhaarNumber(studentIdCode) ||
      containsPotentialAadhaarNumber(emergencyContact) ||
      containsPotentialAadhaarNumber(bio)
    ) {
      setErrorMsg(
        'For your safety under the Aadhaar Act & DPDP Act 2023, do not enter a 12-digit Aadhaar number in your profile.'
      );
      return;
    }

    setSaving(true);
    setErrorMsg('');
    setSavedNotice(false);

    try {
      await onSaveProfile(
        {
          displayName: displayName.trim(),
          college: college.trim(),
          courseYear: courseYear.trim(),
          city,
          area: area.trim(),
          budgetMax: Math.min(100000, Math.max(2000, Number(budgetMax) || 12000)),
          gender,
          preferredGender,
          sleepSchedule,
          foodPreference,
          cleanliness,
          studyHabit,
          moveInMonth: moveInMonth.trim() || 'Jan 2027',
          bio: bio.trim(),
          verifiedStudent: isAcademicVerified,
          photoUrl: user.photoURL || '',
          lookingForRoommate,
        },
        {
          email: user.email || '',
          phone: phone.trim(),
          universityEmail: universityEmail.trim(),
          studentIdCode: studentIdCode.trim(),
          emergencyContact: emergencyContact.trim(),
        }
      );
      setSavedNotice(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save profile.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="max-w-4xl mx-auto space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900">
            Student Profile &amp; Verification
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Signed in as{' '}
            <span className="font-medium text-slate-900">
              {user.email || user.displayName || user.uid}
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex items-center gap-2 text-sm font-medium text-emerald-700">
            <ShieldCheck className="w-5 h-5" />
            {isAcademicVerified ? 'Verified Student Status Active' : 'Google Account Authenticated'}
          </div>
        </div>
      </div>

      {/* Date-Based Login Schedule & Recent Login History */}
      {(() => {
        const schedule = evaluateLoginDateAccess(appSettings);
        const recentLogs = Array.from(
          new Map(myLoginLogs.map((log) => [log.id, log])).values()
        ).slice(0, 4);
        if (!appSettings.loginDateControlEnabled && recentLogs.length === 0) return null;
        return (
          <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center gap-2 text-sm font-semibold text-slate-900">
                <Calendar className="w-4 h-4 text-blue-700" />
                <span>Login Schedule &amp; Recent Login Dates</span>
              </div>
              <span className="text-xs font-mono text-slate-600">
                Window: {schedule.windowLabel}
              </span>
            </div>
            {recentLogs.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                {recentLogs.map((log) => (
                  <div
                    key={log.id}
                    className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200/80 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="font-mono font-semibold text-slate-800">
                        {formatDateFriendly(log.loginDate)} · {log.loginTime}
                      </span>
                    </div>
                    <span className="font-medium text-emerald-700 shrink-0">{log.loginMethod}</span>
                  </div>
                ))}
              </div>
            )}
          </section>
        );
      })()}

      {/* Section 1: Public Roommate Matching Profile */}
      <section className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-900">
              Public Roommate Card
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Visible to verified students in Roommate Finder. Never shows your phone or email.
            </p>
          </div>
          <label className="inline-flex items-center gap-2.5 text-sm font-medium text-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={lookingForRoommate}
              onChange={(e) => setLookingForRoommate(e.target.checked)}
              className="w-4 h-4 rounded border-slate-300 text-blue-700 focus:ring-blue-700"
            />
            Visible in Roommate Finder
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          <div>
            <label htmlFor="prof-name" className="block text-xs font-semibold text-slate-700 mb-1.5">
              Full Name *
            </label>
            <input
              id="prof-name"
              type="text"
              required
              minLength={2}
              maxLength={80}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
            />
          </div>

          <div>
            <label htmlFor="prof-college" className="block text-xs font-semibold text-slate-700 mb-1.5">
              College / University (Optional)
            </label>
            <input
              id="prof-college"
              type="text"
              maxLength={120}
              placeholder="Optional — e.g., Christ University, IIT Madras"
              value={college}
              onChange={(e) => setCollege(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
            />
          </div>

          <div>
            <label htmlFor="prof-course" className="block text-xs font-semibold text-slate-700 mb-1.5">
              Course &amp; Year (Optional)
            </label>
            <input
              id="prof-course"
              type="text"
              maxLength={80}
              placeholder="Optional — e.g., BTech CSE · Year 2"
              value={courseYear}
              onChange={(e) => setCourseYear(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label htmlFor="prof-state" className="block text-xs font-semibold text-slate-700 mb-1.5">
                1. Preferred State / UT
              </label>
              <IndiaStateSelect
                id="prof-state"
                ariaLabel="Preferred Indian State or Union Territory"
                value={selectedState}
                includeAllOption={false}
                onChange={(nextState) => {
                  setSelectedState(nextState);
                  const districts = getDistrictsForState(nextState);
                  if (!districts.some((d) => d.toLowerCase() === city.toLowerCase())) {
                    setCity('');
                  }
                }}
                className="w-full px-3 py-2.5 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
            </div>
            <div>
              <label htmlFor="prof-city" className="block text-xs font-semibold text-slate-700 mb-1.5">
                2. District / City
              </label>
              <IndiaDistrictForStateSelect
                id="prof-city"
                ariaLabel="Preferred District or City"
                selectedState={selectedState}
                value={city}
                includeAllOption={false}
                required
                onChange={setCity}
                className="w-full px-3 py-2.5 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
            </div>
            <div>
              <label htmlFor="prof-area" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Neighborhood
              </label>
              <input
                id="prof-area"
                type="text"
                maxLength={80}
                placeholder="e.g., Koramangala"
                value={area}
                onChange={(e) => setArea(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="prof-budget" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Max Monthly Budget (₹)
              </label>
              <input
                id="prof-budget"
                type="number"
                min={2000}
                max={100000}
                step={500}
                value={budgetMax}
                onChange={(e) => setBudgetMax(Number(e.target.value))}
                className="w-full px-3 py-2.5 text-sm font-mono tabular-nums text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
            </div>
            <div>
              <label htmlFor="prof-movein" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Target Move-in
              </label>
              <input
                id="prof-movein"
                type="text"
                maxLength={40}
                value={moveInMonth}
                onChange={(e) => setMoveInMonth(e.target.value)}
                placeholder="Jan 2027"
                className="w-full px-3 py-2.5 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="prof-gender" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Your Gender
              </label>
              <select
                id="prof-gender"
                value={gender}
                onChange={(e) => setGender(e.target.value as RoommateProfile['gender'])}
                className="w-full px-3 py-2.5 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
              >
                <option value="Male">Male</option>
                <option value="Female">Female</option>
                <option value="Non-binary">Non-binary</option>
              </select>
            </div>
            <div>
              <label htmlFor="prof-pref-gender" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Roommate Preference
              </label>
              <select
                id="prof-pref-gender"
                value={preferredGender}
                onChange={(e) =>
                  setPreferredGender(e.target.value as RoommateProfile['preferredGender'])
                }
                className="w-full px-3 py-2.5 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
              >
                <option value="Any">Any</option>
                <option value="Female">Female</option>
                <option value="Male">Male</option>
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="prof-sleep" className="block text-xs font-semibold text-slate-700 mb-1.5">
              Sleep Schedule
            </label>
            <select
              id="prof-sleep"
              value={sleepSchedule}
              onChange={(e) =>
                setSleepSchedule(e.target.value as RoommateProfile['sleepSchedule'])
              }
              className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
            >
              <option value="Early Bird">Early Bird</option>
              <option value="Night Owl">Night Owl</option>
              <option value="Flexible">Flexible</option>
            </select>
          </div>

          <div>
            <label htmlFor="prof-food" className="block text-xs font-semibold text-slate-700 mb-1.5">
              Food Preference
            </label>
            <select
              id="prof-food"
              value={foodPreference}
              onChange={(e) =>
                setFoodPreference(e.target.value as RoommateProfile['foodPreference'])
              }
              className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
            >
              <option value="Veg">Veg</option>
              <option value="Eggetarian">Eggetarian</option>
              <option value="Non-Veg">Non-Veg</option>
              <option value="Flexible">Flexible</option>
            </select>
          </div>

          <div>
            <label htmlFor="prof-clean" className="block text-xs font-semibold text-slate-700 mb-1.5">
              Room Cleanliness
            </label>
            <select
              id="prof-clean"
              value={cleanliness}
              onChange={(e) =>
                setCleanliness(e.target.value as RoommateProfile['cleanliness'])
              }
              className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
            >
              <option value="Neat & Tidy">Neat &amp; Tidy</option>
              <option value="Moderate">Moderate</option>
              <option value="Relaxed">Relaxed</option>
            </select>
          </div>

          <div>
            <label htmlFor="prof-study" className="block text-xs font-semibold text-slate-700 mb-1.5">
              Study Style
            </label>
            <select
              id="prof-study"
              value={studyHabit}
              onChange={(e) => setStudyHabit(e.target.value as RoommateProfile['studyHabit'])}
              className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
            >
              <option value="Quiet Room">Quiet Room</option>
              <option value="Library">Library</option>
              <option value="Collaborative">Collaborative</option>
            </select>
          </div>

          <div className="sm:col-span-2">
            <label htmlFor="prof-bio" className="block text-xs font-semibold text-slate-700 mb-1.5">
              Short Roommate Introduction (max 400 chars)
            </label>
            <textarea
              id="prof-bio"
              rows={3}
              maxLength={400}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              placeholder="Tell potential roommates about your routine, preferred hostels, and what makes you great to live with."
              className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
            />
          </div>
        </div>
      </section>

      {/* Section 2: Private Verification & Contact (Strictly Owner-Only PII) */}
      <section className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-6">
        <div className="pb-4 border-b border-slate-100">
          <div className="flex items-center gap-2 text-slate-900">
            <Lock className="w-4 h-4 text-emerald-700" />
            <h2 className="font-display text-lg font-semibold">
              Private Student Verification &amp; Safety Info
            </h2>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Stored strictly in your private account record. Never visible to other users or public
            listings.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          <div>
            <label htmlFor="priv-uni-email" className="block text-xs font-semibold text-slate-700 mb-1.5">
              University Email (Optional)
            </label>
            <input
              id="priv-uni-email"
              type="email"
              maxLength={160}
              placeholder="Optional — name@university.ac.in"
              value={universityEmail}
              onChange={(e) => setUniversityEmail(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
            />
          </div>

          <div>
            <label htmlFor="priv-id" className="block text-xs font-semibold text-slate-700 mb-1.5">
              College Roll / Student ID (Optional)
            </label>
            <input
              id="priv-id"
              type="text"
              maxLength={64}
              placeholder="Optional — e.g., 2025CSE104"
              value={studentIdCode}
              onChange={(e) => setStudentIdCode(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm font-mono text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
            />
          </div>

          <div>
            <label htmlFor="priv-phone" className="block text-xs font-semibold text-slate-700 mb-1.5">
              Personal Phone (Private)
            </label>
            <input
              id="priv-phone"
              type="tel"
              maxLength={24}
              placeholder="+91 98765 43210"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm font-mono text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
            />
          </div>

          <div>
            <label htmlFor="priv-emergency" className="block text-xs font-semibold text-slate-700 mb-1.5">
              Parent / Guardian Emergency Contact
            </label>
            <input
              id="priv-emergency"
              type="text"
              maxLength={120}
              placeholder="Name & phone number"
              value={emergencyContact}
              onChange={(e) => setEmergencyContact(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
            />
          </div>
        </div>
      </section>

      {/* DPDP Act 2023 Data Principal Rights */}
      <section className="bg-slate-50 border border-slate-200 rounded-2xl p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="font-display text-sm font-bold text-slate-900">
            Your Privacy &amp; Data Rights (DPDP Act, 2023)
          </h2>
          <p className="text-xs text-slate-600 max-w-xl">
            Download a portable JSON copy of your profile, bookings, and login history anytime, or
            submit a formal consent withdrawal / account erasure request to our Grievance Officer.
            Never store raw 12-digit Aadhaar numbers here.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {onExportMyData && (
            <button
              type="button"
              onClick={onExportMyData}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Download My Data
            </button>
          )}
          {onRequestAccountDeletion && (
            <button
              type="button"
              onClick={onRequestAccountDeletion}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-red-700 bg-white border border-red-200 hover:bg-red-50 rounded-lg transition-colors whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Request Erasure
            </button>
          )}
        </div>
      </section>

      {errorMsg && <p className="text-sm text-red-700">{errorMsg}</p>}
      {savedNotice && (
        <div className="flex items-center gap-2 text-sm font-medium text-emerald-700">
          <CheckCircle2 className="w-4 h-4" />
          Your verified student profile and private details have been saved.
        </div>
      )}

      <div className="flex justify-end">
        <button
          type="submit"
          disabled={saving}
          className="px-6 py-3 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-xl transition-colors"
        >
          {saving ? 'Saving Profile...' : 'Save Verified Profile'}
        </button>
      </div>
    </form>
  );
}
