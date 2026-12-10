# Setup checklist

Everything here is a one-time setup. Secrets are never committed: they live in AWS Parameter Store (server) or in
git-ignored files on the build machine (app).

## 1. Server on AWS (already deployed)
- Log in: `aws login --profile keshav`, then `cd server/deploy/aws && ./deploy.sh` (infrastructure, secrets, release).
- Admin: set `ADMIN_EMAILS` in `server/deploy/aws/config.env` (done for the owner). More admins are added in the
  console at `/admin`, Admins tab.
- Email: SES sender `noreply.within@gmail.com` is verified and out of the sandbox.

## 2. GitHub: push, CI and automatic deploys
- Remote: `git@github.com-personal:keshavgarg24/within.git` (personal SSH alias only).
- Deploy role: `aws cloudformation deploy --stack-name within-cicd --template-file server/deploy/aws/cicd.yaml
  --capabilities CAPABILITY_NAMED_IAM --parameter-overrides GitHubRepo=keshavgarg24/within --profile keshav`.
  Its output `RoleArn` goes into GitHub: Settings, Secrets and variables, Actions, Variables, `AWS_ROLE_ARN`.
- GitHub: Settings, Environments, create `production` (optionally require your approval).
- After that every push to `main` that touches `server/` is tested, built and deployed.

## 3. Push notifications
- iOS: the APNs key (`AuthKey_9AAS66F9RK.p8`, key id `9AAS66F9RK`, team `WZJ85J7B92`) is already on the server.
  Dev-signed builds use `APNS_ENV=sandbox`; TestFlight/App Store builds need `production`.
- Android: Firebase project `within-app-8be43`, Android app `com.consumer.within`.
  1. `app/google-services.json` (git-ignored) is used at build time.
  2. The server needs a service-account key: Firebase console, Project settings, Service accounts, Generate new
     private key. Save it as `server/deploy/secrets/fcm.json`, set `FCM_JSON_FILE=../secrets/fcm.json` in
     `config.env`, run `./deploy.sh`.

## 4. Google sign-in
Google Cloud console (project `within-app-8be43`), APIs and services, Credentials:
- OAuth client "Web application": its client ID goes to the server (`GOOGLE_CLIENT_IDS`) and the app (`GOOGLE_WEB_CLIENT_ID`).
- OAuth client "iOS" with the iOS bundle id: its client ID goes to `GOOGLE_IOS_CLIENT_ID` and `GOOGLE_CLIENT_IDS`.
- OAuth client "Android" with package `com.consumer.within` and the SHA-1 of the release key
  (`keytool -list -v -keystore ~/.within-keys/within-release.jks -alias within`).

## 5. Identifiers
- Android package: `com.consumer.within`. iOS bundle id: `com.keshavgarg.within` (Apple does not allow new
  `com.apple.*` identifiers; to change the iOS id, change it in `app/app.config.ts` and `APNS_TOPIC`).

## 6. Builds
See `app/README.md`. Android uses the release key in `~/.within-keys` (back it up).
