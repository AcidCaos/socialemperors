"""Transactional account/save storage; Neon in production, SQLite for local use."""
import json
import os
import sqlite3
import threading
import time
import uuid
import re
from contextlib import contextmanager
from pathlib import Path

from flask import g, request

_pool = None
_pool_url = None
_pool_lock = threading.Lock()


def configured():
    return bool(os.environ.get('DATABASE_URL')) or not os.environ.get('RENDER')


def postgres():
    return bool(os.environ.get('DATABASE_URL'))


@contextmanager
def connection():
    global _pool, _pool_url
    url = os.environ.get('DATABASE_URL')
    if url:
        from psycopg_pool import ConnectionPool
        with _pool_lock:
            if _pool is None or _pool_url != url:
                if _pool is not None:
                    _pool.close()
                _pool = ConnectionPool(url, min_size=0, max_size=5, timeout=15, open=True,
                                       kwargs={'connect_timeout': 10})
                _pool_url = url
        with _pool.connection() as conn:
            yield conn
    else:
        if not configured():
            raise RuntimeError('Configure DATABASE_URL in Render before registering users.')
        path = Path(os.environ.get('LOCAL_DATABASE_PATH', 'saves/accounts.sqlite3'))
        path.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(path, timeout=15)
        conn.execute('PRAGMA foreign_keys=ON')
        conn.execute('PRAGMA journal_mode=WAL')
        conn.execute('PRAGMA synchronous=NORMAL')
        conn.execute('PRAGMA temp_store=MEMORY')
        conn.execute('PRAGMA cache_size=-32000')
        conn.execute('PRAGMA busy_timeout=15000')
        try:
            yield conn
            conn.commit()
        except BaseException:
            conn.rollback()
            raise
        finally:
            conn.close()


def execute(conn, sql, params=()):
    return conn.execute(sql if postgres() else sql.replace('%s', '?'), params)


def create_menu_tables(conn):
    conn.execute('CREATE TABLE IF NOT EXISTS presence (user_id TEXT PRIMARY KEY, seen BIGINT NOT NULL)')
    conn.execute('CREATE TABLE IF NOT EXISTS site_settings (name TEXT PRIMARY KEY, value TEXT NOT NULL)')
    conn.execute('''CREATE TABLE IF NOT EXISTS purchases (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL, kind TEXT NOT NULL, item_id INTEGER,
        amount BIGINT NOT NULL, created_epoch BIGINT NOT NULL
    )''')
    conn.execute('CREATE INDEX IF NOT EXISTS purchases_user_time ON purchases(user_id, created_epoch)')
    conn.execute('''CREATE TABLE IF NOT EXISTS reports (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL, username TEXT NOT NULL, message TEXT NOT NULL,
        detail TEXT NOT NULL, created_epoch BIGINT NOT NULL, closed INTEGER NOT NULL DEFAULT 0
    )''')
    # En texto (base64): la misma columna sirve para SQLite y PostgreSQL.
    conn.execute('''CREATE TABLE IF NOT EXISTS report_images (
        id TEXT PRIMARY KEY, report_id TEXT NOT NULL, mime TEXT NOT NULL, data TEXT NOT NULL
    )''')
    conn.execute('CREATE INDEX IF NOT EXISTS report_images_report ON report_images(report_id)')


_ready = set()


def ensure_menu_tables():
    """Un servidor actualizado sin ejecutar init_storage.py no tendría estas tablas."""
    if not configured():
        return
    place = os.environ.get('DATABASE_URL') or os.environ.get('LOCAL_DATABASE_PATH', 'saves/accounts.sqlite3')
    if place in _ready:
        return
    with _pool_lock if not postgres() else threading.Lock():
        with connection() as conn:
            create_menu_tables(conn)
        _ready.add(place)


