#!/usr/bin/env bash
# Actualiza el registro A de DuckDNS cada 5 minutos.
set -euo pipefail

DOMAIN="socialempires"
TOKEN="${DUCKDNS_TOKEN:?Define DUCKDNS_TOKEN en /etc/default/duckdns}"
LOG="/var/log/duckdns-update.log"

response=$(curl -fsS "https://www.duckdns.org/update?domains=${DOMAIN}&token=${TOKEN}&ip=" || echo "KO")
echo "$(date -Is) ${response}" >> "$LOG"

if [ -f "$LOG" ] && [ "$(stat -c%s "$LOG")" -gt 1048576 ]; then
    tail -n 1000 "$LOG" > "${LOG}.tmp" && mv "${LOG}.tmp" "$LOG"
fi
