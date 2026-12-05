"""Account registration and login, with hashed passwords and shared rate limits."""
import hashlib
import hmac
import os
import re
import secrets
import time
import uuid
from datetime import timedelta
from urllib.parse import urlsplit

from flask import abort, current_app, g, redirect, render_template, request, session
from email_validator import validate_email, EmailNotValidError
from werkzeug.security import check_password_hash, generate_password_hash

import database
from sessions import lock_session, new_village

PASSWORD_METHOD = 'pbkdf2:sha256:600000'
DUMMY_HASH = generate_password_hash('not-a-real-account-password', method=PASSWORD_METHOD)
GAME_PREFIX = '/dynamic.flash1.dev.socialpoint.es/appsfb/socialempiresdev/srvempires/'
GAME_PAGES = ('play', 'ruffle', 'legacy_flash')


def csrf_token():
    if 'csrf' not in session:
        session['csrf'] = secrets.token_urlsafe(32)
    return session['csrf']


def valid_csrf():
    return secrets.compare_digest(session.get('csrf', ''), request.form.get('csrf') or request.headers.get('X-CSRF-Token', '')) and bool(session.get('csrf'))


def is_primary_admin_account(account):
    if not account or not account.get('is_admin'):
        return False
    email = (account.get('email') or '').strip().lower()
    if email == 'admin@admin.com':
        return True
    configured = os.environ.get('ADMIN_USERNAME', '').strip().lower()
    configured_email = os.environ.get('ADMIN_EMAIL', '').strip().lower()
    if '@' in configured:
        configured_email = configured_email or configured
    return bool(configured_email) and email == configured_email


def rate_allowed(scope, identifier, limit):
    # Persisted counters work across workers. Keyed hashes avoid storing raw IPs.
    key = hmac.new(current_app.secret_key.encode(),
                   f'{scope}:{identifier}'.encode(), hashlib.sha256).hexdigest()
    window = int(time.time()) // 900 * 900
    conn = database.request_connection()
    database.execute(conn, 'DELETE FROM auth_attempts WHERE window_start < %s', (window - 900,))
    row = database.execute(conn, '''INSERT INTO auth_attempts (bucket, window_start, attempts)
        VALUES (%s, %s, 1) ON CONFLICT (bucket, window_start)
        DO UPDATE SET attempts=auth_attempts.attempts+1 RETURNING attempts''',
        (key, window)).fetchone()
    return row[0] <= limit


def setup(app):
    app.config.update(
        MAX_CONTENT_LENGTH=2 * 1024 * 1024,
        SESSION_COOKIE_HTTPONLY=True,
        SESSION_COOKIE_SAMESITE='Lax',
        SESSION_COOKIE_SECURE=bool(os.environ.get('RENDER')),
        PERMANENT_SESSION_LIFETIME=timedelta(days=7),
    )
    app.context_processor(lambda: {'csrf_token': csrf_token, 'current_account': g.get('current_account')})
    app.after_request(database.finish_request)
    app.teardown_appcontext(database.close_request)

    @app.before_request
    def protect_game():
        game_api = request.path.startswith(GAME_PREFIX)
        protected = game_api or request.path.startswith('/admin') or request.endpoint in GAME_PAGES + (
            'login', 'register', 'logout', 'new', 'account_settings', 'refill_test_cash', 'game_state', 'game_preferences')
        if not protected:
            return
        if not database.configured():
            if game_api:
                return {'error': 'Configure DATABASE_URL in Render.'}, 503
            return
        user_id = session.get('USERID')
        if user_id:
            account = database.account_by_id(user_id)
            if account is None or account['disabled'] or session.get('session_version', 0) != account['session_version']:
                session.clear()
                if game_api:
                    return {'error': 'La cuenta no está disponible.'}, 401
                return redirect('/')
            g.current_account = account
            # Every account with the administrator flag is configuration-only;
            # never let an administrator enter the game by URL or API.
            if account.get('is_admin') and (game_api or request.endpoint in GAME_PAGES + ('game_state', 'game_preferences')):
                if game_api:
                    return {'error': 'La cuenta administradora solo puede usar configuraciones.'}, 403
                return redirect('/admin')
        if not game_api:
            return
        if not user_id:
            return {'error': 'Inicia sesión para jugar.'}, 401
        for name in ('USERID', 'user_id'):
            if name in request.values and request.values[name] != user_id:
                abort(403)
        if request.method == 'POST':
            # The original SWF does not forward arbitrary CSRF tokens. Browser
            # writes must instead carry a same-origin Origin or Referer header.
            source = request.headers.get('Origin') or request.headers.get('Referer')
            from_origin = urlsplit(source or '')
            expected = urlsplit(os.environ.get('RENDER_EXTERNAL_URL') or request.host_url)
            if (from_origin.scheme, from_origin.netloc) != (expected.scheme, expected.netloc):
                abort(403)
        g.game_transaction = True
        if request.path.endswith('/command.php'):
            if lock_session(user_id) is None:
                abort(401)
            account = g.current_account  # Refresh after the save lock, including concurrent admin resets.
            if session.get('session_version', 0) != account['session_version']:
                return {'error': 'session_expired'}, 401
            generation = request.headers.get('X-Game-Generation', '0')
            if generation != str(account['game_generation']):
                return {'error': 'game_reset', 'message': 'La partida fue reiniciada. Vuelve a abrir el juego.'}, 409

    @app.after_request
    def response_headers(response):
        response.headers['X-Content-Type-Options'] = 'nosniff'
        response.headers['Referrer-Policy'] = 'same-origin'
        response.headers['X-Frame-Options'] = 'SAMEORIGIN'
        if request.endpoint in GAME_PAGES + ('login', 'register', 'logout', 'account_settings', 'refill_test_cash', 'game_state', 'game_preferences') or request.path.startswith((GAME_PREFIX, '/admin')):
            response.headers['Cache-Control'] = 'no-store'
        return response

    @app.route('/register', methods=['GET', 'POST'])
    def register():
        return account_form(registering=True)

    @app.post('/logout')
    def logout():
        if not valid_csrf():
            abort(400)
        session.clear()
        return redirect('/')

    @app.get('/api/game-state')
    def game_state():
        account = g.get('current_account')
        if not account:
            return {'error': 'authentication_required'}, 401
        return {'state': database.save_status(account['user_id'])}

    @app.route('/account', methods=['GET', 'POST'])
    def account_settings():
        account = g.get('current_account')
        if not account:
            return redirect('/?next=/account')
        if account.get('is_admin'):
            return redirect('/admin')
        error, success, status = None, None, 200
        if request.method == 'POST':
            if not valid_csrf():
                abort(400)
            if not rate_allowed('change-email', account['user_id'], 10):
                abort(429)
            email = normalize_email(request.form.get('email', '').strip())
            password = request.form.get('password', '')
            credentials = database.account_by_username(account['username'])
            if not email or not 10 <= len(password) <= 128 or not check_password_hash(credentials[1], password):
                error, status = 'Revisa el correo y tu contraseña actual.', 400
            elif not database.update_email(account['user_id'], email):
                error, status = 'Ese correo ya está registrado.', 409
            else:
                account['email'] = email
                success = 'Correo guardado. Ya puedes usarlo para iniciar sesión.'
        return render_template('account_settings.html', account=account,
                               error=error, success=success), status


