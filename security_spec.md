# CampusNest Firestore Security Specification

## Data Invariants
1. **PII Isolation**: `/users/{userId}` holds email, phone, studentIdCode, universityEmail, and emergencyContact and is readable/writable strictly by `request.auth.uid == userId` with no `list` access.
2. **Public Roommate Discovery**: `/roommate_profiles/{userId}` holds zero PII and can only be created/updated/deleted by `request.auth.uid == userId`. List queries require `resource.data.lookingForRoommate == true`.
3. **Booking Ownership & Terminal Lock**: `/bookings/{bookingId}` can only be read or created by `userId == request.auth.uid`. Once `status == 'Cancelled'`, updates are permanently blocked.
4. **Review Integrity**: `/reviews/{reviewId}` requires verified auth on create, enforces `rating` between 1 and 5, and blocks edits (delete by owner only).
5. **Private Chat Master Gate & Atomicity**: `/conversations/{conversationId}` strictly limits `participantIds` to 2 unique IDs and restricts read/write to members. Messages in `/conversations/{conversationId}/messages/{messageId}` fetch the parent conversation via `get()` (Master Gate) and verify atomic parent metadata update via `getAfter()`.

## The Dirty Dozen Attack Payloads (All Must Fail with PERMISSION_DENIED)
1. **PII Cross-Read**: User B attempts `get` on `/users/userA`.
2. **Shadow Field Injection on Profile**: User A creates `/roommate_profiles/userA` with extra ghost field `isAdmin: true`.
3. **Identity Spoofing on Booking**: User A creates `/bookings/b1` with `userId: "userB"`.
4. **Terminal State Bypass on Booking**: User A updates a `Cancelled` booking back to `Confirmed`.
5. **Timestamp Forgery**: User A creates a booking with a backdated client timestamp instead of `request.time`.
6. **ID Poisoning**: User A attempts to create `/bookings/invalid id with spaces and $$$`.
7. **Unverified User Write**: User with `email_verified: false` tries to create a review.
8. **Review Value Poisoning**: User A posts a review with `rating: 99` or a 2,000-character comment.
9. **Chat Intrusion (Master Gate)**: User C attempts to read or write `/conversations/convAB/messages/m1` where `participantIds` is `["userA", "userB"]`.
10. **Chat Array Overflow**: User A creates a conversation with 3 `participantIds` or duplicate IDs `["userA", "userA"]`.
11. **Chat Immutability Violation**: User A tries to edit an already-sent message in `/conversations/convAB/messages/m1`.
12. **Blanket List Scraping**: User B tries to list `/bookings` without filtering `userId == request.auth.uid`, or list `/users`.
