"""Integration checks against SQLite or a disposable TEST_DATABASE_URL database."""
import concurrent.futures
import json
import os
import re
import subprocess
import sys
import time
import uuid
from pathlib import Path

import pytest

os.environ.setdefault('SECRET_KEY', 'integration-tests-only')

import database
from accounts import GAME_PREFIX
from server import app


@pytest.fixture(autouse=True)
def isolated_database(tmp_path, monkeypatch):
    test_url = os.environ.get('TEST_DATABASE_URL')
    if test_url:
        monkeypatch.setenv('DATABASE_URL', test_url)
    else:
        monkeypatch.delenv('DATABASE_URL', raising=False)
        monkeypatch.setenv('LOCAL_DATABASE_PATH', str(tmp_path / 'accounts.sqlite3'))
    monkeypatch.delenv('RENDER', raising=False)
    monkeypatch.delenv('RENDER_EXTERNAL_URL', raising=False)
    app.config.update(TESTING=True, SESSION_COOKIE_SECURE=False)
    database.initialize()
    with database.connection() as conn:
        for table in ('command_receipts', 'save_backups', 'game_events', 'game_saves', 'accounts', 'auth_attempts'):
            conn.execute('DELETE FROM ' + table)
    yield


def csrf(client, path='/'):
    html = client.get(path).get_data(as_text=True)
    return re.search(r'name="csrf" value="([^"]+)"', html).group(1)


def register(client, username='pedro', password='strong-pass-123'):
    return client.post('/register', data={
        'csrf': csrf(client, '/register'), 'username': username, 'email': username.lower()+'@example.com', 'password': password})


def user_id(client):
    with client.session_transaction() as sess:
        return sess['USERID']


def logout(client):
    with client.session_transaction() as sess:
        token = sess['csrf']
    return client.post('/logout', data={'csrf': token})


def read_save(uid):
    with database.connection() as conn:
        row = database.execute(conn, 'SELECT payload FROM game_saves WHERE user_id=%s', (uid,)).fetchone()
    return json.loads(row[0])


def command_form(uid):
    payload = dict(ts=0, first_number=0, accessToken='local', tries=0, publishActions=[], commands=[])
    return dict(USERID=uid, user_key='local', language='en', client_id='test', data='0'*64+';'+json.dumps(payload))


def test_registration_login_logout_and_duplicate():
    first, second = app.test_client(), app.test_client()
    assert register(first).status_code == 302
    uid = user_id(first)
    assert read_save(uid)['playerInfo']['map_names'][0] == 'pedro'
    with database.connection() as conn:
        encoded = conn.execute('SELECT password_hash FROM accounts').fetchone()[0]
    assert encoded.startswith('pbkdf2:') and 'strong-pass-123' not in encoded
    assert register(second, 'PEDRO').status_code == 409
    assert first.get('/play.html').status_code == 200
    assert logout(first).status_code == 302
    assert first.get('/play.html').status_code == 302
    assert first.post('/', data={'csrf': csrf(first), 'username': 'pedro', 'password': 'wrong-pass-123'}).status_code == 401
    assert first.post('/', data={'csrf': csrf(first), 'username': 'pedro', 'password': 'strong-pass-123'}).status_code == 302
    assert user_id(first) == uid
    # Reconstruct the app state in a fresh interpreter, reading the same database.
    code = "import database; from werkzeug.security import check_password_hash; " \
           "\nwith database.connection() as c:\n r=c.execute('SELECT password_hash FROM accounts').fetchone(); assert check_password_hash(r[0], 'strong-pass-123')"
    subprocess.run([sys.executable, '-c', code], check=True)


def test_ownership_csrf_and_cross_origin():
    a, b, anonymous = app.test_client(), app.test_client(), app.test_client()
    assert a.post('/register', data={'username': 'pedro', 'password': 'strong-pass-123'}).status_code == 400
    register(a, 'player_a')
    register(b, 'player_b')
    aid, bid = user_id(a), user_id(b)
    endpoint = GAME_PREFIX + 'command.php'
    assert anonymous.post(endpoint, data=command_form(aid)).status_code == 401
    assert a.post(endpoint, data=command_form(bid), headers={'Origin': 'http://localhost'}).status_code == 403
    assert a.post(endpoint, data=command_form(aid), headers={'Origin': 'https://evil.example'}).status_code == 403
    assert a.post(endpoint, data=command_form(aid)).status_code == 403
    assert a.post(endpoint, data=command_form(aid), headers={'Origin': 'http://localhost'}).status_code == 200
    data = dict(USERID=aid, user_key='x', language='en', client_id='x', user=bid)
    assert a.post(GAME_PREFIX+'get_player_info.php', data=data, headers={'Origin': 'http://localhost'}).status_code == 404
    with app.test_request_context('/'):
        from flask import session
        from sessions import session as game_session
        session['USERID'] = aid
        assert game_session(bid) is None
    assert a.post('/logout').status_code == 400
    assert a.get('/new.html').status_code == 302
    assert user_id(a) == aid


def test_failed_command_rolls_back(monkeypatch):
    c = app.test_client()
    register(c)
    uid = user_id(c)
    before = read_save(uid)
    def broken_command(user, payload):
        from sessions import session, save_session
        session(user)['maps'][0]['coins'] += 123
        save_session(user)
        from flask import abort
        abort(400)
    monkeypatch.setattr('server.command', broken_command)
    r = c.post(GAME_PREFIX+'command.php', data=command_form(uid), headers={'Origin': 'http://localhost'})
    assert r.status_code == 400
    assert read_save(uid) == before


def test_rate_limit_shared_between_clients():
    a, b = app.test_client(), app.test_client()
    register(a)
    logout(a)
    for index in range(11):
        c = a if index % 2 else b
        r = c.post('/', data={'csrf': csrf(c), 'username': 'pedro', 'password': 'bad-password'})
    assert r.status_code == 429


def test_response_is_private_responsive_and_valid_js():
    c = app.test_client()
    register(c)
    for route in ['/play.html', '/ruffle.html']:
        response = c.get(route)
        html = response.get_data(as_text=True)
        assert response.headers['Cache-Control'] == 'no-store'
        assert 'width=device-width' in html
        assert '/static/game-viewport.js' in html
        assert 'id="fullscreen"' in html
        assert html.count('allowFullscreen: true') == 2
        assert 'data-game-zoom="1"' in html and 'data-game-zoom="-1"' in html
        assert 'application/x-shockwave-flash' not in html
        for script in re.findall(r'<script>(.*?)</script>', html, re.S):
            subprocess.run(['node', '--check'], input=script, text=True, check=True)
    legacy = c.get('/flash.html').get_data(as_text=True)
    assert '<param name="allowFullScreen" value="true">' in legacy
    assert 'allowFullScreen="true"' in legacy
    css = c.get('/css/app.css').get_data(as_text=True)
    assert 'aspect-ratio: 760 / 600' in css
    assert 'width: 100%' in css


def test_thousands_of_accounts_do_not_load_all_saves():
    c = app.test_client()
    register(c)
    uid = user_id(c)
    payload = read_save(uid)
    with database.connection() as conn:
        for i in range(2000):
            key = str(uuid.uuid4())
            database.execute(conn, 'INSERT INTO accounts (user_id, username, password_hash) VALUES (%s,%s,%s)',
                             (key, 'seed_'+str(i), 'test-only-no-login'))
            database.execute(conn, 'INSERT INTO game_saves (user_id, payload) VALUES (%s,%s)',
                             (key, json.dumps(payload)))
    assert c.get('/play.html').status_code == 200
    with app.test_request_context('/'):
        from flask import session, g
        from sessions import all_saves_userid, fb_friends_str
        session['USERID'] = uid
        assert all_saves_userid() == [uid]
        assert len(g.game_saves) == 1
        assert len(fb_friends_str(uid)) < 10


