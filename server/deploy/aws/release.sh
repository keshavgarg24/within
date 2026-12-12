#!/usr/bin/env bash
# Builds the server for the instance (linux/arm64), uploads it and installs it through Systems Manager, then smoke-tests.
# Used by deploy.sh (manual) and by GitHub Actions (CI/CD). Needs valid AWS credentials in the environment.
#   env: AWS_REGION (default ap-southeast-2), STACK (default within-prod)
set -euo pipefail
cd "$(dirname "$0")"
export AWS_REGION="${AWS_REGION:-ap-southeast-2}" AWS_DEFAULT_REGION="${AWS_REGION:-ap-southeast-2}" AWS_PAGER=""
STACK="${STACK:-within-prod}"

out() { aws cloudformation describe-stacks --stack-name "$STACK" --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text; }
BUCKET=$(out BucketName); INSTANCE=$(out InstanceId); URL=$(out ApiUrl)
[ -n "$BUCKET" ] && [ -n "$INSTANCE" ] || { echo "stack $STACK has no outputs; run deploy.sh first"; exit 1; }

SHA="${GITHUB_SHA:-$(git rev-parse HEAD 2>/dev/null || echo local)}"
echo "== build (linux/arm64)"
WORK=$(mktemp -d); trap 'rm -rf "$WORK"' EXIT
( cd ../.. && GOOS=linux GOARCH=arm64 CGO_ENABLED=0 go build -trimpath -ldflags "-s -w -X within/server/internal/api.Commit=${SHA:0:7}" -o "$WORK/within" ./cmd/within )
cp release/* "$WORK/"
mkdir "$WORK/sfu" && cp ../../sfu/index.mjs ../../sfu/package.json ../../sfu/package-lock.json "$WORK/sfu/"
REL="within-$(date -u +%Y%m%d-%H%M%S)-${SHA:0:7}.tar.gz"
tar -C "$WORK" -czf "$WORK/$REL" within compose.yml load-env.sh backup.sh install.sh within.service within-data.service within-backup.service within-backup.timer sfu sfu-compose.yml within-sfu.service
aws s3 cp "$WORK/$REL" "s3://$BUCKET/deploy/$REL" --only-show-errors

echo "== waiting for the instance to register with Systems Manager"
for i in $(seq 1 60); do
  [ "$(aws ssm describe-instance-information --filters Key=InstanceIds,Values="$INSTANCE" --query 'length(InstanceInformationList)' --output text)" = 1 ] && break
  sleep 5
done

echo "== installing release $REL"
CMD=$(aws ssm send-command --instance-ids "$INSTANCE" --document-name AWS-RunShellScript --timeout-seconds 900 \
  --parameters "commands=[\"set -e\",\"rm -rf /opt/within/rel && mkdir -p /opt/within/rel\",\"aws s3 cp s3://$BUCKET/deploy/$REL /opt/within/rel.tgz --region $AWS_REGION --only-show-errors\",\"tar -C /opt/within/rel -xzf /opt/within/rel.tgz\",\"/opt/within/rel/install.sh\"]" \
  --query Command.CommandId --output text)
for i in $(seq 1 180); do
  STATUS=$(aws ssm get-command-invocation --command-id "$CMD" --instance-id "$INSTANCE" --query Status --output text 2>/dev/null || echo Pending)
  case "$STATUS" in Success|Failed|Cancelled|TimedOut) break;; esac; sleep 5
done
aws ssm get-command-invocation --command-id "$CMD" --instance-id "$INSTANCE" --query StandardOutputContent --output text | tail -5
if [ "$STATUS" != Success ]; then
  aws ssm get-command-invocation --command-id "$CMD" --instance-id "$INSTANCE" --query StandardErrorContent --output text | tail -20
  echo "install failed ($STATUS)"; exit 1
fi

echo "== smoke test $URL"
for i in $(seq 1 30); do [ "$(curl -s -o /dev/null -w '%{http_code}' "$URL/healthz")" = 200 ] && break; sleep 5; done
[ "$(curl -s "$URL/healthz")" = ok ] || { echo "healthz failed"; exit 1; }
[ "$(curl -s -o /dev/null -w '%{http_code}' "$URL/v1/me")" = 401 ] || { echo "unexpected /v1/me status"; exit 1; }
echo "released $REL -> $URL"
