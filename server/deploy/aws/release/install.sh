#!/bin/bash
# Runs on the instance (via SSM Run Command) with the release bundle unpacked in this directory.
set -euo pipefail
cd "$(dirname "$0")"
for i in $(seq 1 120); do [ -f /var/lib/within/.bootstrapped ] && break; sleep 5; done
[ -f /var/lib/within/.bootstrapped ] || { echo "instance bootstrap did not finish"; exit 1; }

install -d /opt/within/bin
install -m 0755 within /opt/within/bin/within.new && mv /opt/within/bin/within.new /opt/within/bin/within
install -m 0644 compose.yml /opt/within/compose.yml
install -m 0755 load-env.sh /opt/within/load-env.sh
install -m 0755 backup.sh /opt/within/backup.sh
install -m 0644 within.service within-data.service within-backup.service within-backup.timer /etc/systemd/system/

if [ ! -f /etc/docker/daemon.json ]; then  # keep container logs from filling the disk
  echo '{"log-driver":"json-file","log-opts":{"max-size":"10m","max-file":"3"}}' > /etc/docker/daemon.json
  systemctl restart docker
fi
# Call media server: reinstall dependencies only when they change, and restart (dropping live calls) only on change.
install -m 0644 sfu-compose.yml /opt/within/sfu-compose.yml
install -m 0644 within-sfu.service /etc/systemd/system/
install -d /opt/within/sfu
SFU_CHANGED=0
cmp -s sfu/index.mjs /opt/within/sfu/index.mjs && cmp -s sfu/package-lock.json /opt/within/sfu/.installed-lock || SFU_CHANGED=1
install -m 0644 sfu/index.mjs sfu/package.json sfu/package-lock.json /opt/within/sfu/
SFU_OK=1
if ! cmp -s sfu/package-lock.json /opt/within/sfu/.installed-lock; then
  if docker run --rm -v /opt/within/sfu:/app -w /app node:22-trixie-slim npm ci --omit=dev --no-audit --no-fund; then
    cp sfu/package-lock.json /opt/within/sfu/.installed-lock
  else
    SFU_OK=0; echo "WARNING: the call media server could not be installed; calls will not work"
  fi
fi

systemctl daemon-reload
systemctl enable within-data within within-backup.timer >/dev/null
systemctl start within-data
# apply any change to the database or cache settings (containers are recreated only when their settings changed)
/opt/within/load-env.sh && docker compose -f /opt/within/compose.yml --env-file /run/within/env up -d --wait
systemctl restart within
if [ "$SFU_OK" = 1 ]; then # a media server problem must never stop the rest of the app from deploying
  systemctl enable within-sfu >/dev/null
  systemctl start within-sfu || echo "WARNING: the call media server did not start"
  if [ "$SFU_CHANGED" = 1 ]; then docker compose -f /opt/within/sfu-compose.yml up -d --force-recreate || echo "WARNING: media server restart failed"; fi
fi
for i in $(seq 1 30); do curl -fsS http://127.0.0.1/readyz >/dev/null 2>&1 && { echo "within is ready"; exit 0; }; sleep 2; done
journalctl -u within --no-pager -n 40
echo "within did not become ready"; exit 1
