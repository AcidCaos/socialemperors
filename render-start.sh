#!/bin/sh
set -eu
python init_storage.py
# The game keeps mutable state in memory: use one worker and one thread.
exec gunicorn --bind "0.0.0.0:${PORT:-10000}" --workers 1 --threads 1 --timeout 120 server:app
