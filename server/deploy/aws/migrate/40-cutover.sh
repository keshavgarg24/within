#!/usr/bin/env bash
# Step 7: the cutover. Stops saving at the old service (everything keeps reading), brings the new one up to date, hands over the
# address and re-opens saving at the new service. Ask-before-each-step, so it can be paused and any step repeated.
. "$(dirname "$0")/lib.sh"
need_accounts
SI=$(stack_out "$SRC_PROFILE" InstanceId); DI=$(stack_out "$DST_PROFILE" InstanceId)
DST_URL=$(stack_out "$DST_PROFILE" ApiUrl)
ask() { read -r -p "$1 [press Enter, or type skip] " a; [ "$a" != skip ]; }

ask "1/6  Check the new server answers at $DST_URL" && { curl -fsS "$DST_URL/readyz" && echo " <- ready"; }
ask "2/6  Turn read-only ON at the old service (people keep reading; saving waits and retries)" && { set_read_only "$SRC_PROFILE" "$SI" on; echo "waiting 20 s for every server to notice"; sleep 20; }
ask "3/6  Copy the last photos and the database (final)" && { "$HERE/20-sync-media.sh"; "$HERE/30-sync-db.sh" final; }
ask "4/6  Point the new server's links at the real address" && ssm_run "$DST_PROFILE" "$DI" "aws ssm put-parameter --name $PFX/PUBLIC_URL --type String --value https://$DOMAIN --overwrite --region $AWS_REGION >/dev/null" "systemctl restart within"
cat <<TXT

5/6  Hand over the address with no gap (this is the one step done by hand; the README explains why):
     a) the new distribution already answers to $ZONE_WILDCARD (README step 6a), and a specific name always wins over a wildcard;
     b) now remove $DOMAIN from the OLD distribution: in the old account run  ../deploy.sh  with DOMAIN left empty, or edit the
        distribution and delete the alternate domain name. From that moment the wildcard at the NEW distribution answers.
     c) check:   dig +short $DOMAIN    and    curl -sI https://$DOMAIN/healthz
     d) then attach the real name to the new distribution:  CONFIG_FILE=config.$DST_PROFILE.env ./deploy.sh   (from the aws folder)
TXT
ask "6/6  Done with 5? Check the live address, then re-open saving (read-only OFF is already set at the new service)" && { curl -fsS "https://$DOMAIN/readyz" && echo " <- live on the new account"; }
echo "Keep the old account for at least a week. To go back: README 'Rolling back'."
