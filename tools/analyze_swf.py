#!/usr/bin/env python3
"""Binary SWF analyzer and asset inventory generator for Social Empires.

Parses SWF headers (FWS/CWS/ZWS) and tag tables without requiring Flash or
JPEXS FFDec, reporting dimensions, frame rate, ActionScript 3 DoABC blocks,
embedded bitmaps, sprites, sounds, fonts, and symbol exports.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import lzma
import struct
import zlib
from collections import Counter
from pathlib import Path
from typing import Any

TAG_NAMES: dict[int, str] = {
    0: "End",
    1: "ShowFrame",
    2: "DefineShape",
    6: "DefineBits",
    8: "JPEGTables",
    14: "DefineSound",
    20: "DefineBitsLossless",
    21: "DefineBitsJPEG2",
    22: "DefineShape2",
    26: "PlaceObject2",
    32: "DefineShape3",
    35: "DefineBitsJPEG3",
    36: "DefineBitsLossless2",
    37: "DefineEditText",
    39: "DefineSprite",
    43: "FrameLabel",
    45: "SoundStreamHead2",
    46: "DefineMorphShape",
    48: "DefineFont2",
    56: "ExportAssets",
    60: "DefineVideoStream",
    69: "FileAttributes",
    70: "PlaceObject3",
    72: "DoABC",
    75: "DefineFont3",
    76: "SymbolClass",
    77: "Metadata",
    82: "DoABC2",
    83: "DefineShape4",
    90: "DefineBitsJPEG4",
}

IMAGE_TAGS = {6, 20, 21, 35, 36, 90}
FONT_TAGS = {10, 48, 75}
ABC_TAGS = {72, 82}


def _read_rect(data: bytes, offset: int) -> tuple[tuple[int, int, int, int], int]:
    """Read a SWF RECT structure in twips and convert to pixels."""
    if offset >= len(data):
        return (0, 0, 0, 0), offset
    nbits = data[offset] >> 3
    total_bits = 5 + 4 * nbits
    total_bytes = (total_bits + 7) // 8
    if offset + total_bytes > len(data):
        return (0, 0, 0, 0), len(data)
    bits = int.from_bytes(data[offset : offset + total_bytes], "big")
    shift = total_bytes * 8 - 5

    vals: list[int] = []
    mask = (1 << nbits) - 1 if nbits else 0
    sign_bit = 1 << (nbits - 1) if nbits else 0
    for _ in range(4):
        shift -= nbits
        v = (bits >> shift) & mask
        if nbits and (v & sign_bit):
            v -= 1 << nbits
        vals.append(v // 20)  # twips -> px
    return (vals[0], vals[1], vals[2], vals[3]), offset + total_bytes


def _decompress_swf(raw: bytes) -> tuple[str, int, bytes]:
    if len(raw) < 8:
        raise ValueError("File too small to be a SWF")
    sig = raw[:3].decode("ascii", errors="replace")
    version = raw[3]
    body = raw[8:]
    if sig == "FWS":
        return sig, version, body
    if sig == "CWS":
        return sig, version, zlib.decompress(body)
    if sig == "ZWS":
        # ZWS header: 4 bytes compressed size + 5 bytes LZMA props + compressed stream
        if len(raw) < 17:
            raise ValueError("Truncated ZWS SWF header")
        props = raw[12:17]
        uncomp_len = struct.unpack_from("<I", raw, 4)[0] - 8
        header = props + struct.pack("<Q", uncomp_len)
        return sig, version, lzma.decompress(header + raw[17:])
    raise ValueError(f"Unknown SWF signature: {sig!r}")


def _extract_abc_names(payload: bytes, is_abc2: bool) -> tuple[str, int]:
    """Extract DoABC2 chunk name and payload size."""
    offset = 0
    name = ""
    if is_abc2 and len(payload) >= 5:
        offset = 4  # flags
        end = payload.find(b"\x00", offset)
        if end != -1:
            name = payload[offset:end].decode("utf-8", errors="replace")
            offset = end + 1
    return name, max(0, len(payload) - offset)


def _extract_symbol_classes(payload: bytes, limit: int = 40) -> list[str]:
    if len(payload) < 2:
        return []
    count = struct.unpack_from("<H", payload, 0)[0]
    offset = 2
    names: list[str] = []
    for _ in range(min(count, limit)):
        if offset + 2 > len(payload):
            break
        offset += 2  # tag id
        end = payload.find(b"\x00", offset)
        if end == -1:
            break
        names.append(payload[offset:end].decode("utf-8", errors="replace"))
        offset = end + 1
    return names


def analyze_swf(path: Path, detailed: bool = False) -> dict[str, Any]:
    raw = path.read_bytes()
    info: dict[str, Any] = {
        "path": path.as_posix(),
        "size_bytes": len(raw),
        "sha256_prefix": hashlib.sha256(raw).hexdigest()[:12],
    }
    try:
        sig, version, body = _decompress_swf(raw)
        rect, offset = _read_rect(body, 0)
        if offset + 4 > len(body):
            raise ValueError("Truncated frame header")
        fps_fixed, frame_count = struct.unpack_from("<HH", body, offset)
        offset += 4

        tag_counts: Counter[str] = Counter()
        abc_chunks: list[dict[str, Any]] = []
        symbols: list[str] = []
        embedded_images = 0
        embedded_sounds = 0
        embedded_fonts = 0
        sprites = 0
        total_tags = 0

        while offset + 2 <= len(body):
            header = struct.unpack_from("<H", body, offset)[0]
            offset += 2
            tag_type = header >> 6
            tag_len = header & 0x3F
            if tag_len == 0x3F:
                if offset + 4 > len(body):
                    break
                tag_len = struct.unpack_from("<I", body, offset)[0]
                offset += 4
            if offset + tag_len > len(body):
                break
            payload = body[offset : offset + tag_len]
            offset += tag_len
            total_tags += 1

            tag_name = TAG_NAMES.get(tag_type, f"Tag{tag_type}")
            tag_counts[tag_name] += 1

            if tag_type in IMAGE_TAGS:
                embedded_images += 1
            elif tag_type == 14:
                embedded_sounds += 1
            elif tag_type in FONT_TAGS:
                embedded_fonts += 1
            elif tag_type == 39:
                sprites += 1
            elif tag_type in ABC_TAGS and detailed:
                name, abc_size = _extract_abc_names(payload, tag_type == 82)
                abc_chunks.append({"name": name or "unnamed", "bytes": abc_size})
            elif tag_type == 76 and detailed and len(symbols) < 40:
                symbols.extend(_extract_symbol_classes(payload, 40 - len(symbols)))
            elif tag_type == 0:
                break

        info.update(
            {
                "signature": sig,
                "swf_version": version,
                "uncompressed_bytes": len(body) + 8,
                "width_px": rect[1] - rect[0],
                "height_px": rect[3] - rect[2],
                "fps": round(fps_fixed / 256.0, 2),
                "frame_count": frame_count,
                "total_tags": total_tags,
                "embedded_images": embedded_images,
                "embedded_sounds": embedded_sounds,
                "embedded_fonts": embedded_fonts,
                "define_sprites": sprites,
                "abc_blocks": tag_counts.get("DoABC", 0) + tag_counts.get("DoABC2", 0),
            }
        )
        if detailed:
            info["top_tags"] = dict(tag_counts.most_common(12))
            info["abc_chunks"] = abc_chunks[:25]
            info["symbol_classes_sample"] = symbols[:40]
    except Exception as exc:  # noqa: BLE001
        info["error"] = str(exc)
    return info


def main() -> None:
    parser = argparse.ArgumentParser(description="Analyze SWF files in repository")
    parser.add_argument("--root", type=Path, default=Path("."), help="Repository root")
    parser.add_argument(
        "--out",
        type=Path,
        default=Path("extracted-assets/swf_analysis.json"),
        help="Output JSON path",
    )
    args = parser.parse_args()

    root: Path = args.root.resolve()
    swfs = sorted(
        p for p in root.rglob("*.swf") if ".git" not in p.parts and "node_modules" not in p.parts
    )

    # Detailed scan for main game SWFs and loaders, compact scan for all others
    main_swfs: list[dict[str, Any]] = []
    category_stats: dict[str, dict[str, Any]] = {}
    sample_sprites: list[dict[str, Any]] = []
    sample_fx: list[dict[str, Any]] = []

    for path in swfs:
        rel = path.relative_to(root)
        parts = rel.parts
        category = "/".join(parts[:2]) if len(parts) >= 2 else parts[0]
        is_main = category == "assets/flash" and (
            rel.name.startswith("SELoader") or rel.name in {"SocialEmpires1.1.1sec.swf", "SocialEmpires0926bsec-reconnect.swf", "SocialEmpires1.0.14sec-fast.swf"}
        )
        bucket = category_stats.setdefault(
            category,
            {
                "count": 0,
                "total_bytes": 0,
                "images": 0,
                "sounds": 0,
                "fonts": 0,
                "sprites": 0,
                "abc_blocks": 0,
                "errors": 0,
                "versions": Counter(),
            },
        )
        res = analyze_swf(path, detailed=is_main)
        bucket["count"] += 1
        bucket["total_bytes"] += res.get("size_bytes", 0)
        if "error" in res:
            bucket["errors"] += 1
        else:
            bucket["images"] += res.get("embedded_images", 0)
            bucket["sounds"] += res.get("embedded_sounds", 0)
            bucket["fonts"] += res.get("embedded_fonts", 0)
            bucket["sprites"] += res.get("define_sprites", 0)
            bucket["abc_blocks"] += res.get("abc_blocks", 0)
            bucket["versions"][str(res.get("swf_version", "?"))] += 1

        if is_main:
            res["path"] = rel.as_posix()
            main_swfs.append(res)
        elif category == "assets/buildingsprites" and len(sample_sprites) < 10:
            res["path"] = rel.as_posix()
            sample_sprites.append(res)
        elif category == "assets/fx" and len(sample_fx) < 10:
            res["path"] = rel.as_posix()
            sample_fx.append(res)

    for bucket in category_stats.values():
        bucket["versions"] = dict(bucket["versions"])

    report = {
        "total_swf_files": len(swfs),
        "categories": category_stats,
        "main_swfs_detailed": main_swfs,
        "sample_building_sprites": sample_sprites,
        "sample_fx": sample_fx,
    }

    out_path = root / args.out
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"Analyzed {len(swfs)} SWF files -> {out_path}")


if __name__ == "__main__":
    main()
