"""Prepara la partida de una cuenta de prueba: recursos y las dos máquinas. Solo base local."""
import json
import os
import sqlite3
import sys

with sqlite3.connect(os.environ['LOCAL_DATABASE_PATH'], timeout=20) as conn:
    user, payload = conn.execute('SELECT s.user_id, s.payload FROM game_saves s JOIN accounts a ON a.user_id = s.user_id WHERE a.username = ?', (sys.argv[1],)).fetchone()
    save = json.loads(payload)
    town = save['maps'][0]
    save['playerInfo']['cash'] = 1000
    town.update({kind: 10 ** 6 for kind in ('coins', 'wood', 'stone', 'food')})
    town['items'] += [[1463, 58, 58, 0, 0, 0, [], {}], [373, 49, 58, 0, 0, 0, [], {}]]
    conn.execute('UPDATE game_saves SET payload = ? WHERE user_id = ?', (json.dumps(save), user))
