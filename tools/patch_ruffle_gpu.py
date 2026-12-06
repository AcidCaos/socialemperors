"""Apply the GPU policy and pixel ratio cap to the pinned Ruffle JS glue."""
import hashlib
import json
from pathlib import Path

root = Path(__file__).resolve().parents[1] / 'static/vendor/ruffle/0.8.0'
path = root / 'ruffle.js'
manifest_path = root / 'manifest.json'
base_hash = 'a4334192af5729c205d6b5abc394afb28304905fcbe2c02a50e9de803a7c09f4'
marker = '// Social Empires: GPU rendering policy and device pixel ratio cap.\n'


def replace_once(source, old, new):
    if source.count(old) != 1:
        raise ValueError(f'Unexpected Ruffle glue for {old}')
    return source.replace(old, new)


def main():
    original = path.read_bytes()
    source = original.decode()
    manifest = json.loads(manifest_path.read_text())
    digest = hashlib.sha256(original).hexdigest()
    if marker in source and digest == manifest['sha256']['ruffle.js']:
        return
    if digest != base_hash:
        raise ValueError('Expected the pinned Ruffle bundle with the worker patch applied')

    # These accessors feed viewport dimensions and pointer coordinates in both WASM builds.
    for window in ('A', 'a(A)'):
        source = replace_once(
            source,
            f'__wbg_devicePixelRatio_e60a2d12bfd01f78:function(A){{return {window}.devicePixelRatio}}',
            f'''__wbg_devicePixelRatio_e60a2d12bfd01f78:function(A){{
    const ratio = {window}.devicePixelRatio;
    const cap = window.RufflePlayer?.config?.maxDevicePixelRatio;
    return Number.isFinite(cap) && cap >= 1 ? Math.min(ratio, cap) : ratio;
}}''',
        )

    # The pinned Canvas renderer uses the options overload, unlike internal fonts/bitmaps.
    # Reject it in both WASM import tables without overriding browser canvas APIs.
    for wrapper, target, mode, options in (
        ('b', 'A', 'E(e,j)', 'r'),
        ('u', 'a(A)', 'B(e,j)', 'a(r)'),
    ):
        prefix = f'__wbg_getContext_123ddade3a0fb2f5:function(){{return {wrapper}(function(A,e,j,r){{'
        source = replace_once(
            source,
            f'{prefix}let o={target}.getContext({mode},{options});',
            f'''{prefix}
    const contextType = {mode};
    if (contextType === "2d" && window.RufflePlayer?.config?.requireGpuRenderer) return 0;
    let o={target}.getContext(contextType,{options});''',
        )

    # Existing GPU APIs can still fall back to emulation at the driver level.
    # Stop before streaming the SWF if WGPU identifies its adapter as a CPU.
    renderer_built = 'let j=this.instance.renderer_name(),r=this.instance.constructor;'
    source = replace_once(source, renderer_built, renderer_built + '''
    if (this.loadedConfig?.requireGpuRenderer && (
        !["webgpu", "wgpu-webgl", "webgl"].includes(j) ||
        this.rendererDebugInfo.includes("Adapter Device Type: Cpu")
    )) {
        this.destroy();
        throw new Error("GPU_RENDERER_REQUIRED");
    }
    this.element.dataset.renderer = j;
''')
    source = replace_once(source, 'async reloadWithCanvasRenderer(){', '''async reloadWithCanvasRenderer(){
    if (this.loadedConfig?.requireGpuRenderer) {
        this.element.dispatchEvent(new Event("rufflerendererunavailable"));
        return;
    }
''')
    source = replace_once(source, '\n"use strict";', '\n' + marker + '"use strict";')
    result = source.encode()
    manifest['patch'] += ' Block the Canvas renderer, reject CPU adapters identified by WGPU, and cap device pixel ratio when configured.'
    manifest['sha256']['ruffle.js'] = hashlib.sha256(result).hexdigest()
    path.write_bytes(result)
    manifest_path.write_text(json.dumps(manifest, indent=2) + '\n')


if __name__ == '__main__':
    main()
