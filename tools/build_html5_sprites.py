#!/usr/bin/env python3
"""Convierte los SWF de assets/buildingsprites en atlas WebP + JSON para HTML5.

Solo hace falta ejecutarlo si se añaden o cambian SWF: los atlas ya generados
se versionan en assets/html5/sprites. Pasos:

  1. FFDec (https://github.com/jindrapetrik/jpexs-decompiler) rasteriza las formas:
       java -jar ffdec-cli.jar -onerror ignore -format shape:png,morphshape:png_start_end \
            -export shape,morphshape FORMAS assets/buildingsprites
  2. Este script lee la jerarquía DefineSprite/PlaceObject de cada SWF y compone
     cada fotograma, con su punto de anclaje, en un único atlas:
       python tools/build_html5_sprites.py FORMAS [--only trol1,casa1] [--jobs 4]

Formato del JSON de cada sprite:
  frames: [x, y, w, h, ox, oy]  recorte en el atlas y desplazamiento respecto al registro
  states: por fotograma raíz (orientación en edificios, animación*5+dirección en
          unidades): {"f": [índices de frames], "b": [ancho, alto]}
  states[].s: solo se conserva 1 de cada `s` fotogramas (la velocidad real es fps/s)
  scale: reducción aplicada a los recortes; ox/oy siguen en píxeles originales
"""
import argparse
import hashlib
import json
import os
import struct
import sys
from concurrent.futures import ProcessPoolExecutor
from functools import lru_cache
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tools'))
from analyze_swf import _decompress_swf  # noqa: E402

SOURCE = ROOT / 'assets' / 'buildingsprites'
OUTPUT = ROOT / 'assets' / 'html5' / 'sprites'
MAX_LOOP = 40          # fotogramas por animación
MAX_ATLAS = 4096
BUDGET = 2_000_000     # píxeles por atlas: limita la descarga y la memoria de Chrome
RARE_BUDGET = 500_000   # variantes que casi nunca se ven: pesan menos en el repositorio
LAND_BUDGET = 9_000_000  # losetas de terreno de 2160x1080
IDENTITY = (1.0, 0.0, 0.0, 1.0, 0.0, 0.0)  # a, b, c, d, tx, ty (Flash)


class Bits:
    def __init__(self, data, offset=0):
        self.data, self.pos = data, offset * 8

    def ub(self, count):
        value = 0
        for _ in range(count):
            value = value << 1 | (self.data[self.pos >> 3] >> (7 - (self.pos & 7))) & 1
            self.pos += 1
        return value

    def sb(self, count):
        value = self.ub(count)
        return value - (1 << count) if count and value >> (count - 1) else value

    def align(self):
        self.pos = (self.pos + 7) // 8 * 8
        return self.pos // 8


def read_rect(data, offset):
    bits = Bits(data, offset)
    size = bits.ub(5)
    xmin, xmax, ymin, ymax = (bits.sb(size) / 20 for _ in range(4))
    return (xmin, ymin, xmax, ymax), bits.align()


def read_matrix(data, offset):
    bits = Bits(data, offset)
    a = d = 1.0
    b = c = 0.0
    if bits.ub(1):
        size = bits.ub(5)
        a, d = bits.sb(size) / 65536, bits.sb(size) / 65536
    if bits.ub(1):
        size = bits.ub(5)
        b, c = bits.sb(size) / 65536, bits.sb(size) / 65536
    size = bits.ub(5)
    tx, ty = bits.sb(size) / 20, bits.sb(size) / 20
    return (a, b, c, d, tx, ty), bits.align()


def read_cxform(data, offset):
    """Devuelve el color como (multiplicadores, sumandos) RGBA."""
    bits = Bits(data, offset)
    has_add, has_mult = bits.ub(1), bits.ub(1)
    size = bits.ub(4)
    mult, add = (1.0,) * 4, (0,) * 4
    if has_mult:
        mult = tuple(bits.sb(size) / 256 for _ in range(4))
    if has_add:
        add = tuple(bits.sb(size) for _ in range(4))
    return (mult, add), bits.align()


