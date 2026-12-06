#!/bin/sh
set -eu
python init_storage.py
application=server:app
if [ "${SOCIAL_EMPIRES_AZURE_TELEMETRY:-0}" = 1 ] && [ -n "${APPLICATIONINSIGHTS_CONNECTION_STRING:-}" ]; then
    application=azure_wsgi:app
fi
# Database row locks serialize commands for each player across workers.
exec gunicorn --bind "0.0.0.0:${PORT:-10000}" --workers "${WEB_CONCURRENCY:-1}" --threads "${GUNICORN_THREADS:-8}" --timeout 120 "$application"
