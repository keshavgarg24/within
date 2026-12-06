# Within - architecture

## Big picture
```
 iPhone / Android app (React Native)
        |  HTTPS + WebSocket (HTTP/2, HTTP/3)
        v
 CloudFront  d1o85dde8qymgc.cloudfront.net      <- the only public entry; adds secret header X-Origin-Secret
        |  HTTP :80, only from CloudFront IP ranges (security group prefix list)
        v
 EC2 t4g.small (ap-southeast-2, Elastic IP, no SSH)
   |-- within  (Go binary, systemd)   API + WebSocket + push + jobs
   |-- postgres:16  (docker, localhost) <- 20 GB encrypted EBS volume /var/lib/within, daily snapshots
   '-- redis:7      (docker, localhost) <- AOF on the same volume
        |                         |
        v                         v
 S3 bucket (media, private)   APNs (Apple) / FCM (Google) for push notifications
 SSM Parameter Store: all secrets (loaded into the process at start)
```

## Where each thing runs
| Piece | Runs on | Notes |
|---|---|---|
| Go server `within` | the EC2 instance, systemd unit `within.service`, listens on :80 | one binary: REST, WebSocket, push sender, janitor |
| Postgres 16 | docker container on the same instance, 127.0.0.1:5432 | data on the separate EBS data volume |
| Redis 7 | docker container on the same instance, 127.0.0.1:6379, password | rate limits, session cache, presence, pub/sub, geofence state |
| HTTPS, CDN, DDoS shield | CloudFront | TLS terminates here; caching disabled for the API |
| Media files | S3 (private); app uploads/downloads with presigned URLs | `snap/` auto-deleted after 8 days, `story/` after 3 |
| Secrets | SSM Parameter Store `/within/prod/*` (SecureString) | DB/Redis passwords, JWT secret, origin secret, APNs key |
| Deploys | GitHub Actions -> S3 -> SSM Run Command | OIDC role `within-github-deploy`, no stored keys |
| Backups | EBS snapshot daily (keep 7) + `pg_dump` to S3 nightly (keep 30) | |

## Backend internals (Go, `server/`)
- `internal/api`: HTTP handlers, WebSocket, middleware (origin lock, request ids, metrics, rate limits).
- `internal/auth`: argon2id passwords (bounded concurrency), HS256 access tokens (15 min), rotating refresh tokens (reuse detection).
- `internal/push`: APNs (HTTP/2, `.p8` token auth) and FCM v1 behind one interface; dead tokens are pruned.
- `internal/geo`: haversine and trip derivation (distance, speed, hard braking).
- `internal/hub`: local WebSocket registry; Redis pub/sub carries frames between instances.
- `internal/db`: embedded SQL migrations applied on start under an advisory lock.

### Request paths
- **Live location**: app -> WebSocket frame -> `ingest` (one DB round trip: insert point + conditional `last_location` upsert) -> frame fanned out to circle mates (local hub + Redis pub/sub) -> geofence check against Redis state -> arrive/leave event + push.
- **Chat**: WebSocket or REST -> membership check and insert (2 queries) -> frame to all members; push only to members whose app is not in the foreground (presence kept in Redis).
- **Media**: app asks `/media/upload` for a presigned PUT, uploads straight to S3; recipients ask `/media/sign` for a presigned GET (checked against circle/room/post/story visibility; view-once snaps are single use).

## Data (Postgres)
users, sessions, devices, circles, circle_members, locations (history), last_location, places, events, rooms, room_members, messages (+reactions, views), friendships, posts (+likes, comments), stories (+views), lists (+items), emergency_contacts, notifications, audit_log.

## Redis keys
`rl:*` rate limit counters, `sess:*` valid-session cache, `conn:*`/`fg:*` presence (sorted sets), `mates:*` and `gf:*` caches, `pin:*` geofence inside/outside state, `name:*`, channel `within:ws` for cross-instance frames.

## Security
CloudFront-only origin (secret header + security group), no SSH (Systems Manager), IAM instance role (no keys), encrypted disks, secrets in SSM, argon2id, token rotation with reuse detection, per-user visibility checks on every query, rate limits, input bounds, audit log, `/metrics` loopback-only.

## Known trade-offs
- **CloudFront -> instance is plain HTTP** (the shared secret header and API traffic cross AWS's network unencrypted between the
  CloudFront edge and the instance). Encrypting it needs a public certificate on the instance, which needs ports 80/443 open to the
  internet for Let's Encrypt validation, so it trades the network-level lock for transport encryption. Decision pending with the owner.
- **Postgres `synchronous_commit=off`**: an OS crash can lose the last ~200 ms of writes (never corrupts).
- **Single instance**: a host failure is auto-recovered by CloudWatch, with a few minutes of downtime.

## Scaling path (when needed)
Bigger instance, or a second instance behind CloudFront (frames already cross via Redis), Postgres to RDS, Redis to ElastiCache, `locations` partitioning by month.