def tags(data, offset, end):
    while offset + 2 <= end:
        header = struct.unpack_from('<H', data, offset)[0]
        offset += 2
        kind, length = header >> 6, header & 63
        if length == 63:
            length = struct.unpack_from('<I', data, offset)[0]
            offset += 4
        yield kind, data[offset:offset + length]
        offset += length
        if kind == 0:
            return


def timeline(data, offset, end):
    """Lista de fotogramas; cada uno es {profundidad: (char, matriz, color, ratio, desde)}."""
    frames, display = [], {}
    for kind, body in tags(data, offset, end):
        if kind == 1:
            frames.append(dict(display))
        elif kind in (26, 70):
            flags, cursor = body[0], 1
            flags2 = 0
            if kind == 70:
                flags2, cursor = body[1], 2
            depth = struct.unpack_from('<H', body, cursor)[0]
            cursor += 2
            if flags2 & 8 or (flags2 & 16 and flags & 2):
                cursor = body.index(0, cursor) + 1
            previous = display.get(depth) if flags & 1 else None
            char, matrix, color, ratio, since = previous or (None, IDENTITY, None, 0, len(frames))
            if flags & 2:
                char = struct.unpack_from('<H', body, cursor)[0]
                cursor += 2
                since = len(frames)
            if flags & 4:
                matrix, cursor = read_matrix(body, cursor)
            if flags & 8:
                color, cursor = read_cxform(body, cursor)
            if flags & 16:
                ratio = struct.unpack_from('<H', body, cursor)[0]
                cursor += 2
            if flags & 64:      # las máscaras no se dibujan
                display.pop(depth, None)
                continue
            if char is not None:
                display[depth] = (char, matrix, color, ratio, since)
        elif kind == 28:
            display.pop(struct.unpack_from('<H', body)[0], None)
        elif kind == 5:
            display.pop(struct.unpack_from('<H', body, 2)[0], None)
    return frames


def multiply(outer, inner):
    a1, b1, c1, d1, x1, y1 = outer
    a2, b2, c2, d2, x2, y2 = inner
    return (a1 * a2 + c1 * b2, b1 * a2 + d1 * b2, a1 * c2 + c1 * d2, b1 * c2 + d1 * d2,
            a1 * x2 + c1 * y2 + x1, b1 * x2 + d1 * y2 + y1)


