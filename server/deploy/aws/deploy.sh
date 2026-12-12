#!/usr/bin/env bash
# Deploys Within to AWS: secrets -> CloudFormation stack -> build -> upload -> install on the instance -> smoke test.
# Safe to re-run: secrets are created once, the stack is updated in place, the release is replaced.
set -euo pipefail
cd "$(dirname "$0")"
# CONFIG_FILE lets the same script deploy to another AWS account (see migrate/): CONFIG_FILE=config.new-account.env ./deploy.sh
CONFIG="${CONFIG_FILE:-config.env}"
[ -f "$CONFIG" ] || { echo "Create $CONFIG from config.env.example"; exit 1; }
set -a; . "./$CONFIG"; set +a
export AWS_PROFILE AWS_REGION AWS_DEFAULT_REGION="$AWS_REGION" AWS_PAGER=""
STACK=within-prod
PFX=/within/prod

aws sts get-caller-identity --query Account --output text >/dev/null 2>&1 \
  || { echo "AWS credentials are not valid. Run: aws login --profile $AWS_PROFILE"; exit 1; }
ACCOUNT=$(aws sts get-caller-identity --query Account --output text)
if [ -n "${EXPECTED_ACCOUNT:-}" ] && [ "$ACCOUNT" != "$EXPECTED_ACCOUNT" ]; then
  echo "Logged in to account $ACCOUNT but config.env expects $EXPECTED_ACCOUNT. Aborting."; exit 1
fi
echo "== account $ACCOUNT, region $AWS_REGION, profile $AWS_PROFILE"

param_exists() { aws ssm get-parameter --name "$PFX/$1" >/dev/null 2>&1; }
put() { # name, type, value-or-file://path, [overwrite]
  local args=(--name "$PFX/$1" --type "$2" --value "$3")
  [ "${4:-}" = overwrite ] && args+=(--overwrite)
  aws ssm put-parameter "${args[@]}" >/dev/null
}
gen() { openssl rand -hex "$1"; }

echo "== secrets"
for s in "DB_PASSWORD 16" "REDIS_PASSWORD 16" "JWT_SECRET 32" "ORIGIN_SECRET 24"; do
  set -- $s
  param_exists "$1" || { put "$1" SecureString "$(gen "$2")"; echo "   created $1"; }
done
[ -n "${APNS_KEY_FILE:-}" ] && [ -f "$APNS_KEY_FILE" ] && put APNS_KEY SecureString "file://$APNS_KEY_FILE" overwrite
[ -n "${FCM_JSON_FILE:-}" ] && [ -f "$FCM_JSON_FILE" ] && put FCM_JSON SecureString "file://$FCM_JSON_FILE" overwrite
for k in APNS_KEY_ID APNS_TEAM_ID APNS_TOPIC APNS_ENV GOOGLE_CLIENT_IDS GOOGLE_WEB_CLIENT_ID ADMIN_EMAILS MAIL_FROM MAIL_REGION MAIL_PER_SECOND MAIL_DOMAIN; do
  v="${!k:-}"; [ -n "$v" ] && put "$k" String "$v" overwrite
done
# The REG limit stays at its safe default (10/hour/IP) unless you explicitly raise it for a load test.

echo "== network"
VPC=$(aws ec2 describe-vpcs --filters Name=is-default,Values=true --query 'Vpcs[0].VpcId' --output text)
[ "$VPC" != None ] || { echo "No default VPC in $AWS_REGION"; exit 1; }
read -r SUBNET AZ < <(aws ec2 describe-subnets --filters Name=vpc-id,Values="$VPC" Name=default-for-az,Values=true \
  --query 'sort_by(Subnets,&AvailabilityZone)[0].[SubnetId,AvailabilityZone]' --output text)
PL=$(aws ec2 describe-managed-prefix-lists --filters Name=prefix-list-name,Values=com.amazonaws.global.cloudfront.origin-facing \
  --query 'PrefixLists[0].PrefixListId' --output text)
echo "   vpc=$VPC subnet=$SUBNET az=$AZ prefix-list=$PL"