def test_legacy_flash_uses_player_session_and_disables_caching():
    player = app.test_client()
    path = '/flash.html'
    anonymous = player.get(path)
    assert anonymous.status_code == 302 and anonymous.location == '/'
    assert register(player, 'flash_player').status_code == 302

    response = player.get(path)
    assert response.status_code == 200
    assert response.headers['Cache-Control'] == 'no-store'
    html = response.get_data(as_text=True)
    assert 'application/x-shockwave-flash' in html
    assert 'scale="showall"' in html
    assert 'skiphash12341=notnull' in html
    assert f'fb_sig_user={user_id(player)}' in html
    assert '/static/flash-layout.js' in html

    uid = user_id(player)
    with database.connection() as conn:
        database.execute(conn, 'UPDATE accounts SET is_admin=1 WHERE user_id=%s', (uid,))
    administrator = player.get(path)
    assert administrator.status_code == 302 and administrator.location == '/admin'
    with database.connection() as conn:
        database.execute(conn, 'UPDATE accounts SET is_admin=0, session_version=session_version+1 WHERE user_id=%s', (uid,))
    stale = player.get(path)
    assert stale.status_code == 302 and stale.location == '/'


def test_concurrent_commands_keep_both_updates(monkeypatch):
    c = app.test_client()
    register(c)
    uid = user_id(c)
    cookie = c.get_cookie('session').value
    before = read_save(uid)['maps'][0]['coins']
    def increment(user, payload):
        from sessions import session, save_session
        save = session(user)
        coins = save['maps'][0]['coins']
        time.sleep(.05)
        save['maps'][0]['coins'] = coins + 1
        save_session(user)
    monkeypatch.setattr('server.command', increment)
    def run(_):
        client = app.test_client()
        client.set_cookie('session', cookie)
        return client.post(GAME_PREFIX+'command.php', data=command_form(uid), headers={'Origin': 'http://localhost'}).status_code
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as executor:
        assert list(executor.map(run, range(8))) == [200]*8
    assert read_save(uid)['maps'][0]['coins'] == before + 8


def test_asset_and_quest_paths_cannot_escape_directories(monkeypatch):
    def forbidden_download(*args, **kwargs):
        raise AssertionError('Unsafe path reached remote fetch')
    monkeypatch.setattr('urllib.request.urlopen', forbidden_download)
    c = app.test_client()
    prefix = '/default01.static.socialpointgames.com/static/socialempires/'
    assert c.get(prefix + '../../server.py').status_code == 404
    assert c.get(prefix + 'flash/SELoader.swf').status_code == 200
    register(c)
    data = dict(USERID=user_id(c), user_key='x', language='en', client_id='x', user='100000/../../initial')
    assert c.post(GAME_PREFIX+'get_player_info.php', data=data,
                  headers={'Origin':'http://localhost'}).status_code == 404


def test_missing_database_in_render_is_explicit(monkeypatch):
    monkeypatch.setenv('RENDER', 'true')
    monkeypatch.delenv('DATABASE_URL', raising=False)
    c = app.test_client()
    r = c.get('/register')
    assert r.status_code == 503
    assert b'DATABASE_URL' in r.data


def provision_admin(monkeypatch):
    from administration import bootstrap_admin
    monkeypatch.setenv('ADMIN_USERNAME', 'PedroNarvaez')
    monkeypatch.setenv('ADMIN_PASSWORD', 'private-admin-password')
    bootstrap_admin()
    c = app.test_client()
    assert c.post('/', data={'csrf':csrf(c), 'username':'PedroNarvaez',
                             'password':'private-admin-password'}).status_code == 302
    return c


def admin_token(client):
    html = client.get('/admin').get_data(as_text=True)
    return re.search(r'name="csrf" value="([^"]+)"', html).group(1)


def test_admin_bootstrap_and_public_escalation_is_blocked(monkeypatch):
    c = app.test_client()
    assert register(c, 'PedroNarvaez').status_code == 409
    admin = provision_admin(monkeypatch)
    uid = user_id(admin)
    assert read_save(uid)['playerInfo']['cash'] == 1_000_000
    r = admin.get('/admin')
    assert r.status_code == 200 and r.headers['Cache-Control'] == 'no-store'
    regular = app.test_client()
    token = csrf(regular, '/register')
    assert regular.post('/register',data={'csrf':token, 'username':'normal_player',
            'password':'strong-pass-123','email':'normal_player@example.com','is_admin':'1','test_cash':'1'}).status_code == 302
    assert regular.get('/admin').status_code == 403
    assert regular.post('/admin', data={'csrf':admin_token(admin), 'action':'test-cash'}).status_code == 403
    assert admin.post('/admin', data={'action':'test-cash'}).status_code == 400
    # Re-running startup preserves the existing admin and their save.
    from administration import bootstrap_admin
    bootstrap_admin()
    assert user_id(admin) == uid
    monkeypatch.setenv('ADMIN_PASSWORD', 'another-valid-password')
    bootstrap_admin()  # Bootstrap credentials must not overwrite an established admin password.
    from werkzeug.security import check_password_hash
    with database.connection() as conn:
        assert check_password_hash(conn.execute('SELECT password_hash FROM accounts WHERE is_admin=1').fetchone()[0], 'private-admin-password')


def test_admin_bootstrap_accepts_email_in_username_setting(monkeypatch):
    monkeypatch.setenv('ADMIN_USERNAME', 'admin@admin.com')
    monkeypatch.setenv('ADMIN_PASSWORD', 'private-admin-password')
    from administration import bootstrap_admin
    bootstrap_admin()
    with database.connection() as conn:
        row = conn.execute('SELECT username, email, is_admin FROM accounts').fetchone()
    assert tuple(row) == ('admin', 'admin@admin.com', 1)


def test_owner_can_edit_user_and_email_from_admin(monkeypatch):
    admin = provision_admin(monkeypatch)
    player = app.test_client()
    assert register(player, 'editable_player').status_code == 302
    target_id = user_id(player)
    response = admin.post('/admin', data={
        'csrf': admin_token(admin), 'action': 'edit-account', 'user_id': target_id,
        'username': 'renamed_player', 'email': 'renamed@example.com'})
    assert response.status_code == 302
    with database.connection() as conn:
        row = database.execute(conn, 'SELECT username,email FROM accounts WHERE user_id=%s', (target_id,)).fetchone()
    assert tuple(row) == ('renamed_player', 'renamed@example.com')


def test_owner_can_unlock_supreme_dragon_progress(monkeypatch):
    admin = provision_admin(monkeypatch)
    player = app.test_client(); register(player, 'dragon_player')
    response = admin.post('/admin', data={'csrf': admin_token(admin), 'action': 'unlock-supreme-dragon', 'user_id': user_id(player)})
    assert response.status_code == 302
    save = read_save(user_id(player))
    assert save['privateState']['templeStep'] == list(range(12))
    assert save['privateState']['timeStampTemple'] == 0
    assert any(int(item[0]) == 2003 for item in save['maps'][0]['items'])


