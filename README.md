# Within

A private app for families and friends: live location circles, safe-arrival alerts, drive reports, SOS and crash
alerts, chat, stories and a feed. Not published to any store; installed directly on our own phones.

| Folder | What |
|---|---|
| `server/` | Go API + realtime server, admin console, deploy scripts (`server/deploy/aws`) |
| `app/` | React Native (Expo) app for iOS and Android |
| `docs/` | [architecture](docs/ARCHITECTURE.md), design notes |
| `.github/workflows/` | CI (tests, typecheck, bundle) and CD (deploy to AWS on push to `main`) |

Brand colour `#a63d60`. Git hooks (`git config core.hooksPath .githooks`) enforce the committer identity and block secrets.

## What it does
Circles with roles, join approval and invite codes/QR; real-time map with stays and drives timeline; place alerts;
driving reports and speed alerts; SOS, crash detection, check-ins and safe walks; meetups with everyone's ETA;
live links for people without the app; chat with replies, reactions, edits and snaps; stories and feed; Siri
shortcuts, widgets, Live Activities; rich push (iOS + Android) with quiet hours and per-topic choices; email via
SES (verify, reset, invites, digest); accounts with Google sign-in, session list, data export and 7-day deletion;
per-user limits with "ask for more"; an admin console at `/admin`.

## Run things
- Server: see [server/README.md](server/README.md) (tests, config, deploy).
- App: see [app/README.md](app/README.md) (iPhone and Android builds).

## CI/CD
Every push to `main` touching `server/` runs tests, then deploys to AWS (build, S3, Systems Manager) and smoke-tests it.
Pull requests run tests only. GitHub needs one repository variable: `AWS_ROLE_ARN` (see `server/deploy/aws/README.md`).
The app workflow typechecks and bundles for both platforms.

## Branches
`main` is the shared code. `ios` and `android` hold platform-specific native pieces (App Intents, widgets, Live
Activities for iOS; Gradle signing and FCM for Android) and are kept merged from `main`.

## Secrets you provide (never committed)
| What | Where it goes |
|---|---|
| Google OAuth client IDs | server `GOOGLE_CLIENT_IDS` (SSM) and app build env `GOOGLE_IOS_CLIENT_ID`, `GOOGLE_WEB_CLIENT_ID` |
| Firebase service-account JSON | server `FCM_CREDENTIALS` (SSM) |
| `google-services.json` | `app/google-services.json` (git-ignored) before an Android build |
| Android release keystore | `~/.within-keys` (generated on first Android build, back it up) |
| APNs key | server SSM, already set for sandbox builds |
