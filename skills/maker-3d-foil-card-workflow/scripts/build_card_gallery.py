#!/usr/bin/env python3
"""
Assemble a compiled Tarot-style Fan-Arc Card UI & Transition showcase
(assets/FoilCard/studio_gallery/web/gallery_ui.html) from all compiled
FoilCard directories under <project>/assets/FoilCard/.
"""

from __future__ import annotations

import argparse
import html
import json
import subprocess
from pathlib import Path
from typing import Any

from PIL import Image, ImageDraw

SCRIPT_DIR = Path(__file__).resolve().parent
SKILL_DIR = SCRIPT_DIR.parent


def _resolve_skill_file(rel_path: str) -> Path:
    """Resolve bundled skill files across both repo layout and flattened WorkBuddy installs."""
    name = Path(rel_path).name
    for candidate in (SKILL_DIR / rel_path, SCRIPT_DIR / name, SKILL_DIR / name):
        if candidate.exists():
            return candidate
    return SKILL_DIR / rel_path


GALLERY_TMPL = _resolve_skill_file("assets/web/gallery_ui.html.tmpl")
FLYING_FX_TMPL = _resolve_skill_file("assets/web/flying_cards_fx.html.tmpl")
LUATWEEN_COMPILER = _resolve_skill_file("scripts/compile_luatween_cards.mjs")


def compile_luatween(gallery_dir: Path, count: int) -> dict[str, Any]:
    """Compile the shared LuaTween recipes in the real Fengari Lua VM."""
    result = subprocess.run(
        ["node", str(LUATWEEN_COMPILER), "--out-dir", str(gallery_dir), "--count", str(max(1, count))],
        check=True,
        capture_output=True,
        text=True,
    )
    return json.loads(result.stdout.strip().splitlines()[-1])


def build_luatween_timeline(track_path: Path, out_path: Path, flying: bool) -> None:
    """Draw a readable, source-of-truth timeline for the generated clips."""
    data = json.loads(track_path.read_text(encoding="utf-8"))
    names = ["starburst", "diagonal_sweep", "orbital_ring"] if flying else ["fan_enter", "fan_rotate", "flip_back", "screen_burst"]
    w, h = 1280, 620
    image = Image.new("RGB", (w, h), (7, 10, 20))
    draw = ImageDraw.Draw(image)
    draw.text((36, 24), "LuaTween.lua · " + ("Flying FX" if flying else "Carousel UI"), fill=(245, 226, 178))
    draw.text((36, 55), "30 FPS sampled tracks · outBack / outExpo / inOutCubic / inOutSine", fill=(145, 165, 198))
    colors = [(112, 220, 255), (179, 125, 255), (255, 194, 88), (109, 231, 169)]
    row_h = 125
    for row, name in enumerate(names):
        clip = data["clips"][name]
        y = 105 + row * row_h
        draw.text((36, y), name, fill=colors[row % len(colors)])
        x0, x1 = 230, w - 45
        draw.line((x0, y + 26, x1, y + 26), fill=(52, 68, 95), width=2)
        duration = float(clip["duration"])
        for tick in range(int(duration * 2) + 1):
            x = x0 + (x1 - x0) * tick / max(0.001, duration * 2)
            draw.line((x, y + 21, x, y + 32), fill=(78, 93, 121), width=1)
            draw.text((x - 10, y + 36), f"{tick / 2:g}s", fill=(109, 122, 147))
        tracks = clip.get("tracks", [])
        shown = tracks[: min(8, len(tracks))]
        for j, track in enumerate(shown):
            yy = y + 52 + j * 8
            xa = x0 + (x1 - x0) * float(track["at"]) / duration
            xb = x0 + (x1 - x0) * (float(track["at"]) + float(track["duration"])) / duration
            draw.line((xa, yy, xb, yy), fill=colors[(j + row) % len(colors)], width=4)
            if j < 4:
                draw.text((x1 - 200, yy - 7), str(track["prop"]), fill=(188, 200, 220))
        if tracks:
            draw.text((x0, y + 105), f"{len(tracks)} property tracks · {duration:.2f}s", fill=(133, 148, 175))
    image.save(out_path, optimize=True)

