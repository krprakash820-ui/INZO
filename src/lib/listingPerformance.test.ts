import test from 'node:test';
import assert from 'node:assert/strict';
import {
  aggregateReviewStatsByHostel,
  computeHostelsWithLiveMeta,
} from './listingPerformance';
import type { HostelListing, HostelReview } from '../types/campus';

const sampleHostels: HostelListing[] = [
  {
    id: 'h-1',
    name: 'Emerald Heights',
    state: 'Karnataka',
    city: 'Bengaluru',
    region: 'South',
    area: 'Koramangala',
    address: '1st Block',
    nearbyCampus: 'Christ University',
    distanceToCampusKm: 0.8,
    lat: 12.93,
    lng: 77.61,
    genderPolicy: 'Co-ed',
    rating: 4.5,
    reviewCount: 2,
    startingPrice: 9500,
    securityDeposit: 15000,
    curfew: '11:00 PM',
    wardenName: 'Ramesh Nair',
    image: '/img1.jpg',
    gallery: [],
    description: 'Clean student hostel',
    facilities: ['High-Speed Wi-Fi'],
    rooms: [{ type: 'Twin Sharing', monthlyRent: 9500, availableBeds: 3, sizeSqFt: 180 }],
    baseReviews: [],
  },
  {
    id: 'h-2',
    name: 'Kota Scholars',
    state: 'Rajasthan',
    city: 'Kota',
    region: 'North',
    area: 'Talwandi',
    address: 'Sector 2',
    nearbyCampus: 'Allen',
    distanceToCampusKm: 0.5,
    lat: 25.15,
    lng: 75.84,
    genderPolicy: 'Boys Only',
    rating: 4.2,
    reviewCount: 10,
    startingPrice: 8000,
    securityDeposit: 10000,
    curfew: '10:30 PM',
    wardenName: 'Suresh Verma',
    image: '/img2.jpg',
    gallery: [],
    description: 'Study residence',
    facilities: ['AC Rooms'],
    rooms: [{ type: 'Single Studio', monthlyRent: 8000, availableBeds: 2, sizeSqFt: 140 }],
    baseReviews: [],
  },
];

const sampleReviews: HostelReview[] = [
  {
    id: 'rev-1',
    hostelId: 'h-1',
    userId: 'u-1',
    authorName: 'Aarav',
    authorCollege: 'Christ University',
    rating: 5,
    comment: 'Great stay',
    verifiedStay: true,
    createdAt: 1700000000000,
  },
  {
    id: 'rev-2',
    hostelId: 'h-1',
    userId: 'u-2',
    authorName: 'Meera',
    authorCollege: 'Christ University',
    rating: 4,
    comment: 'Good Wi-Fi',
    verifiedStay: true,
    createdAt: 1700000001000,
  },
];

test('aggregateReviewStatsByHostel indexes review counts and sums in one pass', () => {
  const stats = aggregateReviewStatsByHostel(sampleReviews);
  assert.deepEqual(stats.get('h-1'), { count: 2, ratingSum: 9 });
  assert.equal(stats.get('h-2'), undefined);
});

test('computeHostelsWithLiveMeta computes exact weighted ratings without scanning reviews repeatedly', () => {
  const result = computeHostelsWithLiveMeta(sampleHostels, sampleReviews);
  assert.equal(result.length, 2);

  // h-1: (4.5 * 2 + 5 + 4) / (2 + 2) = 18 / 4 = 4.5
  assert.equal(result[0].liveRating, 4.5);
  assert.equal(result[0].liveReviewCount, 4);

  // h-2: unchanged when no extra reviews exist
  assert.equal(result[1].liveRating, 4.2);
  assert.equal(result[1].liveReviewCount, 10);
});