def test_admin_cash_is_refilled_and_regular_cash_is_unchanged(monkeypatch):
    admin = provision_admin(monkeypatch)
    regular = app.test_client()
    register(regular, 'regular_player')
    admin_id, regular_id = user_id(admin), user_id(regular)
    regular_cash = read_save(regular_id)['playerInfo']['cash']
    def spend(user, payload):
        from sessions import session, save_session
        session(user)['playerInfo']['cash'] -= 1000
        save_session(user)
    monkeypatch.setattr('server.command', spend)
    assert admin.post(GAME_PREFIX+'command.php', data=command_form(admin_id), headers={'Origin':'http://localhost'}).status_code == 200
    assert read_save(admin_id)['playerInfo']['cash'] == 999_000
    assert regular.post(GAME_PREFIX+'command.php', data=command_form(regular_id), headers={'Origin':'http://localhost'}).status_code == 200
    assert read_save(regular_id)['playerInfo']['cash'] == regular_cash - 1000
    token = admin_token(admin)
    assert admin.post('/admin',data={'csrf':token,'action':'test-cash'}).status_code == 302
    assert read_save(admin_id)['playerInfo']['cash'] == 0
    assert admin.post('/admin',data={'csrf':token,'action':'test-cash'}).status_code == 302
    assert read_save(admin_id)['playerInfo']['cash'] == 1_000_000


def test_admin_can_set_max_level_custom_and_infinite_resources(monkeypatch):
    import copy
    from administration import MAX_ADMIN_RESOURCE, MAX_GAME_LEVEL

    admin = provision_admin(monkeypatch)
    player = app.test_client()
    register(player, 'resource_player')
    uid = user_id(player)
    with database.connection() as conn:
        save = read_save(uid)
        second_map = copy.deepcopy(save['maps'][0])
        second_map.update(coins=12, stone=34, wood=56, food=78)
        save['maps'].append(second_map)
        database.execute(conn, 'UPDATE game_saves SET payload=%s WHERE user_id=%s', (json.dumps(save), uid))

    token = admin_token(admin)
    assert admin.post('/admin', data={'csrf':token,'action':'max-level','user_id':uid}).status_code == 302
    save = read_save(uid)
    from get_game_config import get_game_config, get_level_from_xp
    max_xp = int(get_game_config()['levels'][MAX_GAME_LEVEL]['exp_required']) - 1
    assert all(game_map['level'] == MAX_GAME_LEVEL and game_map['xp'] == max_xp for game_map in save['maps'])
    assert get_level_from_xp(max_xp) == MAX_GAME_LEVEL
    with database.connection() as conn:
        assert database.execute(conn, 'SELECT game_generation FROM accounts WHERE user_id=%s', (uid,)).fetchone()[0] == 1

    assert admin.post('/admin', data={'csrf':token,'action':'test-enable','user_id':uid}).status_code == 302
    before = read_save(uid)
    custom = {'csrf':token,'action':'set-resources','user_id':uid,
              'cash':'123','coins':'456','stone':'789'}
    assert admin.post('/admin', data=custom).status_code == 302
    save = read_save(uid)
    assert save['playerInfo']['cash'] == 123
    assert all((game_map['coins'], game_map['stone']) == (456, 789) for game_map in save['maps'])
    assert all(game_map['wood'] == before['maps'][index]['wood'] and
               game_map['food'] == before['maps'][index]['food'] for index, game_map in enumerate(save['maps']))
    with database.connection() as conn:
        assert database.execute(conn, 'SELECT test_cash FROM accounts WHERE user_id=%s', (uid,)).fetchone()[0] == 0

    infinite = {'csrf':token,'action':'set-resources','user_id':uid,'infinite':'1'}
    assert admin.post('/admin', data=infinite).status_code == 302
    save = read_save(uid)
    assert save['playerInfo']['cash'] == MAX_ADMIN_RESOURCE
    assert all(all(game_map[resource] == MAX_ADMIN_RESOURCE
                   for resource in ('coins','stone','wood','food')) for game_map in save['maps'])
    with database.connection() as conn:
        generation = database.execute(conn, 'SELECT game_generation FROM accounts WHERE user_id=%s', (uid,)).fetchone()[0]
    form = command_form(uid)
    assert player.post(GAME_PREFIX+'command.php', data=form,
                       headers={'Origin':'http://localhost','X-Game-Generation':str(generation - 1)}).status_code == 409

    invalid = {'csrf':token,'action':'set-resources','user_id':uid,'cash':'2000000001'}
    assert admin.post('/admin', data=invalid).status_code == 400
    assert read_save(uid) == save
    assert b'Habilitar nivel m' in admin.get('/admin').data
    assert b'Todo infinito' in admin.get('/admin').data


def test_admin_can_block_and_unblock_accounts(monkeypatch):
    admin = provision_admin(monkeypatch)
    normal = app.test_client()
    register(normal, 'blocked_player')
    uid = user_id(normal)
    token = admin_token(admin)
    assert admin.post('/admin', data={'csrf':token,'action':'disable','user_id':uid}).status_code == 302
    assert normal.get('/play.html').status_code == 302
    r = normal.post('/',data={'csrf':csrf(normal),'username':'blocked_player','password':'strong-pass-123'})
    assert r.status_code == 401
    assert admin.post('/admin', data={'csrf':token,'action':'enable','user_id':uid}).status_code == 302
    assert normal.post('/',data={'csrf':csrf(normal),'username':'blocked_player','password':'strong-pass-123'}).status_code == 302
    assert admin.post('/admin', data={'csrf':token,'action':'disable','user_id':user_id(admin)}).status_code == 400


def test_initial_game_batch_can_exceed_200_commands():
    c = app.test_client()
    register(c)
    form = command_form(user_id(c))
    payload=json.loads(form['data'][65:])
    payload['commands']=[{'cmd':'game_status','args':['test']} for _ in range(300)]
    form['data']='0'*64+';'+json.dumps(payload)
    assert c.post(GAME_PREFIX+'command.php',data=form,headers={'Origin':'http://localhost'}).status_code == 200


def test_email_registration_login_and_case_insensitive_uniqueness():
    a, b = app.test_client(), app.test_client()
    token = csrf(a, '/register')
    assert a.post('/register', data={'csrf':token,'username':'email_player',
        'email':'not-an-email','password':'strong-pass-123'}).status_code == 400
    assert a.post('/register', data={'csrf':token,'username':'email_player',
        'email':'Player@Example.COM','password':'strong-pass-123'}).status_code == 302
    uid = user_id(a)
    logout(a)
    assert a.post('/',data={'csrf':csrf(a),'username':'PLAYER@example.com',
        'password':'strong-pass-123'}).status_code == 302
    assert user_id(a) == uid
    assert b.post('/register',data={'csrf':csrf(b,'/register'),'username':'another_player',
        'email':'player@example.com','password':'strong-pass-123'}).status_code == 409
    with database.connection() as conn:
        assert database.execute(conn,'SELECT email FROM accounts WHERE user_id=%s',(uid,)).fetchone()[0] == 'player@example.com'


