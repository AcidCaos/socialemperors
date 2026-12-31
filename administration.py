"""Server-provisioned administrators and an isolated test-cash mode."""
import os
import json
import re
import uuid
import time
from urllib.parse import urlencode

from flask import abort, g, redirect, render_template, request, session, flash
from werkzeug.security import check_password_hash, generate_password_hash

import database
from accounts import PASSWORD_METHOD, normalize_email, valid_csrf
from get_game_config import get_game_config
from sessions import TEST_CASH, lock_session, new_village

MAX_GAME_LEVEL = len(get_game_config()['levels']) - 1
MAX_ADMIN_RESOURCE = 2_000_000_000
ADMIN_RESOURCES = ('cash', 'coins', 'stone', 'wood', 'food')


def bootstrap_admin():
    password = os.environ.get('ADMIN_PASSWORD')
    if not password:
        return
    configured = os.environ.get('ADMIN_USERNAME', 'PedroNarvaez').strip()
    # Older Render setups sometimes put the administrator's email in the
    # ADMIN_USERNAME variable. Keep that deployment usable while retaining a
    # valid game username for ownership checks and public login.
    configured_email = os.environ.get('ADMIN_EMAIL', '').strip().lower() or None
    if '@' in configured:
        configured_email = configured_email or configured.lower()
        local = configured.split('@', 1)[0].lower()
        username = re.sub(r'[^a-z0-9_]', '_', local).strip('_') or 'admin'
        display_name = local or 'admin'
    else:
        display_name = configured
        username = configured.lower()
    if not re.fullmatch(r'[a-z0-9_]{3,32}', username) or not 10 <= len(password) <= 128:
        raise RuntimeError('ADMIN_USERNAME or ADMIN_PASSWORD has an invalid format.')
    from server import app
    with app.test_request_context('/'):
        existing = database.account_by_username(username)
        # If the configured administrator was renamed in the panel, recover
        # the original account by its email instead of creating a new village.
        if not existing and configured_email:
            existing = database.account_by_email(configured_email)
        if existing:
            if not database.account_by_id(existing[0])['is_admin'] and not check_password_hash(existing[1], password):
                raise RuntimeError('Admin account exists: ADMIN_PASSWORD must match its current password.')
            user_id = existing[0]
        else:
            user_id = str(uuid.uuid4())
            if not database.create_account(user_id, username, generate_password_hash(password, method=PASSWORD_METHOD), configured_email):
                raise RuntimeError('Admin account was created concurrently. Retry startup.')
            new_village(user_id=user_id, name=display_name)
        if configured_email and not database.account_by_id(user_id)['email']:
            database.update_email(user_id, configured_email)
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
    from html5_menu import NETWORKS, close_report, community, mail_settings, open_reports, save_community, stored_image

    @app.get('/admin/report-image/<image_id>')
    def admin_report_image(image_id):
        account = g.get('current_account')
        if not account or not account['is_admin'] or not is_primary_admin(account):
            abort(403)
        image = stored_image(image_id) or abort(404)
        return image[1], 200, {'Content-Type': image[0], 'Content-Security-Policy': "default-src 'none'; sandbox"}

    @app.route('/admin', methods=['GET', 'POST'])
    def admin():
        account = g.get('current_account')
        if not account:
            return redirect('/')
        if not account['is_admin'] or not is_primary_admin(account):
            abort(403)
        conn = database.request_connection()
        if request.method == 'POST':
            if not valid_csrf():
                abort(400)
            action = request.form.get('action')
            g.game_transaction = True  # Failed admin operations must roll back too.
            if action == 'community':
                wrong = save_community(request.form)
                if wrong:
                    abort(400, description=f'El enlace de {wrong} no es una dirección https de esa red.')
                flash('Enlaces de comunidad guardados. Los jugadores los verán al recargar el juego.', 'success')
                return redirect('/admin#community')
            elif action == 'close-report':
                close_report(request.form.get('report_id', ''))
                flash('Reporte marcado como resuelto.', 'success')
                return redirect('/admin#reports')
            elif action == 'create-account':
                username = request.form.get('username', '').strip().lower()
                email_input = request.form.get('email', '').strip()
                email = normalize_email(email_input) if email_input else None
                password = request.form.get('password', '')
                is_admin = request.form.get('role') == 'admin'
                if not re.fullmatch(r'[a-z0-9_]{3,32}', username):
                    abort(400, description='El usuario debe tener entre 3 y 32 letras, números o guiones bajos.')
                if email_input and not email:
                    abort(400, description='Introduce un correo electrónico válido.')
                if not 10 <= len(password) <= 128:
                    abort(400, description='La contraseña debe tener entre 10 y 128 caracteres.')
                if database.account_by_username(username):
                    abort(409, description='Ese nombre de usuario ya está ocupado.')
                if email and database.execute(conn, 'SELECT user_id FROM accounts WHERE email=%s', (email,)).fetchone():
                    abort(409, description='Ese correo ya está asociado a otra cuenta.')
                user_id = str(uuid.uuid4())
                if not database.create_account(user_id, username, generate_password_hash(password, method=PASSWORD_METHOD), email, is_admin=is_admin):
                    abort(409, description='No se pudo crear la cuenta; inténtalo nuevamente.')
                new_village(user_id=user_id, name=username)
                database.record_event(conn, user_id, 'admin_action', 'account_created by ' + account['username'])
                flash(('Administrador' if is_admin else 'Jugador') + ' creado correctamente.', 'success')
                return redirect('/admin#users')
            elif action == 'delete-account':
                target_id = request.form.get('user_id', '')
                target = database.account_by_id(target_id)
                if not target:
                    abort(404)
                if target['is_admin'] or target_id == account['user_id'] or target['username'] == owner_username():
                    abort(400, description='No puedes eliminar una cuenta administradora.')
                if request.form.get('confirm_username', '').strip().lower() != target['username']:
                    abort(400, description='Escribe el nombre del usuario para confirmar la eliminación.')
                if not database.delete_account(target_id):
                    abort(404)
                flash('Usuario eliminado junto con su partida y datos asociados.', 'success')
                return redirect('/admin#users')
            elif action in ('reset-password', 'reset-game'):
                target_id = request.form.get('user_id', '')
                # Serialize with gameplay and other maintenance operations.
                previous = database.load_save(target_id, lock=True)
                target = database.account_by_id(target_id)
                if not target or previous is None:
                    abort(404)
                if target['is_admin'] and not is_primary_admin(account):
                    abort(403)
                if request.form.get('confirm_username', '').strip().lower() != target['username']:
                    abort(400, description='Escribe el nombre del usuario para confirmar.')
                if action == 'reset-password':
                    password = request.form.get('new_password', '')
                    if not 10 <= len(password) <= 128 or password != request.form.get('confirm_password'):
                        abort(400, description='Las contraseñas deben coincidir y tener de 10 a 128 caracteres.')
                    database.execute(conn, 'UPDATE accounts SET password_hash=%s, session_version=session_version+1 WHERE user_id=%s',
                                     (generate_password_hash(password, method=PASSWORD_METHOD), target_id))
                    summary = 'password_reset'
                else:
                    database.execute(conn, 'INSERT INTO save_backups (id,user_id,payload) VALUES (%s,%s,%s)',
                                     (str(time.time_ns()) + '-' + str(uuid.uuid4()), target_id, json.dumps(previous)))
                    database.execute(conn, 'DELETE FROM save_backups WHERE user_id=%s AND id NOT IN (SELECT id FROM save_backups WHERE user_id=%s ORDER BY created_at DESC,id DESC LIMIT 3)', (target_id,target_id))
                    new_village(user_id=target_id, name=target['username'])
                    fresh = g.game_saves[target_id]
                    original = int(fresh['playerInfo']['cash'])
                    if target['test_cash']:
                        fresh['playerInfo']['cash'] = TEST_CASH
                    database.write_save(target_id, fresh)
                    database.execute(conn, '''UPDATE accounts SET session_version=session_version+1,
                        game_generation=game_generation+1, test_cash_original=%s, preferences='{}' WHERE user_id=%s''', (original,target_id))
                    database.execute(conn, 'UPDATE game_saves SET last_command_at=NULL,last_command_size=0 WHERE user_id=%s', (target_id,))
                    database.execute(conn, 'DELETE FROM command_receipts WHERE user_id=%s', (target_id,))
                    summary = 'game_reset'
                    if request.form.get('skip_tutorial')=='1':
                        rs=database.load_save(target_id,lock=True)
                        if rs is not None:
                            rs.setdefault('playerInfo',{})['completed_tutorial']=1;rs['playerInfo']['tutorial_step']=45;database.write_save(target_id,rs);g.setdefault('game_saves',{})[target_id]=rs
                        summary='game_reset_skip_tutorial'
                    if request.form.get('skip_tutorial') == '1':
                        reset_save = database.load_save(target_id, lock=True)
                        if reset_save is not None:
                            pinfo = reset_save.setdefault('playerInfo', {})
                            pinfo['completed_tutorial'] = 1
                            pinfo['tutorial_step'] = 45
                            database.write_save(target_id, reset_save)
                        summary = 'game_reset_skip_tutorial'
                database.record_event(conn, target_id, 'admin_action', summary + ' by ' + account['username'])
                if target_id == account['user_id']:
                    session['session_version'] = database.account_by_id(target_id)['session_version']
                flash('Contraseña actualizada; las sesiones anteriores se cerraron.' if action == 'reset-password' else 'Partida reiniciada desde el principio, con tutorial y efectos desactivados. Se conservó una copia de seguridad.', 'success')
                return redirect('/admin')
            elif action == 'edit-account':
                target_id = request.form.get('user_id', '')
                target = database.account_by_id(target_id)
                if not target:
                    abort(404)
                if target['is_admin'] and not is_primary_admin(account):
                    abort(403)
                username = request.form.get('username', '').strip().lower()
                email_input = request.form.get('email', '').strip()
                email = normalize_email(email_input) if email_input else None
                # A form without a role field keeps the current one.
                requested_admin = request.form.get('role', 'admin' if target['is_admin'] else 'player') == 'admin'
                if target_id == account['user_id'] and not requested_admin:
                    abort(400, description='La cuenta administradora actual debe conservar el rol Administrador.')
                if not re.fullmatch(r'[a-z0-9_]{3,32}', username):
                    abort(400, description='El usuario debe tener entre 3 y 32 letras, números o guiones bajos.')
                if email_input and not email:
                    abort(400, description='Introduce un correo electrónico válido.')
                existing = database.account_by_username(username)
                if existing and existing[0] != target_id:
                    abort(409, description='Ese nombre de usuario ya está ocupado.')
                email_taken = database.execute(conn, 'SELECT user_id FROM accounts WHERE email=%s AND user_id<>%s', (email, target_id)).fetchone() if email else None
                if email_taken:
                    abort(409, description='Ese correo ya está asociado a otra cuenta.')
                if username == owner_username() and target_id != account['user_id']:
                    abort(409, description='Ese nombre está reservado para el administrador principal.')
                database.execute(conn, 'UPDATE accounts SET username=%s,email=%s,is_admin=%s,session_version=session_version+1 WHERE user_id=%s', (username, email, int(requested_admin), target_id))
                database.record_event(conn, target_id, 'admin_action', 'account_profile_updated by ' + account['username'])
                if target_id == account['user_id']:
                    session['session_version'] = database.account_by_id(target_id)['session_version']
                    g.current_account = database.account_by_id(target_id)
                flash('Usuario, correo y tipo de cuenta actualizados. Las sesiones anteriores fueron cerradas.', 'success')
                return redirect('/admin')
            elif action == 'skip-tutorial':
                tid=request.form.get('user_id') or account['user_id'];t=database.account_by_id(tid)
                if not t: abort(404)
                if t['is_admin'] and tid!=account['user_id'] and not is_primary_admin(account): abort(403)
                sv=database.load_save(tid,lock=True)
                if sv is None: abort(404)
                pi=sv.setdefault('playerInfo',{});pi['completed_tutorial']=1;pi['tutorial_step']=max(int(pi.get('tutorial_step',0) or 0),45);database.write_save(tid,sv);database.execute(conn,'UPDATE accounts SET game_generation=game_generation+1 WHERE user_id=%s',(tid,));g.setdefault('game_saves',{})[tid]=sv;database.record_event(conn,tid,'admin_action','tutorial_skipped by '+account['username']);flash('Tutorial omitido para esta cuenta.','success');return redirect('/admin')
            elif action == 'unlock-supreme-dragon':
                if not is_primary_admin(account):
                    abort(403)
                target_id = request.form.get('user_id') or account['user_id']
                target = database.account_by_id(target_id)
                if not target:
                    abort(404)
                if target['is_admin'] and not is_primary_admin(account):
                    abort(403)
                save = database.load_save(target_id, lock=True)
                if save is None:
                    abort(404)
                private = save.setdefault('privateState', {})
                private['templeStep'] = list(range(12))
                private['timeStampTemple'] = 0
                # Grant the final unit directly so the admin account does not
                # need to enter the game (the admin account is configuration-only).
                if not any(int(item[0]) == 2003 for item in save['maps'][0].get('items', []) if item):
                    save['maps'][0].setdefault('items', []).append([2003, 50, 50, 0, int(time.time()), 0, [], {}])
                database.write_save(target_id, save)
                database.execute(conn, 'UPDATE accounts SET game_generation=game_generation+1 WHERE user_id=%s', (target_id,))
                database.record_event(conn, target_id, 'admin_action', 'supreme_dragon_unlocked by ' + account['username'])
                flash('Dragón Supremo habilitado y añadido a la ciudad. El administrador no necesita abrir el juego.', 'success')
                return redirect('/admin')
            elif action in ('test-cash', 'test-enable', 'test-disable', 'refill'):
                target_id = request.form.get('user_id') or account['user_id']
                target = database.account_by_id(target_id)
                if not target:
                    abort(404)
                if action == 'refill' and not target['test_cash']:
                    abort(400)
                enabled = action in ('test-enable', 'refill') or (action == 'test-cash' and not target['test_cash'])
                set_test_mode(target_id, enabled, request.form.get('skip_tutorial') == '1')
            elif action in ('max-level', 'set-resources'):
                target_id = request.form.get('user_id', '')
                target = database.account_by_id(target_id)
                if not target:
                    abort(404)
                if target['is_admin'] and target_id != account['user_id'] and not is_primary_admin(account):
                    abort(403)

                infinite = action == 'set-resources' and request.form.get('infinite') == '1'
                amounts = {}
                if action == 'set-resources':
                    if infinite:
                        amounts = {resource: MAX_ADMIN_RESOURCE for resource in ADMIN_RESOURCES}
                    else:
                        for resource in ADMIN_RESOURCES:
                            value = request.form.get(resource, '').strip()
                            if not value:
                                continue
                            if not re.fullmatch(r'[0-9]{1,10}', value) or int(value) > MAX_ADMIN_RESOURCE:
                                abort(400, description=f'Cantidad inválida para {resource}.')
                            amounts[resource] = int(value)
                        if not amounts:
                            abort(400, description='Indica al menos una cantidad o elige todo infinito.')

                save = database.load_save(target_id, lock=True)
                if save is None:
                    abort(404)
                maps = save.get('maps')
                if not isinstance(maps, list) or not maps:
                    abort(409, description='La partida del usuario no contiene ciudades.')
                if action == 'max-level':
                    max_xp = int(get_game_config()['levels'][MAX_GAME_LEVEL]['exp_required']) - 1
                    for game_map in maps:
                        game_map['level'] = MAX_GAME_LEVEL
                        game_map['xp'] = max_xp
                    summary = 'max_level'
                else:
                    if 'cash' in amounts:
                        save['playerInfo']['cash'] = amounts['cash']
                    for game_map in maps:
                        for resource in ('coins', 'stone', 'wood', 'food'):
                            if resource in amounts:
                                game_map[resource] = amounts[resource]
                    if 'cash' in amounts and target['test_cash']:
                        database.execute(conn, 'UPDATE accounts SET test_cash=0,test_cash_original=0 WHERE user_id=%s',
                                         (target_id,))
                    summary = 'resources_infinite' if infinite else 'resources_set'
                database.write_save(target_id, save)
                database.execute(conn, 'UPDATE accounts SET game_generation=game_generation+1 WHERE user_id=%s',
                                 (target_id,))
                g.setdefault('game_saves', {})[target_id] = save
                database.record_event(conn, target_id, 'admin_action', summary + ' by ' + account['username'])
                if target_id == account['user_id']:
                    g.current_account = database.account_by_id(target_id)
                flash('Partida actualizada. El usuario debe recargar el juego para recibir los cambios.', 'success')
                return redirect('/admin')
            elif action in ('grant-admin', 'revoke-admin'):
                if not is_primary_admin(account):
                    abort(403)
                target_id = request.form.get('user_id', '')
                target = database.account_by_id(target_id)
                if not target:
                    abort(404)
                if target_id == account['user_id'] or target['username'] == owner_username():
                    abort(400, description='No puedes quitar ni cambiar el administrador principal.')
                database.execute(conn, 'UPDATE accounts SET is_admin=%s WHERE user_id=%s',
                                 (int(action == 'grant-admin'), target_id))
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
            flash('Cambios guardados. La cuenta recibirá la actualización al sincronizar su juego.', 'success')
            return redirect('/admin')
        query = request.args.get('q', '').strip().lower()[:254]
        after = request.args.get('after', '')[:32]
        pattern = query.replace('\\', '\\\\').replace('%', '\\%').replace('_', '\\_') + '%'
        selected_filter = request.args.get('filter', '')
        filters = {'active': ' AND disabled=0', 'blocked': ' AND disabled=1',
                   'admins': ' AND is_admin=1', 'testers': ' AND test_cash=1'}
        filter_sql = filters.get(selected_filter, '')
        rows = database.execute(conn, '''SELECT user_id, username, is_admin, disabled,
            created_at, email, test_cash FROM accounts WHERE username > %s AND (username LIKE %s ESCAPE '\\' OR email LIKE %s ESCAPE '\\')
            ''' + filter_sql + ' ORDER BY username LIMIT 51', (after, pattern, pattern)).fetchall()
        next_url = '/admin?' + urlencode({'q': query, 'after': rows[49][1], 'filter': selected_filter}) if len(rows) > 50 else None
        counts = conn.execute("SELECT COUNT(*), SUM(is_admin), SUM(disabled), SUM(test_cash) FROM accounts").fetchone()
        metrics = {'total': counts[0], 'admins': counts[1] or 0, 'blocked': counts[2] or 0, 'testers': counts[3] or 0}
        status = database.save_status(account['user_id'])
        events = database.execute(conn, "SELECT e.kind, e.summary, e.created_epoch, a.username FROM game_events e LEFT JOIN accounts a ON a.user_id=e.user_id ORDER BY e.created_epoch DESC LIMIT 12").fetchall()
        own_events = [{'kind': row[0], 'code': row[1], 'time': row[2]} for row in events if row[3] == account['username']]
        return render_template('admin.html' , reports=open_reports(), networks={key: name for key, (name, _) in NETWORKS.items()}, community=community(), mail_ready=mail_settings() is not None, users=rows[:50], query=query,
                               next_url=next_url, account=account, is_owner=is_primary_admin(account), metrics=metrics,
                               status=status, events=events, build=os.environ.get('RENDER_GIT_COMMIT', 'desarrollo')[:8], selected_filter=selected_filter, own_events=own_events,
                               max_game_level=MAX_GAME_LEVEL, max_admin_resource=MAX_ADMIN_RESOURCE)

    @app.post('/test-cash/refill')
    def refill_test_cash():
        account = g.get('current_account')
        if not account:
            abort(401)
        if not account['test_cash']:
            abort(403)
        if not valid_csrf():
            abort(400)
        g.game_transaction = True
        set_test_mode(account['user_id'], True)
        if request.accept_mimetypes.best == 'application/json':
            return {'state': database.save_status(account['user_id'])}
        return redirect('/play.html')