THEME_ACCENTS: dict[str, str] = {
    "ice": "#7dd3fc",
    "gold": "#fde68a",
    "crimson": "#fda4af",
    "emerald": "#6ee7b7",
    "prism": "#e879f9",
}


def build_poster(cards: list[dict[str, Any]], foil_root: Path, out_poster: Path) -> dict[str, Any]:
    """Build a crisp 16:10 (960x600) static cover fallback for the gallery canvas card."""
    w, h = 960, 600
    bg = Image.new("RGB", (w, h), (10, 14, 24))
    dr = ImageDraw.Draw(bg)
    # Subtle golden astrolabe rings
    cx, cy = w // 2, h // 2
    for r, col in [(270, (46, 40, 26)), (220, (72, 58, 32)), (165, (42, 56, 78))]:
        dr.ellipse([cx - r, cy - r, cx + r, cy + r], outline=col, width=2)

    shown = cards[:5]
    n = len(shown)
    if n > 0:
        cw, ch = 196, 294
        spread = min(155, int(620 / max(1, n)))
        mid = (n - 1) / 2.0
        for idx, item in enumerate(shown):
            dx = idx - mid
            p = foil_root / item["cardId"] / "textures/print.png"
            if not p.exists():
                continue
            im = Image.open(p).convert("RGBA").resize((cw, ch), Image.Resampling.LANCZOS)
            scale = 1.08 if abs(dx) < 0.5 else max(0.84, 1.0 - abs(dx) * 0.08)
            nw, nh = int(cw * scale), int(ch * scale)
            im = im.resize((nw, nh), Image.Resampling.LANCZOS)
            rot = im.rotate(-dx * 6.5, resample=Image.Resampling.BICUBIC, expand=True)
            px = int(cx + dx * spread - rot.width / 2)
            py = int(cy + abs(dx) * 24 - rot.height / 2 + 12)
            bg.paste(rot, (px, py), rot)

    bg.save(out_poster, optimize=True)
    return {
        "fps": 12,
        "frameCount": 1,
        "width": w,
        "height": h,
        "columns": 1,
        "rows": 1,
        "autoPlay": True,
        "interactivePreviewPath": "assets/FoilCard/studio_gallery/web/gallery_ui.html",
        "frames": [{"index": 0, "time": 0, "x": 0, "y": 0, "width": w, "height": h}],
    }


