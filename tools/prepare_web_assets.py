"""Build gzip companions for the large, uncompressed bootstrap resources."""
import gzip
from pathlib import Path

root = Path(__file__).resolve().parent.parent
files = list((root / 'static/vendor/ruffle/0.8.0').glob('*.wasm'))
files += list((root / 'static/vendor/ruffle/0.8.0').glob('*.js'))
for source in files:
    target = Path(str(source) + '.gz')
    if not target.exists() or target.stat().st_mtime < source.stat().st_mtime:
        target.write_bytes(gzip.compress(source.read_bytes(), compresslevel=6, mtime=0))