def owner_username():
    configured = os.environ.get('ADMIN_USERNAME', 'PedroNarvaez').strip().lower()
    if '@' not in configured:
        return configured
    local = re.sub(r'[^a-z0-9_]', '_', configured.split('@', 1)[0]).strip('_')
    return local or 'admin'


def is_primary_admin(account):
    """An account explicitly marked administrator can manage the panel."""
    if not account or not account.get('is_admin'):
        return False
    # The role is authoritative. This avoids locking out an administrator when
    # Azure has a legacy username/email that differs from the configured one.
    return True


def set_test_mode(user_id, enabled, skip_tutorial=False):
    # Read raw saved cash under the same lock used by gameplay. Do not inject the
    # actor's test flags into somebody else's save or replace their real balance.
    save = database.load_save(user_id, lock=True)
    if save is None:
        abort(404)
    target = database.account_by_id(user_id)
    original = target['test_cash_original'] if target['test_cash'] else int(save['playerInfo']['cash'])
    database.execute(database.request_connection(), 'UPDATE accounts SET test_cash=%s, test_cash_original=%s WHERE user_id=%s',
                     (int(enabled), original, user_id))
    save['playerInfo']['cash'] = TEST_CASH if enabled else original
    if enabled and skip_tutorial:
        save['playerInfo']['completed_tutorial'] = 1
        save['privateState']['dragonNestActive'] = 1
    database.write_save(user_id, save)
    if user_id == session.get('USERID'):
        g.current_account = database.account_by_id(user_id)
        g.setdefault('game_saves', {})[user_id] = save
