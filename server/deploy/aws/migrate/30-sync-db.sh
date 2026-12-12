#!/usr/bin/env bash
# Step 4 and step 7: copy the database. Usage: ./30-sync-db.sh rehearsal   (while the old service is fully live: nothing is
# stopped, the copy is as of this moment)   or   ./30-sync-db.sh final   (after read-only mode is on: the copy that counts).
. "$(dirname "$0")/lib.sh"
need_accounts
MODE="${1:-}"; [ "$MODE" = rehearsal ] || [ "$MODE" = final ] || { echo "usage: $0 rehearsal|final"; exit 1; }
SI=$(stack_out "$SRC_PROFILE" InstanceId); DI=$(stack_out "$DST_PROFILE" InstanceId)
SB=$(stack_out "$SRC_PROFILE" BucketName); DB=$(stack_out "$DST_PROFILE" BucketName)
OBJ="migrate/within-$MODE.dump"
if [ "$MODE" = final ]; then
  echo "This must be run with read-only mode ON at the old service (40-cutover.sh does that)."; read -r -p "Type yes if it is on: " a; [ "$a" = yes ] || exit 1
fi
echo "== dumping the old database"
ssm_run "$SRC_PROFILE" "$SI" ". /opt/within/bootstrap.env" "docker exec within-db-1 pg_dump -U within -d within -Fc | aws s3 cp - s3://$SB/$OBJ --region \$S3_REGION"
echo "== moving the dump to the new account"
dst s3 cp "s3://$SB/$OBJ" "s3://$DB/$OBJ" --only-show-errors
echo "== restoring it on the new server (it is stopped for the restore, which takes a few minutes, and started again)"
ssm_run "$DST_PROFILE" "$DI" ". /opt/within/bootstrap.env" "aws s3 cp s3://$DB/$OBJ /tmp/in.dump --region \$S3_REGION" \
  "systemctl stop within" \
  "docker exec -i within-db-1 pg_restore -U within -d within --clean --if-exists --no-owner --no-privileges < /tmp/in.dump || true" \
  "rm -f /tmp/in.dump" "systemctl start within"
# the copy carries the old setting 'read_only=on'; the new server must accept writes
[ "$MODE" = final ] && set_read_only "$DST_PROFILE" "$DI" off
echo "== done. Row counts, old vs new:"
for t in users messages posts circles; do
  o=$(ssm_run "$SRC_PROFILE" "$SI" "docker exec within-db-1 psql -U within -d within -tAc 'select count(*) from $t'" | tail -1)
  n=$(ssm_run "$DST_PROFILE" "$DI" "docker exec within-db-1 psql -U within -d within -tAc 'select count(*) from $t'" | tail -1)
  echo "   $t: old=$o new=$n"
done
