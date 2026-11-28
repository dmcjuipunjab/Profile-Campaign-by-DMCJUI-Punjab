# Security Specification: DMC JUI Punjab — Official Profile Campaign Studio

## 1. Data Invariants
1. `stats/supporters_v2` can only be incremented by `+1` by public visitors with server timestamp `request.time`; arbitrary values or decrements are rejected unless the caller is the verified admin (`email_verified == true` and `email == 'juipunjabofficial@gmail.com'`).
2. `campaign_config/active` is publicly readable (`get`) for campaign rendering, and writable only by the verified admin with bounded string lengths and max 50 slider URLs.
3. `campaign_frames/{frameId}` enforces PNG dimensions (200–8000px), max 15 MB size, valid document ID regex, immutable `createdAt`/`createdBy`, and verified admin writes/deletes.
4. `gallery_images/{imageId}` enforces `image/jpeg`, max width/height 1920px, max 1 MB (`1048576` bytes), immutable `createdAt`/`createdBy`, and verified admin access.
5. No shadow fields are permitted on any document (`keys().hasOnly(...)` + `affectedKeys().hasOnly(...)`).

## 2. Dirty Dozen Attack Payloads (All Expected: PERMISSION_DENIED)
1. Public write to `stats/supporters_v2` jumping `count` by `+100`.
2. Public write to `stats/supporters_v2` decrementing `count` by `-1`.
3. Public write to `stats/supporters_v2` with forged client `updatedAt` timestamp instead of `request.time`.
4. Public write to `stats/supporters_v2` injecting shadow field `isVerified: true`.
5. Unverified admin email spoof (`email: 'juipunjabofficial@gmail.com'`, `email_verified: false`) writing `campaign_config/active`.
6. Authenticated non-admin user updating `campaign_config/active`.
7. Admin payload with `slideUrls` exceeding 50 entries or `headlineLine1` > 160 chars.
8. Non-admin `list` query on `gallery_images` or `campaign_frames`.
9. Admin creating `gallery_images` with `mimeType: 'image/png'` or `sizeBytes: 1500000` (> 1 MB).
10. Admin creating `campaign_frames` with `width: 100` (< 200px) or `sizeBytes: 20000000` (> 15 MB).
11. Admin updating `gallery_images/{id}` and attempting to mutate `createdBy` or `createdAt`.
12. Path ID poisoning on `campaign_frames/{1500_char_id}` or `gallery_images/{invalid$id}`.