# keep the image the running server was built from; only a brand-new stack takes the latest one
AMI=$(aws ec2 describe-instances --filters Name=tag:aws:cloudformation:stack-name,Values="$STACK" Name=instance-state-name,Values=running,stopped \
  --query 'Reservations[0].Instances[0].ImageId' --output text 2>/dev/null || true)
if [ -z "$AMI" ] || [ "$AMI" = None ]; then
  AMI=$(aws ssm get-parameter --name /aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-arm64 --query Parameter.Value --output text)
fi

echo "== stack ($STACK)"
# A stack that failed on first creation sits in ROLLBACK_COMPLETE and cannot be updated: remove it first.
if [ "$(aws cloudformation describe-stacks --stack-name "$STACK" --query 'Stacks[0].StackStatus' --output text 2>/dev/null || true)" = ROLLBACK_COMPLETE ]; then
  echo "   removing previously failed stack"
  aws cloudformation delete-stack --stack-name "$STACK"
  aws cloudformation wait stack-delete-complete --stack-name "$STACK"
fi
# The custom address is attached once its certificate has been issued (it needs the DNS records first).
DOMAIN="${DOMAIN:-within.keshavgarg.com}"
# While moving to another account the new distribution first answers to a wildcard name (ALIAS_DOMAIN='*.example.com') and only
# later to the real one, and ATTACH_ALIAS=no keeps it off the custom name until the cutover. Normal deploys need none of these.
ALIAS_DOMAIN="${ALIAS_DOMAIN:-$DOMAIN}"; CERT_DOMAIN="${CERT_DOMAIN:-$ALIAS_DOMAIN}"; ATTACH_ALIAS="${ATTACH_ALIAS:-yes}"
CERT=$(aws acm list-certificates --region us-east-1 --certificate-statuses ISSUED \
  --query "CertificateSummaryList[?DomainName=='$CERT_DOMAIN'].CertificateArn | [0]" --output text)
if [ -z "$CERT" ] || [ "$CERT" = None ]; then
  echo "   certificate for $CERT_DOMAIN is not issued yet: deploying without the custom address"; CERT=""
fi
[ "$ATTACH_ALIAS" = yes ] || { echo "   ATTACH_ALIAS=no: the custom address is left off"; CERT=""; }
# Keep the size the server already has unless INSTANCE_TYPE asks for another (AWS free-plan accounts cannot go above small).
if [ -z "${INSTANCE_TYPE:-}" ]; then
  INSTANCE_TYPE=$(aws cloudformation describe-stacks --stack-name "$STACK" --query "Stacks[0].Parameters[?ParameterKey=='InstanceType'].ParameterValue | [0]" --output text 2>/dev/null || true)
  { [ -z "$INSTANCE_TYPE" ] || [ "$INSTANCE_TYPE" = None ]; } && INSTANCE_TYPE=t4g.small
fi
ORIGIN_SECRET=$(aws ssm get-parameter --name "$PFX/ORIGIN_SECRET" --with-decryption --query Parameter.Value --output text)
aws cloudformation deploy --stack-name "$STACK" --template-file template.yaml \
  --capabilities CAPABILITY_IAM --no-fail-on-empty-changeset \
  --parameter-overrides AmiId="$AMI" VpcId="$VPC" SubnetId="$SUBNET" AvailabilityZone="$AZ" CloudFrontPrefixListId="$PL" \
    OriginSecret="$ORIGIN_SECRET" ParamPrefix="$PFX" InstanceType="$INSTANCE_TYPE" \
    DomainName="${CERT:+$ALIAS_DOMAIN}" CertificateArn="$CERT"
# Links in emails and the public share page need the address people reach the server at.
URL=$(aws cloudformation describe-stacks --stack-name "$STACK" --query "Stacks[0].Outputs[?OutputKey=='ApiUrl'].OutputValue" --output text)
[ -n "$CERT" ] && [ "$ALIAS_DOMAIN" = "$DOMAIN" ] && URL="https://$DOMAIN"
[ -n "$URL" ] && put PUBLIC_URL String "$URL" overwrite
echo "== release"
exec ./release.sh
