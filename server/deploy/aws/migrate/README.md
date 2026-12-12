# Moving Within to another AWS account

Goal: the same service, same address, in a different AWS account, with nobody signed out and nothing lost. Everything that
only **reads** keeps working throughout; **saving** (messages, posts, locations) pauses for a few minutes at the end and the apps
send it again by themselves, so people see a short delay, not an outage.

> Honest limits. This is the least-disruptive way for this architecture (one instance with Postgres, behind CloudFront), but
> it is not literally zero: for a minute or two while the address is handed over, a few requests can fail and are retried by
> the apps. The scripts were checked for syntax only: they have **not** been run against a second account. Rehearse steps 1 to 4
> first (they change nothing that is live), and run 40-cutover.sh when you are ready.

## What lives where

| Thing | Where | How it moves |
|---|---|---|
| Server, Postgres, Redis | one EC2 instance + EBS volume | rebuilt in the new account from the same CloudFormation template; data copied by `pg_dump`/`pg_restore` |
| Photos, voice notes, files | private S3 bucket | `aws s3 sync` between buckets (repeatable) |
| Secrets (sign-in key, APNs, FCM, Google, GIPHY) | SSM Parameter Store `/within/prod/*` | copied by script; **the sign-in key is copied so nobody is signed out** |
| HTTPS front door and address | CloudFront + ACM certificate (us-east-1) | new certificate in the new account; address handed over with the wildcard method (step 6) |
| Email | Amazon SES | new identity in the new account; **request production access there first** (new accounts start in the sandbox) |
| Releases from GitHub | OIDC role `within-github-deploy` | `cicd.yaml` deployed in the new account, then one repository variable changed (step 8) |
| Redis | caches and rate limits only | not copied |

Not tied to the account at all: the apps (they only know `https://within.keshavgarg.com`), the push keys (APNs/FCM belong to
Apple/Google), the domain (your DNS provider).

## Before you start
1. Sign in to both: `aws login --profile keshav` and `aws login --profile <new>`.
2. `cp env.example migrate.env` and fill it in. Create `../config.<new>.env` from `../config.env.example`
   (`AWS_PROFILE=<new>`, `EXPECTED_ACCOUNT=<new account id>`, the same APNs/Google/mail values).
3. Lower the DNS TTL of the address to 60 seconds a day before (so a mistake is quick to undo).
4. `./00-preflight.sh` and read what it says.

## The steps
1. **`./10-prepare-target.sh`**: copies the secrets, asks ACM for certificates for the address and for the wildcard, creates the
   email identity, and deploys the stack **without** the custom address. It prints DNS records to add (certificate validation and
   email DKIM). Add them, wait until the certificates show *Issued*, and request SES production access.
2. **Check the new server** at its CloudFront address: `curl <ApiUrl>/readyz` (and the admin console at `/admin`).
3. **`./20-sync-media.sh`**: first copy of the files. Run it again later; it only copies what is new.
4. **`./30-sync-db.sh rehearsal`**: a first copy of the database, to see it work and to time it. Look at the row counts it prints.
5. Rehearse as often as you like. Nothing live has changed. (CI still deploys to the **old** account until step 8.)
6. **Prepare the address hand-over (no gap).** CloudFront lets only one distribution own a name, and it does not move a name
   between accounts while it is in use. The documented way around it is a wildcard:
   a) In the new account give the distribution the wildcard name:
      `cd .. && CONFIG_FILE=config.<new>.env ALIAS_DOMAIN='*.keshavgarg.com' ATTACH_ALIAS=yes ./deploy.sh`
      (it uses the wildcard certificate from step 1). A specific name always beats a wildcard, so nothing changes yet.
   b) Check `aws --profile <old> cloudfront list-conflicting-aliases` is not needed; the wildcard does not conflict.
7. **`./40-cutover.sh`**, step by step: it checks the new server, turns **read-only on** at the old service, waits, copies the
   last files and the database (`30-sync-db.sh final`), points the new server's links at the real address, and then (by hand, as
   it prints) you remove the address from the old distribution: from that moment the new distribution's wildcard answers.
   Finally attach the real name to the new distribution (`deploy.sh` without `ALIAS_DOMAIN`) and remove the wildcard if you like.
   Read-only is switched **off** at the new service by the script (the copy carries the old "on").
8. **Releases from GitHub:** deploy `../cicd.yaml` in the new account (the command is in `../README.md`), then in GitHub
   (Settings → Secrets and variables → Actions → Variables) change `AWS_ROLE_ARN` to the new role. Until then pushes deploy to the old account.
9. Watch the console (App installs, Dashboard) and the logs (`aws ssm start-session --target <instance>`; `journalctl -u within -f`).
10. Keep the old account **a week**, with read-only on and the instance stopped (not deleted). Then run `./20-sync-media.sh --finish`
    and `../teardown.sh` in the old account. The data volume and the bucket are set to keep a snapshot / be retained.

## Rolling back
Before step 8 everything is reversible: turn read-only **off** at the old service (`Console → App settings → Moving the server →
off`, or the same SQL the scripts use), and re-attach the address to the old distribution (`../deploy.sh` in the old account).
Anything saved at the new service after the cutover would then be missing at the old one, so roll back quickly or not at all.

## What the apps do meanwhile
- Reading continues. Writes during read-only get `503 {"error":"read_only"}` with `Retry-After`; the chat outbox keeps the
  message queued and the location queue keeps the points, and both send again.
- Location points sent over the live socket during the window are not paused and may be lost (a few minutes of trail).
- Nobody is signed out: the sign-in key and all sessions (in the database) move with the data.
