"""Per-account preferences and supported translations for the preserved client."""
import json
import os
from pathlib import Path

from flask import abort, g, request

import database
from accounts import valid_csrf

DEFAULTS = {'music': False, 'effects': True, 'volume': 65, 'weather': False,
            'dayNight': False, 'snow': False, 'quality': 'medium', 'language': 'es'}
TRANSLATIONS = json.loads((Path(__file__).parent / 'config' / 'locales' / 'es.json').read_text())


def preferences_for(user_id, lock=False):
    conn = database.request_connection()
    if lock and not database.postgres() and not conn.in_transaction:
        conn.execute('BEGIN IMMEDIATE')
    suffix = ' FOR UPDATE' if lock and database.postgres() else ''
    row = database.execute(conn, 'SELECT preferences,visual_revision FROM accounts WHERE user_id=%s' + suffix, (user_id,)).fetchone()
    result = dict(DEFAULTS)
    if row:
        result.update(json.loads(row[0]))
        if not row[1]:
            # Retire the old dense rain/snow overlays even for existing accounts.
            result.update(weather=False, dayNight=False, snow=False)
    # B1/low-memory deployments can opt into a safe global graphics profile.
    # Account data remains intact; only the client presentation is reduced.
    if os.environ.get('LOW_RESOURCE_MODE', '').strip().lower() in ('1', 'true', 'yes', 'on'):
        result.update(quality='low', weather=False, dayNight=False, snow=False)
    return result


def localized_config(config, language):
    # Some upstream patches append an array of strings as a single array item.
    # The client expects a flat collection of records, in override order.
    def records(values):
        for value in values:
            if isinstance(value, list):
                yield from records(value)
            else:
                yield value
    result = dict(config)
    result['localization_strings'] = [dict(item, text=TRANSLATIONS.get(str(item['id']), item['text'])
                                         if language == 'es' else item['text'])
                                      for item in records(config['localization_strings'])]
    return result


def setup(app):
    @app.route('/api/preferences', methods=['GET', 'POST'])
    def game_preferences():
        account = g.get('current_account')
        if not account:
            return {'error': 'authentication_required'}, 401
        saved = preferences_for(account['user_id'], lock=request.method == 'POST')
        if request.method == 'POST':
            if not valid_csrf():
                abort(400)
            data = request.get_json(silent=True)
            if not isinstance(data, dict) or any(key not in DEFAULTS for key in data):
                abort(400)
            for key, value in data.items():
                if key in ('music', 'effects', 'weather', 'dayNight', 'snow'):
                    if type(value) is not bool:
                        abort(400)
                elif key == 'volume':
                    if type(value) is not int or not 0 <= value <= 100:
                        abort(400)
                elif key == 'quality' and value not in ('low', 'medium', 'high', 'best'):
                    abort(400)
                elif key == 'language' and value not in ('es', 'en'):
                    abort(400)
            saved.update(data)
            database.execute(database.request_connection(), 'UPDATE accounts SET preferences=%s,visual_revision=1 WHERE user_id=%s',
                             (json.dumps(saved), account['user_id']))
        return {'preferences': saved}