class Movie:
    def __init__(self, path, shapes):
        _, _, data = _decompress_swf(path.read_bytes())
        _, offset = read_rect(data, 0)
        self.fps = data[offset + 1] or 24
        self.shapes_dir = shapes / path.name
        self.sprites, self.bounds, self.images, self.lengths = {}, {}, {}, {}
        root = None
        candidates = []
        for kind, body in tags(data, offset + 4, len(data)):
            if kind == 39:
                self.sprites[struct.unpack_from('<H', body)[0]] = timeline(body, 4, len(body))
            elif kind in (2, 22, 32, 83, 46, 84):
                self.bounds[struct.unpack_from('<H', body)[0]] = read_rect(body, 2)[0]
            elif kind == 76:
                count, cursor = struct.unpack_from('<H', body)[0], 2
                for _ in range(count):
                    char = struct.unpack_from('<H', body, cursor)[0]
                    end = body.index(0, cursor + 2)
                    name = body[cursor + 2:end].decode('utf-8', 'replace')
                    cursor = end + 1
                    candidates.append((name, char))
        for name, char in candidates:
            if name == path.stem and char in self.sprites:
                root = char
        if root is None:   # clase con otro nombre: el sprite colocado en el escenario
            stage = timeline(data, offset + 4, len(data))
            placed = [entry[0] for entry in (stage[0].values() if stage else [])]
            root = next((char for char in placed if char in self.sprites), None)
        if root is None:
            raise ValueError('sin sprite raíz')
        self.root = root

    def parts(self, display, tick):
        out = []
        for level in sorted(display):
            char, matrix, color, _, _ = display[level]
            self.flatten(char, tick, matrix, color, out)
        return out

    def shape(self, char):
        if char not in self.images:
            image = None
            for name in (f'shapes/{char}.png', f'morphshapes/{char}.start.png', f'morphshapes/{char}_start.png'):
                file = self.shapes_dir / name
                if file.is_file():
                    image = Image.open(file).convert('RGBA')
                    break
            self.images[char] = image
        return self.images[char]

    def length(self, char, depth=0):
        frames = self.sprites.get(char)
        if not frames or depth > 6:
            return 1
        if (char, depth) in self.lengths:
            return self.lengths[char, depth]
        longest = len(frames)
        for display in frames:
            for entry in display.values():
                longest = max(longest, self.length(entry[0], depth + 1))
        self.lengths[char, depth] = longest
        return longest

    def flatten(self, char, frame, matrix, color, out, depth=0):
        if depth > 12:
            return
        if char in self.sprites:
            frames = self.sprites[char]
            if not frames:
                return
            index = frame % len(frames)
            for level in sorted(frames[index]):
                child, local, tint, ratio, since = frames[index][level]
                self.flatten(child, max(0, index - since) if len(frames) > 1 else frame,
                             multiply(matrix, local), color if tint is None else
                             tint if color is None else combine(color, tint), out, depth + 1)
        elif char in self.bounds:
            out.append((char, matrix, color))

    def extent(self, parts):
        xs, ys = [], []
        for char, (a, b, c, d, tx, ty), _ in parts:
            x0, y0, x1, y1 = self.bounds[char]
            for x, y in ((x0, y0), (x1, y0), (x0, y1), (x1, y1)):
                xs.append(a * x + c * y + tx)
                ys.append(b * x + d * y + ty)
        return (min(xs), min(ys), max(xs), max(ys)) if xs else (0, 0, 0, 0)

    def render(self, parts):
        """Compone las formas; devuelve (imagen recortada, ox, oy) o None."""
        drawable = [part for part in parts if self.shape(part[0]) is not None]
        if not drawable:
            return None
        x0, y0, x1, y1 = self.extent(drawable)
        left, top = int(np.floor(x0)) - 1, int(np.floor(y0)) - 1
        width, height = int(np.ceil(x1)) + 2 - left, int(np.ceil(y1)) + 2 - top
        if width * height > 16_000_000 or width < 1 or height < 1:
            return None
        canvas = Image.new('RGBA', (width, height))
        for char, (a, b, c, d, tx, ty), color in drawable:
            image = tint(self.shape(char), color)
            bx, by = self.bounds[char][:2]
            px, py = a * bx + c * by + tx - left, b * bx + d * by + ty - top
            if abs(a - 1) < 1e-3 and abs(d - 1) < 1e-3 and abs(b) < 1e-3 and abs(c) < 1e-3:
                canvas.alpha_composite(image, (max(0, round(px)), max(0, round(py)))) \
                    if fits(image, px, py, canvas) else None
                continue
            det = a * d - b * c
            if abs(det) < 1e-6:
                continue
            if b == 0 and c == 0 and a > 0 and d > 0 and max(a, d) < 1:
                size = (max(1, round(image.width * a)), max(1, round(image.height * d)))
                scaled = image.convert('RGBa').resize(size, Image.LANCZOS).convert('RGBA')
                if fits(scaled, px, py, canvas):
                    canvas.alpha_composite(scaled, (max(0, round(px)), max(0, round(py))))
                continue
            # Solo se transforma la zona que ocupa la pieza, no todo el lienzo.
            xs = [px + a * u + c * v for u in (0, image.width) for v in (0, image.height)]
            ys = [py + b * u + d * v for u in (0, image.width) for v in (0, image.height)]
            zx, zy = max(0, int(min(xs)) - 1), max(0, int(min(ys)) - 1)
            size = (min(width, int(max(xs)) + 3) - zx, min(height, int(max(ys)) + 3) - zy)
            if min(size) < 1:
                continue
            qx, qy = px - zx, py - zy
            inverse = (d / det, -c / det, (c * qy - d * qx) / det,
                       -b / det, a / det, (b * qx - a * qy) / det)
            warped = image.convert('RGBa').transform(size, Image.AFFINE, inverse, Image.BICUBIC)
            canvas.alpha_composite(warped.convert('RGBA'), (zx, zy))
        box = canvas.getchannel('A').point(lambda value: 255 if value > 3 else 0).getbbox()
        if box is None:
            return None
        return canvas.crop(box), left + box[0], top + box[1]


