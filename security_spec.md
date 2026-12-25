# VoxSync Studio Security Specification

## Data Invariants
1. Every document in `/videos/{videoId}` must carry an immutable `ownerId` matching `request.auth.uid` on creation and server-enforced `createdAt`/`updatedAt` timestamps (`request.time`).
2. Anyone (including signed-out visitors) may `get` or `list` `/videos/{videoId}` ONLY when `visibility == 'public'`. Private videos (`visibility == 'private'`) are readable exclusively by their owner.
3. Only the verified owner (`request.auth.token.email_verified == true` and `existing().ownerId == request.auth.uid`) may update or delete a video document. Updates are partitioned into named actions with strict `affectedKeys().hasOnly(...)` allowlists.
4. Subcollection `/videos/{videoId}/likes/{userId}` verifies the parent video exists via `exists()` (Master Gate) and enforces `userId == request.auth.uid`.
5. `/users/{userId}` and `/users/{userId}/bookmarks/{videoId}` are strictly owner-only with zero blanket `isSignedIn()` reads.
6. All string fields enforce explicit `.size()` bounds and IDs match `^[a-zA-Z0-9_\-]+$`. No shadow/ghost fields are allowed (`hasOnly`).

## Dirty Dozen Adversarial Payloads
1. **Identity Spoofing on Video Create**: Create `/videos/v1` with `ownerId: "victim-uid"` while authenticated as `attacker-uid` -> DENIED.
2. **Shadow / Ghost Field Injection**: Create `/videos/v2` including extra field `isAdmin: true` -> DENIED (`hasOnly`).
3. **Unverified Email Write**: Create `/videos/v3` with `email_verified: false` -> DENIED.
4. **Private Video Scraping via List**: Unauthenticated or other-user `list` query against `/videos` with `visibility == 'private'` -> DENIED (`resource.data.visibility == 'public'`).
5. **Poisoned Document ID**: Create `/videos/bad id!@#` or >128 chars -> DENIED (`isValidId`).
6. **Oversized Title Poisoning**: Update `/videos/v1` with a 50KB `title` string -> DENIED (`isValidVideo`).
7. **Immutable Field Tampering**: Update `/videos/v1` changing `ownerId` or `createdAt` -> DENIED.
8. **Spoofed Client Timestamp**: Create `/videos/v4` with `createdAt: "2020-01-01T00:00:00Z"` instead of server time -> DENIED.
9. **Orphan Like Creation**: Create `/videos/nonexistent/likes/user1` -> DENIED (`exists` parent gate).
10. **Cross-User Like Forgery**: Create `/videos/v1/likes/other-user` while signed in as `attacker` -> DENIED.
11. **Cross-User Profile Read**: Signed-in `attacker` attempting `get /users/victim` -> DENIED.
12. **Cross-User Bookmark Deletion**: Signed-in `attacker` deleting `/users/victim/bookmarks/v1` -> DENIED.
