#!/usr/bin/env bash
# Shared helpers for the migration scripts. Read the README first.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
[ -f "$HERE/migrate.env" ] || { echo "Create migrate.env from env.example"; exit 1; }
set -a; . "$HERE/migrate.env"; set +a
export AWS_PAGER="" AWS_DEFAULT_REGION="$AWS_REGION"
STACK="${STACK:-within-prod}"
PFX=/within/prod

acct() { aws --profile "$1" sts get-caller-identity --query Account --output text; }
src() { aws --profile "$SRC_PROFILE" --region "$AWS_REGION" "$@"; }
dst() { aws --profile "$DST_PROFILE" --region "$AWS_REGION" "$@"; }
stack_out() { # profile, key
  aws --profile "$1" --region "$AWS_REGION" cloudformation describe-stacks --stack-name "$STACK" \
    --query "Stacks[0].Outputs[?OutputKey=='$2'].OutputValue" --output text
}
need_accounts() {
  SRC_ACCOUNT=$(acct "$SRC_PROFILE") || { echo "Not signed in to $SRC_PROFILE (aws login --profile $SRC_PROFILE)"; exit 1; }
  DST_ACCOUNT=$(acct "$DST_PROFILE") || { echo "Not signed in to $DST_PROFILE (aws login --profile $DST_PROFILE)"; exit 1; }
  [ "$SRC_ACCOUNT" != "$DST_ACCOUNT" ] || { echo "Both profiles point at account $SRC_ACCOUNT: that is not a move"; exit 1; }
}

# ssm_run <profile> <instance> <command...>: runs shell commands on the instance through Systems Manager (no SSH) and prints
# the output. Returns non-zero if the command failed.
ssm_run() {
  local profile="$1" inst="$2"; shift 2
  local json id status
  json=$(python3 -c 'import json,sys; print(json.dumps({"commands": sys.argv[1:]}))' "$@")
  id=$(aws --profile "$profile" --region "$AWS_REGION" ssm send-command --instance-ids "$inst" --document-name AWS-RunShellScript \
        --timeout-seconds 3000 --parameters "$json" --query Command.CommandId --output text)
  for _ in $(seq 1 600); do
    status=$(aws --profile "$profile" --region "$AWS_REGION" ssm get-command-invocation --command-id "$id" --instance-id "$inst" --query Status --output text 2>/dev/null || echo Pending)
    case "$status" in Success|Failed|Cancelled|TimedOut) break;; esac
    sleep 5
  done
  aws --profile "$profile" --region "$AWS_REGION" ssm get-command-invocation --command-id "$id" --instance-id "$inst" --query StandardOutputContent --output text | tail -20
  if [ "$status" != Success ]; then
    aws --profile "$profile" --region "$AWS_REGION" ssm get-command-invocation --command-id "$id" --instance-id "$inst" --query StandardErrorContent --output text | tail -20
    return 1
  fi
}

# set_read_only <profile> <instance> on|off: flips the setting straight in the database on that server (the console does the same).
set_read_only() {
  ssm_run "$1" "$2" "docker exec within-db-1 psql -U within -d within -c \"INSERT INTO app_config(key,value) VALUES('read_only','$3') ON CONFLICT (key) DO UPDATE SET value='$3', updated_at=now()\""
}
