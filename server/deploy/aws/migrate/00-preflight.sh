#!/usr/bin/env bash
# Checks everything that must be true before starting. Changes nothing.
. "$(dirname "$0")/lib.sh"
need_accounts
echo "from account $SRC_ACCOUNT ($SRC_PROFILE)  to account $DST_ACCOUNT ($DST_PROFILE), region $AWS_REGION"
for t in aws jq python3 curl; do command -v $t >/dev/null || { echo "missing tool: $t"; exit 1; }; done
echo "source stack:   $(stack_out "$SRC_PROFILE" ApiUrl) (instance $(stack_out "$SRC_PROFILE" InstanceId))"
if dst cloudformation describe-stacks --stack-name "$STACK" >/dev/null 2>&1; then echo "destination already has stack $STACK (fine if this is a re-run)"; else echo "destination has no stack yet (expected before step 1)"; fi
echo "-- things that live in the destination account and must be set up (steps 1 and 2 do most of it):"
cert=$(dst --region us-east-1 acm list-certificates --certificate-statuses ISSUED --query "CertificateSummaryList[?DomainName=='$ZONE_WILDCARD'||DomainName=='$DOMAIN'].DomainName" --output text)
[ -n "$cert" ] && echo "   ACM certificate issued for: $cert" || echo "   ! no issued ACM certificate for $DOMAIN or $ZONE_WILDCARD in us-east-1 yet"
dst sesv2 get-account --query '{production:ProductionAccessEnabled,sending:SendingEnabled}' --output text 2>/dev/null | sed 's/^/   SES (production access, sending): /' || echo "   ! SES not reachable"
echo "-- source secrets that will be copied:"
src ssm describe-parameters --parameter-filters "Key=Path,Option=Recursive,Values=$PFX" --query 'Parameters[].Name' --output text | tr '\t' '\n' | sed 's/^/   /'
