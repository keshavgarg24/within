# Chat and calling

## Goals
WhatsApp-class messaging that opens instantly and works offline; group features borrowed from Discord; privacy the user
controls in detail; audio calls (1:1, group, one-to-many) on our own small server. No paid services.

## Decisions

| Area | Choice | Why |
|---|---|---|
| Local store | `expo-sqlite` with WAL, FTS5 and SQLCipher | Official, no extra native stack; chats render from disk before the network answers |
| Sync | A per-room revision counter (`rooms.rev`) stamped on every changed message | Gap-free catch-up in one request; edits, deletes, reactions and votes all travel the same way |
| Sending | Local outbox plus idempotent `client_id` | Messages survive offline, app kills and retries |
| List | FlashList v2 | Recycling list built for the new architecture |
| Voice notes | AAC mono 24 kbps | Plays natively on iOS and Android; about 180 KB a minute (Opus in Ogg does not play on iOS) |
| Photos | Resized to 1600 px JPEG before upload, tiny inline preview | Roughly 10x smaller, no blank bubbles |
| Emoji | Full Unicode set from `emojibase-data`; Android draws them with the system emoji font | Apple's artwork is copyrighted and cannot be shipped |
| Stickers | Our own vector sticker packs, drawn on the device, plus Noto Animated Emoji (CC BY 4.0) | Original, tiny, free |
| GIFs | Server proxy to GIPHY (optional key) | Tenor closed in 2026; the proxy keeps the key and users' addresses private |
| Calls | mediasoup SFU, audio only (Opus with FEC and DTX) | The server forwards, never mixes, so CPU stays small |
| Call signalling | Through the Go API; the SFU listens only on localhost | One place for authentication and permissions |
| Ringing | `expo-callkit-telecom` with APNs VoIP and FCM data pushes | CallKit and Android Telecom, works with `react-native-webrtc` |
| Server size | Unchanged (t4g.small) | An audio SFU worker carries hundreds of streams per core |

## Not included, on purpose
- **End-to-end encryption.** Messages are encrypted in transit and on disk, but the server can read them. Adding it
  means key management, group sender keys and encrypted push previews; it is a project of its own.
- **Video calls.** Only audio was asked for.

## How it fits together

```
phone ── HTTPS / WebSocket ──► CloudFront ──► Go API ──► Postgres, Redis, S3
  │                                             │
  │                                             └── localhost:4443 ──► mediasoup (Docker)
  └────────────── call audio, UDP 40000-40001 (TCP 40000-40001 and 443 as fallback) ──┘
```

Code: `server/internal/api/chat*.go`, `groups.go`, `privacy.go`, `calls.go`; `server/sfu/`; `app/src/lib/chat/`,
`app/src/lib/call/`, `app/src/components/chat/`.

## Going live

1. **Merge into `main`.** CI runs the tests and deploys the API and the media server. Database migration `010` runs
   when the API starts; it adds columns and tables and removes no data.
2. **Open the call ports, once.** Run `server/deploy/aws/deploy.sh` from your machine (it updates the security group;
   the running instance is kept). Without this, calls ring but no audio flows.
3. **GIF search (optional).** Create a free key at developers.giphy.com and store it:
   `aws ssm put-parameter --name /within/prod/GIPHY_API_KEY --type SecureString --value '<key>'`
4. **Build the apps again.** This adds native modules, so generate the native projects from scratch first:
   `npx expo prebuild --clean`. Android now needs 8.0 (API 26) or newer.

Calls ring through APNs VoIP pushes (same `.p8` key as ordinary push) and FCM data messages, so no new credentials
are needed.

## Checks

```
cd server && go test -race ./...      # needs Postgres and Redis, see server/README.md
cd server/sfu && npm ci && npm test   # two people through a call, without audio
cd app && npm run typecheck && npm test
```
