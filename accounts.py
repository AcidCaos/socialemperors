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


def persistent_secret_key():
    """Clave de sesión estable aunque no se configure SECRET_KEY.

    Una clave aleatoria por proceso invalida las sesiones en cada reinicio y
    hace que cada worker de Gunicorn rechace las cookies de los demás: el
    registro parece funcionar, pero /play.html devuelve siempre al login.
    """
    configured = os.environ.get('SECRET_KEY')
    if configured:
        return configured
    folder = os.path.dirname(os.environ.get('LOCAL_DATABASE_PATH', 'saves/accounts.sqlite3')) or '.'
    path = os.path.join(folder, '.secret_key')
    os.makedirs(folder, exist_ok=True)
    if not os.path.exists(path):
        # El enlace es atómico: si varios workers arrancan a la vez gana uno.
        temporary = f'{path}.{os.getpid()}.{secrets.token_hex(4)}'
        with open(os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'w') as target:
            target.write(secrets.token_hex(32))
        try:
            os.link(temporary, path)
        except FileExistsError:
            pass
        finally:
            os.unlink(temporary)
    with open(path, encoding='ascii') as source:
        value = source.read().strip()
    if len(value) < 32:
        raise RuntimeError(f'{path} está dañado: bórralo y reinicia el servidor.')
    return value


def csrf_token():
    if 'csrf' not in session:
        session['csrf'] = secrets.token_urlsafe(32)
    return session['csrf']


def valid_csrf():
    return secrets.compare_digest(session.get('csrf', ''), request.form.get('csrf') or request.headers.get('X-CSRF-Token', '')) and bool(session.get('csrf'))


def game_request_key(generation):
    # Native Flash cannot attach the browser bridge's headers. Bind its existing
    # user_key parameter to this signed session and the empire's generation.
    message = f"flash-game:{session.get('USERID', '')}:{csrf_token()}:{generation}"
    signature = hmac.new(current_app.secret_key.encode(), message.encode(), hashlib.sha256).hexdigest()
    return f'{generation}.{signature}'


def origin_allowed(source):
    """True if an Origin/Referer belongs to this site.

    Compares host:port only. The browser sets Host to the page's host, while
    the scheme seen by Flask depends on proxy headers (Azure, Nginx, Render)
    and RENDER_EXTERNAL_URL may name a different public hostname. Both the
    request host and RENDER_EXTERNAL_URL are accepted.
    """
    try:
        origin = urlsplit(source)
        hosts = {urlsplit(request.host_url).netloc.lower()}
        external = os.environ.get('RENDER_EXTERNAL_URL')
        if external:
            hosts.add(urlsplit(external).netloc.lower())
    except ValueError:
        return False
    from pages_access import remote_client
    return (origin.scheme in ('http', 'https') and origin.netloc.lower() in hosts) or remote_client()


def native_game_generation():
    key = request.args.get('user_key', '')
    if not session.get('csrf') or not re.fullmatch(r'[0-9]{1,10}\.[0-9a-f]{64}', key):
        return None
    generation = key.split('.', 1)[0]
    if hmac.compare_digest(key, game_request_key(generation)):
        return generation
    return None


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
        SESSION_COOKIE_SECURE=bool(os.environ.get('RENDER') or os.environ.get('SESSION_COOKIE_SECURE')),
        PERMANENT_SESSION_LIFETIME=timedelta(days=7),
    )
    app.context_processor(lambda: {'csrf_token': csrf_token, 'current_account': g.get('current_account')})
    app.jinja_env.globals['game_request_key'] = game_request_key
    app.after_request(database.finish_request)
    app.teardown_appcontext(database.close_request)

    app.before_request(database.ensure_menu_tables)
    import pages_access
    pages_access.setup(app)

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
        native_generation = None
        if request.method == 'POST':
            source = request.headers.get('Origin') or request.headers.get('Referer')
            if source and source != 'null':
                if not origin_allowed(source):
                    abort(403)
            if 'X-Game-Generation' not in request.headers or not source or source == 'null':
                native_generation = native_game_generation()
            # Browser headers protect Ruffle requests. If the Flash plugin
            # omits them, only this user's signed session-specific key works.
            if (not source or source == 'null') and native_generation is None:
                abort(403)
        g.game_transaction = True
        if request.path.endswith('/command.php'):
            if lock_session(user_id) is None:
                abort(401)
            account = g.current_account  # Refresh after the save lock, including concurrent admin resets.
            if session.get('session_version', 0) != account['session_version']:
                return {'error': 'session_expired'}, 401
            generation = request.headers.get('X-Game-Generation') or native_generation or str(account['game_generation'])
            if generation is not None and generation != str(account['game_generation']):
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