def initialize():
    if not configured():
        print('Account registration requires DATABASE_URL in Render.')
        return
    with connection() as conn:
        conn.execute('''CREATE TABLE IF NOT EXISTS accounts (
            user_id TEXT PRIMARY KEY,
            username TEXT NOT NULL UNIQUE,
            password_hash TEXT NOT NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
        )''')
        conn.execute('''CREATE TABLE IF NOT EXISTS game_saves (
            user_id TEXT PRIMARY KEY REFERENCES accounts(user_id),
            payload TEXT NOT NULL,
            updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
        )''')
        conn.execute('''CREATE TABLE IF NOT EXISTS auth_attempts (
            bucket TEXT NOT NULL,
            window_start BIGINT NOT NULL,
            attempts INTEGER NOT NULL,
            PRIMARY KEY (bucket, window_start)
        )''')
        # Additive migration for existing deployments; no account/save is removed.
        columns = {'visual_revision': 'INTEGER NOT NULL DEFAULT 0', 'session_version': 'INTEGER NOT NULL DEFAULT 0',
                   'game_generation': 'INTEGER NOT NULL DEFAULT 0', 'preferences': "TEXT NOT NULL DEFAULT '{}'", 'email': 'TEXT', 'is_admin': 'INTEGER NOT NULL DEFAULT 0',
                   'disabled': 'INTEGER NOT NULL DEFAULT 0',
                   'test_cash': 'INTEGER NOT NULL DEFAULT 0',
                   'test_cash_original': 'BIGINT NOT NULL DEFAULT 0'}
        if postgres():
            for name, definition in columns.items():
                conn.execute(f'ALTER TABLE accounts ADD COLUMN IF NOT EXISTS {name} {definition}')
        else:
            existing = {row[1] for row in conn.execute('PRAGMA table_info(accounts)')}
            for name, definition in columns.items():
                if name not in existing:
                    conn.execute(f'ALTER TABLE accounts ADD COLUMN {name} {definition}')
        save_columns = {'save_version': 'INTEGER NOT NULL DEFAULT 0',
                        'last_command_at': 'TIMESTAMP',
                        'last_command_size': 'INTEGER NOT NULL DEFAULT 0'}
        if postgres():
            for name, definition in save_columns.items():
                conn.execute(f'ALTER TABLE game_saves ADD COLUMN IF NOT EXISTS {name} {definition}')
        else:
            existing = {row[1] for row in conn.execute('PRAGMA table_info(game_saves)')}
            for name, definition in save_columns.items():
                if name not in existing:
                    conn.execute(f'ALTER TABLE game_saves ADD COLUMN {name} {definition}')
        conn.execute('''CREATE TABLE IF NOT EXISTS game_events (
            id TEXT PRIMARY KEY, user_id TEXT NOT NULL, kind TEXT NOT NULL,
            summary TEXT NOT NULL, created_epoch BIGINT NOT NULL
        )''')
        conn.execute('''CREATE TABLE IF NOT EXISTS save_backups (
            id TEXT PRIMARY KEY, user_id TEXT NOT NULL, payload TEXT NOT NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
        )''')
        conn.execute('''CREATE TABLE IF NOT EXISTS command_receipts (
            id TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_epoch BIGINT NOT NULL
        )''')
        conn.execute('CREATE INDEX IF NOT EXISTS receipts_user_time ON command_receipts(user_id, created_epoch)')
        conn.execute('CREATE INDEX IF NOT EXISTS backups_user_time ON save_backups(user_id, created_at)')
        conn.execute('CREATE INDEX IF NOT EXISTS game_events_user_time ON game_events(user_id, created_epoch)')
        conn.execute('CREATE UNIQUE INDEX IF NOT EXISTS accounts_email_unique ON accounts (email) WHERE email IS NOT NULL')
        conn.execute('CREATE INDEX IF NOT EXISTS auth_attempts_expiry ON auth_attempts (window_start)')
        create_menu_tables(conn)
        from social import initialize as initialize_social
        initialize_social(conn)
    print('Account and save tables ready.')


def request_connection():
    if 'db_connection' not in g:
        g.db_context = connection()
        g.db_connection = g.db_context.__enter__()
    return g.db_connection


def finish_request(response):
    conn = g.get('db_connection')
    if conn is not None:
        # Commit failed login attempts too; roll back failed game commands.
        failed_game = response.status_code >= 400 and g.get('game_transaction', False)
        if response.status_code >= 500 or failed_game:
            conn.rollback()
            if request.path.startswith('/dynamic.flash1.dev.socialpoint.es/') and not g.get('game_error_code'):
                g.game_error_code = 'http_' + str(response.status_code)
        else:
            conn.commit()
        if g.get('game_error_code') and g.get('current_account'):
            record_event(conn, g.current_account['user_id'], 'command_error', g.game_error_code)
            conn.commit()
    return response


def close_request(error):
    context = g.pop('db_context', None)
    g.pop('db_connection', None)
    if context is not None:
        context.__exit__(type(error) if error else None, error,
                         error.__traceback__ if error else None)


def load_save(user_id, lock=False):
    conn = request_connection()
    if lock and not postgres():
        if not conn.in_transaction:
            conn.execute('BEGIN IMMEDIATE')
    suffix = ' FOR UPDATE' if lock and postgres() else ''
    row = execute(conn, 'SELECT payload FROM game_saves WHERE user_id=%s' + suffix,
                  (user_id,)).fetchone()
    return json.loads(row[0]) if row else None


def write_save(user_id, payload):
    execute(request_connection(), '''INSERT INTO game_saves (user_id, payload)
        VALUES (%s, %s) ON CONFLICT (user_id) DO UPDATE
        SET payload=excluded.payload, updated_at=CURRENT_TIMESTAMP, save_version=game_saves.save_version+1''',
        # Saves can contain thousands of map objects. Compact JSON avoids
        # spending CPU and database bandwidth on whitespace and escaped UTF-8.
        (user_id, json.dumps(payload, separators=(',', ':'), ensure_ascii=False)))


