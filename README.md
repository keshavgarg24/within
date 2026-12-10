# within

Know your people got there. A private app for families and friends: live location in spaces, arrival and departure
alerts, drive reports, SOS and crash alerts, chat, stories and a feed. Built for our own phones; not in any store.

[![server](https://github.com/keshavgarg24/within/actions/workflows/server.yml/badge.svg)](https://github.com/keshavgarg24/within/actions/workflows/server.yml)
[![app](https://github.com/keshavgarg24/within/actions/workflows/app.yml/badge.svg)](https://github.com/keshavgarg24/within/actions/workflows/app.yml)

## Repository
```
app/                    Expo / React Native app (iOS and Android)
  src/app/              screens, one file per route
  src/components/       UI kit, brand, map, chat
  src/lib/  src/store/  API client, tracking, push; app state
  app-intents/          Swift: Siri answers and Apple place search (iOS)
  plugins/  scripts/    native config plugins; brand image generator
server/                 Go service
  cmd/within/           entry point
  internal/api/         HTTP and WebSocket handlers, jobs, admin console (web/)
  internal/…            auth, db (migrations), geo, hub, mail, media, places, push
  deploy/aws/           CloudFormation and release scripts
docs/                   architecture, setup checklist, design notes
.github/workflows/      tests and builds; deploy of main to AWS
.githooks/              commit identity and secret checks (git config core.hooksPath .githooks)
```

## Features
- **Spaces:** roles, join approval, invite codes and QR, pause or blur your location, per-space rules.
- **Safety:** SOS, crash detection, check-ins, safe walks, meet-ups with everyone's travel time, live links.
- **Driving:** trips, stays, speed alerts, weekly reports.
- **Social:** chat with replies, reactions, edits and view-once photos; stories and a feed.
- **iPhone:** Siri ("Where is Ayushi in Within?"), widgets, Live Activities, Apple place search.
- **Brand:** the logo and festival icons are drawn from one description (`app/src/components/brand`); the home-screen
  icon follows the festival the server announces.
- **Accounts:** email verification, password reset, Google sign-in, data export, deletion with a 7 day grace period.
- **Admin console** (`/admin`): users, spaces, reports, limits, email and push logs, broadcasts, feature flags,
  festival looks, logo and launch screen, app notices, administrators.

## Working on it
| Part | Start here |
|---|---|
| Server: run, test, configure | [server/README.md](server/README.md) |
| App: build for iPhone and Android | [app/README.md](app/README.md) |
| One-time setup (AWS, push, Google, GitHub) | [docs/SETUP.md](docs/SETUP.md) |
| How it fits together | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) |

## Delivery
A push to `main` that touches `server/` is tested with the race detector, then built and released to AWS through a
short-lived GitHub OIDC role and smoke tested. A push that touches `app/` is type checked, tested, bundled and built
into an Android APK.

## Secrets
None are committed. Server secrets live in AWS Parameter Store; `google-services.json` and signing keys stay on the
build machine.