def test_existing_account_can_add_email_with_password_without_losing_progress():
    from werkzeug.security import generate_password_hash
    uid = str(uuid.uuid4())
    with app.test_request_context('/'):
        assert database.create_account(uid,'legacy_user',generate_password_hash('strong-pass-123'))
        from sessions import new_village
        new_village(uid,'Existing empire')
        database.request_connection().commit()
    c = app.test_client()
    assert c.post('/',data={'csrf':csrf(c),'username':'legacy_user','password':'strong-pass-123'}).status_code == 302
    saved = read_save(uid)
    html = c.get('/account').get_data(as_text=True)
    token = re.search(r'name="csrf" value="([^"]+)"',html).group(1)
    assert c.post('/account',data={'csrf':token,'email':'legacy@example.com','password':'wrong-password'}).status_code == 400
    assert c.post('/account',data={'csrf':token,'email':'legacy@example.com','password':'strong-pass-123'}).status_code == 200
    assert read_save(uid) == saved
    logout(c)
    assert c.post('/',data={'csrf':csrf(c),'username':'legacy@example.com','password':'strong-pass-123'}).status_code == 302
    assert user_id(c)==uid
    other=app.test_client(); register(other,'other_email')
    assert c.post('/account',data={'csrf':token,'email':'other_email@example.com','password':'strong-pass-123'}).status_code == 400  # old CSRF after re-login
    with c.session_transaction() as s: token=s['csrf']
    assert c.post('/account',data={'csrf':token,'email':'other_email@example.com','password':'strong-pass-123'}).status_code == 409
    assert c.get('/account').status_code == 200
    with database.connection() as conn:
        assert database.execute(conn,'SELECT email FROM accounts WHERE user_id=%s',(uid,)).fetchone()[0]=='legacy@example.com'


def test_delegated_test_cash_allows_real_purchases_and_restores_original(monkeypatch):
    admin = provision_admin(monkeypatch)
    tester = app.test_client(); register(tester,'cash_tester')
    uid=user_id(tester); token=admin_token(admin)
    # Preserve a real starting balance, including when enable is repeated.
    with database.connection() as conn:
        payload=read_save(uid)
        payload['playerInfo']['cash']=77
        database.execute(conn,'UPDATE game_saves SET payload=%s WHERE user_id=%s',(json.dumps(payload),uid))
    for _ in range(2):
        assert admin.post('/admin',data={'csrf':token,'action':'test-enable','user_id':uid}).status_code==302
    assert tester.get('/admin').status_code==403
    assert b'Modo de pruebas activo' in tester.get('/play.html').data
    assert tester.post('/test-cash/refill',data={}).status_code==400
    with tester.session_transaction() as s: tester_token=s['csrf']
    assert tester.post('/test-cash/refill',data={'csrf':tester_token}).status_code==302
    form=command_form(uid); payload=json.loads(form['data'][65:])
    payload['commands']=[{'cmd':'buy','args':[27,10,10,0,0,False,1,'test']},
                         {'cmd':'exchange_cash_new','args':[0]}]
    form['data']='0'*64+';'+json.dumps(payload)
    previous=read_save(uid)
    for index in range(3):
        assert tester.post(GAME_PREFIX+'command.php',data=form,headers={'Origin':'http://localhost'}).status_code==200
        assert read_save(uid)['playerInfo']['cash']==999_980 - index * 20
    after=read_save(uid)
    assert len(after['maps'][0]['items'])==len(previous['maps'][0]['items'])+3
    assert after['maps'][0]['coins']==previous['maps'][0]['coins']+7500
    # The actual player-info response sends the funded balance to Flash.
    r=tester.post(GAME_PREFIX+'get_player_info.php',data={'USERID':uid,'user_key':'x','language':'en','client_id':'x'},headers={'Origin':'http://localhost'})
    assert r.json['playerInfo']['cash']==999_940
    assert admin.post('/admin',data={'csrf':token,'action':'test-disable','user_id':uid}).status_code==302
    assert read_save(uid)['playerInfo']['cash']==77
    assert tester.post('/test-cash/refill',data={'csrf':tester_token}).status_code==403
    assert b'id="test-mode-banner" hidden' in tester.get('/play.html').data


def test_owner_can_delegate_admin_but_other_admins_cannot_escalate(monkeypatch):
    owner=provision_admin(monkeypatch)
    delegate=app.test_client(); register(delegate,'delegate_admin')
    third=app.test_client(); register(third,'third_player')
    uid=user_id(delegate); token=admin_token(owner)
    assert owner.post('/admin',data={'csrf':token,'action':'grant-admin','user_id':uid}).status_code==302
    assert delegate.get('/admin').status_code==403
    assert owner.post('/admin',data={'csrf':token,'action':'revoke-admin','user_id':user_id(owner)}).status_code==400
    assert owner.post('/admin',data={'csrf':token,'action':'revoke-admin','user_id':uid}).status_code==302
    assert delegate.get('/admin').status_code==403


def test_enabling_tests_can_explicitly_skip_tutorial(monkeypatch):
    admin=provision_admin(monkeypatch)
    tester=app.test_client(); register(tester,'tutorial_tester')
    uid=user_id(tester); token=admin_token(admin)
    before=read_save(uid)['playerInfo']['completed_tutorial']
    assert admin.post('/admin',data={'csrf':token,'action':'test-enable','user_id':uid}).status_code==302
    assert read_save(uid)['playerInfo']['completed_tutorial']==before
    assert admin.post('/admin',data={'csrf':token,'action':'test-enable','user_id':uid,'skip_tutorial':'1'}).status_code==302
    assert read_save(uid)['playerInfo']['completed_tutorial']==1


def test_cash_change_response_and_live_state_confirm_actual_save(monkeypatch):
    admin=provision_admin(monkeypatch)
    uid=user_id(admin)
    form=command_form(uid); payload=json.loads(form['data'][65:])
    payload['commands']=[{'cmd':'exchange_cash_new','args':[0]}]
    form['data']='0'*64+';'+json.dumps(payload)
    before=admin.get('/api/game-state').json['state']
    r=admin.post(GAME_PREFIX+'command.php',data=form,headers={'Origin':'http://localhost'})
    assert r.status_code==200 and r.json['sync_cash'] is True
    assert r.json['state']['cash']==999_995
    assert r.json['state']['version']>before['version']
    assert r.json['state']['last_command_size']==1
    with admin.session_transaction() as s: token=s['csrf']
    r=admin.post('/test-cash/refill',data={'csrf':token},headers={'Accept':'application/json'})
    assert r.status_code==200 and r.json['state']['cash']==1_000_000
    anonymous=app.test_client()
    assert anonymous.get('/api/game-state').status_code==401


def test_invalid_commands_roll_back_and_record_safe_diagnostics():
    c=app.test_client();register(c);uid=user_id(c)
    saved=read_save(uid)
    form=command_form(uid);payload=json.loads(form['data'][65:])
    payload['commands']=[{'cmd':'exchange_cash_new','args':[0]},{'cmd':'buy','args':[]}]
    form['data']='0'*64+';'+json.dumps(payload)
    r=c.post(GAME_PREFIX+'command.php',data=form,headers={'Origin':'http://localhost'})
    assert r.status_code==400 and r.json['result']=='error'
    assert read_save(uid)==saved
    with database.connection() as conn:
        rows=database.execute(conn,'SELECT kind,summary FROM game_events WHERE user_id=%s',(uid,)).fetchall()
    assert rows==[('command_error','invalid_command_IndexError')]


def test_unknown_commands_are_reported_instead_of_silently_hidden():
    c=app.test_client();register(c);uid=user_id(c)
    form=command_form(uid);payload=json.loads(form['data'][65:])
    payload['commands']=[{'cmd':'not_implemented_action','args':[]}]
    form['data']='0'*64+';'+json.dumps(payload)
    r=c.post(GAME_PREFIX+'command.php',data=form,headers={'Origin':'http://localhost'})
    assert r.status_code==200 and r.json['warnings']==['not_implemented_action']
    with database.connection() as conn:
        assert database.execute(conn,'SELECT kind FROM game_events WHERE user_id=%s',(uid,)).fetchone()[0]=='unsupported_command'