def account_form(registering=False):
    error = None
    status = 200
    if not database.configured():
        return render_template('account.html', registering=registering,
                               error='Configura DATABASE_URL de Neon en Render para habilitar las cuentas.'), 503
    if request.method == 'GET' and session.get('USERID'):
        return redirect('/play.html')
    next_url = request.form.get('next', '') if request.method == 'POST' else request.args.get('next', '')
    if not next_url.startswith('/') or next_url.startswith('//'):
        next_url = ''
    if request.method == 'POST':
        if not valid_csrf():
            abort(400, description='El formulario expiró. Recarga la página.')
        username = request.form.get('username', '').strip().lower()
        password = request.form.get('password', '')
        email = request.form.get('email', '').strip()
        # Consume the IP budget even for malformed credentials.
        ip_limit = 20 if registering else 60
        allowed = rate_allowed('register-ip' if registering else 'login-ip', request.remote_addr or '', ip_limit)
        if not registering:
            allowed = rate_allowed('login-account', username[:64], 10) and allowed
        if not allowed:
            return render_template('account.html', registering=registering,
                                   error='Demasiados intentos. Inténtalo de nuevo en 15 minutos.'), 429
        if registering and normalize_email(email) is None:
            error, status = 'Introduce un correo electrónico válido.', 400
        elif (registering and not re.fullmatch(r'[a-z0-9_]{3,32}', username)) or not 10 <= len(password) <= 128 or len(username) > 254:
            error = 'Usa un usuario de 3 a 32 letras, números o guiones bajos y una contraseña de 10 a 128 caracteres.'
            status = 400
        elif registering and username == os.environ.get('ADMIN_USERNAME', 'pedronarvaez').strip().lower():
            error, status = 'Este nombre está reservado para la cuenta administradora.', 409
        elif registering:
            user_id = str(uuid.uuid4())
            encoded = generate_password_hash(password, method=PASSWORD_METHOD)
            if not database.create_account(user_id, username, encoded, normalize_email(email)):
                error, status = 'El usuario o el correo ya están registrados.', 409
            else:
                new_village(user_id=user_id, name=username)
        else:
            identifier = normalize_email(username) if '@' in username else username
            account = database.account_by_login(identifier or '')
            valid = check_password_hash(account[1] if account else DUMMY_HASH, password)
            flags = database.account_by_id(account[0]) if account else None
            if not account or not valid or flags['disabled']:
                error, status = 'Usuario o contraseña incorrectos.', 401
            else:
                user_id = account[0]
        if error is None:
            session.clear()
            session.permanent = True
            session['USERID'] = user_id
            session['session_version'] = database.account_by_id(user_id)['session_version']
            session['GAMEVERSION'] = 'SocialEmpires0926bsec.swf'
            csrf_token()
            return redirect(next_url or '/play.html')
    return render_template('account.html', registering=registering, error=error, next_url=next_url), status


def normalize_email(value):
    try:
        return validate_email(value, check_deliverability=False, allow_smtputf8=False).normalized.lower()
    except EmailNotValidError:
        return None
