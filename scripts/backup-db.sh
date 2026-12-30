#!/usr/bin/env bash
# Backup diario de PostgreSQL a OCI Object Storage.
set -euo pipefail

DB_NAME="socialempires"
BACKUP_DIR="/var/backups/socialempires"
DATE="$(date +%Y%m%d-%H%M%S)"
FILENAME="${DB_NAME}-${DATE}.sql.gz"
OCI_BUCKET="socialempires-backups"
OCI_NAMESPACE="${OCI_NAMESPACE:?Define OCI_NAMESPACE}"

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

sudo -u postgres pg_dump -Fc "$DB_NAME" | gzip -9 > "${BACKUP_DIR}/${FILENAME}"

oci os object put \
  --bucket-name "$OCI_BUCKET" \
  --namespace "$OCI_NAMESPACE" \
  --file "${BACKUP_DIR}/${FILENAME}" \
  --name "${FILENAME}" \
  --force

find "$BACKUP_DIR" -name "${DB_NAME}-*.sql.gz" -mtime +7 -delete

echo "$(date -Is) backup OK: ${FILENAME}"