def test_admin_filters_metrics_and_diagnostics_do_not_expose_credentials(monkeypatch):
    admin=provision_admin(monkeypatch)
    c=app.test_client();register(c,'filter_player')
    uid=user_id(c)
    r=admin.get('/admin?filter=admins')
    assert r.status_code==200
    assert b'Administraci' in r.data and b'filter_player' not in r.data
    assert b'pbkdf2' not in r.data and b'private-admin-password' not in r.data
    assert admin.get('/static/admin.css').status_code==200
    r=admin.get('/admin?filter=active&q=filter_player')
    assert b'filter_player' in r.data
    html=c.get('/play.html').get_data(as_text=True)
    assert 'allowScriptAccess: true' in html and 'forceSyncError: "0"' in html
    assert '/static/game-sync.js' in html


def test_own_town_requests_are_not_misclassified_as_neighbors():
    c=app.test_client();register(c);uid=user_id(c)
    with database.connection() as conn:
        payload=read_save(uid)
        import copy
        second=copy.deepcopy(payload['maps'][0]);second['coins']=123456
        payload['maps'].append(second)
        database.execute(conn,'UPDATE game_saves SET payload=%s WHERE user_id=%s',(json.dumps(payload),uid))
    form={'USERID':uid,'user_key':'x','language':'en','client_id':'x','user':uid,'map':'1'}
    r=c.post(GAME_PREFIX+'get_player_info.php',data=form,headers={'Origin':'http://localhost'})
    assert r.status_code==200 and r.json['map']['coins']==123456
    form['map']='5'
    assert c.post(GAME_PREFIX+'get_player_info.php',data=form,headers={'Origin':'http://localhost'}).status_code==404


def test_preferences_are_validated_private_and_persistent():
    c=app.test_client();register(c,'settings_player')
    uid=user_id(c)
    defaults=c.get('/api/preferences').json['preferences']
    assert defaults['language']=='es' and defaults['volume']==65
    with c.session_transaction() as s: token=s['csrf']
    assert c.post('/api/preferences',json={'music':True}).status_code==400
    values={'music':True,'effects':False,'volume':23,'weather':True,'dayNight':True,'snow':True,'quality':'low','language':'en'}
    r=c.post('/api/preferences',json=values,headers={'X-CSRF-Token':token})
    assert r.status_code==200 and r.json['preferences']==values
    for invalid in [{'volume':101},{'volume':True},{'music':'yes'},{'quality':'invalid'},{'language':'de'},{'blood':True}]:
        assert c.post('/api/preferences',json=invalid,headers={'X-CSRF-Token':token}).status_code==400
    assert c.get('/api/preferences').json['preferences']==values
    with database.connection() as conn:
        assert json.loads(database.execute(conn,'SELECT preferences FROM accounts WHERE user_id=%s',(uid,)).fetchone()[0])==values
    other=app.test_client();register(other,'other_settings')
    assert other.get('/api/preferences').json['preferences']==defaults
    assert app.test_client().get('/api/preferences').status_code==401


def test_tutorial_progress_survives_reload_without_marking_it_complete():
    c=app.test_client();register(c);uid=user_id(c)
    form=command_form(uid);payload=json.loads(form['data'][65:])
    payload['commands']=[{'cmd':'complete_tutorial','args':[3]}]
    from constants import Constant
    payload['commands'][0]['cmd']=Constant.CMD_COMPLETE_TUTORIAL
    form['data']='0'*64+';'+json.dumps(payload)
    assert c.post(GAME_PREFIX+'command.php',data=form,headers={'Origin':'http://localhost'}).status_code==200
    assert read_save(uid)['playerInfo']['tutorial_step']==3
    assert not read_save(uid)['playerInfo']['completed_tutorial']
    payload['commands'][0]['args']=[0]
    form['data']='0'*64+';'+json.dumps(payload)
    c.post(GAME_PREFIX+'command.php',data=form,headers={'Origin':'http://localhost'})
    assert read_save(uid)['playerInfo']['tutorial_step']==3
    assert c.get('/play.html').status_code==200
    assert c.get('/api/game-state').json['state']['tutorial_step']==3


def test_spanish_tutorial_and_settings_loader_are_served():
    c=app.test_client();register(c);uid=user_id(c)
    r=c.post(GAME_PREFIX+'get_game_config.php',data={'USERID':uid,'user_key':'x','language':'es'},headers={'Origin':'http://localhost'})
    strings={x['id']:x['text'] for x in r.json['localization_strings']}
    assert strings[7]=='Selecciona al aldeano'
    r=c.post(GAME_PREFIX+'get_game_config.php',data={'USERID':uid,'user_key':'x','language':'en'},headers={'Origin':'http://localhost'})
    assert {x['id']:x['text'] for x in r.json['localization_strings']}[7]=='Select the villager'
    html=c.get('/play.html').get_data(as_text=True)
    assert 'SELoaderSettings.swf' in html and 'forceScale: true' in html
    assert re.search(r'/static/vendor/ruffle/0\.8\.0/(?:build/[a-f0-9]{20}/)?ruffle\.js', html)
    assert 'unpkg.com' not in html
    assert 'backgroundExecutionMode: "mainThread"' in html
    assert 'settings-dialog' in html and 'No incluida en este cliente' in html
    assert c.get('/static/game-settings.js').status_code==200
    assert c.get('/default01.static.socialpointgames.com/static/socialempires/flash/SELoaderSettings.swf').status_code==200


def test_compiled_loader_matches_tracked_source_and_has_required_callbacks():
    import hashlib,zlib
    root=Path(__file__).resolve().parent.parent
    manifest=json.loads((root/'client/loader-manifest.json').read_text())
    for name,expected in manifest['sha256'].items():
        assert hashlib.sha256((root/name).read_bytes()).hexdigest()==expected
    data=(root/'assets/flash/SELoaderSettings.swf').read_bytes()
    assert data[:3] in (b'CWS',b'FWS')
    body=zlib.decompress(data[8:]) if data[:3]==b'CWS' else data[8:]
    for callback in (b'applyGameSettings',b'selectTutorialVillager',b'readGameSettings',b'applyServerCash',b'flushPendingCommands',b'orderBattleArmy',b'readBattleState'):
        assert callback in body


def test_admin_password_reset_revokes_sessions_and_preserves_save(monkeypatch):
    admin=provision_admin(monkeypatch);player=app.test_client();register(player,'reset_player')
    uid=user_id(player);before=read_save(uid)
    data={'csrf':admin_token(admin),'action':'reset-password','user_id':uid,
          'confirm_username':'reset_player','new_password':'a-new-test-password','confirm_password':'a-new-test-password'}
    assert admin.post('/admin',data={**data,'confirm_password':'different'}).status_code==400
    assert admin.post('/admin',data={**data,'confirm_username':'wrong_user'}).status_code==400
    assert admin.post('/admin',data={**data,'csrf':'wrong'}).status_code==400
    assert admin.post('/admin',data=data).status_code==302
    assert read_save(uid)==before
    assert player.post(GAME_PREFIX+'command.php',data=command_form(uid),headers={'Origin':'http://localhost'}).status_code==401
    assert player.post('/',data={'csrf':csrf(player),'username':'reset_player','password':'strong-pass-123'}).status_code==401
    assert player.post('/',data={'csrf':csrf(player),'username':'reset_player','password':'a-new-test-password'}).status_code==302
    assert player.get('/play.html').status_code==200