def account_by_username(username):
    return execute(request_connection(),
                   'SELECT user_id, password_hash FROM accounts WHERE username=%s',
                   (username,)).fetchone()


def account_by_email(email):
    return execute(request_connection(),
                   'SELECT user_id, password_hash FROM accounts WHERE email=%s',
                   (email,)).fetchone()


def create_account(user_id, username, password_hash, email=None, is_admin=False):
    row = execute(request_connection(), '''INSERT INTO accounts
        (user_id, username, password_hash, email, is_admin) VALUES (%s, %s, %s, %s, %s)
        ON CONFLICT DO NOTHING RETURNING user_id''',
        (user_id, username, password_hash, email, int(is_admin))).fetchone()
    return row is not None


def delete_account(user_id):
    """Remove an account and its private game data in one transaction."""
    conn = request_connection()
    exists = execute(conn, 'SELECT user_id FROM accounts WHERE user_id=%s', (user_id,)).fetchone()
    if not exists:
        return False
    for table in ('command_receipts', 'save_backups', 'game_events', 'presence', 'purchases', 'reports', 'game_saves'):
        execute(conn, f'DELETE FROM {table} WHERE user_id=%s', (user_id,))
    execute(conn, 'DELETE FROM accounts WHERE user_id=%s', (user_id,))
    return True


def account_by_id(user_id):
    row = execute(request_connection(), """SELECT user_id, username, is_admin,
        disabled, test_cash, test_cash_original, email, session_version, game_generation FROM accounts WHERE user_id=%s""",
        (user_id,)).fetchone()
    keys = ('user_id', 'username', 'is_admin', 'disabled', 'test_cash', 'test_cash_original', 'email', 'session_version', 'game_generation')
    return dict(zip(keys, row)) if row else None


def account_by_login(identifier):
    return execute(request_connection(),
                   'SELECT user_id, password_hash FROM accounts WHERE username=%s OR email=%s',
                   (identifier, identifier)).fetchone()


def update_email(user_id, email):
    conn = request_connection()
    conn.execute('SAVEPOINT email_change')
    try:
        execute(conn, 'UPDATE accounts SET email=%s WHERE user_id=%s', (email, user_id))
    except Exception as error:
        conn.execute('ROLLBACK TO SAVEPOINT email_change')
        conn.execute('RELEASE SAVEPOINT email_change')
        if isinstance(error, sqlite3.IntegrityError) or getattr(error, 'sqlstate', None) == '23505':
            return False
        raise
    conn.execute('RELEASE SAVEPOINT email_change')
    return True


def save_status(user_id):
    # command_response() already locked and decoded this player's full save.
    # Re-reading and decoding its potentially huge JSON just to return cash and
    # tutorial status was adding a second full database transfer per command.
    cache = g.get('game_saves', {})
    cached = user_id in cache
    payload = cache.get(user_id) if cached else None
    if cached and payload is None:
        return None
    fields = 'updated_at, save_version, last_command_at, last_command_size'
    if cached:
        row = execute(request_connection(), f'SELECT {fields} FROM game_saves WHERE user_id=%s',
                      (user_id,)).fetchone()
    else:
        row = execute(request_connection(), f'SELECT payload, {fields} FROM game_saves WHERE user_id=%s',
                      (user_id,)).fetchone()
    if not row:
        return None
    if not cached:
        payload = json.loads(row[0])
        metadata = row[1:]
    else:
        metadata = row
    account = g.get('current_account')
    if not account or account.get('user_id') != user_id:
        account = account_by_id(user_id)
    return {'tutorial_step': int(payload['playerInfo'].get('tutorial_step', 0)),
            'tutorial_completed': bool(int(payload['playerInfo'].get('completed_tutorial', 0))),
            'cash': int(payload['playerInfo']['cash']), 'saved_at': str(metadata[0]),
            'version': metadata[1], 'last_command_at': str(metadata[2]) if metadata[2] else None,
            'last_command_size': metadata[3], 'test_cash': bool(account['test_cash'])}


def mark_command(user_id, size):
    execute(request_connection(), 'UPDATE game_saves SET last_command_at=CURRENT_TIMESTAMP, last_command_size=%s WHERE user_id=%s',
            (size, user_id))


def record_event(conn, user_id, kind, summary):
    summary = re.sub(r'[^a-zA-Z0-9_. ,:-]', '', str(summary))[:180]
    execute(conn, 'INSERT INTO game_events (id, user_id, kind, summary, created_epoch) VALUES (%s,%s,%s,%s,%s)',
            (str(uuid.uuid4()), user_id, kind[:32], summary, int(time.time())))
    execute(conn, 'DELETE FROM game_events WHERE user_id=%s AND id NOT IN (SELECT id FROM game_events WHERE user_id=%s ORDER BY created_epoch DESC, id DESC LIMIT 30)',
            (user_id, user_id))
