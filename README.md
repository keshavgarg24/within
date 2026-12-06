# Within

A private family safety + social app: live location circles (Life360-style), chat (WhatsApp-style), snaps and stories
(Snapchat-style) and a feed (Instagram-style). Not published to any store; installed directly on our own phones.

| Folder | What |
|---|---|
| `server/` | Go API + realtime server, deploy scripts (`server/deploy/aws`) |
| `app/` | React Native mobile app (iOS + Android) |
| `docs/` | design spec, plans, [architecture](docs/ARCHITECTURE.md) |
| `.github/workflows/` | CI (tests) and CD (deploy to AWS on push to `main`) |

Brand: `#a63d60` with white text. Git hooks (`git config core.hooksPath .githooks`) enforce the committer identity and block secrets.

## CI/CD
Every push to `main` that touches `server/` runs tests, then deploys to AWS (build -> S3 -> Systems Manager).
Pull requests run tests only. GitHub needs one repository variable: `AWS_ROLE_ARN` (see `server/deploy/aws/README.md`).
