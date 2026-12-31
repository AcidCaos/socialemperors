"""Compara cada cuenta con una copia de seguridad y devuelve lo que falte.

    python tools/revisar_cuentas.py                          solo lectura
    python tools/revisar_cuentas.py --recuperar [--cuenta X] devuelve lo perdido al almacén

Cuenta edificios y tropas estén donde estén: en el mapa, dentro de un edificio, en
entrenamiento o en un almacén. No distingue lo perdido de lo vendido a propósito.
La copia es la más antigua de --copias (la previa al primer despliegue) o la de --copia.
"""
import argparse
import json
import os
import sqlite3
import sys
import time
import uuid
from collections import Counter
from contextlib import redirect_stdout
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
os.chdir(ROOT)
sys.path.insert(0, str(ROOT))
with redirect_stdout(sys.stderr):
    import database
    import html5_game as rules
    from html5_names import spanish

IGNORED = rules.TREES | rules.STONES | rules.GOLDS | rules.ENEMY_PATROL_IDS | rules.TOWN_HALLS | {rules.REGEN_GOLD, rules.REGEN_STONE}


def name(item_id):
    return spanish(rules.get_item_from_id(item_id)['name'])


def inventory(save):
    total = Counter()
    for town in save['maps']:
        for row in (town.get('items') or []) + (town.get('unknownItems') or []):
            if not isinstance(row, list) or not row:
                continue
            total[rules.num(row[0], -1)] += 1
            if len(row) > 6 and isinstance(row[6], list):
                total.update(rules.num(unit, -1) for unit in row[6])
            if len(row) > 7 and isinstance(row[7], dict):
                total.update(rules.num(entry[0], -1) for entry in rules.queue_of(row))
        units = town.get('warehousedUnits') or {}
        for unit, amount in units.items() if isinstance(units, dict) else Counter(units).items():
            total[rules.num(unit, -1)] += rules.num(amount)
    for item_id, amount in enumerate(save.get('privateState', {}).get('gifts') or []):
        total[item_id] += rules.num(amount)
    return Counter({key: amount for key, amount in total.items() if amount > 0 and key not in IGNORED
                    and rules.get_item_from_id(key) and rules.attr(key, 'category_id') != 6})


def missing(old, new):
    before, now = inventory(old), inventory(new)
    lost, gained = before - now, now - before
    for item_id in sorted(lost):  # Un edificio mejorado no falta: ahora es otro.
        target, seen = rules.attr(item_id, 'upgrades_to'), set()
        while target and target not in seen and lost[item_id] > 0:
            seen.add(target)
            used = min(lost[item_id], gained[target])
            lost[item_id] -= used
            gained[target] -= used
            target = rules.attr(target, 'upgrades_to')
    return +lost


def read_copy(path):
    with sqlite3.connect(f'file:{path}?mode=ro', uri=True) as conn:
        found = conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='game_saves'").fetchone()
        return {user: json.loads(payload) for user, payload in conn.execute('SELECT user_id, payload FROM game_saves')} if found else {}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--copias', default=str(Path.home() / 'socialempires-backups'))
    parser.add_argument('--copia', help='archivo .sqlite3 concreto')
    parser.add_argument('--cuenta', help='solo este usuario')
    parser.add_argument('--recuperar', action='store_true')
    options = parser.parse_args()

    files = [Path(options.copia)] if options.copia else sorted(Path(options.copias).glob('*/*.sqlite3'))
    copies = [(path, read_copy(path)) for path in files]
    copies = [(path, saves) for path, saves in copies if saves]
    print('Copias con partidas:', ', '.join(str(path) for path, _ in copies) or 'ninguna')
    print('Base de datos actual:', 'PostgreSQL' if database.postgres() else os.environ.get('LOCAL_DATABASE_PATH', 'saves/accounts.sqlite3'))
    print('Modo:', 'RECUPERAR' if options.recuperar else 'solo lectura, no cambia nada', '\n')
    if not database.postgres() and not Path(os.environ.get('LOCAL_DATABASE_PATH', 'saves/accounts.sqlite3')).is_file():
        sys.exit('No encuentro la base de datos actual; no hago nada.')

    with database.connection() as conn:
        if options.recuperar and not database.postgres():
            conn.execute('BEGIN IMMEDIATE')
        rows = database.execute(conn, '''SELECT a.user_id, a.username, s.payload FROM accounts a
            JOIN game_saves s ON s.user_id=a.user_id ORDER BY a.username''' + (' FOR UPDATE OF s' if options.recuperar and database.postgres() else '')).fetchall()
        for user_id, username, payload in rows:
            if options.cuenta and username.lower() != options.cuenta.lower():
                continue
            save = json.loads(payload)
            town, stored = save['maps'][0], sum(rules.Game(json.loads(payload)).stored().values())
            notes = [f"nivel {rules.num(town.get('level'), 1)}", f"{len(town['items'])} elementos en el mapa", f'{stored} en el almacén']
            strange = sum(not isinstance(row, list) or len(row) < 3 or rules.get_item_from_id(rules.num(row[0], -1)) is None for row in town['items'])
            if strange + len(town.get('unknownItems') or []):
                notes.append(f"{strange + len(town.get('unknownItems') or [])} no reconocidos")
            path, old = next(((path, saves[user_id]) for path, saves in copies if user_id in saves), (None, None))
            if old is None:
                print(f"{username}: sin copia con la que comparar ({', '.join(notes)})")
                continue
            lost = missing(old, save)
            if not lost:
                print(f"{username}: completa ({', '.join(notes)})")
                continue
            print(f"{username}: faltan {sum(lost.values())} respecto a {path.parent.name} ({', '.join(notes)})")
            for item_id, amount in lost.most_common():
                print(f'    {amount} × {name(item_id)} (id {item_id})')
            if options.recuperar:
                database.execute(conn, 'INSERT INTO save_backups (id,user_id,payload) VALUES (%s,%s,%s)', (str(uuid.uuid4()), user_id, payload))
                gifts = save.setdefault('privateState', {}).setdefault('gifts', [])
                for item_id, amount in lost.items():
                    gifts.extend([0] * (item_id + 1 - len(gifts)))
                    gifts[item_id] = rules.num(gifts[item_id]) + amount
                # La nueva generación obliga a recargar a quien tuviera el juego abierto.
                database.execute(conn, 'UPDATE game_saves SET payload=%s, updated_at=CURRENT_TIMESTAMP, save_version=save_version+1 WHERE user_id=%s',
                                 (json.dumps(save, separators=(',', ':'), ensure_ascii=False), user_id))
                database.execute(conn, 'UPDATE accounts SET game_generation=game_generation+1 WHERE user_id=%s', (user_id,))
                database.record_event(conn, user_id, 'recovery', f'{sum(lost.values())} items returned to storage')
                print('    → devuelto a Construir → Almacén')
    print('\nTerminado', time.strftime('%Y-%m-%d %H:%M:%S'))


if __name__ == '__main__':
    main()
