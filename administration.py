"""Server-provisioned administrators and an isolated test-cash mode."""
import os
import re
import uuid
from urllib.parse import urlencode

from flask import abort, g, redirect, render_template, request, session
from werkzeug.security import check_password_hash, generate_password_hash

import database
from accounts import PASSWORD_METHOD, valid_csrf
from sessions import TEST_CASH, lock_session, new_village


def bootstrap_admin():
    password = os.environ.get('ADMIN_PASSWORD')
    if not password:
        return
    display_name = os.environ.get('ADMIN_USERNAME', 'PedroNarvaez').strip()
    username = display_name.lower()
    if not re.fullmatch(r'[a-z0-9_]{3,32}', username) or not 10 <= len(password) <= 128:
        raise RuntimeError('ADMIN_USERNAME or ADMIN_PASSWORD has an invalid format.')
    from server import app
    with app.test_request_context('/'):
        existing = database.account_by_username(username)
        if existing:
            if not check_password_hash(existing[1], password):
                raise RuntimeError('Admin account exists: ADMIN_PASSWORD must match its current password.')
            user_id = existing[0]
        else:
            user_id = str(uuid.uuid4())
            if not database.create_account(user_id, username, generate_password_hash(password, method=PASSWORD_METHOD)):
                raise RuntimeError('Admin account was created concurrently. Retry startup.')
            new_village(user_id=user_id, name=display_name)
        session['USERID'] = user_id
        account = database.account_by_id(user_id)
        if not account['is_admin']:
            save = lock_session(user_id)
            if save is None:
                raise RuntimeError('The administrator has no save to load.')
            original = int(save['playerInfo']['cash'])
            database.execute(database.request_connection(), '''UPDATE accounts SET
                is_admin=1, test_cash=1, test_cash_original=%s WHERE user_id=%s''',
                (original, user_id))
            save['playerInfo']['cash'] = TEST_CASH
            database.write_save(user_id, save)
        # CLI startup has no HTTP response to trigger after_request.
        database.request_connection().commit()
    print('Administrator provisioned; no credentials were logged.')


def setup(app):
    @app.route('/admin', methods=['GET', 'POST'])
    def admin():
        account = g.get('current_account')
        if not account:
            return redirect('/')
        if not account['is_admin']:
            abort(403)
        conn = database.request_connection()
        if request.method == 'POST':
            if not valid_csrf():
                abort(400)
            action = request.form.get('action')
            if action == 'test-cash':
                # Lock the same save row as game commands to avoid lost progress.
                save = lock_session(account['user_id'])
                account = database.account_by_id(account['user_id'])
                enabled = not account['test_cash']
                original = account['test_cash_original'] if not enabled else int(save['playerInfo']['cash'])
                database.execute(conn, '''UPDATE accounts SET test_cash=%s,
                    test_cash_original=%s WHERE user_id=%s''',
                    (int(enabled), original, account['user_id']))
                save['playerInfo']['cash'] = TEST_CASH if enabled else original
                database.write_save(account['user_id'], save)
            elif action in ('disable', 'enable'):
                target = database.account_by_id(request.form.get('user_id', ''))
                if not target:
                    abort(404)
                if target['is_admin']:
                    abort(400, description='No se puede bloquear una cuenta administradora.')
                database.execute(conn, 'UPDATE accounts SET disabled=%s WHERE user_id=%s',
                                 (int(action == 'disable'), target['user_id']))
            else:
                abort(400)
            return redirect('/admin')
        query = request.args.get('q', '').strip().lower()[:32]
        after = request.args.get('after', '')[:32]
        pattern = query.replace('\\', '\\\\').replace('%', '\\%').replace('_', '\\_') + '%'
        rows = database.execute(conn, '''SELECT user_id, username, is_admin, disabled,
            created_at FROM accounts WHERE username > %s AND username LIKE %s ESCAPE '\\'
            ORDER BY username LIMIT 51''', (after, pattern)).fetchall()
        next_url = '/admin?' + urlencode({'q': query, 'after': rows[49][1]}) if len(rows) > 50 else None
        return render_template('admin.html', users=rows[:50], query=query,
                               next_url=next_url, account=account)
