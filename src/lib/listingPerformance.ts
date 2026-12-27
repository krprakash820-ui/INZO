import type { HostelListing, HostelReview } from '../types/campus';

export interface HostelReviewStats {
  count: number;
  ratingSum: number;
}

export interface HostelLiveMeta {
  hostel: HostelListing;
  liveRating: number;
  liveReviewCount: number;
  distanceFromUserKm: number | null;
}

/**
 * Indexes all Firestore reviews into a lookup map in O(R) time so computing
 * live ratings across H hostels is O(H + R) instead of O(H * R).
 */
export function aggregateReviewStatsByHostel(
  reviews: readonly HostelReview[]
): Map<string, HostelReviewStats> {
  const statsByHostel = new Map<string, HostelReviewStats>();
  for (const review of reviews) {
    if (!review.hostelId) continue;
    const prev = statsByHostel.get(review.hostelId);
    if (prev) {
      prev.count += 1;
      prev.ratingSum += review.rating;
    } else {
      statsByHostel.set(review.hostelId, {
        count: 1,
        ratingSum: review.rating,
      });
    }
  }
  return statsByHostel;
}

export function computeHostelsWithLiveMeta(
  hostels: readonly HostelListing[],
  reviews: readonly HostelReview[]
): HostelLiveMeta[] {
  const statsByHostel = aggregateReviewStatsByHostel(reviews);

  return hostels.map((hostel) => {
    const stats = statsByHostel.get(hostel.id);
    if (!stats || stats.count === 0) {
      return {
        hostel,
        liveRating: Math.round(hostel.rating * 10) / 10,
        liveReviewCount: hostel.reviewCount,
        distanceFromUserKm: null,
      };
    }

    const totalCount = hostel.reviewCount + stats.count;
    const weightedRating =
      totalCount > 0
        ? (hostel.rating * hostel.reviewCount + stats.ratingSum) / totalCount
        : hostel.rating;

    return {
      hostel,
      liveRating: Math.round(weightedRating * 10) / 10,
      liveReviewCount: totalCount,
      distanceFromUserKm: null,
    };
  });
}
