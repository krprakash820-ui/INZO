import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  MapPin,
  Minus,
  Plus,
  ShieldCheck,
  Star,
  X,
} from 'lucide-react';
import { ALL_FACILITIES, formatINR } from '../data/hostels';
import type { HostelListing, HostelReview, RoomType } from '../types/campus';
import { SafeImage } from './SafeImage';

interface HostelCompareModalProps {
  allHostels: HostelListing[];
  compareIds: string[];
  reviews: HostelReview[];
  onRemoveHostel: (hostelId: string) => void;
  onAddHostel: (hostelId: string) => void;
  onClearAll: () => void;
  onSelectHostelForBooking: (hostel: HostelListing) => void;
  onClose: () => void;
}

const ROOM_TYPES: RoomType[] = ['Triple Sharing', 'Twin Sharing', 'Single Studio'];

export function HostelCompareModal({
  allHostels,
  compareIds,
  reviews,
  onRemoveHostel,
  onAddHostel,
  onClearAll,
  onSelectHostelForBooking,
  onClose,
}: HostelCompareModalProps) {
  const [differencesOnly, setDifferencesOnly] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const comparedHostels = useMemo(() => {
    return compareIds
      .map((id) => allHostels.find((h) => h.id === id))
      .filter((h): h is HostelListing => Boolean(h))
      .map((hostel) => {
        const firestoreReviews = reviews.filter((r) => r.hostelId === hostel.id);
        const totalCount = hostel.reviewCount + firestoreReviews.length;
        const weightedRating =
          firestoreReviews.length > 0
            ? (hostel.rating * hostel.reviewCount +
                firestoreReviews.reduce((acc, r) => acc + r.rating, 0)) /
              totalCount
            : hostel.rating;
        const totalBeds = hostel.rooms.reduce((sum, r) => sum + r.availableBeds, 0);

        return {
          hostel,
          liveRating: Math.round(weightedRating * 10) / 10,
          liveReviewCount: totalCount,
          totalBeds,
        };
      });
  }, [allHostels, compareIds, reviews]);

  const remainingHostels = useMemo(() => {
    return allHostels.filter((h) => !compareIds.includes(h.id));
  }, [allHostels, compareIds]);

  const lowestStartingPrice = useMemo(() => {
    if (comparedHostels.length < 2) return null;
    return Math.min(...comparedHostels.map((item) => item.hostel.startingPrice));
  }, [comparedHostels]);

  const highestRating = useMemo(() => {
    if (comparedHostels.length < 2) return null;
    return Math.max(...comparedHostels.map((item) => item.liveRating));
  }, [comparedHostels]);

  const shortestDistance = useMemo(() => {
    if (comparedHostels.length < 2) return null;
    return Math.min(...comparedHostels.map((item) => item.hostel.distanceToCampusKm));
  }, [comparedHostels]);

  const visibleFacilities = useMemo(() => {
    if (!differencesOnly || comparedHostels.length < 2) {
      return [...ALL_FACILITIES];
    }
    return ALL_FACILITIES.filter((facility) => {
      const states = comparedHostels.map((item) =>
        item.hostel.facilities.includes(facility)
      );
      return states.some(Boolean) && !states.every(Boolean);
    });
  }, [differencesOnly, comparedHostels]);

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] overflow-y-auto p-4 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="compare-modal-title"
      onClick={onClose}
    >
      <div
        className="max-w-6xl mx-auto bg-white rounded-2xl border border-slate-200 overflow-hidden my-4"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Sticky Header */}
        <div className="sticky top-0 z-10 bg-white border-b border-slate-200 px-6 py-4 flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-xs text-slate-500">
              Side-by-Side Comparison · {comparedHostels.length} of 3 Hostels Selected
            </p>
            <h2
              id="compare-modal-title"
              className="font-display text-xl sm:text-2xl font-bold text-slate-900"
            >
              Compare Prices, Ratings &amp; Facilities
            </h2>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setDifferencesOnly(false)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  !differencesOnly
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                All Amenities
              </button>
              <button
                type="button"
                onClick={() => setDifferencesOnly(true)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  differencesOnly
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Differences Only
              </button>
            </div>

            {comparedHostels.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  onClearAll();
                  onClose();
                }}
                className="px-3 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
              >
                Clear All
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="Close comparison table"
              className="p-2 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors shrink-0"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {comparedHostels.length === 0 ? (
          <div className="p-12 text-center">
            <p className="font-display text-lg font-semibold text-slate-900">
              No hostels selected for comparison
            </p>
            <p className="mt-1.5 text-sm text-slate-600">
              Select up to 3 hostels from the listing grid to compare them side by side.
            </p>
            <button
              type="button"
              onClick={onClose}
              className="mt-5 px-5 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-xl transition-colors"
            >
              Back to Hostels
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] border-collapse text-left">
              <thead>
                <tr className="border-b border-slate-200 align-top">
                  <th
                    scope="col"
                    className="w-52 p-5 bg-slate-50 text-xs font-semibold text-slate-600 border-r border-slate-200 align-bottom"
                  >
                    <div>
                      <p className="text-slate-900 text-sm font-display font-semibold">
                        Comparison Criteria
                      </p>
                      <p className="mt-1 font-normal text-slate-500 leading-relaxed">
                        Transparent rent, ratings, commute distance, and full facility checklist.
                      </p>
                    </div>
                  </th>

                  {comparedHostels.map(({ hostel }) => (
                    <th
                      key={hostel.id}
                      scope="col"
                      className="p-5 bg-white border-r border-slate-200 last:border-r-0 min-w-[210px] w-1/3"
                    >
                      <div className="space-y-3">
                        <div className="relative aspect-[4/3] w-full rounded-xl overflow-hidden bg-slate-100 border border-slate-200">
                          <SafeImage
                            src={hostel.image}
                            alt={hostel.name}
                            className="w-full h-full object-cover"
                            fallbackTitle={hostel.name}
                          />
                          <button
                            type="button"
                            onClick={() => onRemoveHostel(hostel.id)}
                            aria-label={`Remove ${hostel.name} from comparison`}
                            className="absolute top-2 right-2 p-1.5 rounded-lg bg-white/95 text-slate-700 hover:text-red-700 border border-slate-200 transition-colors"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        <div>
                          <p className="text-xs font-normal text-slate-500">
                            {hostel.city} · {hostel.area}
                            {hostel.videoUrl ? ' · Video tour' : ''}
                          </p>
                          <h3 className="mt-0.5 font-display text-base font-bold text-slate-900 leading-snug">
                            {hostel.name}
                          </h3>
                        </div>

                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onSelectHostelForBooking(hostel);
                          }}
                          className="w-full py-2 px-3 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap"
                        >
                          Inspect &amp; Book
                        </button>
                      </div>
                    </th>
                  ))}

                  {/* Optional 3rd Slot Picker when < 3 hostels selected */}
                  {comparedHostels.length < 3 && remainingHostels.length > 0 && (
                    <th
                      scope="col"
                      className="p-5 bg-slate-50/60 min-w-[200px] w-1/3 align-middle"
                    >
                      <div className="border border-dashed border-slate-300 rounded-xl p-4 text-center space-y-3">
                        <div className="w-9 h-9 rounded-lg bg-white border border-slate-200 text-slate-500 flex items-center justify-center mx-auto">
                          <Plus className="w-4 h-4" />
                        </div>
                        <div>
                          <p className="text-xs font-semibold text-slate-800">
                            Add hostel ({comparedHostels.length}/3)
                          </p>
                          <p className="text-[11px] font-normal text-slate-500 mt-0.5">
                            Compare another residence side by side
                          </p>
                        </div>
                        <select
                          aria-label="Add another hostel to compare"
                          defaultValue=""
                          onChange={(e) => {
                            if (e.target.value) {
                              onAddHostel(e.target.value);
                              e.target.value = '';
                            }
                          }}
                          className="w-full px-3 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                        >
                          <option value="" disabled>
                            Select a hostel...
                          </option>
                          {remainingHostels.map((h) => (
                            <option key={h.id} value={h.id}>
                              {h.name} ({h.city})
                            </option>
                          ))}
                        </select>
                      </div>
                    </th>
                  )}
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-200 text-sm">
                {/* Section: Ratings & Pricing */}
                <tr className="bg-slate-50">
                  <td
                    colSpan={comparedHostels.length + (comparedHostels.length < 3 && remainingHostels.length > 0 ? 2 : 1)}
                    className="px-5 py-2.5 text-xs font-semibold text-slate-700"
                  >
                    Ratings &amp; Monthly Pricing
                  </td>
                </tr>

                {/* Student Rating */}
                <tr>
                  <th
                    scope="row"
                    className="px-5 py-3.5 text-xs font-semibold text-slate-600 bg-slate-50/50 border-r border-slate-200"
                  >
                    Student Rating
                  </th>
                  {comparedHostels.map(({ hostel, liveRating, liveReviewCount }) => {
                    const isTop = highestRating !== null && liveRating === highestRating;
                    return (
                      <td
                        key={hostel.id}
                        className="px-5 py-3.5 border-r border-slate-200 last:border-r-0"
                      >
                        <div className="flex items-center gap-1.5 font-semibold text-slate-900 tabular-nums">
                          <Star className="w-4 h-4 fill-amber-500 text-amber-500 shrink-0" />
                          <span>{liveRating.toFixed(1)}</span>
                          <span className="text-xs font-normal text-slate-500">
                            ({liveReviewCount} reviews)
                          </span>
                        </div>
                        {isTop && (
                          <p className="mt-0.5 text-xs font-medium text-emerald-700">
                            Highest rated
                          </p>
                        )}
                      </td>
                    );
                  })}
                  {comparedHostels.length < 3 && remainingHostels.length > 0 && (
                    <td className="px-5 py-3.5 bg-slate-50/30" />
                  )}
                </tr>

                {/* Starting Monthly Rent */}
                <tr>
                  <th
                    scope="row"
                    className="px-5 py-3.5 text-xs font-semibold text-slate-600 bg-slate-50/50 border-r border-slate-200"
                  >
                    Starting Rent / mo
                  </th>
                  {comparedHostels.map(({ hostel }) => {
                    const isLowest =
                      lowestStartingPrice !== null &&
                      hostel.startingPrice === lowestStartingPrice;
                    return (
                      <td
                        key={hostel.id}
                        className="px-5 py-3.5 border-r border-slate-200 last:border-r-0"
                      >
                        <p className="font-mono text-base font-bold text-slate-900 tabular-nums">
                          {formatINR(hostel.startingPrice)}
                          <span className="font-sans text-xs font-normal text-slate-500">/mo</span>
                        </p>
                        {isLowest && (
                          <p className="mt-0.5 text-xs font-medium text-emerald-700">
                            Lowest price
                          </p>
                        )}
                      </td>
                    );
                  })}
                  {comparedHostels.length < 3 && remainingHostels.length > 0 && (
                    <td className="px-5 py-3.5 bg-slate-50/30" />
                  )}
                </tr>

                {/* Per Room Type Pricing */}
                {ROOM_TYPES.map((roomType) => (
                  <tr key={roomType}>
                    <th
                      scope="row"
                      className="px-5 py-3.5 text-xs font-semibold text-slate-600 bg-slate-50/50 border-r border-slate-200"
                    >
                      {roomType}
                    </th>
                    {comparedHostels.map(({ hostel }) => {
                      const room = hostel.rooms.find((r) => r.type === roomType);
                      return (
                        <td
                          key={hostel.id}
                          className="px-5 py-3.5 border-r border-slate-200 last:border-r-0"
                        >
                          {room ? (
                            <div>
                              <p className="font-mono font-semibold text-slate-900 tabular-nums">
                                {formatINR(room.monthlyRent)}
                                <span className="font-sans text-xs font-normal text-slate-500">
                                  /mo
                                </span>
                              </p>
                              <p className="text-xs text-slate-500 tabular-nums">
                                {room.sizeSqFt} sq ft · {room.availableBeds} beds open
                              </p>
                            </div>
                          ) : (
                            <span className="text-xs text-slate-400">Not offered</span>
                          )}
                        </td>
                      );
                    })}
                    {comparedHostels.length < 3 && remainingHostels.length > 0 && (
                      <td className="px-5 py-3.5 bg-slate-50/30" />
                    )}
                  </tr>
                ))}

                {/* Refundable Security Deposit */}
                <tr>
                  <th
                    scope="row"
                    className="px-5 py-3.5 text-xs font-semibold text-slate-600 bg-slate-50/50 border-r border-slate-200"
                  >
                    Refundable Deposit
                  </th>
                  {comparedHostels.map(({ hostel }) => (
                    <td
                      key={hostel.id}
                      className="px-5 py-3.5 border-r border-slate-200 last:border-r-0 font-mono text-slate-800 tabular-nums"
                    >
                      {formatINR(hostel.securityDeposit)}
                    </td>
                  ))}
                  {comparedHostels.length < 3 && remainingHostels.length > 0 && (
                    <td className="px-5 py-3.5 bg-slate-50/30" />
                  )}
                </tr>

                {/* Section: Location & Rules */}
                <tr className="bg-slate-50">
                  <td
                    colSpan={comparedHostels.length + (comparedHostels.length < 3 && remainingHostels.length > 0 ? 2 : 1)}
                    className="px-5 py-2.5 text-xs font-semibold text-slate-700"
                  >
                    Location, Campus Commute &amp; House Rules
                  </td>
                </tr>

                <tr>
                  <th
                    scope="row"
                    className="px-5 py-3.5 text-xs font-semibold text-slate-600 bg-slate-50/50 border-r border-slate-200"
                  >
                    Nearby Campus
                  </th>
                  {comparedHostels.map(({ hostel }) => {
                    const isNearest =
                      shortestDistance !== null &&
                      hostel.distanceToCampusKm === shortestDistance;
                    return (
                      <td
                        key={hostel.id}
                        className="px-5 py-3.5 border-r border-slate-200 last:border-r-0"
                      >
                        <p className="text-slate-900 font-medium">{hostel.nearbyCampus}</p>
                        <p className="mt-0.5 inline-flex items-center gap-1 text-xs text-slate-600 tabular-nums">
                          <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          {hostel.distanceToCampusKm} km away
                        </p>
                        {isNearest && (
                          <p className="mt-0.5 text-xs font-medium text-emerald-700">
                            Closest to campus
                          </p>
                        )}
                      </td>
                    );
                  })}
                  {comparedHostels.length < 3 && remainingHostels.length > 0 && (
                    <td className="px-5 py-3.5 bg-slate-50/30" />
                  )}
                </tr>

                <tr>
                  <th
                    scope="row"
                    className="px-5 py-3.5 text-xs font-semibold text-slate-600 bg-slate-50/50 border-r border-slate-200"
                  >
                    Resident Policy
                  </th>
                  {comparedHostels.map(({ hostel, totalBeds }) => (
                    <td
                      key={hostel.id}
                      className="px-5 py-3.5 border-r border-slate-200 last:border-r-0 text-slate-800"
                    >
                      <p className="font-medium">{hostel.genderPolicy}</p>
                      <p className="text-xs text-slate-500 tabular-nums">
                        {totalBeds} total beds available
                      </p>
                    </td>
                  ))}
                  {comparedHostels.length < 3 && remainingHostels.length > 0 && (
                    <td className="px-5 py-3.5 bg-slate-50/30" />
                  )}
                </tr>

                <tr>
                  <th
                    scope="row"
                    className="px-5 py-3.5 text-xs font-semibold text-slate-600 bg-slate-50/50 border-r border-slate-200"
                  >
                    Curfew &amp; Access
                  </th>
                  {comparedHostels.map(({ hostel }) => (
                    <td
                      key={hostel.id}
                      className="px-5 py-3.5 border-r border-slate-200 last:border-r-0 text-xs text-slate-700 leading-relaxed"
                    >
                      {hostel.curfew}
                    </td>
                  ))}
                  {comparedHostels.length < 3 && remainingHostels.length > 0 && (
                    <td className="px-5 py-3.5 bg-slate-50/30" />
                  )}
                </tr>

                <tr>
                  <th
                    scope="row"
                    className="px-5 py-3.5 text-xs font-semibold text-slate-600 bg-slate-50/50 border-r border-slate-200"
                  >
                    On-site Warden
                  </th>
                  {comparedHostels.map(({ hostel }) => (
                    <td
                      key={hostel.id}
                      className="px-5 py-3.5 border-r border-slate-200 last:border-r-0 text-xs text-slate-700"
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <ShieldCheck className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                        {hostel.wardenName}
                      </span>
                    </td>
                  ))}
                  {comparedHostels.length < 3 && remainingHostels.length > 0 && (
                    <td className="px-5 py-3.5 bg-slate-50/30" />
                  )}
                </tr>

                {/* Section: Amenities Matrix */}
                <tr className="bg-slate-50">
                  <td
                    colSpan={comparedHostels.length + (comparedHostels.length < 3 && remainingHostels.length > 0 ? 2 : 1)}
                    className="px-5 py-2.5 text-xs font-semibold text-slate-700"
                  >
                    Amenities &amp; Facilities ({visibleFacilities.length})
                  </td>
                </tr>

                {visibleFacilities.length === 0 ? (
                  <tr>
                    <td
                      colSpan={comparedHostels.length + (comparedHostels.length < 3 && remainingHostels.length > 0 ? 2 : 1)}
                      className="px-5 py-6 text-center text-xs text-slate-500"
                    >
                      All selected hostels include the exact same set of amenities. Switch to{' '}
                      <button
                        type="button"
                        onClick={() => setDifferencesOnly(false)}
                        className="text-blue-700 font-semibold underline"
                      >
                        All Amenities
                      </button>{' '}
                      to inspect every included facility.
                    </td>
                  </tr>
                ) : (
                  visibleFacilities.map((facility) => (
                    <tr key={facility} className="hover:bg-slate-50/60 transition-colors">
                      <th
                        scope="row"
                        className="px-5 py-3 text-xs font-medium text-slate-700 bg-slate-50/50 border-r border-slate-200"
                      >
                        {facility}
                      </th>
                      {comparedHostels.map(({ hostel }) => {
                        const included = hostel.facilities.includes(facility);
                        return (
                          <td
                            key={hostel.id}
                            className="px-5 py-3 border-r border-slate-200 last:border-r-0 text-xs"
                          >
                            {included ? (
                              <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700">
                                <Check className="w-4 h-4 shrink-0" />
                                Included
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 text-slate-400">
                                <Minus className="w-4 h-4 shrink-0" />
                                Not included
                              </span>
                            )}
                          </td>
                        );
                      })}
                      {comparedHostels.length < 3 && remainingHostels.length > 0 && (
                        <td className="px-5 py-3 bg-slate-50/30" />
                      )}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
