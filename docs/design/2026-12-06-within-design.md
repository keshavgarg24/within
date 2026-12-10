# Within: private family location + chat app (design)

Status: DRAFT, awaiting approval. Nothing is built yet.

## Intent
A private, all-in-one app for the owner and their circle: Life360-class location safety, WhatsApp-class chat, Snapchat-class snaps/stories, Instagram-class profiles/feed. Never published to any store. Installed by cable/Xcode (iPhone) and APK (Android). Everything free to run except a small AWS server.

## Goals
- Every Life360 free+paid feature that is software-only, with no limits (unlimited places, unlimited history).
- Fast: live location under 1 s end to end, chat under 200 ms, instant push.
- Real push on iOS and Android, including when the app is killed.
- Light/dark following the phone setting; brand colour #a63d60; floating tab bar.
- AWS cost: about $10-20/month total.

## Non-goals / anti-goals
- No App Store, TestFlight, Play Store, or any distribution signing. No App Store Connect record.
- Not replicable (paid partner contracts): emergency dispatch, roadside, ID-theft/stolen-phone cover, Tile hardware.
- v1 has no end-to-end encryption (TLS + encryption at rest). E2EE (Signal protocol) is a later phase.
- Anti-goal: tracking anyone without their consent. Every member sees who can see them; a pause/ghost mode always exists.

## Constraints
- iOS signs with the Xcode team "Ill People Productions Private Limited" (Company, paid) using Development signing only. This gives the push entitlement and a 1-year profile instead of 7 days. Uses the org's device/App ID quota and is visible to its admins: use a unique bundle ID (e.g. `app.within.private`).
- Xcode 16.2 / macOS 14.6 installed: iOS 18 SDK. A phone on iOS 26 needs Xcode 26 (needs a newer macOS). Open item below.
- Brand: #a63d60 with white text (about 5.9:1 contrast, passes AA). Chosen by the owner, replacing #FF8DA1.
- Domain: `within.keshavgarg.com` (owner's existing domain; no new domain purchase). Caddy gets a free Let's Encrypt cert once the DNS A record points at the server.
- Backend scope: app-only API; no website.

## Approaches considered
1. **React Native (Expo dev build) + custom native location modules + Go backend.** One UI codebase, native Swift/Kotlin where reliability matters. Recommended.
2. Fully native (SwiftUI + Compose). Best OS feel, but two UI codebases: about double the work for chat/feed/snaps.
3. Flutter. Strong rendering, but background location/CoreMotion still need native plugins and nothing beats RN here for the existing JS skills; no gain.
4. Backend: Supabase/Firebase (fastest start) vs. own Go server (recommended: full control, cheapest at scale, real-time location fan-out).

## Architecture (my picks, not yet approved)
**Mobile** (React Native, TypeScript, New Architecture)
- UI: Reanimated + Skia, FlashList, custom floating glass tab bar; theme tokens for light/dark.
- Map: MapLibre Native with OpenStreetMap vector tiles (Protomaps PMTiles extract on S3/CloudFront). No Google/Mapbox bill. Geocoding via the phone's own geocoder (free).
- Tracking: own native modules. iOS: Core Location (always auth, significant-change, visits, region monitoring), CoreMotion (activity, crash detection from accelerometer), battery/charging state. Android: FusedLocation in a foreground service, Activity Recognition, geofencing, battery receiver.
- Local store: SQLite (op-sqlite) with offline queue and sync.
- Camera/snaps: VisionCamera, on-device compression/encode.

**Backend** (Go, one binary, separable packages; revised: no Redis for v1)
- `api` package: accounts, profiles, circles, places, history queries, feed, media signing.
- `hub` package: in-process WebSocket gateway for live location, presence, chat, typing, receipts, snap events. Last-known location is held in memory and persisted to Postgres. Single instance, so Redis is deferred until a second instance is needed.
- Postgres 16 + PostGIS: users, circles, places, messages, trips; location history in monthly partitions.
- Media: S3 + CloudFront, presigned uploads, lifecycle rules delete expired snaps/stories.
- Push: direct APNs (HTTP/2, token auth with a `.p8` key) and FCM HTTP v1 for Android. Silent pushes wake the phone for "request location". Server de-duplicates against the live socket.
- Auth: email OTP (SES) + passkeys optional; JWT access + rotating refresh tokens; device/session list.
- Hosting: one ARM EC2 (t4g.small) + Elastic IP, Docker Compose, Caddy for TLS, nightly pg_dump to S3. No domain cost (uses within.keshavgarg.com).

## Push notifications: what iOS needs
1. Push Notifications capability on the App ID (Xcode adds it with the company team).
2. Dev builds use the APNs **sandbox**: `api.sandbox.push.apple.com`.
3. An APNs Auth Key (`.p8`) created at developer.apple.com > Keys. Needs Account Holder/Admin role in the org: ask the admin if your role cannot create keys. Server needs Key ID + Team ID + bundle ID.
4. Phone registers for remote notifications, sends its device token to the server.
5. Time-Sensitive notifications work with a capability; Critical Alerts need an Apple-granted entitlement and are not planned.
Cost: free.

## Feature scope
**Safety (Life360 parity+):** circles and invite codes; live map with battery %, charging, speed, motion state, last seen, accuracy; unlimited places with arrive/leave alerts; unlimited history timeline and trip replay; driving trips with speed, hard braking, phone-use, safe-driver score; crash detection with cancel countdown then alerts; SOS; check-in; request-location ping; low-battery and phone-offline alerts; pause sharing; per-member privacy.
**Social:** profiles (avatar, bio, status), friends + circles; chat (1:1, groups, voice notes, media, reactions, replies, receipts, typing, location share, disappearing mode); snaps (camera, text/draw, timers, view-once, screenshot notice); stories (24 h); feed with posts/likes/comments for circle/friends.
**Account:** sign up/in, edit profile, change email/password, devices/sessions, notification settings, data export, delete account.

## Brand
Name: **Within**. Icon: full-bleed #a63d60 filled square (iOS rounds it), lowercase white "within" in a bold rounded sans. Light/dark theme follows the system; dark uses near-black surfaces with #a63d60 accent.

## Phases
1. Foundation: backend, auth, profiles, circles, live map, tracking, places, history, push.
2. Chat.
3. Snaps + stories.
4. Feed.
5. Driving reports + crash detection.
6. Polish, widgets, E2EE.

## Open items
- iPhone iOS version (decides Xcode/SDK path).
- Map region for the offline tile extract.

## Left to the builder
Library choices within the stack, schema details, screen-by-screen layouts, test strategy.
