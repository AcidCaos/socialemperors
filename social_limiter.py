import time
import threading
from collections import defaultdict, deque
from contextlib import contextmanager
from functools import wraps
from flask import jsonify, request, session

_RATE_LOCK = threading.Lock()
_BUCKETS = defaultdict(deque)
_DEFENDER_LOCKS_GUARD = threading.Lock()
_DEFENDER_LOCKS = {}
_GLOBAL_ATTACK_SLOTS = threading.BoundedSemaphore(value=12)


def rate_limit(max_calls: int, window_sec: int):
    def decorator(fn):
        @wraps(fn)
        def wrapper(*args, **kwargs):
            try:
                actor = str(session.get("user_id") or request.remote_addr or "anon")
                key = f"{fn.__name__}:{actor}"
                now = time.monotonic()
                with _RATE_LOCK:
                    q = _BUCKETS[key]
                    while q and (now - q[0]) > window_sec:
                        q.popleft()
                    if len(q) >= max_calls:
                        return jsonify({"ok": False, "error": "rate_limit_exceeded"}), 429
                    q.append(now)
                return fn(*args, **kwargs)
            except Exception as exc:
                return jsonify({"ok": False, "error": "limiter_error", "detail": str(exc)}), 500
        return wrapper
    return decorator


@contextmanager
def attack_guard(defender_id: str, timeout_sec: float = 2.0):
    acquired_global = _GLOBAL_ATTACK_SLOTS.acquire(timeout=timeout_sec)
    if not acquired_global:
        raise TimeoutError("Demasiados ataques simultaneos")

    with _DEFENDER_LOCKS_GUARD:
        dlock = _DEFENDER_LOCKS.setdefault(defender_id, threading.Lock())

    acquired_defender = dlock.acquire(timeout=timeout_sec)
    if not acquired_defender:
        _GLOBAL_ATTACK_SLOTS.release()
        raise TimeoutError("Defensor ocupado")
    try:
        yield
    finally:
        dlock.release()
        _GLOBAL_ATTACK_SLOTS.release()