#!/bin/sh
set -eu
python tools/prepare_web_assets.py
python init_storage.py
# Database row locks serialize commands for each player across workers.
exec gunicorn --bind "0.0.0.0:${PORT:-10000}" --workers "${WEB_CONCURRENCY:-1}" --threads "${GUNICORN_THREADS:-8}" --timeout 120 server:app
