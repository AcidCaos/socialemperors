"""Prepare compressed resources and content versions before starting Gunicorn."""
import gzip
import hashlib
import json
import os
from pathlib import Path

import brotli

ROOT = Path(__file__).resolve().parents[1]
RUFFLE_RUNTIMES = {
    'ruffle': ROOT / 'static' / 'vendor' / 'ruffle' / '0.8.0',            # estable (por defecto)
    'ruffle_nightly': ROOT / 'static' / 'vendor' / 'ruffle' / 'nightly',  # opcional: ?ruffle=nightly
}
BUILD_MANIFEST = ROOT / 'build' / 'web-assets.json'


def write_atomic(destination, data):
    temporary = destination.with_name(f'{destination.name}.{os.getpid()}.tmp')
    try:
        temporary.write_bytes(data)
        os.replace(temporary, destination)
    finally:
        temporary.unlink(missing_ok=True)


def asset_revision(directory, files):
    digest = hashlib.sha256()
    for path in sorted(files):
        digest.update(path.relative_to(directory).as_posix().encode('utf-8') + b'\0')
        content = hashlib.sha256()   # hashlib.file_digest exige Python 3.11; Ubuntu 22.04 trae 3.10
        with path.open('rb') as source:
            while block := source.read(1 << 20):
                content.update(block)
        digest.update(content.digest())
    return digest.hexdigest()[:20]


def prepare_assets():
    runtimes = {name: directory for name, directory in RUFFLE_RUNTIMES.items() if directory.is_dir()}
    runtime_files = {name: [path for path in directory.iterdir()
                            if path.is_file() and path.suffix not in ('.br', '.gz', '.tmp')]
                     for name, directory in runtimes.items()}
    runtime_sources = [path for files in runtime_files.values() for path in files
                       if path.suffix in ('.wasm', '.js')]
    owner = {directory: name for name, directory in runtimes.items()}
    shell_files = list((ROOT / 'static').glob('*.js')) + list((ROOT / 'static').glob('*.css'))
    shell_files += list((ROOT / 'templates' / 'css').glob('*.css'))
    shell_files += list((ROOT / 'static' / 'js').rglob('*.js')) + list((ROOT / 'static' / 'css').glob('*.css'))
    for source in runtime_sources + shell_files:
        raw = source.read_bytes()
        variants = {'.gz': gzip.compress(raw, compresslevel=6, mtime=0),
                    '.br': brotli.compress(raw, quality=5)}
        for extension, compressed in variants.items():
            target = source.with_name(source.name + extension)
            if len(compressed) < len(raw):
                write_atomic(target, compressed)
                if source.parent in owner:
                    runtime_files[owner[source.parent]].append(target)
            else:
                target.unlink(missing_ok=True)

    game_directory = ROOT / 'assets'
    game_files = [path for path in game_directory.rglob('*') if path.is_file()]
    revisions = {name: asset_revision(runtimes[name], files) for name, files in runtime_files.items()}
    revisions['game'] = asset_revision(game_directory, game_files)
    BUILD_MANIFEST.parent.mkdir(parents=True, exist_ok=True)
    write_atomic(BUILD_MANIFEST, json.dumps(revisions).encode('utf-8'))


if __name__ == '__main__':
    prepare_assets()
