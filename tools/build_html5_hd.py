#!/usr/bin/env python3
"""Versión en alta definición de los personajes: assets/html5/hd.

El cliente la usa al acercarse, encima de la normal. Solo contiene reposo y marcha (los diez
primeros estados), que es lo que se ve casi siempre; al atacar o caer se usa el atlas normal.
Los que el atlas normal reducía se vuelven a componer desde el SWF con más detalle real, y los
que ya estaban a su tamaño se amplían hasta x2 con Real-ESRGAN (pip install ncnn; el modelo
realesr-animevideov3-x4 viene en el paquete realesrgan-ncnn-py).

    python tools/build_html5_hd.py FORMAS MODELO.param [--only a,b] [--missing]

FORMAS es la carpeta que genera el paso 1 de build_html5_sprites.py.
"""
import argparse
import hashlib
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image

from build_html5_sprites import MAX_ATLAS, MAX_LOOP, OUTPUT, ROOT, SOURCE, Movie, multiply, pack

HD = ROOT / 'assets' / 'html5' / 'hd'
BUDGET = 1_500_000
STATES = 10
BORDER = 10


class Upscaler:
    def __init__(self, path, threads):
        import ncnn
        self.ncnn, self.net = ncnn, ncnn.Net()
        self.net.opt.num_threads = threads
        self.net.load_param(str(path))
        self.net.load_model(str(path.with_suffix('.bin')))

    def run(self, rgb):
        padded = np.pad(rgb, ((BORDER, BORDER), (BORDER, BORDER), (0, 0)), mode='edge')
        extractor = self.net.create_extractor()
        # ncnn no guarda referencia al array: tiene que seguir vivo hasta copiar el resultado.
        values = np.ascontiguousarray(padded.astype(np.float32).transpose(2, 0, 1) / 255)
        entry = self.ncnn.Mat(values)
        extractor.input('data', entry)
        _, result = extractor.extract('output')
        output = np.array(result, copy=True).transpose(1, 2, 0)
        edge = BORDER * 4
        return output[edge:-edge, edge:-edge].clip(0, 1) * 255

    def __call__(self, image, scale):
        """Amplía el color; el contorno se amplía aparte para que no aparezcan halos."""
        source = np.asarray(image).astype(np.float32)
        alpha = source[..., 3:] / 255
        color, weight = source[..., :3] * alpha, alpha.copy()
        for _ in range(BORDER):  # Extiende el color bajo el borde transparente.
            empty = weight[..., 0] < 0.6
            if not empty.any():
                break
            near = [(dx, dy) for dx in (-1, 0, 1) for dy in (-1, 0, 1)]
            around = sum(np.roll(weight, shift, (0, 1)) for shift in near)
            colors = sum(np.roll(color, shift, (0, 1)) for shift in near)
            fill = empty & (around[..., 0] > 0.01)
            color[fill], weight[fill] = (colors / np.maximum(around, 1e-3))[fill], 1
        base = (color / np.maximum(weight, 1e-3)).clip(0, 255).astype(np.uint8)
        size = (image.width * 4, image.height * 4)
        soft = np.asarray(Image.fromarray(base).resize(size, Image.BICUBIC)).astype(np.float32)
        rgb = self.run(base) * 0.8 + soft * 0.2
        mask = np.asarray(image.getchannel('A').resize(size, Image.BICUBIC)).astype(np.float32)
        # Borde más definido, sin tocar las sombras semitransparentes.
        mask = np.where(mask > 90, np.minimum(255, 90 + (mask - 90) * 1.4), mask)
        big = Image.fromarray(np.dstack([rgb, mask]).clip(0, 255).astype(np.uint8), 'RGBA')
        return resize(big, scale / 4)


def resize(image, scale):
    size = (max(1, round(image.width * scale)), max(1, round(image.height * scale)))
    return image.convert('RGBa').resize(size, Image.LANCZOS).convert('RGBA')