def fits(image, x, y, canvas):
    return max(0, round(x)) < canvas.width and max(0, round(y)) < canvas.height


def combine(outer, inner):
    mult = tuple(o * i for o, i in zip(outer[0], inner[0]))
    add = tuple(o * i + e for o, i, e in zip(outer[0], inner[1], outer[1]))
    return mult, add


def tint(image, color):
    if color is None or color == ((1.0,) * 4, (0,) * 4):
        return image
    values = np.asarray(image, dtype=np.float32) * np.array(color[0]) + np.array(color[1])
    values[..., 3][np.asarray(image)[..., 3] == 0] = 0
    return Image.fromarray(np.clip(values, 0, 255).astype(np.uint8), 'RGBA')


def pack(images):
    """Empaquetado por estantes; devuelve posiciones y tamaño del atlas."""
    area = sum((image.width + 1) * (image.height + 1) for image in images)
    widest = max(image.width for image in images) + 1
    limit = min(MAX_ATLAS, max(widest, int(area ** 0.5 * 1.1)))
    order = sorted(range(len(images)), key=lambda i: -images[i].height)
    places, x, y, shelf, used = {}, 0, 0, 0, 0
    for index in order:
        image = images[index]
        if x + image.width + 1 > limit and x:
            x, y, shelf = 0, y + shelf, 0
        places[index] = (x, y)
        x += image.width + 1
        shelf = max(shelf, image.height + 1)
        used = max(used, x)
    return places, used, y + shelf


def estimate(movie):
    """Salto de fotogramas y escala previos: evita componer lo que se va a descartar."""
    total = 0
    for display in movie.sprites[movie.root]:
        loop = min(MAX_LOOP, max((movie.length(entry[0]) for entry in display.values()), default=1))
        x0, y0, x1, y1 = movie.extent(movie.parts(display, 0))
        total += loop * max(1, x1 - x0) * max(1, y1 - y0)
    skip = min(4, max(1, int(np.ceil(total / RARE_BUDGET))))
    # El doble de lo necesario: el ajuste final reduce con mejor filtro.
    return skip, min(1.0, 2 * (RARE_BUDGET / (total / skip)) ** 0.5)


