"""Conditional cached assets and pre-encoded configuration responses."""
import gzip
import hashlib
import json
import mimetypes
import threading
import time
from collections import OrderedDict
from functools import lru_cache
from pathlib import Path

import brotli
from flask import Response, abort, request, send_from_directory
from werkzeug.utils import safe_join

ASSET_MAX_AGE = 7 * 24 * 60 * 60
IMMUTABLE_MAX_AGE = 365 * 24 * 60 * 60
COMPRESSED_VARIANTS = (('br', '.br'), ('gzip', '.gz'))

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


def cached_file(directory, path, *, revision=None, max_age=ASSET_MAX_AGE):
    joined = safe_join(str(directory), path)
    if joined is None or path.endswith(('.gz', '.br')):
        abort(404)
    file = Path(joined)
    mimetype = ('application/wasm' if path.endswith('.wasm')
                else 'application/x-shockwave-flash' if path.endswith('.swf')
                else 'application/javascript; charset=utf-8' if path.endswith('.js')
                else mimetypes.guess_type(path)[0] or 'application/octet-stream')
    encoding, suffix = None, ''
    compressible = file.suffix in ('.wasm', '.js', '.css')
    if compressible and not request.headers.get('Range') and file.is_file():
        mtime = file.stat().st_mtime
        accepted = request.accept_encodings
        available = {}
        for name, extension in COMPRESSED_VARIANTS:
            compressed = file.with_name(file.name + extension)
            if accepted[name] > 0 and compressed.is_file() and compressed.stat().st_mtime >= mtime:
                available[name] = extension
        encoding = accepted.best_match([*available, 'identity'])
        suffix = available.get(encoding, '')

    etag = hashlib.sha256(f'{revision}/{path}{suffix}'.encode()).hexdigest() if revision else True
    response = send_from_directory(directory, path + suffix, conditional=True, mimetype=mimetype,
                                   max_age=IMMUTABLE_MAX_AGE if revision else max_age,
                                   etag=etag)
    if suffix:
        response.headers['Content-Encoding'] = encoding
    if compressible:
        response.vary.add('Accept-Encoding')
    if revision:
        response.cache_control.immutable = True
    return response


@lru_cache(maxsize=2)
def encoded_config(language):
    from get_game_config import get_game_config
    from game_settings import localized_config
    raw = json.dumps(localized_config(get_game_config(), language), separators=(',', ':'), ensure_ascii=False).encode()
    return {'identity': raw, 'gzip': gzip.compress(raw, compresslevel=5, mtime=0),
            'br': brotli.compress(raw, quality=5)}


def config_response(language):
    variants = encoded_config('es' if language == 'es' else 'en')
    encoding = request.accept_encodings.best_match(('br', 'gzip', 'identity')) or 'identity'
    response = Response(variants[encoding], content_type='application/json; charset=utf-8')
    if encoding != 'identity':
        response.headers['Content-Encoding'] = encoding
    response.vary.add('Accept-Encoding')
    return response


def compress_json_response(response, min_size=1024):
    """Gzip large game-state JSON while leaving small API replies untouched."""
    if (response.mimetype != 'application/json' or response.headers.get('Content-Encoding')
            or response.direct_passthrough):
        return response
    body = response.get_data()
    if len(body) < min_size:
        return response
    response.vary.add('Accept-Encoding')
    if request.accept_encodings.best_match(('gzip', 'identity')) != 'gzip':
        return response
    compressed = gzip.compress(body, compresslevel=5, mtime=0)
    response.set_data(compressed)
    response.headers['Content-Encoding'] = 'gzip'
    return response
