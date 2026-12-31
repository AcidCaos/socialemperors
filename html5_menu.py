"""Servicios del menú: jugadores en línea, correo, compras, reportes y comunidad."""
import base64
import json
import os
import re
import smtplib
import ssl
import threading
import time
import uuid
from email.message import EmailMessage
from urllib.parse import urlsplit

from flask import current_app, request
from itsdangerous import BadSignature, URLSafeTimedSerializer
from werkzeug.security import check_password_hash, generate_password_hash

import database
from accounts import PASSWORD_METHOD, normalize_email, rate_allowed
from bundle import BASE_DIR
from html5_api import client_revision, current_player, failure, html5_bp, json_body, unsafe_request

ONLINE_SECONDS = 150  # El cliente avisa cada minuto.
RECOVER_SECONDS = 3600
MAIL_FILE = os.path.join(BASE_DIR, 'saves', 'correo.json')
# Cada red solo admite enlaces a su propia web.
NETWORKS = {'discord': ('Discord', ('discord.gg', 'discord.com')),
            'facebook': ('Facebook', ('facebook.com', 'fb.com', 'fb.me')),
            'instagram': ('Instagram', ('instagram.com',)),
            'whatsapp': ('WhatsApp', ('whatsapp.com', 'wa.me')),
            'tiktok': ('TikTok', ('tiktok.com',))}


# ------------------------------------------------------------------- comunidad

def community_link(network, value):
    """Dirección limpia, '' si se deja vacía o None si no pertenece a esa red."""
    value = value.strip()
    if not value:
        return ''
    if '://' not in value:
        value = 'https://' + value
    try:
        parts = urlsplit(value)
        host = parts.hostname or ''
    except ValueError:
        return None
    allowed = NETWORKS[network][1]
    if parts.scheme != 'https' or parts.username or len(value) > 300 or re.search(r'[\s"\'<>\\]', value):
        return None
    return value if any(host == name or host.endswith('.' + name) for name in allowed) else None


def community():
    rows = database.execute(database.request_connection(), "SELECT name,value FROM site_settings WHERE name LIKE 'community.%'").fetchall()
    saved = {name.split('.', 1)[1]: value for name, value in rows if value}
    return {network: saved[network] for network in NETWORKS if network in saved}


def save_community(values):
    """Guarda los enlaces; devuelve el nombre de la primera red con un enlace no válido."""
    links = {network: community_link(network, values.get(network, '')) for network in NETWORKS}
    for network, link in links.items():
        if link is None:
            return NETWORKS[network][0]
    for network, link in links.items():
        database.execute(database.request_connection(), '''INSERT INTO site_settings (name,value) VALUES (%s,%s)
            ON CONFLICT (name) DO UPDATE SET value=excluded.value''', ('community.' + network, link))
    return None


@html5_bp.get('/api/html5/site')
def site():
    if not database.configured():
        return failure('not_configured', 'El servidor no tiene base de datos configurada.', 503)
    return {'community': community(), 'version': client_revision(), 'recovery': mail_settings() is not None}


# -------------------------------------------------------------------- en línea

@html5_bp.post('/api/html5/online')
def online():
    account, problem = current_player()
    if problem or unsafe_request():
        return problem or unsafe_request()
    conn, now = database.request_connection(), int(time.time())
    database.execute(conn, '''INSERT INTO presence (user_id,seen) VALUES (%s,%s)
        ON CONFLICT (user_id) DO UPDATE SET seen=excluded.seen''', (account['user_id'], now))
    count = database.execute(conn, 'SELECT COUNT(*) FROM presence WHERE seen>%s', (now - ONLINE_SECONDS,)).fetchone()[0]
    return {'online': count}


# --------------------------------------------------------------------- compras

def record_purchase(user_id, kind, item_id, amount):
    database.execute(database.request_connection(), '''INSERT INTO purchases (id,user_id,kind,item_id,amount,created_epoch)
        VALUES (%s,%s,%s,%s,%s,%s)''', (str(uuid.uuid4()), user_id, kind, item_id, amount, int(time.time())))


@html5_bp.get('/api/html5/purchases')
def purchases():
    account, problem = current_player()
    if problem:
        return problem
    rows = database.execute(database.request_connection(), '''SELECT kind,item_id,amount,created_epoch FROM purchases
        WHERE user_id=%s ORDER BY created_epoch DESC,id LIMIT 50''', (account['user_id'],)).fetchall()
    return {'purchases': [{'kind': kind, 'item': item, 'cash': amount, 'at': at} for kind, item, amount, at in rows]}


# -------------------------------------------------------------------- reportes

