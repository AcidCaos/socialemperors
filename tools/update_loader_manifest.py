"""Record the source/original/output hashes after building the browser loader."""
import hashlib
import json
from pathlib import Path

root = Path(__file__).resolve().parent.parent
files = ['client/loader/SELoader.as', 'assets/flash/SELoader.swf', 'assets/flash/SELoaderSettings.swf']
manifest = {'compiler': 'JPEXS FFDec 26.6.0',
            'sha256': {name: hashlib.sha256((root / name).read_bytes()).hexdigest() for name in files}}
(root / 'client/loader-manifest.json').write_text(json.dumps(manifest, indent=2) + '\n')
