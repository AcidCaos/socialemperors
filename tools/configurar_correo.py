#!/usr/bin/env python3
"""Activa la recuperación de contraseña por correo. Pregunta los datos, prueba el envío y los guarda.

    python3 tools/configurar_correo.py

Con Gmail hace falta una «contraseña de aplicación» (https://myaccount.google.com/apppasswords),
no la contraseña normal. Los datos quedan en saves/correo.json, legible solo por el servidor.
"""
import getpass
import json
import os
import smtplib
import ssl
import sys
from email.message import EmailMessage
from pathlib import Path

FILE = Path(__file__).resolve().parent.parent / 'saves' / 'correo.json'


def ask(text, default=''):
    return input(f'{text}{f" [{default}]" if default else ""}: ').strip() or default


def main():
    print('Configura el correo que enviará los enlaces de recuperación.\n')
    user = ask('Correo que envía (por ejemplo, uno de Gmail)')
    if '@' not in user:
        sys.exit('Escribe un correo completo.')
    host = ask('Servidor SMTP', 'smtp.gmail.com' if user.endswith('@gmail.com') else '')
    port = int(ask('Puerto', '587'))
    login = ask('Usuario del servidor', user)
    password = getpass.getpass('Contraseña de aplicación (no se ve al escribir): ').replace('\xa0', ' ').strip()
    if host == 'smtp.gmail.com':
        password = password.replace(' ', '')
    site = ask('Dirección del juego', 'https://socialempires.duckdns.org')
    if not site.startswith('https://') or not host or not password:
        sys.exit('Faltan datos, o la dirección no empieza por https://')
    message = EmailMessage()
    message['Subject'], message['From'], message['To'] = 'Social Empires: correo configurado', user, user
    message.set_content('La recuperación de contraseña ya funciona.')
    print('\nEnviando un mensaje de prueba…')
    try:
        context = ssl.create_default_context()
        server = smtplib.SMTP_SSL(host, port, timeout=20, context=context) if port == 465 else smtplib.SMTP(host, port, timeout=20)
        with server:
            if port != 465:
                server.starttls(context=context)
            server.login(login, password)
            server.send_message(message)
    except (OSError, smtplib.SMTPException) as error:
        sys.exit(f'No se pudo enviar: {error}\nNo se ha guardado nada.')
    FILE.parent.mkdir(exist_ok=True)
    draft = FILE.with_suffix('.tmp')
    draft.unlink(missing_ok=True)
    with open(os.open(draft, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'w', encoding='utf-8') as target:
        json.dump({'host': host, 'port': port, 'user': login, 'password': password, 'sender': user, 'site': site}, target)
    draft.replace(FILE)
    print(f'Listo: mira la bandeja de {user}. La recuperación ya está activa; no hace falta reiniciar.')


if __name__ == '__main__':
    main()
