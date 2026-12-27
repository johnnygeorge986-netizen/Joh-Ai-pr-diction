# Security Specification — Joh AI PREDICTOR

## 1. Data Invariants
1. Every document under `/users/{userId}` and its subcollections belongs exclusively to `userId` (`ownerId == request.auth.uid == userId`).
2. Write operations require an authenticated user with a verified email (`request.auth.token.email_verified == true`).
3. Every single-document ID path variable satisfies `^[a-zA-Z0-9_\-]+$` with length `<= 128`.
4. All creation timestamps (`createdAt`) must equal server `request.time`. Updates preserve immutable `ownerId` and `createdAt`.
5. Numeric fields (`homeGoals`, `awayGoals`, `probHome`, `probDraw`, `probAway`, `brierScore`, etc.) are strictly bounded.
6. No shadow/ghost keys are accepted (`hasAll` + `hasOnly` on create, `affectedKeys().hasOnly(...)` on update).

## 2. Dirty Dozen Adversarial Payloads (must be denied)
1. **Cross-user read**: User B attempts `get /users/userA/predictions/pred1`.
2. **Cross-user write**: User B attempts `create /users/userA/customLeagues/l1` with `ownerId: "userA"`.
3. **Owner spoofing**: User A attempts `create /users/userA/predictions/pred1` with `ownerId: "userB"`.
4. **Unverified email write**: User with `email_verified: false` attempts to create a `MatchResult`.
5. **Shadow field injection**: User A sends `isAdmin: true` inside `UserProfile` create/update.
6. **ID poisoning**: Document ID containing spaces, slashes, or 200+ characters.
7. **Timestamp forgery**: Client sends `createdAt: "2020-01-01T00:00:00Z"` instead of `request.time`.
8. **Out-of-range probability**: `probHome: 1.8` or `probDraw: -0.2` on `SavedPrediction`.
9. **Oversized summary payload**: `VerifiedReport.summary` with 10,000+ characters.
10. **Immutable field tampering**: Update changes `ownerId` or `createdAt` on existing `CustomLeague`.
11. **Value poisoning on update**: Update changes `homeGoals` to a string `"two"` or `250`.
12. **Blanket list scraping**: Unauthenticated or non-owner client attempts `list /users/userA/matchResults`.
