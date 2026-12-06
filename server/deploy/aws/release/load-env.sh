#!/bin/bash
# Builds /run/within/env (and key files) from SSM Parameter Store. Runs as root before the app and data services.
set -euo pipefail
. /opt/within/bootstrap.env
D=/run/within
install -d -m 0750 -o root -g within "$D"
umask 027
JSON=$(aws ssm get-parameters-by-path --region "$S3_REGION" --path "$PARAM_PREFIX/" --with-decryption --output json)
get() { echo "$JSON" | jq -r --arg n "$PARAM_PREFIX/$1" '.Parameters[] | select(.Name==$n) | .Value'; }
{
  # Simple values only (no newlines): everything except the multi-line key files.
  echo "$JSON" | jq -r --arg p "$PARAM_PREFIX/" '.Parameters[] | select(.Name != ($p+"APNS_KEY") and .Name != ($p+"FCM_JSON"))
      | select(.Value | contains("\n") | not) | (.Name | ltrimstr($p)) + "=" + .Value'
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
mv "$D/env.tmp" "$D/env"