def main() -> None:
    p = argparse.ArgumentParser(description="Build Tarot Fan-Arc Card UI Gallery from compiled FoilCards.")
    p.add_argument("--foil-root", required=True, help="Path to <project>/assets/FoilCard")
    p.add_argument("--gallery-id", default="studio_gallery", help="Subdirectory under foil-root")
    p.add_argument("--title", default="卡牌专场 · 塔罗扇形轮转与 UI 动效展台", help="Gallery display title")
    p.add_argument("--cards", nargs="*", default=None, help="Optional ordered list of cardId slugs")
    args = p.parse_args()

    foil_root = Path(args.foil_root).resolve()
    gallery_dir = foil_root / args.gallery_id
    web_dir = gallery_dir / "web"
    web_dir.mkdir(parents=True, exist_ok=True)

    if args.cards:
        card_dirs = [foil_root / slug for slug in args.cards if (foil_root / slug / "textures/print.png").exists()]
    else:
        card_dirs = sorted(
            d
            for d in foil_root.iterdir()
            if d.is_dir() and d.name != args.gallery_id and (d / "textures/print.png").exists()
        )

    rarities = ["UR", "SSR", "SR", "R"]
    entries: list[dict[str, Any]] = []
    for idx, cdir in enumerate(card_dirs):
        slug = cdir.name
        manifest_path = cdir / "manifest.json"
        meta: dict[str, Any] = {}
        if manifest_path.exists():
            meta = json.loads(manifest_path.read_text(encoding="utf-8"))
        title = str(meta.get("title") or slug)
        theme = str((meta.get("resolved") or {}).get("foilTheme") or "gold")
        rarity = str((meta.get("resolved") or {}).get("defaultRarity") or rarities[idx % len(rarities)]).upper()
        if rarity not in ("R", "SR", "SSR", "UR"):
            rarity = rarities[idx % len(rarities)]
        entries.append(
            {
                "cardId": slug,
                "title": title,
                "subtitle": f"5 层真景深全息卡 · {theme.upper()} 镭射 · 支持 3D 炸层与破空入场演出",
                "rarity": rarity,
                "accent": THEME_ACCENTS.get(theme, "#fde68a"),
                "frontUrl": f"../../{slug}/textures/print.png",
                "backUrl": f"../../{slug}/textures/reverse.png",
                "previewUrl": f"../../{slug}/web/index.html",
                "entranceUrl": f"../../{slug}/web/entrance.html",
            }
        )

    tmpl = GALLERY_TMPL.read_text(encoding="utf-8")
    motion_meta = compile_luatween(gallery_dir, len(entries))
    motion_json = (gallery_dir / "luatween_tracks.json").read_text(encoding="utf-8").strip()
    rendered = tmpl.replace("{{GALLERY_TITLE}}", html.escape(args.title)).replace(
        "{{GALLERY_DATA_JSON}}", json.dumps(entries, ensure_ascii=False)
    ).replace("{{LUATWEEN_TRACKS_JSON}}", motion_json)
    out_html = web_dir / "gallery_ui.html"
    out_html.write_text(rendered, encoding="utf-8")

    flying_html: Path | None = None
    if FLYING_FX_TMPL.exists():
        fx_cards = [
            {
                "title": e["title"],
                "frontUrl": e["frontUrl"],
                "backUrl": e["backUrl"],
                "rarity": e["rarity"],
            }
            for e in entries
        ]
        fx_tmpl = FLYING_FX_TMPL.read_text(encoding="utf-8")
        fx_rendered = fx_tmpl.replace(
            "{{FX_TITLE}}", html.escape("飞舞扑克与塔罗牌粒子特效 · 3 套构图预设")
        ).replace("{{FX_CARDS_JSON}}", json.dumps(fx_cards, ensure_ascii=False)).replace(
            "{{LUATWEEN_TRACKS_JSON}}", motion_json
        )
        flying_html = web_dir / "flying_cards_fx.html"
        flying_html.write_text(fx_rendered, encoding="utf-8")

    build_luatween_timeline(
        gallery_dir / "luatween_tracks.json",
        gallery_dir / "luatween_timeline_carousel.png",
        flying=False,
    )
    build_luatween_timeline(
        gallery_dir / "luatween_tracks.json",
        gallery_dir / "luatween_timeline_flying.png",
        flying=True,
    )

    poster_path = gallery_dir / "preview_gallery_poster.png"
    frame_set_info = build_poster(entries, foil_root, poster_path)
    frame_set_info["interactivePreviewPath"] = f"assets/FoilCard/{args.gallery_id}/web/gallery_ui.html"
    manifest = {
        "schema": "maker-card-gallery/v1",
        "galleryId": args.gallery_id,
        "title": args.title,
        "cardCount": len(entries),
        "cards": [e["cardId"] for e in entries],
        "frameSetInfo": frame_set_info,
        **({"flyingFxPreviewPath": f"assets/FoilCard/{args.gallery_id}/web/flying_cards_fx.html"} if flying_html else {}),
    }
    (gallery_dir / "manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print(json.dumps({"ok": True, "html": str(out_html), "poster": str(poster_path), "cardCount": len(entries)}, ensure_ascii=False))


if __name__ == "__main__":
    main()
