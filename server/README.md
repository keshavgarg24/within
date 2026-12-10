# Within server

One Go binary (`cmd/within`): REST + WebSocket API for the Within mobile app. Postgres for data, Redis for
realtime fan-out, presence, rate limits, session cache and geofence state. App-only: there is no website.

## Test
```bash
docker compose -f deploy/dev-compose.yml up -d      # or any Postgres 16 + Redis 7 on these ports
WITHIN_TEST_DSN='postgres://postgres:within@localhost:55432/within?sslmode=disable' \
WITHIN_TEST_REDIS='redis://localhost:56379/1' go test -race -count=1 ./...
```
Load test (run it from a machine that is not the server): `go run ./cmd/loadtest -url https://... -users 1000 -dur 60s`
(needs `REG_LIMIT_PER_HOUR` raised on the target; lower it again afterwards).

## Deploy (AWS, about $15/month)
See `deploy/aws/README.md`. `deploy/aws/deploy.sh` creates everything and ships the binary; no domain needed
(CloudFront gives the HTTPS address).

## Configuration (environment, loaded from SSM Parameter Store in production)
| Variable | Purpose |
|---|---|
| `DATABASE_URL`, `REDIS_URL` | data stores |
| `JWT_SECRET` (32+ bytes) | signs access tokens |
| `ORIGIN_SECRET` | CloudFront sends it as `X-Origin-Secret`; requests without it get 404 |
| `TRUST_PROXY=1` | rightmost `X-Forwarded-For` is the client (one proxy: CloudFront) |
| `GOOGLE_CLIENT_IDS` | accepted OAuth client IDs for Sign in with Google (comma separated) |
| `APNS_KEY_PATH/KEY_ID/TEAM_ID/TOPIC/ENV` | iOS push (`ENV=sandbox` for Xcode builds, `production` otherwise) |
| `FCM_CREDENTIALS` | Android push (Firebase service-account JSON) |
| `S3_BUCKET`, `S3_REGION` | media (credentials come from the instance role) |
| `RETENTION_DAYS` | raw location history kept this long (default 400) |

## API (all under `/v1`, bearer access token unless noted)
- **Auth:** `POST auth/register|login|refresh|google` (no token), `auth/logout`, `GET auth/sessions`, `DELETE auth/sessions/{id}`, `POST auth/password`
- **Me:** `GET|PATCH|DELETE me`, `PUT|DELETE me/device`, `GET|POST|DELETE me/emergency-contacts`, `GET users/{id}`, `GET users/search?q=`
- **Circles (family groups):** `POST|GET circles`, `PATCH circles/{id}`, `POST circles/join`, `GET circles/{id}/members`, `DELETE circles/{id}/members/{uid}`, `PUT circles/{id}/sharing`, `PUT circles/{id}/members/{uid}/label`, `POST circles/{id}/invite/rotate`, `GET circles/{id}/events`
- **Places and tracking:** `POST|GET circles/{id}/places`, `PATCH|DELETE places/{id}`, `POST location`, `GET users/{id}/history|trips`
- **Safety:** `POST circles/{id}/sos|checkin|crash`, `POST circles/{id}/members/{uid}/ping`
- **Family lists:** `GET|POST circles/{id}/lists`, `DELETE lists/{id}`, `POST lists/{id}/items`, `PATCH|DELETE items/{id}`
- **Chat:** `GET|POST rooms`, `GET|POST rooms/{id}/messages`, `POST rooms/{id}/read`, `PATCH|DELETE messages/{id}`, `PUT|DELETE messages/{id}/reaction`, `POST messages/{id}/viewed`
- **Social:** `GET|POST friends`, `POST friends/{id}/accept`, `DELETE friends/{id}`, `POST posts`, `GET feed`, `GET users/{id}/posts`, `DELETE posts/{id}`, `PUT|DELETE posts/{id}/like`, `GET|POST posts/{id}/comments`, `DELETE comments/{id}`, `POST|GET stories`, `POST stories/{id}/view`, `GET stories/{id}/views`, `DELETE stories/{id}`
- **Media:** `POST media/upload` (purpose: avatar|chat|snap|post|story) returns a presigned PUT; `POST media/sign` returns a presigned GET if you may see it
- **Notifications:** `GET notifications`, `POST notifications/read`
- **Realtime:** `GET ws` (Authorization header). Client sends `{t:"loc"|"msg"|"typing"|"fg"|"ping", d}`; server sends `loc, msg, ack, typing, read, reaction, event, notif, presence, sharing, places, list, story_view, viewed, ping, error`.
- **Ops:** `GET /healthz`, `GET /readyz`, `GET /metrics` (loopback only)

## Behaviours worth knowing
- The app sends `{t:"fg", d:true|false}` as it enters/leaves the foreground. Foreground users get in-app frames only; everyone else also gets a push.
- Refresh tokens rotate; replaying an old one revokes that session.
- A password account whose email is later proven by Google is taken over by the Google user (password disabled, sessions revoked), which defeats pre-registration attacks.
- Postgres runs with `synchronous_commit=off`: an OS crash can lose the last ~200 ms of writes, never corrupt data.

## v2 endpoints
| Endpoint | Purpose |
|---|---|
| `GET /v1/users/{id}/timeline?from&to` | stays, drives and walks with events and route |
| `GET /v1/circles/{id}/driving?start` | weekly driving report, with the previous week |
| `POST /v1/users/{id}/watch` | ask a phone for frequent fixes while you look at it |
| `PUT /v1/users/{id}/alerts` | arrive/leave pushes about one person, on or off |
| `PUT /v1/circles/{id}/bubble` | share only an area for up to 6 hours |
| `POST/GET /v1/circles/{id}/journeys`, `DELETE /v1/journeys/{id}` | follow-my-journey |
| `PUT /v1/me/activity-token` | ActivityKit tokens for Live Activities |
| `GET/POST /v1/circles/{id}/pets`, `POST /v1/pets/{id}/care`, `DELETE /v1/pets/{id}` | pet care log |
| `GET/POST /v1/circles/{id}/gatherings`, `DELETE /v1/gatherings/{id}` | circle events |

`PATCH /v1/me` also accepts `phone`, which only circle members receive. `POST /v1/location` returns `watched`.


## More configuration
| Variable | Purpose |
|---|---|
| `PUBLIC_URL` | public address, used in emails, share pages and unsubscribe links |
| `ADMIN_EMAILS` | accounts with these emails get the admin console (`/admin`) |
| `MAIL_FROM`, `MAIL_REGION`, `MAIL_CONFIG_SET`, `MAIL_PER_SECOND` | SES sending |

## Public pages
`/admin` (console, needs an admin account), `/s/{token}` (live link), `/privacy`, `/terms`.

## Account lifecycle
Delete schedules removal in 7 days (sign in to cancel); the scheduler then erases database rows and S3 media.
Users can export their data. Admin actions are audit-logged.
