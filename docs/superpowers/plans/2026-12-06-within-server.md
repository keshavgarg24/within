# Within Server Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (native, in-session). Steps use checkbox syntax.

**Goal:** A fast, cheap Go backend that serves only the Within mobile app (no web): auth, profiles, circles, live location, places, history, chat, snaps/media, SOS, push.

**Architecture:** One Go binary (`cmd/within`), packages split by responsibility. Postgres (pgx) for durable data, in-process WebSocket hub for live fan-out and last-known location. Push via direct APNs (HTTP/2, `.p8`) and FCM v1 behind a `push.Sender` interface. Deployed with Docker Compose + Caddy at `within.keshavgarg.com`.

**Tech Stack:** Go, pgx/v5, golang-jwt/v5, coder/websocket, argon2id (x/crypto), Postgres 16 (PostGIS deferred: haversine in Go), AWS S3 presign, Caddy.

**Spec:** docs/superpowers/specs/2026-12-06-within-design.md

## Global Constraints
- Brand colour #a63d60 (mobile only); domain `within.keshavgarg.com`; app-only API under `/v1`, WebSocket at `/v1/ws`.
- All secrets from env; never in code or logs.
- No App Store / distribution dependencies. AWS cost target about $10-20/month.
- Tests hit a real Postgres (Docker) via `WITHIN_TEST_DSN`; skip if unset.

## Review Focus
- Expired/reused refresh token must be rejected and revoke the session.
- Non-member of a circle must never read its locations, places, or chat.
- Out-of-order or duplicate location points must not corrupt history or re-fire arrive/leave alerts.
- Silent/ghost-mode member must not leak location to the circle.
- Oversized WebSocket frames / unauthenticated sockets must be dropped.

## Tasks
1. **Foundation:** `internal/config`, `internal/db` (embedded SQL migrations runner). Test: migrations apply twice idempotently.
2. **Auth:** `internal/auth` (argon2id password, JWT access 15m, rotating refresh with reuse detection), endpoints register/login/refresh/logout, sessions list. Tests: Review Focus #1.
3. **Profiles:** `internal/users` (me, update, avatar key, device token register).
4. **Circles:** `internal/circles` (create, invite code join, members, leave, per-member sharing pause). Tests: Review Focus #2, #4.
5. **Location:** `internal/location` (batch ingest, last-known, history by day, trips derived from speed/activity). Tests: Review Focus #3.
6. **Places:** `internal/places` (CRUD, geofence arrive/leave detection on ingest, alert events).
7. **Hub:** `internal/hub` (WS auth, circle rooms, live location, presence, typing; limits). Tests: Review Focus #5.
8. **Chat:** `internal/chat` (rooms 1:1/group/circle, messages, receipts, reactions, history).
9. **Safety:** SOS, check-in, request-location ping, low-battery event.
10. **Push + media:** `internal/push` (APNs, FCM, dedupe vs live socket), `internal/media` (S3 presign, expiring snaps).
11. **Deploy:** Dockerfile, docker-compose.yml, Caddyfile, `.env.example`, DEPLOY.md.

Each task: failing test, minimal implementation, `go test ./...`, commit.
