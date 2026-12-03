"""Rebuild the absent mini-fireball with the bundled fireball animation.

Rename only the ABC identifier and exported SymbolClass; no gameplay changes.
"""
from pathlib import Path
import struct
import zlib

root = Path(__file__).resolve().parent.parent
source = (root / 'assets/fx/p.fireBall.swf').read_bytes()
body = zlib.decompress(source[8:]) if source[:3] == b'CWS' else source[8:]
rect_bytes = (5 + 4 * (body[0] >> 3) + 7) // 8
pos = rect_bytes + 4
result = bytearray(body[:pos])
while pos < len(body):
    header, = struct.unpack_from('<H', body, pos); pos += 2
    kind, length = header >> 6, header & 63
    if length == 63:
        length, = struct.unpack_from('<I', body, pos); pos += 4
    data = body[pos:pos+length]; pos += length
    if kind == 82:
        assert data.count(b'\x08fireBall') == 1
        data = data.replace(b'\x08fireBall', b'\x0dminiFireball2')
    elif kind == 76:
        data = data.replace(b'p.fireBall\0', b'p.miniFireball2\0')
    result += struct.pack('<HI', (kind << 6) | 63, len(data)) + data
output = b'CWS' + source[3:4] + struct.pack('<I', len(result) + 8) + zlib.compress(result)
(root / 'assets/fx/p.miniFireball2.swf').write_bytes(output)
