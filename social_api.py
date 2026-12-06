import time
import threading
from flask import Blueprint, jsonify, request, session
import database
from social_limiter import rate_limit, attack_guard

social_bp = Blueprint("social_bp", __name__, url_prefix="/api")
_INIT_LOCK = threading.Lock()
_TABLES_READY = False


def _is_pg() -> bool:
    fn = getattr(database, "postgres", None)
    return bool(fn()) if callable(fn) else False


def _q(sql: str) -> str:
    return sql.replace("?", "%s") if _is_pg() else sql


def ensure_social_tables():
    global _TABLES_READY
    if _TABLES_READY:
        return
    with _INIT_LOCK:
        if _TABLES_READY:
            return
        pk = "BIGSERIAL PRIMARY KEY" if _is_pg() else "INTEGER PRIMARY KEY AUTOINCREMENT"
        with database.connection() as conn:
            conn.execute(f"""
                CREATE TABLE IF NOT EXISTS friendships (
                    id {pk},
                    requester_id TEXT NOT NULL,
                    addressee_id TEXT NOT NULL,
                    status TEXT NOT NULL CHECK (status IN ('pending', 'accepted', 'rejected', 'blocked')),
                    created_at INTEGER NOT NULL,
                    updated_at INTEGER NOT NULL,
                    CHECK (requester_id <> addressee_id),
                    UNIQUE (requester_id, addressee_id)
                )
            """)
            conn.execute(f"""
                CREATE TABLE IF NOT EXISTS attacks (
                    id {pk},
                    attacker_id TEXT NOT NULL,
                    defender_id TEXT NOT NULL,
                    status TEXT NOT NULL CHECK (status IN ('active', 'completed', 'cancelled')),
                    started_at INTEGER NOT NULL,
                    expires_at INTEGER NOT NULL,
                    result_json TEXT,
                    CHECK (attacker_id <> defender_id)
                )
            """)
            conn.execute("""
                CREATE UNIQUE INDEX IF NOT EXISTS idx_attacks_single_active_defender
                ON attacks(defender_id) WHERE status = 'active'
            """)
        _TABLES_READY = True


def _current_user_id():
    uid = session.get("user_id")
    return str(uid) if uid else None


@social_bp.route("/ping", methods=["GET"])
def api_ping():
    try:
        uid = _current_user_id()
        gen = None
        if uid:
            acc = database.account_by_id(uid)
            if acc:
                gen = acc.get("game_generation")
        return jsonify({"ok": True, "ts": int(time.time()), "game_generation": gen}), 200
    except Exception as exc:
        return jsonify({"ok": False, "error": "temporary_unavailable", "detail": str(exc)}), 503


@social_bp.route("/friends/request", methods=["POST"])
@rate_limit(max_calls=5, window_sec=10)
def send_friend_request():
    try:
        ensure_social_tables()
        me = _current_user_id()
        if not me:
            return jsonify({"ok": False, "error": "unauthorized"}), 401

        body = request.get_json(silent=True) or {}
        target_username = str(body.get("username") or "").strip()
        if not target_username or len(target_username) > 64:
            return jsonify({"ok": False, "error": "invalid_username"}), 400

        target = database.account_by_username(target_username)
        if not target:
            return jsonify({"ok": False, "error": "user_not_found"}), 404

        target_id = str(target["user_id"])
        if target_id == me:
            return jsonify({"ok": False, "error": "cannot_add_self"}), 400

        now = int(time.time())
        with database.connection() as conn:
            existing = conn.execute(
                _q("SELECT id, status FROM friendships WHERE (requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?)"),
                (me, target_id, target_id, me),
            ).fetchone()
            if existing:
                return jsonify({"ok": False, "error": f"already_{existing[1]}"}), 409

            conn.execute(
                _q("INSERT INTO friendships (requester_id, addressee_id, status, created_at, updated_at) VALUES (?, ?, 'pending', ?, ?)"),
                (me, target_id, now, now),
            )
        return jsonify({"ok": True, "status": "pending", "target_id": target_id}), 201
    except Exception as exc:
        return jsonify({"ok": False, "error": "friend_request_failed", "detail": str(exc)}), 500


@social_bp.route("/friends/respond", methods=["POST"])
@rate_limit(max_calls=10, window_sec=10)
def respond_friend_request():
    try:
        ensure_social_tables()
        me = _current_user_id()
        if not me:
            return jsonify({"ok": False, "error": "unauthorized"}), 401

        body = request.get_json(silent=True) or {}
        requester_id = str(body.get("requester_id") or "").strip()
        action = str(body.get("action") or "").strip().lower()
        if not requester_id or action not in ("accepted", "rejected"):
            return jsonify({"ok": False, "error": "invalid_parameters"}), 400

        now = int(time.time())
        with database.connection() as conn:
            cur = conn.execute(
                _q("UPDATE friendships SET status = ?, updated_at = ? WHERE requester_id = ? AND addressee_id = ? AND status = 'pending'"),
                (action, now, requester_id, me),
            )
            if cur.rowcount == 0:
                return jsonify({"ok": False, "error": "pending_request_not_found"}), 404
        return jsonify({"ok": True, "status": action}), 200
    except Exception as exc:
        return jsonify({"ok": False, "error": "friend_respond_failed", "detail": str(exc)}), 500


@social_bp.route("/attacks/launch", methods=["POST"])
@rate_limit(max_calls=1, window_sec=5)
def launch_attack():
    try:
        ensure_social_tables()
        me = _current_user_id()
        if not me:
            return jsonify({"ok": False, "error": "unauthorized"}), 401

        body = request.get_json(silent=True) or {}
        defender_id = str(body.get("defender_id") or "").strip()
        if not defender_id or defender_id == me:
            return jsonify({"ok": False, "error": "invalid_defender"}), 400

        if not database.account_by_id(defender_id):
            return jsonify({"ok": False, "error": "defender_not_found"}), 404

        now = int(time.time())
        expires_at = now + 300

        with attack_guard(defender_id):
            with database.connection() as conn:
                conn.execute(
                    _q("UPDATE attacks SET status = 'cancelled' WHERE defender_id = ? AND status = 'active' AND expires_at <= ?"),
                    (defender_id, now),
                )
                active = conn.execute(
                    _q("SELECT id FROM attacks WHERE defender_id = ? AND status = 'active'"),
                    (defender_id,),
                ).fetchone()
                if active:
                    return jsonify({"ok": False, "error": "defender_under_attack"}), 409

                conn.execute(
                    _q("INSERT INTO attacks (attacker_id, defender_id, status, started_at, expires_at) VALUES (?, ?, 'active', ?, ?)"),
                    (me, defender_id, now, expires_at),
                )
        return jsonify({"ok": True, "defender_id": defender_id, "expires_at": expires_at}), 201
    except TimeoutError:
        return jsonify({"ok": False, "error": "attack_queue_busy"}), 429
    except Exception as exc:
        return jsonify({"ok": False, "error": "attack_launch_failed", "detail": str(exc)}), 500