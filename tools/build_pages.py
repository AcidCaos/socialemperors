"""Prepara la versión para GitHub Pages: la página, el programa y los dibujos, sin servidor.

    python tools/build_pages.py dist --api https://socialempires.duckdns.org --base /socialempires

Las cuentas y las partidas siguen en el servidor de `--api`, que debe permitir la dirección
de Pages (variable PAGES_ORIGIN, ver pages_access.py).
"""
import argparse
import hashlib
import os
import re
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MAX_BYTES = 1_000_000_000  # Límite de GitHub Pages.
FOLDERS = (('assets/html5', 'assets/html5'), ('assets/music', 'assets/music'),
           ('assets/buildingthumbs', 'assets/buildingthumbs'), ('templates/img', 'img'))


def place(source, target):
    target.parent.mkdir(parents=True, exist_ok=True)
    try:
        os.link(source, target)  # Sin duplicar cientos de megas.
    except OSError:
        shutil.copy2(source, target)


def client_files():
    for folder in ('static/js', 'static/css'):
        yield from sorted(path for path in (ROOT / folder).rglob('*') if path.suffix in ('.js', '.css'))


def build(output, api, base):
    if output.exists() and any(output.iterdir()):
        raise SystemExit(f'{output} no está vacía: elige otra carpeta.')
    digest = hashlib.sha256()
    for path in client_files():
        digest.update(path.name.encode() + path.read_bytes())
    revision = digest.hexdigest()[:12]

    page = (ROOT / 'templates' / 'html5.html').read_text(encoding='utf-8').replace('{{ revision }}', revision)
    if '{{' in page or '{%' in page:
        raise SystemExit('templates/html5.html usa plantillas que esta herramienta no conoce.')
    page = re.sub(r'(href|src)="/(?!admin)', rf'\1="{base}/', page)
    page = page.replace('<html lang="es">', f'<html lang="es" data-base="{base}" data-api="{api}">', 1)
    if 'data-api' not in page:
        raise SystemExit('No se encontró <html lang="es"> en la plantilla.')
    output.mkdir(parents=True, exist_ok=True)
    (output / 'index.html').write_text(page, encoding='utf-8')
    (output / '.nojekyll').touch()
    for path in client_files():
        if path.suffix == '.js':
            place(path, output / 'html5-client' / revision / path.relative_to(ROOT / 'static' / 'js'))
        else:
            target = output / path.relative_to(ROOT)
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(path.read_text(encoding='utf-8').replace("url('/", f"url('{base}/"), encoding='utf-8')
    for source, name in FOLDERS:
        for path in (ROOT / source).rglob('*'):
            if path.is_file():
                place(path, output / name / path.relative_to(ROOT / source))
    size = sum(path.stat().st_size for path in output.rglob('*') if path.is_file())
    print(f'{output}: versión {revision}, {size / 1e6:.0f} MB de {MAX_BYTES / 1e6:.0f}')
    if size > MAX_BYTES:
        raise SystemExit('Supera el máximo de GitHub Pages.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('output', type=Path)
    parser.add_argument('--api', required=True)
    parser.add_argument('--base', default='')
    options = parser.parse_args()
    if not re.fullmatch(r'https?://[A-Za-z0-9.:-]+', options.api) or not re.fullmatch(r'(/[A-Za-z0-9._-]+)*', options.base):
        sys.exit('--api debe ser como https://dominio y --base, como /carpeta.')
    build(options.output, options.api, options.base)
