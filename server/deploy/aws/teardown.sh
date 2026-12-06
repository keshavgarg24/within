#!/usr/bin/env bash
# Deletes the Within stack (instance, CloudFront, role). The data volume is snapshotted and the media bucket is
# retained; delete those by hand if you really want everything gone.
set -euo pipefail
cd "$(dirname "$0")"; set -a; . ./config.env; set +a
export AWS_PROFILE AWS_DEFAULT_REGION="$AWS_REGION" AWS_PAGER=""
read -r -p "Delete stack within-prod in $AWS_REGION? type 'delete': " a; [ "$a" = delete ] || exit 1
aws cloudformation delete-stack --stack-name within-prod
aws cloudformation wait stack-delete-complete --stack-name within-prod
echo "stack deleted (bucket retained, volume snapshotted, SSM parameters under /within/prod kept)"
