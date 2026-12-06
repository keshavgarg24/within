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
systemctl daemon-reload
systemctl enable within-data within within-backup.timer >/dev/null
systemctl start within-data
systemctl restart within
for i in $(seq 1 30); do curl -fsS http://127.0.0.1/readyz >/dev/null 2>&1 && { echo "within is ready"; exit 0; }; sleep 2; done
journalctl -u within --no-pager -n 40
echo "within did not become ready"; exit 1
