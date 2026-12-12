#!/usr/bin/env bash
# Step 1: build the new account's copy: secrets, certificate, email identity, then the same stack, with no custom address yet.
. "$(dirname "$0")/lib.sh"
need_accounts
CFG="$HERE/../config.$DST_PROFILE.env"
[ -f "$CFG" ] || { echo "Create $CFG from ../config.env.example, with AWS_PROFILE=$DST_PROFILE and EXPECTED_ACCOUNT=$DST_ACCOUNT"; exit 1; }
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT

echo "== copying secrets (never printed). New passwords are made for the database and cache; the sign-in key is copied so nobody is signed out"
# DB/Redis passwords belong to the new databases, the origin secret to the new distribution, and PUBLIC_URL to the new address.
skip='^(DB_PASSWORD|REDIS_PASSWORD|ORIGIN_SECRET|PUBLIC_URL)$'
for name in $(src ssm describe-parameters --parameter-filters "Key=Path,Option=Recursive,Values=$PFX" --query 'Parameters[].Name' --output text); do
  key="${name#$PFX/}"; [[ "$key" =~ $skip ]] && continue
  type=$(src ssm get-parameter --name "$name" --query Parameter.Type --output text)
  src ssm get-parameter --name "$name" --with-decryption --query Parameter.Value --output text > "$tmp/$key"
  dst ssm put-parameter --name "$name" --type "$type" --value "file://$tmp/$key" --overwrite >/dev/null && echo "   $key"
done

echo "== certificate for the address (DNS validation; add the records it prints at your DNS provider)"
for d in "$DOMAIN" "$ZONE_WILDCARD"; do
  arn=$(dst --region us-east-1 acm list-certificates --query "CertificateSummaryList[?DomainName=='$d'].CertificateArn | [0]" --output text)
  if [ -z "$arn" ] || [ "$arn" = None ]; then arn=$(dst --region us-east-1 acm request-certificate --domain-name "$d" --validation-method DNS --query CertificateArn --output text); sleep 5; fi
  echo "   $d -> $arn"
  dst --region us-east-1 acm describe-certificate --certificate-arn "$arn" --query 'Certificate.DomainValidationOptions[].ResourceRecord.[Name,Value]' --output text | sed 's/^/      add CNAME: /'
done

echo "== email identity (Amazon SES)"
MAIL_DOMAIN=$(src ssm get-parameter --name "$PFX/MAIL_DOMAIN" --query Parameter.Value --output text 2>/dev/null || echo "$DOMAIN")
dst sesv2 create-email-identity --email-identity "$MAIL_DOMAIN" >/dev/null 2>&1 || true
dst sesv2 get-email-identity --email-identity "$MAIL_DOMAIN" --query 'DkimAttributes.Tokens' --output text | tr '\t' '\n' | sed "s/^/      add CNAME: &._domainkey.$MAIL_DOMAIN -> &.dkim.amazonses.com   # /;s/ # .*//"
echo "   NEW SES accounts start in the sandbox: request production access in the destination account before the cutover."

echo "== the stack, with no custom address yet (so nothing about the live service changes)"
( cd "$HERE/.." && CONFIG_FILE="config.$DST_PROFILE.env" ATTACH_ALIAS=no ./deploy.sh )
echo "== new server: $(stack_out "$DST_PROFILE" ApiUrl)"
