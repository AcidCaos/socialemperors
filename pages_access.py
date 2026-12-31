"""Permite jugar desde GitHub Pages: allí están los archivos y aquí, las cuentas y partidas.

Los navegadores bloquean las cookies entre dos webs distintas, así que para los orígenes
permitidos la sesión firmada de Flask viaja en la cabecera X-Session en lugar de la cookie.
La firma, la caducidad, el CSRF y el cierre de sesiones antiguas son los mismos.
"""
import os
import time

from flask import g, request
from flask.sessions import SecureCookieSessionInterface
from itsdangerous import BadSignature

DEFAULT_ORIGIN = 'https://pnarvaez-code.github.io'
RENEW_AFTER = 86400
API_PATHS = ('/api/html5/', '/api/game-save', '/api/preferences', '/api/social')


def allowed_origins():
    """PAGES_ORIGIN admite varias direcciones separadas por comas; vacía, lo desactiva."""
    return {value.strip().rstrip('/').lower() for value in os.environ.get('PAGES_ORIGIN', DEFAULT_ORIGIN).split(',') if value.strip()}


def remote_client(req=None):
    req = req or request
    return req.path.startswith(API_PATHS) and req.headers.get('Origin', '').lower() in allowed_origins()


class HeaderSession(SecureCookieSessionInterface):
    def should_set_cookie(self, app, session):
        # Flask reenvía la sesión en cada respuesta: una que llegara después de pulsar «Salir»
        # volvía a abrirla. Basta con alargarla una vez al día.
        if 'USERID' in session and time.time() - session.get('renewed', 0) > RENEW_AFTER:
            session['renewed'] = int(time.time())
        return session.modified

    def open_session(self, app, req):
        if not remote_client(req):
            return super().open_session(app, req)
        signer, value = self.get_signing_serializer(app), req.headers.get('X-Session')
        if signer is None or not value:
            return self.session_class()
        try:
            return self.session_class(signer.loads(value, max_age=int(app.permanent_session_lifetime.total_seconds())))
        except BadSignature:
            return self.session_class()

    def save_session(self, app, session, response):
        if not remote_client():
            super().save_session(app, session, response)
        elif not session:
            if session.modified:
                response.headers['X-Session'] = ''
        elif self.should_set_cookie(app, session):
            response.headers['X-Session'] = self.get_signing_serializer(app).dumps(dict(session))


def setup(app):
    app.session_interface = HeaderSession()

    @app.before_request
    def preflight():
        if request.method == 'OPTIONS' and remote_client():
            g.pages_preflight = True
            return '', 204

    @app.after_request
    def cors(response):
        if not request.path.startswith(API_PATHS):
            return response
        response.vary.add('Origin')
        if remote_client():
            response.headers['Access-Control-Allow-Origin'] = request.headers['Origin']
            response.headers['Access-Control-Expose-Headers'] = 'X-Session'
            if g.get('pages_preflight'):
                response.headers['Access-Control-Allow-Methods'] = 'GET, POST'
                response.headers['Access-Control-Allow-Headers'] = 'Content-Type, X-CSRF-Token, X-Game-Generation, X-Session'
                response.headers['Access-Control-Max-Age'] = '7200'
        return response
