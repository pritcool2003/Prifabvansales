#!/bin/sh
# Nightly backup for docker-compose.production.yml. "sh /backup.sh now" makes one at once.
set -u
make_backup() {
  stamp=$(date +%Y%m%d-%H%M)
  if pg_dump -h postgres -U vansales -d vansales --format=custom --no-owner --file="/backups/vansales-$stamp.dump.part" \
     && pg_restore --list "/backups/vansales-$stamp.dump.part" > /dev/null; then
    mv "/backups/vansales-$stamp.dump.part" "/backups/vansales-$stamp.dump"
    tar -czf "/backups/uploads-$stamp.tar.gz" -C /uploads . || echo "$(date) uploads copy FAILED"
    ( cd /backups && sha256sum "vansales-$stamp.dump" "uploads-$stamp.tar.gz" > "sha256-$stamp.txt" )
    find /backups -maxdepth 1 -type f -mtime +"${KEEP:-30}" -delete
    echo "$(date) backup made: vansales-$stamp.dump"
  else
    rm -f "/backups/vansales-$stamp.dump.part"; echo "$(date) backup FAILED"; return 1
  fi
}
if [ "${1:-}" = now ]; then make_backup; exit $?; fi
while true; do
  now=$(date +%s); next=$(date -d "$(date +%Y-%m-%d) 02:00:00" +%s); [ "$next" -le "$now" ] && next=$((next + 86400))
  sleep $((next - now)); make_backup
done