@html5_bp.post('/api/html5/report')
def report():
    account, problem = current_player()
    if problem or unsafe_request():
        return problem or unsafe_request()
    body = json_body()
    message, detail = body.get('message'), body.get('detail', '')
    if not isinstance(message, str) or not isinstance(detail, str) or not 10 <= len(message.strip()) <= 1000:
        return failure('invalid_argument', 'Cuéntanos el problema con 10 letras o más.')
    if not rate_allowed('report', account['user_id'], 5):
        return failure('rate', 'Ya has enviado varios reportes. Inténtalo de nuevo en 15 minutos.', 429)
    report_id = str(uuid.uuid4())
    database.execute(database.request_connection(), '''INSERT INTO reports (id,user_id,username,message,detail,created_epoch)
        VALUES (%s,%s,%s,%s,%s,%s)''', (report_id, account['user_id'], account['username'],
                                      message.strip(), detail[:300], int(time.time())))
    return {'ok': True, 'id': report_id}


MAX_IMAGES, MAX_IMAGE_BYTES = 3, 900_000


def image_type(data):
    """El tipo sale del contenido, nunca de lo que diga el navegador. SVG no: puede llevar código."""
    if data.startswith(b'\xff\xd8\xff'):
        return 'image/jpeg'
    if data.startswith(b'\x89PNG\r\n\x1a\n'):
        return 'image/png'
    if data[:4] == b'RIFF' and data[8:12] == b'WEBP':
        return 'image/webp'
    return None


@html5_bp.post('/api/html5/report/<report_id>/image')
def report_image(report_id):
    """Una imagen por petición, para no superar el tamaño máximo de los servidores intermedios."""
    account, problem = current_player()
    if problem or unsafe_request():
        return problem or unsafe_request()
    if (request.content_length or 0) > MAX_IMAGE_BYTES:
        return failure('too_large', 'La imagen pesa demasiado.', 413)
    data = request.get_data(cache=False)
    mime = image_type(data)
    if mime is None:
        return failure('image', 'Ese archivo no es una imagen JPG, PNG o WebP.')
    conn = database.request_connection()
    # El cambio sobre el reporte lo bloquea: dos envíos a la vez no superan el máximo.
    own = database.execute(conn, '''UPDATE reports SET closed=closed WHERE id=%s AND user_id=%s AND closed=0 AND created_epoch>%s
        RETURNING id''', (report_id, account['user_id'], int(time.time()) - 900)).fetchone()
    if not own:
        return failure('not_found', 'Ese reporte ya no admite imágenes.', 404)
    if database.execute(conn, 'SELECT COUNT(*) FROM report_images WHERE report_id=%s', (report_id,)).fetchone()[0] >= MAX_IMAGES:
        return failure('full', f'Puedes adjuntar {MAX_IMAGES} imágenes como máximo.', 409)
    database.execute(conn, 'INSERT INTO report_images (id,report_id,mime,data) VALUES (%s,%s,%s,%s)',
                     (str(uuid.uuid4()), report_id, mime, base64.b64encode(data).decode()))
    return {'ok': True}


def stored_image(image_id):
    row = database.execute(database.request_connection(), 'SELECT mime,data FROM report_images WHERE id=%s', (image_id,)).fetchone()
    return (row[0], base64.b64decode(row[1])) if row else None


def open_reports(limit=30):
    rows = database.execute(database.request_connection(), '''SELECT id,username,message,detail,created_epoch FROM reports
        WHERE closed=0 ORDER BY created_epoch DESC,id LIMIT %s''', (limit,)).fetchall()
    reports = [dict(zip(('id', 'username', 'message', 'detail', 'at'), row), images=[]) for row in rows]
    for report in reports:
        report['images'] = [row[0] for row in database.execute(database.request_connection(),
                            'SELECT id FROM report_images WHERE report_id=%s ORDER BY id', (report['id'],)).fetchall()]
    return reports


def close_report(report_id):
    database.execute(database.request_connection(), 'UPDATE reports SET closed=1 WHERE id=%s', (report_id,))
    database.execute(database.request_connection(), 'DELETE FROM report_images WHERE report_id=%s', (report_id,))


# ------------------------------------------------------ correo y recuperación

def masked(email):
    if not email:
        return None
    name, _, domain = email.partition('@')
    return f'{name[:2]}{"•" * max(1, min(6, len(name) - 2))}@{domain}'


@html5_bp.get('/api/html5/email')
def email_state():
    account, problem = current_player()
    if problem:
        return problem
    return {'email': masked(account['email']), 'recovery': mail_settings() is not None}


@html5_bp.post('/api/html5/email')
def email_change():
    account, problem = current_player()
    if problem or unsafe_request():
        return problem or unsafe_request()
    if not rate_allowed('change-email', account['user_id'], 10):
        return failure('rate', 'Demasiados intentos. Inténtalo de nuevo en 15 minutos.', 429)
    body = json_body()
    email, password = body.get('email'), body.get('password')
    email = normalize_email(email.strip()) if isinstance(email, str) else None
    if not email:
        return failure('email', 'Introduce un correo electrónico válido.')
    stored = database.account_by_username(account['username'])[1]
    if not isinstance(password, str) or len(password) > 128 or not check_password_hash(stored, password):
        return failure('password', 'La contraseña no es correcta.')
    if not database.update_email(account['user_id'], email):
        return failure('taken', 'Ese correo ya está registrado.', 409)
    return {'ok': True, 'email': masked(email)}


