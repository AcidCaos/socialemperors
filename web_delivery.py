"""Conditional cached assets and pre-encoded configuration responses."""
import gzip
import json
import threading
import time
from collections import OrderedDict
from functools import lru_cache
from pathlib import Path

from flask import Response, request, send_from_directory

_locks = [threading.Lock() for _ in range(64)]
_failures = OrderedDict()
_failure_lock = threading.Lock()


def asset_lock(path):
    return _locks[hash(path) % len(_locks)]


def recently_missing(path):
    with _failure_lock:
        return _failures.get(path, 0) > time.monotonic()


def remember_missing(path, seconds=300):
    with _failure_lock:
        _failures[path] = time.monotonic() + seconds
        _failures.move_to_end(path)
        while len(_failures) > 2048:
            _failures.popitem(last=False)


def cached_file(directory, path, max_age=604800):
    file = Path(directory) / path
    compressed = Path(str(file) + '.gz')
    mimetype = ('application/wasm' if path.endswith('.wasm')
                else 'application/x-shockwave-flash' if path.endswith('.swf')
                else 'application/javascript; charset=utf-8' if path.endswith('.js')
                else None)
    if request.accept_encodings['gzip'] > 0 and compressed.is_file() and file.is_file() and compressed.stat().st_mtime >= file.stat().st_mtime and not request.headers.get('Range'):
        response = send_from_directory(directory, path + '.gz', conditional=True, max_age=max_age,
                                       mimetype=mimetype)
        response.headers['Content-Encoding'] = 'gzip'
        if path.endswith('.swf'):
            response.headers['Content-Type'] = 'application/x-shockwave-flash'
    else:
        response = send_from_directory(directory, path, conditional=True, max_age=max_age, mimetype=mimetype)
    response.vary.add('Accept-Encoding')
    return response


@lru_cache(maxsize=2)
def encoded_config(language):
    from get_game_config import get_game_config
    from game_settings import localized_config
    raw = json.dumps(localized_config(get_game_config(), language), separators=(',', ':'), ensure_ascii=False).encode()
    return raw, gzip.compress(raw, compresslevel=5, mtime=0)


def config_response(language):
    raw, compressed = encoded_config('es' if language == 'es' else 'en')
    response = Response(compressed if request.accept_encodings['gzip'] > 0 else raw, content_type='application/json; charset=utf-8')
    if request.accept_encodings['gzip'] > 0:
        response.headers['Content-Encoding'] = 'gzip'
    response.vary.add('Accept-Encoding')
    return response


def compress_json_response(response, min_size=1024):
    """Gzip large game-state JSON while leaving small API replies untouched."""
    if (request.accept_encodings['gzip'] <= 0 or response.mimetype != 'application/json'
            or response.headers.get('Content-Encoding') or response.direct_passthrough):
        return response
    body = response.get_data()
    if len(body) < min_size:
        return response
    compressed = gzip.compress(body, compresslevel=5, mtime=0)
    response.set_data(compressed)
    response.headers['Content-Encoding'] = 'gzip'
    response.headers['Content-Length'] = str(len(compressed))
    response.vary.add('Accept-Encoding')
    return response
