#!/bin/bash
# Builds /run/within/env (and key files) from SSM Parameter Store. Runs as root before the app and data services.
set -euo pipefail
. /opt/within/bootstrap.env
D=/run/within
install -d -m 0750 -o root -g within "$D"
# The shared secret between the API and the media server is made on the instance and never leaves it.
[ -s /opt/within/sfu.secret ] || (umask 077; head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n' > /opt/within/sfu.secret)
SFU_SECRET=$(cat /opt/within/sfu.secret)
# Phones send call audio straight to the instance, so the media server must advertise the public address.
IMDS=$(curl -fsS -X PUT http://169.254.169.254/latest/api/token -H 'X-aws-ec2-metadata-token-ttl-seconds: 60')
PUBLIC_IP=$(curl -fsS -H "X-aws-ec2-metadata-token: $IMDS" http://169.254.169.254/latest/meta-data/public-ipv4)
umask 027
(umask 077; printf 'SFU_SECRET=%s\nANNOUNCED_IP=%s\n' "$SFU_SECRET" "$PUBLIC_IP" > "$D/sfu.env")
JSON=$(aws ssm get-parameters-by-path --region "$S3_REGION" --path "$PARAM_PREFIX/" --with-decryption --output json)
get() { echo "$JSON" | jq -r --arg n "$PARAM_PREFIX/$1" '.Parameters[] | select(.Name==$n) | .Value'; }
{
  # Simple values only (no newlines): everything except the multi-line key files.
  echo "$JSON" | jq -r --arg p "$PARAM_PREFIX/" '.Parameters[] | select(.Name != ($p+"APNS_KEY") and .Name != ($p+"FCM_JSON"))
      | select(.Value | contains("\n") | not) | (.Name | ltrimstr($p)) + "=" + .Value'
  # database and cache memory follow the size of the machine, so a bigger instance is used without editing anything
  if [ "$(awk '/MemTotal/{print $2}' /proc/meminfo)" -gt 3000000 ]; then
    printf 'PG_SHARED_BUFFERS=768MB\nPG_CACHE=2GB\nPG_WORK_MEM=8MB\nREDIS_MAXMEMORY=384mb\n'
  else
    printf 'PG_SHARED_BUFFERS=320MB\nPG_CACHE=900MB\nPG_WORK_MEM=4MB\nREDIS_MAXMEMORY=256mb\n'
  fi
  echo "SFU_URL=http://127.0.0.1:4443"
  echo "SFU_SECRET=$SFU_SECRET"
  echo "ADDR=:80"
  echo "TRUST_PROXY=1"
  echo "S3_BUCKET=$S3_BUCKET"
  echo "S3_REGION=$S3_REGION"
  echo "DATABASE_URL=postgres://within:$(get DB_PASSWORD)@127.0.0.1:5432/within?sslmode=disable"
  echo "REDIS_URL=redis://:$(get REDIS_PASSWORD)@127.0.0.1:6379/0"
} > "$D/env.tmp"
if [ -n "$(get APNS_KEY)" ]; then get APNS_KEY > "$D/apns.p8"; echo "APNS_KEY_PATH=$D/apns.p8" >> "$D/env.tmp"; fi
if [ -n "$(get FCM_JSON)" ]; then get FCM_JSON > "$D/fcm.json"; echo "FCM_CREDENTIALS=$D/fcm.json" >> "$D/env.tmp"; fi
chown root:within "$D"/* 2>/dev/null || true
chmod 0640 "$D"/* 2>/dev/null || true
chown root:root "$D/sfu.env" && chmod 0600 "$D/sfu.env"
mv "$D/env.tmp" "$D/env"
