# AWS deployment

Architecture: CloudFront (free HTTPS address `dxxxx.cloudfront.net`, WebSocket capable) -> one t4g.small instance
running the Go server, Postgres and Redis. Media lives in a private S3 bucket (app uploads/downloads via presigned URLs).
Secrets live in SSM Parameter Store (`/within/prod/*`), never in the repo. No SSH: use Systems Manager.

Approximate monthly cost (ap-southeast-2): instance ~$12, 12+20 GB disks ~$3, snapshots ~$1, CloudFront/S3/SSM within free tiers for
a private group. Delete everything with `teardown.sh`.

## One-time
1. `aws login --profile keshav` (or any profile) and put it in `config.env` (`AWS_PROFILE`).
2. Fill `config.env` (APNs ids are already set; add `GOOGLE_CLIENT_IDS` after creating the OAuth clients).
3. `./deploy.sh`  -> prints the API URL. Paste it into the app config.

## Each update
`./deploy.sh` again (about 2 minutes). The server restarts; sockets reconnect.

## Operate
- Shell on the box: `aws ssm start-session --target <InstanceId>`
- Logs: `journalctl -u within -f`; metrics: `curl localhost/metrics` on the box
- Restore a backup: `aws s3 cp s3://<bucket>/backups/within-DATE.sql.gz - | gunzip | docker exec -i within-db-1 psql -U within within`

## CI/CD (GitHub Actions)
Pushes to `main` that change `server/` run the tests and then `release.sh` with the AWS role `within-github-deploy`
(OIDC, no stored keys; only `refs/heads/main` of `keshavgarg24/within` can assume it).
One-time setup after the first push:
1. Stack (already created): `aws cloudformation deploy --stack-name within-cicd --template-file cicd.yaml --capabilities CAPABILITY_NAMED_IAM --parameter-overrides BucketName=<bucket> InstanceId=<instance>`
2. GitHub repo > Settings > Secrets and variables > Actions > Variables: add `AWS_ROLE_ARN` = the stack's `RoleArn` output.
3. GitHub repo > Settings > Environments: create `production` (optionally require your approval).