def convert(name, shapes, upscale):
    normal = json.loads((OUTPUT / f'{name}.json').read_text())
    movie = Movie(SOURCE / f'{name}.swf', shapes)
    wanted, area = [], 0
    for display, state in list(zip(movie.sprites[movie.root], normal['states']))[:STATES]:
        loop = min(MAX_LOOP, max((movie.length(entry[0]) for entry in display.values()), default=1))
        ticks = range(0, loop, state.get('s', 1)) if len(state['f']) > 1 else range(1)
        parts = [movie.parts(display, tick) for tick in ticks]
        wanted.append((parts, state))
    # Tamaño real de lo dibujado, medido en el atlas normal, para repartir el presupuesto.
    used = {index for _, state in wanted for index in state['f'] if index >= 0}
    area = sum(normal['frames'][index][2] * normal['frames'][index][3] for index in used) / normal.get('scale', 1) ** 2
    target = min(2.0, (BUDGET / max(1, area)) ** 0.5)
    if target < normal.get('scale', 1) * 1.15:
        return None
    shrink = min(1.0, target * 1.5) if target < 1 else 1.0
    images, frames, seen, states = [], [], {}, []
    for parts, state in wanted:
        indexes = []
        for one in parts:
            if shrink < 1:
                one = [(char, multiply((shrink, 0.0, 0.0, shrink, 0.0, 0.0), matrix), color) for char, matrix, color in one]
            rendered = movie.render(one)
            if rendered is None:
                indexes.append(-1)
                continue
            image, ox, oy = rendered
            key = (hashlib.md5(image.tobytes()).digest(), image.size, ox, oy)
            if key not in seen:
                seen[key] = len(frames)
                images.append(image)
                frames.append([0, 0, 0, 0, round(ox / shrink, 1), round(oy / shrink, 1)])
            indexes.append(seen[key])
        states.append({'f': indexes[:1] if len(set(indexes)) == 1 else indexes, 'b': state['b'], **({'s': state['s']} if 's' in state else {})})
    images = [upscale(image, target) if target > 1 else resize(image, target / shrink) for image in images]
    places, width, height = pack(images)
    if max(width, height) > MAX_ATLAS:
        raise ValueError(f'atlas de {width}x{height}')
    atlas = Image.new('RGBA', (width, height))
    for index, image in enumerate(images):
        atlas.paste(image, places[index])
        frames[index][:4] = [*places[index], image.width, image.height]
    HD.mkdir(parents=True, exist_ok=True)
    atlas.save(HD / f'{name}.webp', quality=74, alpha_quality=80, method=4)
    (HD / f'{name}.json').write_text(json.dumps({'fps': movie.fps, 'scale': round(target, 5), 'frames': frames, 'states': states}, separators=(',', ':')))
    return target / normal.get('scale', 1), width * height, (HD / f'{name}.webp').stat().st_size


def characters():
    sys.path.insert(0, str(ROOT))
    from get_game_config import get_game_config  # Incluye las unidades que añaden los mods.
    return {item['img_name'] for item in get_game_config()['items'] if item['type'] == 'u'}


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('shapes', type=Path)
    parser.add_argument('model', type=Path)
    parser.add_argument('--only', default='')
    parser.add_argument('--part', default='0/1', help='2/4 procesa la tercera de cuatro partes')
    parser.add_argument('--missing', action='store_true')
    options = parser.parse_args()
    upscale = Upscaler(options.model, 1)
    names = [name for name in options.only.split(',') if name] or sorted(
        name for name in characters() if (OUTPUT / f'{name}.json').exists() and (SOURCE / f'{name}.swf').exists())
    part, parts = map(int, options.part.split('/'))
    for name in names[part::parts]:
        if options.missing and (HD / f'{name}.json').exists():
            continue
        try:
            done = convert(name, options.shapes, upscale)
            print(name, 'ya tiene detalle de sobra' if done is None else f'x{done[0]:.2f} {done[1] / 1e6:.2f} Mpx {done[2] // 1024} KB', flush=True)
        except Exception as error:  # Un SWF dañado no detiene el lote: se queda con el atlas normal.
            print('FALLO', name, f'{type(error).__name__}: {error}', flush=True)


if __name__ == '__main__':
    main()
