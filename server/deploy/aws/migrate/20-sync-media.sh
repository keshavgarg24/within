#!/usr/bin/env bash
# Step 3: copy the photos, voice notes and files to the new bucket. Safe to run again and again: it copies only what is new.
# The new account is given read access to the old bucket for the move; run with --finish to take that access away again.
. "$(dirname "$0")/lib.sh"
need_accounts
SB=$(stack_out "$SRC_PROFILE" BucketName); DB=$(stack_out "$DST_PROFILE" BucketName)
if [ "${1:-}" = --finish ]; then src s3api delete-bucket-policy --bucket "$SB" && echo "read access for $DST_ACCOUNT removed from $SB"; exit 0; fi
if ! src s3api get-bucket-policy --bucket "$SB" >/dev/null 2>&1; then
  src s3api put-bucket-policy --bucket "$SB" --policy "{\"Version\":\"2012-10-17\",\"Statement\":[{\"Sid\":\"MoveToNewAccount\",\"Effect\":\"Allow\",\"Principal\":{\"AWS\":\"arn:aws:iam::$DST_ACCOUNT:root\"},\"Action\":[\"s3:GetObject\",\"s3:ListBucket\"],\"Resource\":[\"arn:aws:s3:::$SB\",\"arn:aws:s3:::$SB/*\"]}]}"
  echo "gave account $DST_ACCOUNT read access to $SB for the move"
else echo "(the old bucket already has a policy; assuming it is the one this script added)"; fi
echo "copying s3://$SB -> s3://$DB"
dst s3 sync "s3://$SB" "s3://$DB" --exclude 'deploy/*' --exclude 'backups/*' --exclude 'migrate/*' --only-show-errors
echo "objects now: old=$(src s3 ls "s3://$SB" --recursive --summarize | tail -2 | head -1)  new=$(dst s3 ls "s3://$DB" --recursive --summarize | tail -2 | head -1)"
