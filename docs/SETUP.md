# Setup checklist

Everything here is a one-time setup. Secrets are never committed: they live in AWS Parameter Store (server) or in
git-ignored files on the build machine (app).

## 1. Server on AWS (already deployed)
- Log in: `aws login --profile keshav`, then `cd server/deploy/aws && ./deploy.sh` (infrastructure, secrets, release).
- Admin: set `ADMIN_EMAILS` in `server/deploy/aws/config.env` (done for the owner). More admins are added in the
  console at `/admin`, Admins tab.
- Email: for a `gmail.com` sender, send through Gmail itself, otherwise inboxes treat it as spam. Turn on 2-Step
  Verification for `noreply.within@gmail.com`, create an App Password, and store it (you type it, it is never in git):
  `aws ssm put-parameter --name /within/prod/SMTP_PASSWORD --type SecureString --overwrite --value '<app password>' --profile keshav --region ap-southeast-2`
  then run `server/deploy/aws/release.sh`. Without it, mail goes through Amazon SES. A domain of your own with SES
  DKIM is the long-term option.

## 2. GitHub: CI and automatic deploys (already set up)
- Remote: `git@github.com-personal:keshavgarg24/within.git` (personal SSH alias only).
- The deploy role `within-github-deploy` comes from the `within-cicd` stack (`server/deploy/aws/cicd.yaml`) and only
  trusts this repository's `main` branch. The workflow already names it; nothing to configure in GitHub.

## 3. Push notifications
- iOS: the APNs key (`AuthKey_9AAS66F9RK.p8`, key id `9AAS66F9RK`, team `WZJ85J7B92`) is already on the server.
  Dev-signed builds use `APNS_ENV=sandbox`; TestFlight/App Store builds need `production`.
- Android: Firebase project `within-app-8be43`, Android app `com.consumer.within`.
  1. `app/google-services.json` (git-ignored) is used at build time.
  2. The server's service-account key is saved as `server/deploy/secrets/fcm.json` (git-ignored) and stored in
     Parameter Store by `deploy.sh` (already done).

## 4. Google sign-in
Google Cloud console (project `within-app-8be43`), APIs and services, Credentials:
- OAuth client "Web application": its client ID goes to the server (`GOOGLE_CLIENT_IDS`) and the app (`GOOGLE_WEB_CLIENT_ID`).
- OAuth client "iOS" with the iOS bundle id: its client ID goes to `GOOGLE_IOS_CLIENT_ID` and `GOOGLE_CLIENT_IDS`.
- OAuth client "Android" with package `com.consumer.within` and the SHA-1 of the release key
  (`6F:74:9F:C8:F0:91:0D:E1:9E:13:CA:AE:52:5A:F7:0C:44:0A:36:82`; also add it to the Android app in Firebase).

## 5. Identifiers
- Android package: `com.consumer.within`. iOS bundle id: `com.keshavgarg.within` (Apple does not allow new
  `com.apple.*` identifiers; to change the iOS id, change it in `app/app.config.ts` and `APNS_TOPIC`).

## 6. Builds
See `app/README.md`. Android uses the release key in `~/.within-keys` (back it up).