def mail_settings():
    """Servidor de correo creado con tools/configurar_correo.py, o None si no se ha configurado."""
    try:
        with open(MAIL_FILE, encoding='utf-8') as source:
            values = json.load(source)
    except (OSError, ValueError):
        return None
    return values if all(values.get(key) for key in ('host', 'port', 'user', 'password', 'sender', 'site')) else None


def deliver(settings, to, subject, text):
    message = EmailMessage()
    message['Subject'], message['From'], message['To'] = subject, settings['sender'], to
    message.set_content(text)
    context = ssl.create_default_context()
    if int(settings['port']) == 465:
        server = smtplib.SMTP_SSL(settings['host'], 465, timeout=20, context=context)
    else:
        server = smtplib.SMTP(settings['host'], int(settings['port']), timeout=20)
    with server:
        if int(settings['port']) != 465:
            server.starttls(context=context)
        server.login(settings['user'], settings['password'])
        server.send_message(message)


def deliver_later(app, *values):
    """En otro hilo: la respuesta tarda lo mismo exista o no la cuenta."""
    def run():
        try:
            deliver(*values)
        except (OSError, smtplib.SMTPException) as error:
            app.logger.error('No se pudo enviar el correo de recuperación: %s', type(error).__name__)
    threading.Thread(target=run, daemon=True).start()


def recovery_tokens():
    return URLSafeTimedSerializer(current_app.secret_key, salt='recuperar-cuenta')


@html5_bp.post('/api/html5/recover')
def recover():
    problem = unsafe_request()
    if problem:
        return problem
    settings = mail_settings()
    if settings is None:
        return failure('no_mail', 'La recuperación por correo aún no está activada. Pide una contraseña nueva a quien administra el juego.', 503)
    email = json_body().get('email')
    email = normalize_email(email.strip()) if isinstance(email, str) else None
    if not email:
        return failure('email', 'Introduce un correo electrónico válido.')
    if not rate_allowed('recover-ip', request.remote_addr or '', 10):
        return failure('rate', 'Demasiados intentos. Inténtalo de nuevo en 15 minutos.', 429)
    found = database.account_by_email(email)
    account = database.account_by_id(found[0]) if found else None
    # La cuenta administradora no se recupera por correo.
    if account and not account['disabled'] and not account['is_admin'] and rate_allowed('recover-account', account['user_id'], 3):
        token = recovery_tokens().dumps([account['user_id'], account['session_version'], email])
        # La dirección sale de la configuración y nunca de la petición, que se puede falsear.
        link = f'{settings["site"].rstrip("/")}/html5#recuperar={token}'
        deliver_later(current_app._get_current_object(), settings, email, 'Recupera tu imperio', f'''Hola, {account["username"]}:

Abre este enlace para elegir una contraseña nueva. Caduca en una hora y solo sirve una vez:

{link}

Si no lo has pedido, ignora este mensaje: tu contraseña sigue siendo la misma.

Social Empires
''')
    # La misma respuesta siempre: no revela qué correos tienen cuenta.
    return {'ok': True}


@html5_bp.post('/api/html5/reset')
def reset():
    problem = unsafe_request()
    if problem:
        return problem
    if not rate_allowed('reset-ip', request.remote_addr or '', 20):
        return failure('rate', 'Demasiados intentos. Inténtalo de nuevo en 15 minutos.', 429)
    body = json_body()
    token, password = body.get('token'), body.get('password')
    if not isinstance(password, str) or not 10 <= len(password) <= 128:
        return failure('password', 'La contraseña debe tener al menos 10 caracteres.')
    try:
        user_id, version, email = recovery_tokens().loads(token if isinstance(token, str) else '', max_age=RECOVER_SECONDS)
    except (BadSignature, ValueError, TypeError):
        return failure('token', 'El enlace ha caducado o ya se usó. Pide otro.')
    # Comprobar y cambiar en una sola orden: el enlace no puede usarse dos veces a la vez.
    changed = database.execute(database.request_connection(), '''UPDATE accounts SET password_hash=%s, session_version=session_version+1
        WHERE user_id=%s AND session_version=%s AND email=%s AND disabled=0 AND is_admin=0 RETURNING username''',
        (generate_password_hash(password, method=PASSWORD_METHOD), user_id, version, email)).fetchone()
    if not changed:
        return failure('token', 'El enlace ha caducado o ya se usó. Pide otro.')
    return {'ok': True, 'username': changed[0]}