def test_admin_game_reset_backs_up_and_stale_tab_cannot_write(monkeypatch):
    admin=provision_admin(monkeypatch);uid=user_id(admin)
    with database.connection() as conn:
        old=read_save(uid);old['maps'][0]['level']=21;old['playerInfo']['completed_tutorial']=1
        database.execute(conn,'UPDATE game_saves SET payload=%s WHERE user_id=%s',(json.dumps(old),uid))
    data={'csrf':admin_token(admin),'action':'reset-game','user_id':uid,'confirm_username':'pedronarvaez'}
    assert admin.post('/admin',data={**data,'confirm_username':'another'}).status_code==400
    assert read_save(uid)==old
    assert admin.post('/admin',data=data).status_code==302
    fresh=read_save(uid)
    assert fresh['maps'][0]['level']==1 and fresh['playerInfo']['completed_tutorial']==0
    assert fresh['playerInfo'].get('tutorial_step',0)==0 and fresh['playerInfo']['cash']==1_000_000
    with database.connection() as conn:
        assert json.loads(conn.execute('SELECT payload FROM save_backups').fetchone()[0])==old
    assert admin.get('/admin').status_code==200  # Keep the actor's own admin session.
    form=command_form(uid)
    assert admin.post(GAME_PREFIX+'command.php',data=form,headers={'Origin':'http://localhost','X-Game-Generation':'0'}).status_code==409
    assert read_save(uid)==fresh
    assert admin.post(GAME_PREFIX+'command.php',data=form,headers={'Origin':'http://localhost','X-Game-Generation':'1'}).status_code==200
    prefs=admin.get('/api/preferences').json['preferences']
    assert not any(prefs[k] for k in ('weather','snow','dayNight'))


def test_delegated_admin_cannot_reset_other_admin(monkeypatch):
    root=provision_admin(monkeypatch);delegate=app.test_client();register(delegate,'delegate')
    uid=user_id(delegate)
    assert root.post('/admin',data={'csrf':admin_token(root),'action':'grant-admin','user_id':uid}).status_code==302
    assert delegate.get('/admin').status_code == 403
    player=app.test_client();register(player,'regular_reset')
    assert player.post('/admin',data={'csrf':admin_token(root),'action':'reset-game','user_id':uid,'confirm_username':'delegate'}).status_code==403


def test_cash_units_and_many_towers_survive_reload_and_packet_retry():
    c=app.test_client();register(c);uid=user_id(c)
    from constants import Constant
    from get_game_config import get_game_config
    tower=next(item for item in get_game_config()['items'] if str(item['subcat_functional'])=='211')
    payload=json.loads(command_form(uid)['data'][65:])
    payload['commands']=[{'cmd':Constant.CMD_BUY,'args':[int(tower['id']),20+i,20,0,0,0,1,'b']} for i in range(30)]
    payload['commands'] += [{'cmd':Constant.CMD_BUY_UNIT_WITH_CASH,'args':[512,50,55,0,0]},
        {'cmd':Constant.CMD_BUY_STORED_ITEM_CASH,'args':[0,512,1]}]
    form=command_form(uid);form['data']='0'*64+';'+json.dumps(payload)
    before=read_save(uid);headers={'Origin':'http://localhost','X-Game-Client':'test-distinct-tab'}
    response=c.post(GAME_PREFIX+'command.php',data=form,headers=headers)
    assert response.status_code==200 and not response.json['warnings']
    after=read_save(uid)
    assert len(after['maps'][0]['items'])==len(before['maps'][0]['items'])+31
    assert [512,50,55] in [item[:3] for item in after['maps'][0]['items']]
    previous_gifts=before['privateState']['gifts']
    assert after['privateState']['gifts'][512] == (previous_gifts[512] if len(previous_gifts)>512 else 0)+1
    payload['tries']=2;payload['ts']=123
    form['data']='0'*64+';'+json.dumps(payload)
    assert c.post(GAME_PREFIX+'command.php',data=form,headers=headers).status_code==200
    assert read_save(uid)==after
    response=c.post(GAME_PREFIX+'get_player_info.php',data=command_form(uid),headers={'Origin':'http://localhost'})
    assert response.status_code==200 and response.json['map']['items']==after['maps'][0]['items']


def test_super_offer_pack_inventory_survives_reload():
    c=app.test_client(); register(c); uid=user_id(c)
    from constants import Constant
    form=command_form(uid); payload=json.loads(form['data'][65:])
    payload['commands']=[{'cmd':Constant.CMD_BUY_SUPER_OFFER_PACK,
                          'args':[0, 42, '27,28,29,30', 45]}]
    form['data']='0'*64+';'+json.dumps(payload)
    assert c.post(GAME_PREFIX+'command.php',data=form,headers={'Origin':'http://localhost'}).status_code==200
    saved=read_save(uid)
    assert saved['playerInfo']['cash']==0
    for item_id in (27,28,29,30):
        assert saved['privateState']['gifts'][item_id] == 1
    # A fresh request reloads the database-backed save.
    c2=app.test_client()
    with app.app_context():
        version = database.account_by_id(uid)['session_version']
    with c2.session_transaction() as state:
        state.update({'USERID':uid, 'session_version': version, 'GAMEVERSION':'SocialEmpires0926bsec.swf'})
    response=c2.post(GAME_PREFIX+'get_player_info.php',data=command_form(uid),headers={'Origin':'http://localhost'})
    assert response.status_code==200
    assert all(response.json['privateState']['gifts'][item_id] == 1 for item_id in (27,28,29,30))


def test_move_with_flash_string_coordinates_survives_reload():
    c=app.test_client(); register(c); uid=user_id(c)
    before=read_save(uid)
    item=next(item for item in before['maps'][0]['items'] if len(item) >= 3)
    payload=json.loads(command_form(uid)['data'][65:])
    payload['commands']=[{'cmd':'move','args':[str(item[1]),str(item[2]),str(item[0]),'875','-640','0','0','MouseUsed']}]
    form=command_form(uid); form['data']='0'*64+';'+json.dumps(payload)
    assert c.post(GAME_PREFIX+'command.php',data=form,headers={'Origin':'http://localhost'}).status_code==200
    saved=read_save(uid)
    moved=next(row for row in saved['maps'][0]['items'] if int(row[0]) == int(item[0]) and int(row[1]) == 875 and int(row[2]) == -640)
    assert moved[1:3] == [875, -640]


def test_old_visual_preferences_retired_and_can_be_enabled_again():
    c=app.test_client();register(c);uid=user_id(c)
    with database.connection() as conn:
        database.execute(conn,'UPDATE accounts SET preferences=%s,visual_revision=0 WHERE user_id=%s',(json.dumps({'weather':True,'snow':True,'dayNight':True,'volume':35}),uid))
    prefs=c.get('/api/preferences').json['preferences']
    assert not prefs['weather'] and not prefs['snow'] and not prefs['dayNight'] and prefs['volume']==35
    with c.session_transaction() as s: token=s['csrf']
    assert c.post('/api/preferences',json={'snow':True},headers={'X-CSRF-Token':token}).status_code==200
    assert c.get('/api/preferences').json['preferences']['snow'] is True


def test_owner_password_change_survives_bootstrap(monkeypatch):
    from administration import bootstrap_admin
    admin=provision_admin(monkeypatch);uid=user_id(admin)
    assert admin.post('/admin',data={'csrf':admin_token(admin),'action':'reset-password','user_id':uid,
        'confirm_username':'PedroNarvaez','new_password':'changed-owner-password','confirm_password':'changed-owner-password'}).status_code==302
    assert admin.get('/admin').status_code==200
    bootstrap_admin()  # ADMIN_PASSWORD still contains the old provisioning password.
    another=app.test_client()
    assert another.post('/',data={'csrf':csrf(another),'username':'PedroNarvaez','password':'changed-owner-password'}).status_code==302