def convert(name, shapes):
    path = SOURCE / f'{name}.swf'
    movie = Movie(path, shapes)
    images, frames, seen, states = [], [], {}, []
    skip, shrink = (1, 1.0) if name in common_sprites() else estimate(movie)
    for display in movie.sprites[movie.root]:
        loop = max((movie.length(entry[0]) for entry in display.values()), default=1)
        indexes, box = [], [0, 0]
        long = min(loop, MAX_LOOP) >= 8
        for tick in range(0, min(loop, MAX_LOOP), skip if long else 1):
            parts = movie.parts(display, tick)
            if tick == 0:
                x0, y0, x1, y1 = movie.extent(parts)
                box = [round(x1 - x0, 1), round(y1 - y0, 1)]
            if shrink < 1:
                parts = [(char, multiply((shrink, 0.0, 0.0, shrink, 0.0, 0.0), matrix), color) for char, matrix, color in parts]
            rendered = movie.render(parts)
            if rendered is None:
                indexes.append(-1)
                continue
            image, ox, oy = rendered
            key = (hashlib.md5(image.tobytes()).digest(), image.size, ox, oy)
            if key not in seen:
                seen[key] = len(frames)
                images.append(image)
                frames.append([0, 0, image.width, image.height, ox, oy])
            indexes.append(seen[key])
        states.append({'f': indexes[:1] if len(set(indexes)) == 1 else indexes, 'b': box})
        if long and skip > 1 and len(states[-1]['f']) > 1:
            states[-1]['s'] = skip
    if not images:
        raise ValueError('sin imágenes')

    # Primero se descartan fotogramas intermedios; después, si aún no cabe, se reduce.
    budget = LAND_BUDGET if max(image.width for image in images) >= 2000 else BUDGET if name in common_sprites() else RARE_BUDGET

    def area(indexes):
        return sum(images[i].width * images[i].height for i in indexes)

    def used(step):
        # Los estados cortos (poses, estaciones de los árboles) se conservan enteros.
        return {i for state in states for i in (state['f'][::step] if len(state['f']) >= 8 else state['f']) if i >= 0}

    step = 1
    while skip == 1 and step < 4 and area(used(step)) > budget:
        step += 1
    keep = sorted(used(step))
    remap = {old: new for new, old in enumerate(keep)}
    for state in states:
        source = state['f'][::step] if len(state['f']) >= 8 else state['f']
        if step > 1 and len(state['f']) >= 8:
            state['s'] = step
        state['f'] = [remap.get(i, -1) for i in source]
    images, frames = [images[i] for i in keep], [frames[i] for i in keep]
    scale = min(1.0, (budget / area(range(len(images)))) ** 0.5)
    while True:
        if scale < 1:
            packed = [image.convert('RGBa').resize((max(1, round(image.width * scale)), max(1, round(image.height * scale))),
                                                   Image.LANCZOS).convert('RGBA') for image in images]
        else:
            packed = images
        places, width, height = pack(packed)
        if max(width, height) <= MAX_ATLAS:
            break
        scale *= 0.9
    atlas = Image.new('RGBA', (width, height))
    for index, image in enumerate(packed):
        atlas.paste(image, places[index])
        frames[index][:4] = [*places[index], image.width, image.height]
        if shrink < 1:
            frames[index][4:] = [round(value / shrink, 1) for value in frames[index][4:]]
    scale *= shrink
    atlas.save(OUTPUT / f'{name}.webp', quality=78, alpha_quality=85, method=4)
    meta = {'fps': movie.fps, 'frames': frames, 'states': states}
    if scale < 1:
        meta['scale'] = round(scale, 5)
    (OUTPUT / f'{name}.json').write_text(json.dumps(meta, separators=(',', ':')))
    return name, len(frames), (OUTPUT / f'{name}.webp').stat().st_size


@lru_cache(maxsize=1)
def common_sprites():
    """Imágenes que un jugador ve a diario: tienda, tropas entrenables y NPC."""
    config = json.loads((ROOT / 'config' / 'game_config_20120826.json').read_text(encoding='utf-8'))
    items = {item['id']: item for item in config['items']}
    chosen = {item['id'] for item in items.values() if item.get('in_store') not in (None, '', '0') or int(item['id']) < 600
              or item['category_id'] == '6' or 900 <= int(item['id']) < 1000}
    chosen |= {items[item]['trains'] for item in list(chosen)}
    return {items[item]['img_name'] for item in chosen if item in items} | {'cuyo', '50035_cr7_hero'}


def job(arguments):
    try:
        return convert(*arguments)
    except Exception as error:  # un SWF dañado no debe detener el lote
        return arguments[0], 0, f'{type(error).__name__}: {error}'


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('shapes', type=Path)
    parser.add_argument('--only', default='')
    parser.add_argument('--jobs', type=int, default=os.cpu_count())
    parser.add_argument('--missing', action='store_true', help='omite los atlas que ya existen')
    options = parser.parse_args()
    OUTPUT.mkdir(parents=True, exist_ok=True)
    names = [name for name in options.only.split(',') if name] or sorted(
        path.stem for path in SOURCE.glob('*.swf') if (options.shapes / path.name).is_dir())
    if options.missing:
        names = [name for name in names if not (OUTPUT / f'{name}.json').exists()]
    total, failed = 0, []
    with ProcessPoolExecutor(options.jobs) as pool:
        for name, count, size in pool.map(job, [(name, options.shapes) for name in names], chunksize=4):
            if count:
                total += size
            else:
                failed.append((name, size))
    print(f'{len(names) - len(failed)} atlas, {total / 1e6:.1f} MB')
    for name, reason in failed:
        print('FALLO', name, reason)


if __name__ == '__main__':
    main()
