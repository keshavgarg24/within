#!/bin/bash
# Nightly logical backup of Postgres to S3 (kept 30 days by the bucket lifecycle rule).
set -euo pipefail
. /opt/within/bootstrap.env
F="backups/within-$(date -u +%F).sql.gz"
docker exec within-db-1 pg_dump -U within -d within | gzip | aws s3 cp - "s3://$S3_BUCKET/$F" --region "$S3_REGION" --storage-class STANDARD_IA
echo "backup uploaded: $F"
