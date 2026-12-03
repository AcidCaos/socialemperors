"""Apply the bounded worker-URL lifetime fix to the pinned Ruffle 0.8.0 bundle."""
import hashlib
import json
from pathlib import Path

root = Path(__file__).resolve().parent.parent / 'static/vendor/ruffle/0.8.0'
path = root / 'ruffle.js'
source = path.read_text()
marker = '// Social Empires: retain the background worker Blob URL until it loads; release it on stop.\n'
manifest = json.loads((root / 'manifest.json').read_text())
if not source.startswith(marker):
    original_hash = hashlib.sha256(path.read_bytes()).hexdigest()
    assert original_hash == manifest.get('upstream_js_sha256', manifest['sha256']['ruffle.js']), 'Unexpected upstream bundle'
    old = 'o=new Worker(r);URL.revokeObjectURL(r),this.backgroundWorker=o'
    new = 'o=new Worker(r);o.workerUrl=r,o.addEventListener("message",()=>URL.revokeObjectURL(r),{once:true}),o.addEventListener("error",()=>URL.revokeObjectURL(r),{once:true}),this.backgroundWorker=o'
    cleanup = 'stopBackgroundTick(){this.backgroundWorker?.terminate(),this.backgroundWorker=null}'
    fixed = 'stopBackgroundTick(){this.backgroundWorker?.workerUrl&&URL.revokeObjectURL(this.backgroundWorker.workerUrl),this.backgroundWorker?.terminate(),this.backgroundWorker=null}'
    assert source.count(old) == 1 and source.count(cleanup) == 1
    path.write_text(marker + source.replace(old, new).replace(cleanup, fixed))
    manifest['upstream_js_sha256'] = original_hash
    manifest['patch'] = 'Keep the background Worker Blob URL alive until first message/error; release on termination.'
    manifest['sha256']['ruffle.js'] = hashlib.sha256(path.read_bytes()).hexdigest()
    (root / 'manifest.json').write_text(json.dumps(manifest, indent=2) + '\n')