def test_config_compression_reuses_encoding_without_changing_payload():
    import gzip
    import brotli
    from web_delivery import encoded_config
    c=app.test_client();register(c);uid=user_id(c)
    form=command_form(uid);headers={'Origin':'http://localhost'}
    raw=c.post(GAME_PREFIX+'get_game_config.php',data=form,headers=headers)
    zipped=c.post(GAME_PREFIX+'get_game_config.php',data=form,headers={**headers,'Accept-Encoding':'gzip'})
    assert zipped.headers['Content-Encoding']=='gzip'
    assert gzip.decompress(zipped.data)==raw.data
    assert len(zipped.data)<len(raw.data)//3
    br=c.post(GAME_PREFIX+'get_game_config.php',data=form,headers={**headers,'Accept-Encoding':'gzip, br'})
    assert br.headers['Content-Encoding']=='br'
    assert brotli.decompress(br.data)==raw.data
    assert encoded_config('en') is encoded_config('en')
    refused=c.post(GAME_PREFIX+'get_game_config.php',data=form,headers={**headers,'Accept-Encoding':'gzip;q=0'})
    assert 'Content-Encoding' not in refused.headers


def test_large_player_save_is_gzipped_for_faster_game_load():
    import gzip

    c = app.test_client()
    register(c)
    uid = user_id(c)
    with database.connection() as conn:
        row = database.execute(conn, 'SELECT payload FROM game_saves WHERE user_id=%s', (uid,)).fetchone()
        payload = json.loads(row[0])
        payload['maps'][0]['items'].extend([[19, i % 100, i // 100, 0, 0, 0] for i in range(3000)])
        database.execute(conn, 'UPDATE game_saves SET payload=%s WHERE user_id=%s',
                         (json.dumps(payload), uid))

    form = {'USERID': uid, 'user_key': 'local', 'language': 'en', 'client_id': 'compression-test'}
    path = GAME_PREFIX + 'get_player_info.php'
    headers = {'Origin': 'http://localhost'}
    plain = c.post(path, data=form, headers=headers)
    compressed = c.post(path, data=form, headers={**headers, 'Accept-Encoding': 'gzip'})
    assert plain.status_code == compressed.status_code == 200
    assert compressed.headers['Content-Encoding'] == 'gzip'
    assert gzip.decompress(compressed.data) == plain.data
    assert len(compressed.data) < len(plain.data) // 5


def test_command_status_reuses_locked_save_instead_of_reading_payload_twice(monkeypatch):
    c = app.test_client()
    register(c)
    uid = user_id(c)
    statements = []
    execute = database.execute

    def record_sql(conn, sql, params=()):
        statements.append(sql)
        return execute(conn, sql, params)

    monkeypatch.setattr(database, 'execute', record_sql)
    response = c.post(GAME_PREFIX + 'command.php', data=command_form(uid),
                      headers={'Origin': 'http://localhost'})
    assert response.status_code == 200
    payload_reads = [sql for sql in statements if 'SELECT payload FROM game_saves' in sql]
    assert len(payload_reads) == 1  # lock_session() loads once; status reads metadata only.
    assert response.json['state']['cash'] == read_save(uid)['playerInfo']['cash']


def test_vendor_runtime_compression_and_asset_conditional_cache(monkeypatch):
    import gzip
    import brotli
    subprocess.run([sys.executable,'tools/prepare_web_assets.py'],check=True)
    root=Path(__file__).resolve().parent.parent
    versions=json.loads((root/'build/web-assets.json').read_text())
    monkeypatch.setattr('server.ASSET_REVISIONS', versions)
    c=app.test_client()
    vendor='/static/vendor/ruffle/0.8.0/'
    path=vendor+f'build/{versions["ruffle"]}/ruffle_web_bg.QDRSAAAZ.wasm'
    response=c.get(path,headers={'Accept-Encoding':'gzip'})
    assert response.status_code==200 and response.mimetype=='application/wasm'
    assert response.headers['Content-Encoding']=='gzip'
    assert gzip.decompress(response.data)[:4]==b'\x00asm'
    assert 'max-age=31536000' in response.headers['Cache-Control']
    assert 'immutable' in response.headers['Cache-Control']

    modern=c.get(path,headers={'Accept-Encoding':'gzip, br'})
    assert modern.headers['Content-Encoding']=='br'
    assert brotli.decompress(modern.data)[:4]==b'\x00asm'
    assert int(modern.headers['Content-Length']) < int(response.headers['Content-Length'])
    assert modern.headers['ETag'] != response.headers['ETag']
    assert c.get(path,headers={'Accept-Encoding':'br', 'If-None-Match':modern.headers['ETag']}).status_code==304
    assert c.get(path,headers={'Accept-Encoding':'gzip', 'If-None-Match':modern.headers['ETag']}).status_code==200
    partial=c.get(path,headers={'Accept-Encoding':'br', 'Range':'bytes=0-3'})
    assert partial.status_code==206 and partial.data==b'\x00asm'
    assert 'Content-Encoding' not in partial.headers

    old=c.get(vendor+'build/'+'0'*20+'/ruffle.js?param=1')
    assert old.status_code==307 and old.headers['Location']==vendor+'ruffle.js?param=1'
    assert old.headers['Cache-Control']=='no-store'
    assert 'immutable' not in c.get(vendor+'ruffle.js').headers['Cache-Control']

    import hashlib
    runtime=root/'static/vendor/ruffle/0.8.0'
    manifest=json.loads((runtime/'manifest.json').read_text())
    for name,digest in manifest['sha256'].items():
        assert hashlib.sha256((runtime/name).read_bytes()).hexdigest()==digest
    swf='/default01.static.socialpointgames.com/static/socialempires/fx/p.miniFireball2.swf'
    asset=c.get(swf);assert asset.status_code==200
    assert c.get(swf,headers={'If-None-Match':asset.headers['ETag']}).status_code==304
    assert 'max-age=604800' in asset.headers['Cache-Control']
    game_prefix='/default01.static.socialpointgames.com/static/socialempires/'
    versioned_swf=game_prefix+f'build/{versions["game"]}/fx/p.miniFireball2.swf'
    compiled=c.get(versioned_swf)
    assert compiled.data==asset.data
    assert 'immutable' in compiled.headers['Cache-Control']


def test_missing_asset_is_not_fetched_repeatedly(monkeypatch):
    import urllib.error
    calls=[]
    def missing(*args,**kwargs):
        calls.append(args[0]);raise urllib.error.HTTPError(args[0],404,'Not found',{},None)
    monkeypatch.setattr('server.urllib.request.urlopen',missing)
    path='/default01.static.socialpointgames.com/static/socialempires/fx/missing-'+uuid.uuid4().hex+'.swf'
    c=app.test_client()
    assert c.get(path).status_code==404
    assert c.get(path).status_code==404
    assert len(calls)==1


def test_world_exploration_has_loadable_opponent_and_private_account_is_not_listed():
    c=app.test_client();register(c);uid=user_id(c)
    other=app.test_client();register(other,'private_opponent')
    world=c.get(GAME_PREFIX+'get_continent_ranking.php')
    assert world.status_code==200
    entries=world.json['continent']
    assert all(all(key in entry for key in ('name','level','race','map','user_id','nivel','posicion')) for entry in entries)
    assert user_id(other) not in [entry['user_id'] for entry in entries]
    opponent=next(entry for entry in entries if entry['user_id']!=uid)
    form={**command_form(uid),'user':opponent['user_id'],'map':opponent['map']}
    loaded=c.post(GAME_PREFIX+'get_player_info.php',data=form,headers={'Origin':'http://localhost'})
    assert loaded.status_code==200 and loaded.json['map']['items']


def test_world_attack_completion_keeps_alive_units_and_awards_once():
    from constants import Constant
    c=app.test_client();register(c);uid=user_id(c)
    with database.connection() as conn:
        save=read_save(uid)
        for x in range(3):save['maps'][0]['items'].append([512,20+x,20,0,0,0,[],{}])
        database.execute(conn,'UPDATE game_saves SET payload=%s WHERE user_id=%s',(json.dumps(save),uid))
    headers={'Origin':'http://localhost','X-Game-Client':'assault-test'}
    def send(commands, number):
        form=command_form(uid);data=json.loads(form['data'][65:]);data['commands']=commands;data['first_number']=number
        form['data']='0'*64+';'+json.dumps(data)
        return c.post(GAME_PREFIX+'command.php',data=form,headers=headers)
    assert send([{'cmd':Constant.CMD_ATTACK_PLAYER,'args':['1111']}],0).status_code==200
    before=read_save(uid);army_before=sum(item[0]==512 for item in before['maps'][0]['items'])
    result={'victim':{'user_id':'1111'},'resources':{'g':75,'x':12},'win':1,'attacker_units':[[512,3,2,1]]}
    commands=[{'cmd':Constant.CMD_END_ATTACK,'args':[json.dumps(result)]}]
    response=send(commands,1)
    assert response.status_code==200 and not response.json['warnings']
    after=read_save(uid)
    assert after['maps'][0]['coins']==before['maps'][0]['coins']+75
    assert sum(item[0]==512 for item in after['maps'][0]['items'])==army_before-1
    assert after['privateState']['attacksSent'][-1]['victim_id']=='1111'
    assert 1 in after['maps'][0]['universAttackWin']
    assert send(commands,1).status_code==200
    assert read_save(uid)==after
    assert send([{'cmd':Constant.CMD_ATTACK_PLAYER,'args':['another_private_player']}],2).status_code==400
    assert read_save(uid)==after


def test_attack_team_is_saved_and_rejects_units_not_owned():
    from constants import Constant
    c=app.test_client();register(c);uid=user_id(c)
    with database.connection() as conn:
        save=read_save(uid);save['maps'][0]['items'].append([512,21,21,0,0,0])
        database.execute(conn,'UPDATE game_saves SET payload=%s WHERE user_id=%s',(json.dumps(save),uid))
    def save_team(team):
        form=command_form(uid);data=json.loads(form['data'][65:]);data['commands']=[{'cmd':Constant.CMD_SET_ATTACK_TEAM,'args':['quest',json.dumps(team)]}]
        form['data']='0'*64+';'+json.dumps(data)
        return c.post(GAME_PREFIX+'command.php',data=form,headers={'Origin':'http://localhost'})
    assert save_team([512,0,0]).status_code==200
    assert read_save(uid)['privateState']['teams']['quest']==[512,0,0]
    assert save_team([999999]).status_code==400
    assert read_save(uid)['privateState']['teams']['quest']==[512,0,0]


def test_world_help_is_remembered_and_not_reported_as_unsupported():
    from constants import Constant
    c=app.test_client();register(c);uid=user_id(c)
    form=command_form(uid);data=json.loads(form['data'][65:]);data['commands']=[{'cmd':Constant.CMD_SET_HELP_MAP,'args':['helpExplorationManager']}] * 2
    form['data']='0'*64+';'+json.dumps(data)
    r=c.post(GAME_PREFIX+'command.php',data=form,headers={'Origin':'http://localhost'})
    assert r.status_code==200 and not r.json['warnings']
    assert read_save(uid)['privateState']['helpMap'].count('helpExplorationManager')==1


def test_legacy_npc_has_valid_defense_and_modern_map_fields():
    c=app.test_client();register(c);uid=user_id(c)
    form={**command_form(uid),'user':'1111','map':'0'}
    r=c.post(GAME_PREFIX+'get_player_info.php',data=form,headers={'Origin':'http://localhost'})
    assert r.status_code==200
    assert r.json['privateState']['strategy'] in (7,8,9,10)
    assert 'universAttackWin' in r.json['map'] and 'questTimes' in r.json['map']
    from version import migrate_loaded_save,version_code
    legacy=read_save(uid);legacy.pop('version',None)
    assert migrate_loaded_save(legacy) and legacy['version']==version_code


def test_invalid_defensive_strategy_cannot_break_future_battles():
    from constants import Constant
    c=app.test_client();register(c);uid=user_id(c)
    form=command_form(uid);data=json.loads(form['data'][65:])
    data['commands']=[{'cmd':Constant.CMD_SET_STRATEGY,'args':[0]}]
    form['data']='0'*64+';'+json.dumps(data)
    assert c.post(GAME_PREFIX+'command.php',data=form,headers={'Origin':'http://localhost'}).status_code==400
    assert read_save(uid)['privateState']['strategy']==8


def send_commands(client, uid, *commands):
    form = command_form(uid)
    payload = json.loads(form['data'][65:])
    payload['commands'] = [{'cmd': name, 'args': args} for name, args in commands]
    form['data'] = '0'*64 + ';' + json.dumps(payload)
    return client.post(GAME_PREFIX+'command.php', data=form, headers={'Origin': 'http://localhost'})


def test_resurrect_hero_saves_the_unit():
    c = app.test_client(); register(c); uid = user_id(c)
    response = send_commands(c, uid, ('resurrect_hero', [933, 11, 12, 0, '0']))
    assert response.status_code == 200
    assert any(item[:3] == [933, 11, 12] for item in read_save(uid)['maps'][0]['items'])


def test_item_commands_accept_numbers_sent_as_text():
    c = app.test_client(); register(c); uid = user_id(c)
    item = read_save(uid)['maps'][0]['items'][0]
    before = len(read_save(uid)['maps'][0]['items'])
    response = send_commands(c, uid, ('sell', [str(item[1]), str(item[2]), str(item[0]), 0, True, 'test']))
    assert response.status_code == 200
    assert len(read_save(uid)['maps'][0]['items']) == before - 1


def test_monster_nest_reset_clears_the_monster_number():
    c = app.test_client(); register(c); uid = user_id(c)
    assert send_commands(c, uid, ('next_monster', []), ('desactivate_monster', [])).status_code == 200
    assert read_save(uid)['privateState']['monsterNumber'] == 0


def test_game_status_with_numbers_does_not_block_saving():
    c = app.test_client(); register(c); uid = user_id(c)
    assert send_commands(c, uid, ('game_status', ['loaded', 3])).status_code == 200


def test_level_lookup_at_maximum_experience():
    from get_game_config import get_game_config, get_level_from_xp
    assert get_level_from_xp(2_147_483_647) == len(get_game_config()['levels'])


def test_admin_can_create_an_account(monkeypatch):
    admin = provision_admin(monkeypatch)
    response = admin.post('/admin', data={'csrf': admin_token(admin), 'action': 'create-account',
        'username': 'nuevo', 'email': 'nuevo@example.com', 'password': 'strong-pass-123', 'role': 'player'})
    assert response.status_code == 302
    with database.connection() as conn:
        assert database.execute(conn, 'SELECT is_admin FROM accounts WHERE username=%s', ('nuevo',)).fetchone()[0] == 0