def authenticate(username, password, email='', registering=False):
    """Crea o comprueba una cuenta. Devuelve (user_id, error, estado HTTP)."""
    username = username.strip().lower()
    # Consume the IP budget even for malformed credentials.
    ip_limit = 20 if registering else 60
    allowed = rate_allowed('register-ip' if registering else 'login-ip', request.remote_addr or '', ip_limit)
    if not registering:
        allowed = rate_allowed('login-account', username[:64], 10) and allowed
    if not allowed:
        return None, 'Demasiados intentos. Inténtalo de nuevo en 15 minutos.', 429
    if registering and normalize_email(email.strip()) is None:
        return None, 'Introduce un correo electrónico válido.', 400
    if (registering and not re.fullmatch(r'[a-z0-9_]{3,32}', username)) or not 10 <= len(password) <= 128 or len(username) > 254:
        return None, 'Usa un usuario de 3 a 32 letras, números o guiones bajos y una contraseña de 10 a 128 caracteres.', 400
    if registering and username == os.environ.get('ADMIN_USERNAME', 'pedronarvaez').strip().lower():
        return None, 'Este nombre está reservado para la cuenta administradora.', 409
    if registering:
        user_id = str(uuid.uuid4())
        encoded = generate_password_hash(password, method=PASSWORD_METHOD)
        if not database.create_account(user_id, username, encoded, normalize_email(email.strip())):
            return None, 'El usuario o el correo ya están registrados.', 409
        new_village(user_id=user_id, name=username)
        return user_id, None, 200
    identifier = normalize_email(username) if '@' in username else username
    account = database.account_by_login(identifier or '')
    valid = check_password_hash(account[1] if account else DUMMY_HASH, password)
    flags = database.account_by_id(account[0]) if account else None
    if not account or not valid or flags['disabled']:
        return None, 'Usuario o contraseña incorrectos.', 401
    return account[0], None, 200


def open_session(user_id):
    """Start a fresh signed browser session for an authenticated account."""
    session.clear()
    session.permanent = True
    session['USERID'] = user_id
    session['session_version'] = database.account_by_id(user_id)['session_version']
    session['GAMEVERSION'] = 'SocialEmpires0926bsec.swf'
    csrf_token()


def account_form(registering=False):
    if not database.configured():
        return render_template('account.html', registering=registering,
                               error='Configura DATABASE_URL de Neon en Render para habilitar las cuentas.'), 503
    if request.method == 'GET' and session.get('USERID'):
        return redirect('/play.html')
    next_url = request.form.get('next', '') if request.method == 'POST' else request.args.get('next', '')
    if not next_url.startswith('/') or next_url.startswith('//'):
        next_url = ''
    error, status = None, 200
    if request.method == 'POST':
        if not valid_csrf():
            abort(400, description='El formulario expiró. Recarga la página.')
        user_id, error, status = authenticate(request.form.get('username', ''), request.form.get('password', ''),
                                              request.form.get('email', ''), registering)
        if error is None:
            open_session(user_id)
            return redirect(next_url or '/play.html')
    return render_template('account.html', registering=registering, error=error, next_url=next_url), status


def normalize_email(value):
    try:
        return validate_email(value, check_deliverability=False, allow_smtputf8=False).normalized.lower()
    except EmailNotValidError:
        return None
