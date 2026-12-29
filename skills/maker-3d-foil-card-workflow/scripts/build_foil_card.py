#!/usr/bin/env python3
"""
Generalized 3D Multi-Layer Holographic Foil Card compiler for TapTap Maker Canvas.

Inputs:
  --front  Original 2:3 vertical card artwork (PNG/JPG/WEBP)
  --bg     Clean AI-inpainted deep background plate (zero character/weapon/border)
  --back   Optional custom card back artwork (if omitted, synthesizes 2x supersampled back)
  --out    Output directory

Outputs:
  textures/{print,background,repair,mask,light,phase,reverse,finish}.png  (1024x1536)
  preview_layers_overview.png                                             (4-panel QA)
  preview_foil_anim.png                                                   (36-frame 6x6 seamless 3D atlas)
  web/index.html (+ optional web/standalone.html)                         (interactive WebGL2 preview)
  urhox/assets/Foil/*, urhox/assets/Shaders/BLGL/*, urhox/scripts/*       (UrhoX native runtime kit)
  manifest.json                                                           (frameSetInfo + QA stats)
"""

from __future__ import annotations

import argparse
import base64
from collections import deque
import hashlib
import html
import json
import math
import os
import platform
import re
import shutil
import subprocess
import tempfile
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

W, H = 1024, 1536
SCRIPT_DIR = Path(__file__).resolve().parent
SKILL_DIR = SCRIPT_DIR.parent
ASSETS_DIR = SKILL_DIR / "assets"


def resolve_asset(rel_path: str) -> Path:
    nested = ASSETS_DIR / rel_path
    if nested.exists():
        return nested
    flat = SCRIPT_DIR / Path(rel_path).name
    if flat.exists():
        return flat
    raise FileNotFoundError(f"Missing foil card template asset: {rel_path}")

VISION_SWIFT_SRC = r"""
import Foundation
import Vision
import CoreImage
import AppKit

let args = CommandLine.arguments
if args.count < 3 { exit(1) }
let inUrl = URL(fileURLWithPath: args[1])
let outUrl = URL(fileURLWithPath: args[2])
guard let ciImg = CIImage(contentsOf: inUrl) else { exit(2) }

if #available(macOS 14.0, *) {
    let req = VNGenerateForegroundInstanceMaskRequest()
    let handler = VNImageRequestHandler(ciImage: ciImg, options: [:])
    do {
        try handler.perform([req])
        guard let obs = req.results?.first else { exit(3) }
        let maskBuf = try obs.generateScaledMaskForImage(forInstances: obs.allInstances, from: handler)
        let maskCI = CIImage(cvPixelBuffer: maskBuf)
        let ctx = CIContext()
        guard let cg = ctx.createCGImage(maskCI, from: maskCI.extent) else { exit(4) }
        let rep = NSBitmapImageRep(cgImage: cg)
        guard let png = rep.representation(using: .png, properties: [:]) else { exit(5) }
        try png.write(to: outUrl)
    } catch {
        fputs("vision-error: \(error)\n", stderr)
        exit(6)
    }
} else {
    exit(7)
}
"""

FOIL_THEMES: dict[str, dict[str, Any]] = {
    "ice": {
        "accentCool": [0.30, 0.84, 1.00],
        "accentWarm": [1.00, 0.80, 0.36],
        "bladeFoilCool": "vec3(.30, .82, 1.0)",
        "bladeFoilWarm": "vec3(.86, .94, 1.0)",
        "giltBladeCool": "vec3(.32, .84, 1.0)",
        "giltBladeWarm": "vec3(.94, .98, 1.0)",
        "giltBladeGlow": "vec3(.38, .82, 1.0)",
        "frameFoilCool": "vec3(1., .55, .18)",
        "frameFoilWarm": "vec3(1., .88, .48)",
    },
    "gold": {
        "accentCool": [1.00, 0.78, 0.32],
        "accentWarm": [1.00, 0.92, 0.62],
        "bladeFoilCool": "vec3(1., .64, .18)",
        "bladeFoilWarm": "vec3(1., .93, .60)",
        "giltBladeCool": "vec3(1., .66, .20)",
        "giltBladeWarm": "vec3(1., .96, .74)",
        "giltBladeGlow": "vec3(1., .70, .24)",
        "frameFoilCool": "vec3(1., .55, .18)",
        "frameFoilWarm": "vec3(1., .88, .48)",
    },
    "crimson": {
        "accentCool": [1.00, 0.36, 0.42],
        "accentWarm": [1.00, 0.80, 0.38],
        "bladeFoilCool": "vec3(1., .32, .38)",
        "bladeFoilWarm": "vec3(1., .84, .56)",
        "giltBladeCool": "vec3(1., .35, .40)",
        "giltBladeWarm": "vec3(1., .90, .74)",
        "giltBladeGlow": "vec3(1., .38, .32)",
        "frameFoilCool": "vec3(1., .52, .20)",
        "frameFoilWarm": "vec3(1., .86, .48)",
    },
    "emerald": {
        "accentCool": [0.24, 0.92, 0.68],
        "accentWarm": [1.00, 0.86, 0.44],
        "bladeFoilCool": "vec3(.22, .90, .66)",
        "bladeFoilWarm": "vec3(.84, 1.0, .86)",
        "giltBladeCool": "vec3(.24, .92, .68)",
        "giltBladeWarm": "vec3(.90, 1.0, .92)",
        "giltBladeGlow": "vec3(.28, .92, .66)",
        "frameFoilCool": "vec3(1., .62, .22)",
        "frameFoilWarm": "vec3(1., .90, .52)",
    },
    "prism": {
        "accentCool": [0.54, 0.72, 1.00],
        "accentWarm": [1.00, 0.66, 0.90],
        "bladeFoilCool": "vec3(.52, .72, 1.0)",
        "bladeFoilWarm": "vec3(1., .74, .94)",
        "giltBladeCool": "vec3(.56, .78, 1.0)",
        "giltBladeWarm": "vec3(1., .86, .98)",
        "giltBladeGlow": "vec3(.62, .74, 1.0)",
        "frameFoilCool": "vec3(.92, .62, .88)",
        "frameFoilWarm": "vec3(.78, .94, 1.0)",
    },
}


def smoothstep(e0: float, e1: float, x: np.ndarray) -> np.ndarray:
    t = np.clip((x - e0) / (e1 - e0 + 1e-8), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def blur_f(a: np.ndarray, radius: float) -> np.ndarray:
    if radius <= 0.05:
        return np.clip(a, 0.0, 1.0).astype(np.float32)
    im = Image.fromarray((np.clip(a, 0.0, 1.0) * 255.0).astype(np.uint8))
    return np.asarray(im.filter(ImageFilter.GaussianBlur(radius)), dtype=np.float32) / 255.0


def morph_close(a: np.ndarray, size: int = 11) -> np.ndarray:
    im = Image.fromarray((np.clip(a, 0.0, 1.0) * 255.0).astype(np.uint8))
    im = im.filter(ImageFilter.MaxFilter(size)).filter(ImageFilter.MinFilter(size))
    return np.asarray(im, dtype=np.float32) / 255.0


def morph_open(a: np.ndarray, size: int = 5) -> np.ndarray:
    im = Image.fromarray((np.clip(a, 0.0, 1.0) * 255.0).astype(np.uint8))
    im = im.filter(ImageFilter.MinFilter(size)).filter(ImageFilter.MaxFilter(size))
    return np.asarray(im, dtype=np.float32) / 255.0


def edge_stroke(m: np.ndarray, blur_r: float = 1.0) -> np.ndarray:
    im = Image.fromarray((np.clip(m, 0.0, 1.0) * 255.0).astype(np.uint8))
    dil = np.asarray(im.filter(ImageFilter.MaxFilter(3)), dtype=np.float32) / 255.0
    ero = np.asarray(im.filter(ImageFilter.MinFilter(3)), dtype=np.float32) / 255.0
    e = np.clip((dil - ero) * 1.25, 0.0, 1.0)
    return np.clip(blur_f(e, blur_r) * 0.80, 0.0, 1.0)


def sanitize_slug(value: str) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9]+", "_", value.strip()).strip("_")
    if not cleaned:
        return "CustomCard"
    parts = [p[:1].upper() + p[1:] for p in cleaned.split("_") if p]
    slug = "".join(parts)[:32]
    if slug[0].isdigit():
        slug = "Card" + slug
    return slug


def load_card_image(path: Path, label: str, warnings: list[str]) -> np.ndarray:
    im = Image.open(path).convert("RGB")
    iw, ih = im.size
    target_ratio = W / H
    src_ratio = iw / max(1, ih)
    if abs(src_ratio - target_ratio) / target_ratio > 0.05:
        warnings.append(
            f"{label} aspect ratio {iw}x{ih} ({src_ratio:.3f}) differs from 2:3 ({target_ratio:.3f}); "
            "center-cropped proportionally without stretching."
        )
    if src_ratio > target_ratio:
        crop_w = max(1, int(round(ih * target_ratio)))
        left = (iw - crop_w) // 2
        im = im.crop((left, 0, left + crop_w, ih))
    elif src_ratio < target_ratio:
        crop_h = max(1, int(round(iw / target_ratio)))
        top = (ih - crop_h) // 2
        im = im.crop((0, top, iw, top + crop_h))
    im = im.resize((W, H), Image.Resampling.LANCZOS)
    return np.asarray(im, dtype=np.float32) / 255.0


def load_mask_image(path: Path) -> np.ndarray:
    im = Image.open(path).convert("L")
    iw, ih = im.size
    target_ratio = W / H
    src_ratio = iw / max(1, ih)
    if src_ratio > target_ratio:
        crop_w = max(1, int(round(ih * target_ratio)))
        left = (iw - crop_w) // 2
        im = im.crop((left, 0, left + crop_w, ih))
    elif src_ratio < target_ratio:
        crop_h = max(1, int(round(iw / target_ratio)))
        top = (ih - crop_h) // 2
        im = im.crop((0, top, iw, top + crop_h))
    im = im.resize((W, H), Image.Resampling.LANCZOS)
    return np.asarray(im, dtype=np.float32) / 255.0


def ensure_vision_cli() -> Path | None:
    if platform.system() != "Darwin":
        return None
    swiftc = shutil.which("swiftc")
    if not swiftc:
        return None
    cache_bin = Path(tempfile.gettempdir()) / "maker-foil-vision-matte-v1"
    if cache_bin.exists() and os.access(cache_bin, os.X_OK):
        return cache_bin
    with tempfile.TemporaryDirectory(prefix="maker-vision-build-") as td:
        src = Path(td) / "vision_matte.swift"
        out = Path(td) / "vision_matte"
        src.write_text(VISION_SWIFT_SRC, encoding="utf-8")
        proc = subprocess.run(
            [swiftc, "-O", str(src), "-o", str(out)],
            capture_output=True,
            text=True,
            timeout=90,
        )
        if proc.returncode != 0 or not out.exists():
            return None
        tmp_dst = cache_bin.with_suffix(f".tmp.{os.getpid()}")
        shutil.copy2(out, tmp_dst)
        os.chmod(tmp_dst, 0o755)
        os.replace(tmp_dst, cache_bin)
        return cache_bin


def run_vision_matte(front_arr: np.ndarray, crop_margin: float = 0.0) -> np.ndarray | None:
    cli = ensure_vision_cli()
    if not cli:
        return None
    im = Image.fromarray((np.clip(front_arr, 0.0, 1.0) * 255.0).astype(np.uint8))
    mx = int(round(W * crop_margin))
    my = int(round(H * crop_margin))
    cropped = im.crop((mx, my, W - mx, H - my)) if (mx > 0 or my > 0) else im
    with tempfile.TemporaryDirectory(prefix="maker-vision-run-") as td:
        in_p = Path(td) / "in.png"
        out_p = Path(td) / "out.png"
        cropped.save(in_p)
        proc = subprocess.run([str(cli), str(in_p), str(out_p)], capture_output=True, text=True, timeout=60)
        if proc.returncode != 0 or not out_p.exists():
            return None
        mask_crop = Image.open(out_p).convert("L").resize(cropped.size, Image.Resampling.LANCZOS)
        if mx > 0 or my > 0:
            full = Image.new("L", (W, H), 0)
            full.paste(mask_crop, (mx, my))
            return np.asarray(full, dtype=np.float32) / 255.0
        return np.asarray(mask_crop, dtype=np.float32) / 255.0


def compute_diff_map(front: np.ndarray, bg: np.ndarray) -> np.ndarray:
    diff_rgb = np.abs(front - bg)
    luma_f = 0.299 * front[..., 0] + 0.587 * front[..., 1] + 0.114 * front[..., 2]
    luma_b = 0.299 * bg[..., 0] + 0.587 * bg[..., 1] + 0.114 * bg[..., 2]
    # Perceptual weighted distance + max channel contrast
    d = np.sqrt(
        0.30 * diff_rgb[..., 0] ** 2
        + 0.59 * diff_rgb[..., 1] ** 2
        + 0.11 * diff_rgb[..., 2] ** 2
    ) * 1.15 + 0.35 * np.max(diff_rgb, axis=-1) + 0.25 * np.abs(luma_f - luma_b)
    return np.clip(d, 0.0, 1.5).astype(np.float32)


def extract_frame_mask(
    front: np.ndarray,
    bg: np.ndarray,
    diff: np.ndarray,
    frame_mode: str,
    spec: dict[str, Any],
) -> tuple[np.ndarray, str]:
    u = np.linspace(0.0, 1.0, W, dtype=np.float32)[None, :]
    v = np.linspace(0.0, 1.0, H, dtype=np.float32)[:, None]
    border_x = np.minimum(u, 1.0 - u)
    border_y = np.minimum(v, 1.0 - v)
    edge_dist = np.minimum(border_x, border_y * 1.5)
    corner_dist = np.minimum(
        np.minimum(np.hypot(u - 0.042, (v - 0.032) * 1.5), np.hypot(u - 0.958, (v - 0.032) * 1.5)),
        np.minimum(np.hypot(u - 0.042, (v - 0.968) * 1.5), np.hypot(u - 0.958, (v - 0.968) * 1.5)),
    )

    r, g, b = front[..., 0], front[..., 1], front[..., 2]
    luma = 0.299 * r + 0.587 * g + 0.114 * b
    cmax = np.maximum(np.maximum(r, g), b)
    cmin = np.minimum(np.minimum(r, g), b)
    sat = (cmax - cmin) / (cmax + 1e-5)
    goldness = smoothstep(0.08, 0.28, (r + 0.65 * g) * 0.5 - b) * smoothstep(0.30, 0.68, luma)
    silverness = smoothstep(0.55, 0.85, luma) * smoothstep(0.32, 0.12, sat)
    metallic = np.clip(np.maximum(goldness, silverness * 0.85), 0.0, 1.0)

    resolved = frame_mode
    if resolved == "auto":
        outer_ring = (edge_dist < 0.055) & (edge_dist > 0.006)
        hair_ring = (edge_dist < 0.025) & (edge_dist > 0.004)
        outer_diff_ratio = float(np.mean(diff[outer_ring] > 0.20))
        hair_metal_ratio = float(np.mean((diff[hair_ring] > 0.12) & (metallic[hair_ring] > 0.25)))
        outer_top_bottom_diff = float(
            np.mean(diff[(v[:, 0] < 0.095) | (v[:, 0] > 0.885), :] > 0.24)
        )
        if outer_diff_ratio > 0.62 and outer_top_bottom_diff > 0.55:
            resolved = "thick"
        elif hair_metal_ratio > 0.08 or float(np.mean(diff[hair_ring] > 0.16)) > 0.28:
            resolved = "hairline"
        else:
            resolved = "none"

    if resolved == "none":
        return np.zeros((H, W), dtype=np.float32), "none"

    if resolved == "thick":
        margin_x = float(spec.get("frameMarginX", 0.068))
        margin_top = float(spec.get("frameMarginTop", 0.092))
        margin_bot = float(spec.get("frameMarginBottom", 0.118))
        side_band = smoothstep(margin_x + 0.014, margin_x - 0.008, border_x)
        top_band = smoothstep(margin_top + 0.016, margin_top - 0.010, v)
        bot_band = smoothstep(1.0 - margin_bot - 0.016, 1.0 - margin_bot + 0.010, v)
        corner_band = smoothstep(0.145, 0.085, corner_dist)
        zone = np.maximum(np.maximum(side_band, top_band), np.maximum(bot_band, corner_band))
        # Keep frame strictly where print differs from clean backdrop (or very close to card edge)
        edge_lock = smoothstep(0.022, 0.008, edge_dist)
        frame_raw = np.maximum(zone * smoothstep(0.10, 0.28, diff), edge_lock * 0.95)
        frame_mask = smoothstep(0.30, 0.65, blur_f(frame_raw, 0.8))
        return frame_mask.astype(np.float32), "thick"

    # Hairline metallic border + 4 corner crests
    frame_zone = np.maximum(smoothstep(0.026, 0.012, edge_dist), smoothstep(0.098, 0.048, corner_dist))
    border_signal = np.clip(metallic * 1.25 + smoothstep(0.16, 0.38, diff) * 0.55, 0.0, 1.0)
    frame_raw = np.clip(frame_zone * border_signal, 0.0, 1.0)
    frame_mask = smoothstep(0.26, 0.62, blur_f(frame_raw, 0.5))
    return frame_mask.astype(np.float32), "hairline"


def extract_foreground_mask(
    front: np.ndarray,
    diff: np.ndarray,
    frame_mask: np.ndarray,
    frame_mode: str,
    external_mask_path: Path | None,
    spec: dict[str, Any],
    warnings: list[str],
) -> tuple[np.ndarray, str]:
    if external_mask_path:
        raw = load_mask_image(external_mask_path)
        fig = smoothstep(0.26, 0.66, blur_f(raw * (1.0 - frame_mask * 0.92), 0.6))
        return fig.astype(np.float32), "external"

    # Diff matte baseline (works on all platforms)
    diff_soft = blur_f(smoothstep(0.11, 0.28, diff), 1.4)
    diff_closed = morph_close(diff_soft * (1.0 - frame_mask * 0.90), size=11)
    diff_clean = morph_open(diff_closed, size=5)

    crop_margin = 0.055 if frame_mode == "thick" else 0.015
    vision = run_vision_matte(front, crop_margin=crop_margin)
    if vision is not None:
        vis_ratio = float(np.mean(vision > 0.5))
        if 0.06 <= vis_ratio <= 0.88:
            # Close small interior dark-armor holes without bloating hair strands
            vis_closed = morph_close(vision, size=11)
            # Only adopt closed holes where print also clearly differs from clean backdrop
            hole_fill = vis_closed * smoothstep(0.14, 0.30, diff)
            fig = np.maximum(vision, hole_fill * 0.92)
            if spec.get("extraForeground"):
                uu = np.linspace(0.0, 1.0, W, dtype=np.float32)[None, :]
                vv = np.linspace(0.0, 1.0, H, dtype=np.float32)[:, None]
                for cx, cy, cr in spec["extraForeground"]:
                    zone = smoothstep(float(cr) * 1.15, float(cr) * 0.62, np.hypot(uu - float(cx), (vv - float(cy)) * 1.5))
                    rescued = zone * smoothstep(0.16, 0.34, diff)
                    fig = np.maximum(fig, morph_close(rescued, size=7))
            fig = np.clip(fig * (1.0 - frame_mask * 0.95), 0.0, 1.0)
            fig = smoothstep(0.26, 0.66, blur_f(fig, 0.6))
            return fig.astype(np.float32), "apple-vision+diff"
        warnings.append(
            f"Apple Vision foreground ratio ({vis_ratio:.3f}) out of expected range; fell back to print-vs-bg difference matte."
        )
    else:
        warnings.append(
            "Apple Vision matting unavailable on this host; used print-vs-background difference matting."
        )

    fig = np.clip(diff_clean * (1.0 - frame_mask * 0.95), 0.0, 1.0)
    fig = smoothstep(0.24, 0.64, blur_f(fig, 0.9))
    return fig.astype(np.float32), "diff-matte"


def _fill_small_enclosed_holes(mask_f: np.ndarray, threshold: float = 0.47, max_hole_area: int = 2500) -> np.ndarray:
    """Fill only small enclosed interior holes (< max_hole_area px) without bridging wide outer gaps."""
    h_img, w_img = mask_f.shape
    solid = mask_f >= threshold
    visited = np.zeros((h_img, w_img), dtype=bool)
    q: deque[tuple[int, int]] = deque()
    for x in range(w_img):
        if not solid[0, x]:
            visited[0, x] = True
            q.append((0, x))
        if not solid[h_img - 1, x]:
            visited[h_img - 1, x] = True
            q.append((h_img - 1, x))
    for y in range(h_img):
        if not solid[y, 0]:
            visited[y, 0] = True
            q.append((y, 0))
        if not solid[y, w_img - 1]:
            visited[y, w_img - 1] = True
            q.append((y, w_img - 1))
    while q:
        cy, cx = q.popleft()
        for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
            ny, nx = cy + dy, cx + dx
            if 0 <= ny < h_img and 0 <= nx < w_img and not visited[ny, nx] and not solid[ny, nx]:
                visited[ny, nx] = True
                q.append((ny, nx))

    filled = mask_f.copy()
    holes = (~solid) & (~visited)
    ys, xs = np.where(holes)
    seen = np.zeros((h_img, w_img), dtype=bool)
    for sy, sx in zip(ys, xs):
        if seen[sy, sx]:
            continue
        comp: list[tuple[int, int]] = []
        cq: deque[tuple[int, int]] = deque([(int(sy), int(sx))])
        seen[sy, sx] = True
        while cq:
            cy, cx = cq.popleft()
            comp.append((cy, cx))
            for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                ny, nx = cy + dy, cx + dx
                if 0 <= ny < h_img and 0 <= nx < w_img and holes[ny, nx] and not seen[ny, nx]:
                    seen[ny, nx] = True
                    cq.append((ny, nx))
        if len(comp) < max_hole_area:
            for cy, cx in comp:
                filled[cy, cx] = 1.0
    return filled


def refine_dark_backdrop_matte(
    front: np.ndarray,
    fig_mask: np.ndarray,
    blade_mask: np.ndarray,
    repair_plate: np.ndarray,
    mode: str = "auto",
    warnings: list[str] | None = None,
    style_preset: str = "fantasy",
) -> tuple[np.ndarray, np.ndarray, np.ndarray, bool]:
    """Strip trapped black-background pockets from dark-backdrop weapon/VFX art and un-premultiply energy edges."""
    if mode == "off" or (mode == "auto" and style_preset == "cyber"):
        return fig_mask, blade_mask, repair_plate, False

    max_rgb = front.max(axis=-1)
    min_rgb = front.min(axis=-1)
    sat = (max_rgb - min_rgb) / np.maximum(max_rgb, 1e-4)
    luma = 0.2126 * front[..., 0] + 0.7152 * front[..., 1] + 0.0722 * front[..., 2]

    # Detect whether outer art border is predominantly pitch-black and mask traps dark pockets
    h_img, w_img = max_rgb.shape
    bm_y, bm_x = max(8, int(h_img * 0.04)), max(8, int(w_img * 0.04))
    border_samples = np.concatenate([
        max_rgb[:bm_y, :].ravel(),
        max_rgb[-bm_y:, :].ravel(),
        max_rgb[:, :bm_x].ravel(),
        max_rgb[:, -bm_x:].ravel(),
    ])
    border_dark = float(np.median(border_samples)) < (36.0 / 255.0)
    fg_pixels = fig_mask > 0.5
    fg_count = int(np.sum(fg_pixels))
    pre_void_ratio = float(np.sum(fg_pixels & (max_rgb < (26.0 / 255.0)))) / max(fg_count, 1)

    should_apply = (mode == "force") or (border_dark and fg_count > 1000 and pre_void_ratio > 0.06)
    if not should_apply:
        return fig_mask, blade_mask, repair_plate, False

    # 1. Preserve solid metallic / figure core (low-sat silver/steel or bright crystal core)
    metal_core = (fig_mask > 0.20) & (
        ((sat < 0.42) & (max_rgb >= (44.0 / 255.0)))
        | (luma >= (118.0 / 255.0))
        | (max_rgb >= (175.0 / 255.0))
    )
    solid_closed = morph_close(metal_core.astype(np.float32), size=7)
    solid_filled = _fill_small_enclosed_holes(solid_closed, threshold=0.47, max_hole_area=2500)

    # 2. Pure luminous energy wisps outside solid core: cut dark murky smoke (< 72/255) cleanly to 0
    arc_alpha = np.clip((max_rgb - (72.0 / 255.0)) / ((198.0 - 72.0) / 255.0), 0.0, 1.0) ** 1.25
    arc_alpha = arc_alpha * (fig_mask > 0.05)

    new_fig = np.maximum(solid_filled * (fig_mask > 0.10), arc_alpha)
    new_fig = blur_f(new_fig.astype(np.float32), 0.7)
    new_fig = np.where(new_fig < 0.04, 0.0, new_fig).astype(np.float32)
    new_blade = np.minimum(blade_mask, new_fig).astype(np.float32)

    # 3. Un-premultiply semi-transparent glowing energy ribbons in repair_plate so they never darken hologram bg
    ribbon_zone = (solid_filled < 0.5) & (new_fig > 0.02)
    denom = np.maximum(new_fig, 0.28)[..., None]
    unpremult = np.clip(front / denom, 0.0, 1.0)
    new_repair = np.where(ribbon_zone[..., None], unpremult, repair_plate).astype(np.float32)

    post_fg = new_fig > 0.5
    post_void_ratio = float(np.sum(post_fg & (max_rgb < (26.0 / 255.0)))) / max(int(np.sum(post_fg)), 1)
    if mode != "force" and post_void_ratio >= pre_void_ratio - 0.015:
        return fig_mask, blade_mask, repair_plate, False
    if warnings is not None:
        warnings.append(
            f"Dark-backdrop matte cleanup applied (trapped dark voids {pre_void_ratio:.1%} -> {post_void_ratio:.1%})."
        )
    return new_fig, new_blade, new_repair, True


def detect_face_uv(
    front: np.ndarray,
    fig_mask: np.ndarray,
    face_uv_arg: str,
    spec: dict[str, Any],
) -> tuple[float, float, float]:
    if "faceUV" in spec and spec["faceUV"] is not None:
        fu, fv = spec["faceUV"]
        return float(fu), float(fv), float(spec.get("faceProtectStrength", 0.96))
    if face_uv_arg.lower() == "none":
        return 0.50, 0.25, 0.0
    if face_uv_arg.lower() != "auto":
        parts = [p.strip() for p in face_uv_arg.split(",")]
        if len(parts) == 2:
            return float(parts[0]), float(parts[1]), 0.96

    # Heuristic portrait face detection inside upper-center foreground
    u = np.linspace(0.0, 1.0, W, dtype=np.float32)[None, :]
    v = np.linspace(0.0, 1.0, H, dtype=np.float32)[:, None]
    r, g, b = front[..., 0], front[..., 1], front[..., 2]
    skin = (
        (r > 0.45)
        & (g > 0.30)
        & (b > 0.22)
        & (r > g * 1.03)
        & (g >= b * 0.96)
        & ((r - b) > 0.05)
        & ((r - b) < 0.48)
        & (fig_mask > 0.55)
        & (u >= 0.28)
        & (u <= 0.72)
        & (v >= 0.10)
        & (v <= 0.38)
    )
    count = int(np.sum(skin))
    if count >= 600:
        yy, xx = np.nonzero(skin)
        # Focus on the upper face/eyes cluster rather than neck/collarbone
        y_cut = float(np.percentile(yy, 55))
        upper = yy <= y_cut
        fu = float(np.median(xx[upper])) / W
        fv = float(np.percentile(yy[upper], 45)) / H
        return round(fu, 4), round(fv, 4), 0.94
    return 0.50, 0.25, 0.0


def extract_weapon_and_chips(
    front: np.ndarray,
    diff: np.ndarray,
    fig_mask: np.ndarray,
    frame_mask: np.ndarray,
    face_uv: tuple[float, float, float],
    external_weapon_path: Path | None,
    spec: dict[str, Any],
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    u = np.linspace(0.0, 1.0, W, dtype=np.float32)[None, :]
    v = np.linspace(0.0, 1.0, H, dtype=np.float32)[:, None]
    r, g, b = front[..., 0], front[..., 1], front[..., 2]
    luma = 0.299 * r + 0.587 * g + 0.114 * b
    cmax = np.maximum(np.maximum(r, g), b)
    cmin = np.minimum(np.minimum(r, g), b)
    sat = (cmax - cmin) / (cmax + 1e-5)
    goldness = smoothstep(0.08, 0.30, (r + 0.65 * g) * 0.5 - b) * smoothstep(0.32, 0.70, luma)
    cyanness = smoothstep(0.14, 0.42, b - r * 0.78) * smoothstep(0.28, 0.76, b + g * 0.45)

    fu, fv, fstr = face_uv
    face_excl = (
        smoothstep(0.11, 0.18, np.hypot((u - fu) * 1.15, (v - fv) * 1.48))
        if fstr > 0.05
        else np.ones((H, W), dtype=np.float32)
    )

    t_axis = np.clip((u + v) * 0.5, 0.0, 1.0).astype(np.float32)
    if external_weapon_path:
        blade_mask = smoothstep(0.30, 0.65, blur_f(load_mask_image(external_weapon_path), 1.0))
        blade_mask *= 1.0 - frame_mask * 0.90
    elif "weaponLine" in spec and spec["weaponLine"]:
        wl = spec["weaponLine"]
        x0, y0 = float(wl["x0"]), float(wl["y0"])
        x1, y1 = float(wl["x1"]), float(wl["y1"])
        dx, dy = x1 - x0, y1 - y0
        l2 = dx * dx + dy * dy + 1e-8
        t_b = ((u - x0) * dx + (v - y0) * dy) / l2
        perp_b = np.abs((u - x0) * (-dy) + (v - y0) * dx) / math.sqrt(l2)
        base_w = float(wl.get("width", 0.068))
        blade_w = base_w * (0.72 + 0.55 * smoothstep(0.06, 0.42, t_b) * (1.0 - 0.42 * smoothstep(0.75, 1.05, t_b)))
        tube = (
            smoothstep(blade_w + 0.024, blade_w - 0.008, perp_b)
            * smoothstep(-0.02, 0.06, t_b)
            * smoothstep(1.06, 0.95, t_b)
        )
        guard = np.zeros((H, W), dtype=np.float32)
        if "guard" in wl and wl["guard"]:
            gx, gy, gr = [float(x) for x in wl["guard"]]
            guard = smoothstep(gr, gr * 0.4, np.hypot((u - gx) * 1.15, (v - gy) * 1.55)) * np.clip(
                goldness + cyanness + smoothstep(0.60, 0.90, luma) * 0.6, 0.0, 1.0
            )
        hand_excl = np.ones((H, W), dtype=np.float32)
        if "handExclude" in spec and spec["handExclude"]:
            hx, hy, hr = [float(x) for x in spec["handExclude"]]
            hand_excl = smoothstep(hr * 0.78, hr * 1.25, np.hypot((u - hx) * 1.1, (v - hy) * 1.4))
        affinity = np.clip(
            cyanness * 1.35 + goldness * 0.85 + smoothstep(0.62, 0.90, luma) * 0.48 + sat * 0.35,
            0.0,
            1.0,
        )
        blade_mask = np.clip(np.maximum(tube * (0.45 + 0.60 * affinity), guard * 0.85) * hand_excl, 0.0, 1.0)
        blade_mask = smoothstep(0.32, 0.65, blur_f(blade_mask, 1.0)) * (1.0 - frame_mask * 0.85)
        t_axis = np.clip(t_b, 0.0, 1.0).astype(np.float32)
    else:
        # Zero-config auto raised-prop/energy detection: luminous or high-chroma foreground accents below head
        lower_zone = smoothstep(0.30, 0.48, v)
        luminous = smoothstep(0.72, 0.94, luma) * smoothstep(0.18, 0.55, sat + cyanness * 0.5 + goldness * 0.5)
        accent_prop = np.maximum(luminous, (cyanness * 0.9 + goldness * 0.55) * smoothstep(0.54, 0.84, luma))
        raw_prop = accent_prop * fig_mask * lower_zone * face_excl * (1.0 - frame_mask)
        blade_mask = smoothstep(0.38, 0.72, blur_f(morph_close(raw_prop, size=7), 1.4))
        if float(np.mean(blade_mask > 0.3)) < 0.002:
            blade_mask = np.zeros((H, W), dtype=np.float32)

    # Floating chips/sparks/crystals outside main torso & frame
    if "chipsCenters" in spec and spec["chipsCenters"]:
        spot_field = np.zeros((H, W), dtype=np.float32)
        for cx, cy, cr in spec["chipsCenters"]:
            spot_field += smoothstep(float(cr), float(cr) * 0.38, np.hypot(u - float(cx), (v - float(cy)) * 1.35))
        crystal_col = np.clip(cyanness * 1.2 + smoothstep(0.68, 0.92, luma) * sat, 0.0, 1.0) * (1.0 - goldness * 0.75)
        chips_mask = smoothstep(0.32, 0.68, blur_f(np.clip(spot_field * crystal_col * 1.5, 0.0, 1.0), 0.7))
        chips_mask *= (1.0 - blade_mask) * (1.0 - frame_mask)
    else:
        # Guard halo around main hero silhouette prevents ghost rims in 3D exploded view
        # while capturing detached floating foreground props (stars, candy orbs, petals, crystals).
        hero_guard = blur_f(
            np.asarray(
                Image.fromarray((fig_mask > 0.22).astype(np.uint8) * 255).filter(ImageFilter.MaxFilter(25)),
                dtype=np.float32,
            )
            / 255.0,
            3.0,
        )
        inner_border = (
            smoothstep(0.024, 0.052, u)
            * smoothstep(0.024, 0.052, 1.0 - u)
            * smoothstep(0.022, 0.048, v)
            * smoothstep(0.022, 0.048, 1.0 - v)
        )
        outer_halo = np.clip((1.0 - hero_guard) * (1.0 - frame_mask) * inner_border, 0.0, 1.0)
        spark_signal = (
            smoothstep(0.16, 0.34, diff)
            * smoothstep(0.50, 0.82, luma)
            * smoothstep(0.16, 0.48, sat + cyanness * 0.5)
        )
        detached_props = (
            smoothstep(0.22, 0.38, diff)
            * smoothstep(0.26, 0.54, luma)
            * smoothstep(0.14, 0.40, sat + goldness * 0.65 + cyanness * 0.50)
        )
        raw_chips = outer_halo * np.maximum(spark_signal * 1.4, detached_props * 1.25)
        clean_chips = morph_close(morph_open(np.clip(raw_chips, 0.0, 1.0), size=3), size=5)
        chips_mask = smoothstep(0.32, 0.68, blur_f(clean_chips, 0.9)) * (1.0 - blade_mask)
        if float(np.mean(chips_mask > 0.3)) < 0.0015:
            chips_mask = np.zeros((H, W), dtype=np.float32)

    return blade_mask.astype(np.float32), chips_mask.astype(np.float32), t_axis


def detect_foil_theme(front: np.ndarray, fig_mask: np.ndarray, blade_mask: np.ndarray, theme_arg: str) -> str:
    if theme_arg != "auto" and theme_arg in FOIL_THEMES:
        return theme_arg
    zone = blade_mask > 0.35
    if int(np.sum(zone)) < 1200:
        zone = fig_mask > 0.45
    if int(np.sum(zone)) < 500:
        return "gold"
    r, g, b = front[zone, 0], front[zone, 1], front[zone, 2]
    luma = 0.299 * r + 0.587 * g + 0.114 * b
    bright = luma > 0.42
    if int(np.sum(bright)) > 200:
        r, g, b = r[bright], g[bright], b[bright]
    mr, mg, mb = float(np.mean(r)), float(np.mean(g)), float(np.mean(b))
    if mb > mr * 1.18 and mb >= mg * 0.95:
        return "ice"
    if mr > mb * 1.35 and mr > mg * 1.25:
        return "crimson"
    if mg > mr * 1.18 and mg > mb * 1.05:
        return "emerald"
    if mr > mb * 1.15 and mg > mb * 1.05:
        return "gold"
    return "prism"


def build_mid_layers(
    front: np.ndarray,
    bg: np.ndarray,
    fig_mask: np.ndarray,
    blade_mask: np.ndarray,
    chips_mask: np.ndarray,
    frame_mask: np.ndarray,
) -> np.ndarray:
    """Synthesize 5-layer depth mid-planes (L2 clouds/rings, L3 aura, L5 foreground stardust)."""
    u = np.linspace(0.0, 1.0, W, dtype=np.float32)[None, :]
    v = np.linspace(0.0, 1.0, H, dtype=np.float32)[:, None]
    inner = np.clip(1.0 - frame_mask, 0.0, 1.0)

    # L2 (R): Mid-far luminous clouds, mist bands & celestial orbital ring wisps from backdrop
    bg_luma = 0.299 * bg[..., 0] + 0.587 * bg[..., 1] + 0.114 * bg[..., 2]
    bg_cmax = np.maximum(np.maximum(bg[..., 0], bg[..., 1]), bg[..., 2])
    bg_cmin = np.minimum(np.minimum(bg[..., 0], bg[..., 1]), bg[..., 2])
    bg_sat = (bg_cmax - bg_cmin) / (bg_cmax + 1e-5)
    bg_clouds = smoothstep(0.42, 0.84, bg_luma + bg_sat * 0.22)
    r_orb = np.hypot((u - 0.50) * 1.05, (v - 0.42) * 1.48)
    ring1 = np.exp(-((r_orb - 0.34) ** 2) * 420.0) * 0.52
    ring2 = np.exp(-((r_orb - 0.46) ** 2) * 520.0) * 0.36
    l2 = np.clip((blur_f(bg_clouds, 5.5) * 0.78 + ring1 + ring2) * inner, 0.0, 1.0)

    # L3 (G): Mid-near hero rim halo & atmospheric glow separating character from background
    fig_dilated = blur_f(np.maximum(fig_mask, blade_mask * 0.65), 20.0)
    halo_band = np.clip(fig_dilated * (1.0 - fig_mask * 0.76) * 2.1, 0.0, 1.0)
    front_luma = 0.299 * front[..., 0] + 0.587 * front[..., 1] + 0.114 * front[..., 2]
    ambient_glow = blur_f(smoothstep(0.55, 0.90, front_luma) * (1.0 - fig_mask * 0.5), 10.0) * 0.42
    l3 = np.clip((halo_band * 0.82 + ambient_glow) * inner, 0.0, 1.0)

    # L5 (B): Pop-out foreground stardust motes & bokeh floating in front of hero
    rng = np.random.default_rng(20261228)
    dust_im = Image.new("L", (W, H), 0)
    dd = ImageDraw.Draw(dust_im)
    for _ in range(95):
        px = float(rng.uniform(0.08, 0.92)) * W
        py = float(rng.uniform(0.07, 0.92)) * H
        # Avoid crowding the center face area
        if math.hypot((px / W - 0.50) * 1.15, (py / H - 0.26) * 1.48) < 0.17:
            continue
        rad = float(rng.uniform(1.6, 5.2))
        val = int(rng.uniform(135, 255))
        dd.ellipse([px - rad, py - rad, px + rad, py + rad], fill=val)
        if rad > 3.2:
            arm = rad * 3.1
            dd.line([(px - arm, py), (px + arm, py)], fill=min(255, val + 20), width=1)
            dd.line([(px, py - arm), (px, py + arm)], fill=min(255, val + 20), width=1)
    dust = np.asarray(dust_im.filter(ImageFilter.GaussianBlur(1.4)), dtype=np.float32) / 255.0
    l5 = np.clip((dust * 0.92 + chips_mask * 0.55) * inner, 0.0, 1.0)

    alpha = np.clip(np.maximum.reduce([l2, l3, l5]), 0.0, 1.0)
    return np.stack([l2, l3, l5, alpha], axis=-1).astype(np.float32)


def compile_card_back(
    back_path: Path | None,
    front_arr: np.ndarray,
    theme: dict[str, Any],
    warnings: list[str],
    back_style: str = "auto",
) -> tuple[np.ndarray, np.ndarray]:
    u = np.linspace(-1.0, 1.0, W, dtype=np.float32)[None, :]
    v = np.linspace(-1.5, 1.5, H, dtype=np.float32)[:, None]

    if back_path:
        rev = load_card_image(back_path, "back", warnings)
        r, g, b = rev[..., 0], rev[..., 1], rev[..., 2]
        luma = 0.299 * r + 0.587 * g + 0.114 * b
        cmax = np.maximum(np.maximum(r, g), b)
        cmin = np.minimum(np.minimum(r, g), b)
        sat = (cmax - cmin) / (cmax + 1e-5)

        # Diagonal energy slash channel (R)
        diag = np.abs((u * 0.72 + v * 0.69))
        slash_l = np.clip(np.exp(-((diag) ** 2) * 18.0) * 0.85 + np.exp(-((diag - 0.14) ** 2) * 32.0) * 0.45, 0.0, 1.0)
        slash_l = blur_f(slash_l, 6.0)

        # Metallic filigree height (bone in 0..0.5) & glowing central core (eye in 0.5..1.0)
        bone_l = smoothstep(0.32, 0.70, luma + sat * 0.18)
        center_r = np.hypot(u, v)
        eye_l = smoothstep(0.32, 0.06, center_r) * smoothstep(0.62, 0.92, luma)
        g_chan = np.clip(bone_l * 0.50 + eye_l * 0.50, 0.0, 1.0)

        ang = np.arctan2(v, u)
        bone_edge = np.asarray(
            Image.fromarray((bone_l * 255).astype(np.uint8))
            .filter(ImageFilter.FIND_EDGES)
            .filter(ImageFilter.GaussianBlur(2.0)),
            dtype=np.float32,
        ) / 255.0
        w_run = np.clip(bone_edge * 2.2, 0.0, 1.0)
        b_chan = (128.0 + 127.0 * w_run * np.cos(ang)) / 255.0
        a_chan = (128.0 + 127.0 * w_run * np.sin(ang)) / 255.0
        finish = np.stack([slash_l, g_chan, b_chan, a_chan], axis=-1).astype(np.float32)
        return rev, finish

    # Prefer museum-grade Art-Nouveau vintage black-gold back generator when available
    gilded_script = SCRIPT_DIR / "render_gilded_backs.py"
    if gilded_script.exists():
        try:
            import importlib.util

            spec_mod = importlib.util.spec_from_file_location("render_gilded_backs", gilded_script)
            if spec_mod and spec_mod.loader:
                mod = importlib.util.module_from_spec(spec_mod)
                spec_mod.loader.exec_module(mod)
                style_choice = back_style if back_style != "auto" else "obsidian-astrolabe"
                if hasattr(mod, "generate_gilded_back"):
                    rev_out, fin_out = mod.generate_gilded_back(style_choice, front_arr=front_arr)
                    return rev_out.astype(np.float32), fin_out.astype(np.float32)
        except Exception as exc:
            warnings.append(f"render_gilded_backs fallback ({exc}); used built-in astrolabe card back.")

    # Synthesize 2x-supersampled Celestial Astrolabe back harmonized with front palette
    SW, SH = W * 2, H * 2
    cx, cy = SW // 2, SH // 2
    yy, xx = np.mgrid[0:SH, 0:SW].astype(np.float32)
    nx = (xx - cx) / (SW * 0.5)
    ny = (yy - cy) / (SH * 0.5)
    rad = np.hypot(nx, ny * 1.25)

    mean_front = np.mean(front_arr, axis=(0, 1))
    base_tint = np.clip(mean_front * 0.22 + np.array([0.03, 0.04, 0.09], dtype=np.float32), 0.02, 0.18)
    bg = np.zeros((SH, SW, 3), dtype=np.float32)
    bg[..., 0] = base_tint[0] * (0.45 + 1.35 * np.exp(-rad * rad * 1.3))
    bg[..., 1] = base_tint[1] * (0.45 + 1.35 * np.exp(-rad * rad * 1.2))
    bg[..., 2] = base_tint[2] * (0.55 + 1.45 * np.exp(-rad * rad * 1.0))
    guilloche = np.sin((nx * 36 + ny * 54) * math.pi) * np.sin((nx * 36 - ny * 54) * math.pi)
    bg += np.clip(guilloche, 0, 1)[..., None] * np.array([0.024, 0.022, 0.034], dtype=np.float32)
    img = Image.fromarray((np.clip(bg, 0.0, 1.0) * 255).astype(np.uint8))
    dr = ImageDraw.Draw(img)

    slash_im = Image.new("L", (SW, SH), 0)
    ds = ImageDraw.Draw(slash_im)
    bone_im = Image.new("L", (SW, SH), 0)
    db = ImageDraw.Draw(bone_im)
    eye_im = Image.new("L", (SW, SH), 0)
    de = ImageDraw.Draw(eye_im)

    for ofs, width, val in [(-55, 68, 175), (0, 118, 255), (65, 52, 155)]:
        ds.line([(SW * 0.12 + ofs, SH * 0.86), (SW * 0.88 + ofs, SH * 0.14)], fill=val, width=width)
    slash_im = slash_im.filter(ImageFilter.GaussianBlur(14))

    warm = theme["accentWarm"]
    cool = theme["accentCool"]
    gold_hi = tuple(int(min(255, c * 255)) for c in warm)
    gold_mid = tuple(int(min(255, c * 200)) for c in warm)
    gold_dim = tuple(int(min(255, c * 120)) for c in warm)
    core_col = tuple(int(min(255, c * 255)) for c in cool)
    ivory = (234, 240, 252)

    for pad, w_line, col in [(62, 14, gold_hi), (94, 6, gold_mid), (118, 3, gold_dim)]:
        dr.rectangle([pad, pad, SW - pad, SH - pad], outline=col, width=w_line)
        db.rectangle([pad, pad, SW - pad, SH - pad], outline=122, width=w_line + 4)

    for px, py in [(125, 125), (SW - 125, 125), (125, SH - 125), (SW - 125, SH - 125)]:
        for r_c, w_c in [(56, 7), (34, 4)]:
            dr.ellipse([px - r_c, py - r_c, px + r_c, py + r_c], outline=gold_hi, width=w_c)
            db.ellipse([px - r_c, py - r_c, px + r_c, py + r_c], outline=124, width=w_c + 4)
        pts = [
            (px, py - 48), (px + 12, py - 12), (px + 48, py), (px + 12, py + 12),
            (px, py + 48), (px - 12, py + 12), (px - 48, py), (px - 12, py - 12),
        ]
        dr.polygon(pts, fill=gold_hi)
        db.polygon(pts, fill=126)

    for r_ring, w_ring, col in [(560, 14, gold_hi), (520, 6, gold_mid), (420, 12, gold_hi), (315, 7, gold_mid), (210, 10, gold_hi)]:
        dr.ellipse([cx - r_ring, cy - r_ring, cx + r_ring, cy + r_ring], outline=col, width=w_ring)
        db.ellipse([cx - r_ring, cy - r_ring, cx + r_ring, cy + r_ring], outline=126, width=w_ring + 6)

    for k in range(36):
        a = k * math.pi * 2 / 36
        r0 = 426 if k % 3 == 0 else 455
        r1 = 516
        w_t = 8 if k % 3 == 0 else 4
        p0 = (cx + math.cos(a) * r0, cy + math.sin(a) * r0)
        p1 = (cx + math.cos(a) * r1, cy + math.sin(a) * r1)
        dr.line([p0, p1], fill=gold_hi if k % 3 == 0 else gold_mid, width=w_t)
        db.line([p0, p1], fill=124, width=w_t + 3)

    for sign in (-1, 1):
        spear = [
            (cx, cy + sign * 1160), (cx + 42, cy + sign * 780), (cx + 18, cy + sign * 560),
            (cx - 18, cy + sign * 560), (cx - 42, cy + sign * 780),
        ]
        dr.polygon(spear, fill=ivory, outline=gold_hi)
        dr.line(spear + [spear[0]], fill=gold_hi, width=10)
        db.polygon(spear, fill=126)
        ty = cy + sign * 920
        dia = [(cx, ty - 95), (cx + 76, ty), (cx, ty + 95), (cx - 76, ty)]
        dr.polygon(dia, outline=gold_hi, width=10)
        db.polygon(dia, outline=126, width=14)
        cdia = [(cx, ty - 42), (cx + 30, ty), (cx, ty + 42), (cx - 30, ty)]
        dr.polygon(cdia, fill=core_col)
        de.polygon(cdia, fill=215)

    for sx in (-1, 1):
        for y_off, length, w_f in [(-210, 620, 44), (-90, 710, 52), (40, 650, 46), (170, 540, 38), (290, 400, 30)]:
            feather = [
                (cx + sx * 190, cy + y_off * 0.45),
                (cx + sx * (190 + length * 0.55), cy + y_off - 45),
                (cx + sx * (190 + length), cy + y_off - 95),
                (cx + sx * (190 + length * 0.58), cy + y_off + w_f),
            ]
            dr.polygon(feather, fill=(28, 38, 66), outline=gold_hi)
            dr.line(feather + [feather[0]], fill=gold_hi, width=9)
            db.polygon(feather, fill=124)

    star_pts = [
        (cx + math.cos(k * math.pi / 8 - math.pi / 2) * (310 if k % 2 == 0 else 128),
         cy + math.sin(k * math.pi / 8 - math.pi / 2) * (310 if k % 2 == 0 else 128))
        for k in range(16)
    ]
    dr.polygon(star_pts, fill=(20, 28, 52), outline=gold_hi)
    dr.line(star_pts + [star_pts[0]], fill=gold_hi, width=12)
    db.polygon(star_pts, fill=128)

    core_pts = [(cx, cy - 120), (cx + 76, cy), (cx, cy + 120), (cx - 76, cy)]
    dr.polygon(core_pts, fill=core_col, outline=ivory)
    dr.line(core_pts + [core_pts[0]], fill=gold_hi, width=8)
    de.polygon(core_pts, fill=255)

    rev_im = img.resize((W, H), Image.Resampling.LANCZOS)
    rev = np.asarray(rev_im, dtype=np.float32) / 255.0
    slash_l = np.asarray(slash_im.resize((W, H), Image.Resampling.BILINEAR), dtype=np.float32) / 255.0
    bone_l = np.asarray(bone_im.resize((W, H), Image.Resampling.BILINEAR), dtype=np.float32) / 255.0
    eye_l = np.asarray(eye_im.resize((W, H), Image.Resampling.BILINEAR), dtype=np.float32) / 255.0
    g_chan = np.clip(bone_l * 128.0 + eye_l * 127.0, 0.0, 255.0) / 255.0

    ang = np.arctan2(v, u)
    bone_edge = np.asarray(
        Image.fromarray((bone_l * 255).astype(np.uint8))
        .filter(ImageFilter.FIND_EDGES)
        .filter(ImageFilter.GaussianBlur(2.2)),
        dtype=np.float32,
    ) / 255.0
    w_run = np.clip(bone_edge * 2.2, 0.0, 1.0)
    b_chan = (128.0 + 127.0 * w_run * np.cos(ang)) / 255.0
    a_chan = (128.0 + 127.0 * w_run * np.sin(ang)) / 255.0
    finish = np.stack([slash_l, g_chan, b_chan, a_chan], axis=-1).astype(np.float32)
    return rev, finish


def sample_bilinear(img: np.ndarray, uv_x: np.ndarray, uv_y: np.ndarray) -> np.ndarray:
    hh, ww = img.shape[:2]
    fx = np.clip(uv_x, 0.0, 1.0) * (ww - 1)
    fy = np.clip(uv_y, 0.0, 1.0) * (hh - 1)
    x0 = np.floor(fx).astype(np.int32)
    y0 = np.floor(fy).astype(np.int32)
    x1 = np.minimum(x0 + 1, ww - 1)
    y1 = np.minimum(y0 + 1, hh - 1)
    dx = (fx - x0)[..., None] if img.ndim == 3 else (fx - x0)
    dy = (fy - y0)[..., None] if img.ndim == 3 else (fy - y0)
    c00 = img[y0, x0]
    c10 = img[y0, x1]
    c01 = img[y1, x0]
    c11 = img[y1, x1]
    return (c00 * (1 - dx) + c10 * dx) * (1 - dy) + (c01 * (1 - dx) + c11 * dx) * dy


def render_preview_atlas(
    tex: dict[str, np.ndarray],
    face_uv: tuple[float, float, float],
    theme: dict[str, Any],
    depth_scale: float,
    foil_intensity: float,
    shadow_strength: float,
) -> tuple[Image.Image, dict[str, Any]]:
    """
    Pure-NumPy perspective-projected 3D shadow-box parallax + holographic foil renderer.
    Produces a seamless 36-frame (6x6, 300x450 exact 2:3, 12fps = 3.0s) full-bleed Canvas sprite sheet.
    """
    cols, rows, fw, fh, fps = 6, 6, 300, 450, 12
    total = cols * rows

    # Downsample textures once to 384x576; resize RGBA data channels independently so Pillow never premultiplies RGB by Alpha!
    sw, sh = 384, 576
    def down(a: np.ndarray) -> np.ndarray:
        if a.shape[-1] == 4:
            chans = [
                np.asarray(
                    Image.fromarray((np.clip(a[..., c], 0.0, 1.0) * 255.0).astype(np.uint8)).resize(
                        (sw, sh), Image.Resampling.BILINEAR
                    ),
                    dtype=np.float32,
                )
                / 255.0
                for c in range(4)
            ]
            return np.stack(chans, axis=-1)
        im = Image.fromarray((np.clip(a, 0.0, 1.0) * 255.0).astype(np.uint8))
        return np.asarray(im.resize((sw, sh), Image.Resampling.LANCZOS), dtype=np.float32) / 255.0

    t_print = down(tex["print"])
    t_bg = down(tex["background"])
    t_repair = down(tex["repair"])
    t_mask = down(tex["mask"])
    t_light = down(tex["light"])
    t_phase = down(tex["phase"])

    # Precompute studio backdrop
    yy, xx = np.mgrid[0:fh, 0:fw].astype(np.float32)
    nx = (xx + 0.5) / fw * 2.0 - 1.0
    ny = 1.0 - (yy + 0.5) / fh * 2.0
    asp = fw / fh
    sx = nx * asp
    rad = np.hypot(sx, ny)
    studio_bg = np.zeros((fh, fw, 3), dtype=np.float32)
    t_v = smoothstep(0.08, 1.05, rad)
    studio_bg[..., 0] = 0.068 * (1 - t_v) + 0.018 * t_v
    studio_bg[..., 1] = 0.084 * (1 - t_v) + 0.022 * t_v
    studio_bg[..., 2] = 0.145 * (1 - t_v) + 0.044 * t_v
    cool_aura = np.exp(-np.hypot(sx + 0.24, ny + 0.12) * 2.6)[..., None]
    warm_aura = np.exp(-np.hypot(sx - 0.22, ny - 0.18) * 2.5)[..., None]
    acc_cool = np.array(theme["accentCool"], dtype=np.float32)
    acc_warm = np.array(theme["accentWarm"], dtype=np.float32)
    studio_bg += acc_cool * cool_aura * 0.12 + acc_warm * warm_aura * 0.08
    # Subtle studio horizon floor gradient at bottom
    floor_m = smoothstep(-0.62, -0.96, ny)[..., None]
    studio_bg = studio_bg * (1.0 - floor_m * 0.25) + np.array([0.04, 0.05, 0.08], dtype=np.float32) * (floor_m * 0.35)

    # Tight full-bleed camera framing: card fills ~92-97% of 2:3 frame without clipping corners at peak yaw
    fov_y = math.radians(36.0)
    tan_h = math.tan(fov_y * 0.5)
    cam_pos = np.array([0.0, 0.0, 2.72], dtype=np.float32)
    # Ray directions per pixel in camera/world space (camera looks along -Z)
    ray_x = nx * asp * tan_h
    ray_y = ny * tan_h
    ray_z = np.full_like(ray_x, -1.0)
    ray_len = np.sqrt(ray_x * ray_x + ray_y * ray_y + ray_z * ray_z)
    rd_w = np.stack([ray_x / ray_len, ray_y / ray_len, ray_z / ray_len], axis=-1)  # (fh, fw, 3)

    card_hw, card_hh, card_th = 0.54, 0.81, 0.024
    fu, fv, fstr = face_uv

    # Fixed sparkle lattice in card UV
    atlas = Image.new("RGB", (cols * fw, rows * fh), (12, 16, 26))
    frames_meta: list[dict[str, Any]] = []

    for idx in range(total):
        ph = (idx / total) * math.pi * 2.0
        yaw = math.radians(14.5 * math.sin(ph))
        pitch = math.radians(3.0 + 2.5 * math.sin(ph * 2.0))
        bob_y = 0.008 * math.sin(ph)

        cy, sy = math.cos(yaw), math.sin(yaw)
        cx, sx_r = math.cos(pitch), math.sin(pitch)
        # Rotation matrix R = Ry(yaw) @ Rx(pitch)
        R = np.array([
            [cy, sy * sx_r, sy * cx],
            [0.0, cx, -sx_r],
            [-sy, cy * sx_r, cy * cx],
        ], dtype=np.float32)
        Rt = R.T
        center = np.array([0.0, bob_y, 0.0], dtype=np.float32)

        # Transform camera origin & rays into card-local space
        ro_l = Rt @ (cam_pos - center)
        rd_l = rd_w @ R  # since (Rt @ v) = v @ R

        frame_rgb = studio_bg.copy()

        # Soft drop shadow on studio floor below the card
        shadow_d = np.hypot((sx - 0.08 * math.sin(yaw)) * 1.45, (ny + 0.88) * 5.2)
        frame_rgb *= 1.0 - 0.52 * np.exp(-shadow_d * shadow_d * 1.8)[..., None]

        # Intersect brushed-gold side edge first (x = +card_hw or -card_hw depending on yaw)
        edge_side = -card_hw if ro_l[0] < 0 else card_hw
        denom_x = rd_l[..., 0]
        t_edge = np.where(np.abs(denom_x) > 1e-5, (edge_side - ro_l[0]) / (denom_x + 1e-9), -1.0)
        ey = ro_l[1] + t_edge * rd_l[..., 1]
        ez = ro_l[2] + t_edge * rd_l[..., 2]
        hit_edge = (t_edge > 0.1) & (np.abs(ey) <= card_hh - 0.036) & (np.abs(ez) <= card_th)
        if np.any(hit_edge):
            stripe = 0.5 + 0.5 * np.cos(ey * 22.0 + math.sin(ph) * 4.0)
            brass = np.zeros_like(frame_rgb)
            brass[..., 0] = 0.45 + 0.52 * stripe
            brass[..., 1] = 0.32 + 0.48 * stripe
            brass[..., 2] = 0.14 + 0.28 * stripe
            frame_rgb = np.where(hit_edge[..., None], brass, frame_rgb)

        # Intersect front card plane z = +card_th
        denom_z = rd_l[..., 2]
        t_front = np.where(np.abs(denom_z) > 1e-5, (card_th - ro_l[2]) / (denom_z + 1e-9), -1.0)
        lx = ro_l[0] + t_front * rd_l[..., 0]
        ly = ro_l[1] + t_front * rd_l[..., 1]
        hit = (t_front > 0.1) & (np.abs(lx) <= card_hw) & (np.abs(ly) <= card_hh)

        if np.any(hit):
            # Rounded card corners (radius ~ 0.045 in local units)
            qx = np.maximum(np.abs(lx) - (card_hw - 0.042), 0.0)
            qy = np.maximum(np.abs(ly) - (card_hh - 0.042), 0.0)
            corner_d = np.hypot(qx, qy)
            card_alpha = np.where(hit, smoothstep(0.045, 0.036, corner_d), 0.0)
            active = card_alpha > 0.005

            bu = np.clip((lx[active] / card_hw) * 0.5 + 0.5, 0.0, 1.0)
            bv = np.clip(0.5 - (ly[active] / card_hh) * 0.5, 0.0, 1.0)

            # Card-local view vector from point to camera
            vx = ro_l[0] - lx[active]
            vy = ro_l[1] - ly[active]
            vz = np.maximum(ro_l[2] - card_th, 0.25)
            vlen = np.sqrt(vx * vx + vy * vy + vz * vz)
            vx, vy, vz = vx / vlen, vy / vlen, vz / vlen

            eye_x = float(ro_l[0] / (np.linalg.norm(ro_l) + 1e-6))
            eye_y = float(ro_l[1] / (np.linalg.norm(ro_l) + 1e-6))

            ray_ux = (-vx / np.maximum(vz, 0.42)) * depth_scale
            ray_uy = (vy / np.maximum(vz, 0.42)) * 0.667 * depth_scale

            uv_frame_x, uv_frame_y = bu, bv
            uv_weap_x = np.clip(bu + ray_ux * 0.015, 0.002, 0.998)
            uv_weap_y = np.clip(bv + ray_uy * 0.015, 0.002, 0.998)
            uv_fig_x = np.clip(bu + ray_ux * 0.036, 0.002, 0.998)
            uv_fig_y = np.clip(bv + ray_uy * 0.036, 0.002, 0.998)
            uv_bg_x = np.clip((bu - 0.5) * 0.92 + 0.5 + ray_ux * 0.095, 0.002, 0.998)
            uv_bg_y = np.clip((bv - 0.5) * 0.92 + 0.5 + ray_uy * 0.095, 0.002, 0.998)

            m_fig = sample_bilinear(t_mask, uv_fig_x, uv_fig_y)
            m_weap = sample_bilinear(t_mask, uv_weap_x, uv_weap_y)
            m_frame = sample_bilinear(t_mask, uv_frame_x, uv_frame_y)
            a_fig = m_fig[..., 0:1]
            a_weap = m_weap[..., 1:2]
            a_chips = m_weap[..., 2:3]
            a_frame = m_frame[..., 3:4]

            # Multi-band rainbow holographic beams
            px_c = (bu - 0.5)
            py_c = (0.5 - bv) * 1.5
            hu = px_c * 0.84 - py_c * 0.54 + eye_x * 1.48 + eye_y * 0.95
            hv = px_c * 0.54 + py_c * 0.84 - eye_x * 0.82 + eye_y * 1.28
            beam = (
                np.exp2(-((hu - 0.06) * 4.2) ** 2)
                + 0.72 * np.exp2(-((hu + 0.56) * 5.6) ** 2)
                + 0.55 * np.exp2(-((hu - 0.62) * 6.0) ** 2)
            )[..., None]
            ang_r = 6.2831853 * (1.38 * hu + 0.44 * hv + 0.15)
            rainbow = 0.52 + 0.48 * np.stack(
                [np.cos(ang_r), np.cos(ang_r + 2.094395), np.cos(ang_r + 4.18879)], axis=-1
            )

            # 1. Clean deep backdrop + ambient foil
            col = sample_bilinear(t_bg, uv_bg_x, uv_bg_y) * 0.96
            l_bg = sample_bilinear(t_light, uv_bg_x, uv_bg_y)[..., 0:1]
            col += (acc_cool * 0.52 + rainbow * 0.48) * l_bg * (0.12 + 0.42 * beam) * foil_intensity

            # 2. Floating 3D drop shadow on backdrop
            sh_x = np.clip(uv_fig_x - ray_ux * 0.022 - 0.016, 0.002, 0.998)
            sh_y = np.clip(uv_fig_y - ray_uy * 0.022 + 0.022, 0.002, 0.998)
            m_sh0 = sample_bilinear(t_mask, sh_x, sh_y)
            m_sh1 = sample_bilinear(t_mask, np.clip(sh_x + 0.012, 0.002, 0.998), np.clip(sh_y + 0.008, 0.002, 0.998))
            fig_sh = (
                np.maximum(m_sh0[..., 0], m_sh0[..., 1]) * 0.55
                + np.maximum(m_sh1[..., 0], m_sh1[..., 1]) * 0.45
            )[..., None]
            col *= 1.0 - fig_sh * shadow_strength * min(1.25, depth_scale)

            # 3. Character plate (repair.png)
            fig_col = sample_bilinear(t_repair, uv_fig_x, uv_fig_y)
            col = col * (1.0 - a_fig) + fig_col * a_fig

            # 4. Foreground weapon + shadow on character
            wsh_x = np.clip(uv_weap_x - ray_ux * 0.016 + 0.006, 0.002, 0.998)
            wsh_y = np.clip(uv_weap_y - ray_uy * 0.016 + 0.008, 0.002, 0.998)
            weap_sh = sample_bilinear(t_mask, wsh_x, wsh_y)[..., 1:2] * (1.0 - a_weap)
            col *= 1.0 - weap_sh * 0.28
            weap_col = sample_bilinear(t_print, uv_weap_x, uv_weap_y)
            col = col * (1.0 - a_weap) + weap_col * a_weap
            col = col * (1.0 - a_chips * (1.0 - a_frame)) + weap_col * (a_chips * (1.0 - a_frame))

            # 5. Inner border shadow + locked z=0 frame
            fw_x = np.clip(bu - ray_ux * 0.020 + 0.005, 0.002, 0.998)
            fw_y = np.clip(bv - ray_uy * 0.020 + 0.007, 0.002, 0.998)
            frame_in_sh = sample_bilinear(t_mask, fw_x, fw_y)[..., 3:4] * (1.0 - a_frame)
            col *= 1.0 - frame_in_sh * 0.24
            frame_col = sample_bilinear(t_print, uv_frame_x, uv_frame_y)
            col = col * (1.0 - a_frame) + frame_col * a_frame

            # 6. Multi-layer holographic foil & sparkles (face protected!)
            l_fig = sample_bilinear(t_light, uv_fig_x, uv_fig_y)[..., 1:2]
            l_weap = sample_bilinear(t_light, uv_weap_x, uv_weap_y)[..., 2:3]
            l_frame = sample_bilinear(t_light, uv_frame_x, uv_frame_y)[..., 3:4]
            ph_frame = sample_bilinear(t_phase, uv_frame_x, uv_frame_y)[..., 0:1]

            face_d = np.hypot((uv_fig_x - fu) * 1.15, (uv_fig_y - fv) * 1.48)
            face_keep = (1.0 - fstr * (1.0 - smoothstep(0.09, 0.16, face_d)))[..., None]

            weap_foil = l_weap * a_weap * (1.0 - a_frame * 0.85)
            col += (acc_cool * 0.44 + rainbow * 0.56) * weap_foil * (0.22 + 0.82 * beam) * foil_intensity

            fig_foil = l_fig * a_fig * (1.0 - a_frame) * face_keep
            col += (acc_warm * 0.55 + rainbow * 0.45) * fig_foil * (0.14 + 0.56 * beam) * foil_intensity

            frame_pulse = 0.5 + 0.5 * np.sin(ph_frame * 12.56637 - ph * 2.0)
            frame_foil = l_frame * a_frame
            col += (acc_warm * 0.52 + rainbow * 0.48) * frame_foil * (0.26 + 0.72 * beam + 0.24 * frame_pulse) * foil_intensity

            # Subtle specular prism sheen across glossy card laminate
            lam_sheen = np.exp2(-((hu - 0.08) * 6.5) ** 2)[..., None] * 0.085 * foil_intensity * face_keep
            col += (rainbow * 0.6 + 0.4) * lam_sheen

            # Twinkling micro-sparkles
            gx = np.floor(bu * 42.0)
            gy = np.floor(bv * 63.0)
            fx_g = (bu * 42.0) - gx - 0.5
            fy_g = (bv * 63.0) - gy - 0.5
            h1 = np.mod(np.sin(gx * 127.1 + gy * 311.7) * 43758.5453, 1.0)
            h2 = np.mod(np.sin((gx + 19.3) * 127.1 + (gy + 19.3) * 311.7) * 43758.5453, 1.0)
            glint = np.power(np.maximum(0.0, 0.5 + 0.5 * np.cos(h1 * 6.283185 + eye_x * 4.2 - eye_y * 3.5)), 10.0)
            dot_m = smoothstep(0.42, 0.08, np.hypot(fx_g, fy_g))
            spark = (glint * dot_m * (h2 > 0.66))[..., None]
            spark_w = 0.60 * weap_foil + 0.50 * frame_foil + 0.35 * a_chips + 0.16 * l_bg
            col += (np.array([1.0, 0.96, 0.84], dtype=np.float32) * 0.65 + rainbow * 0.35) * spark * spark_w * 1.35 * foil_intensity

            col = np.clip(col, 0.0, 1.0)
            alpha_a = card_alpha[active][..., None]
            frame_rgb[active] = frame_rgb[active] * (1.0 - alpha_a) + col * alpha_a

            # Subtle mirrored card reflection on studio floor below y = 330
            refl_h = 54
            src_strip = frame_rgb[fh - refl_h - 30 : fh - 30, :][::-1]
            fade = np.linspace(0.24, 0.0, refl_h, dtype=np.float32)[:, None, None]
            dst_slice = frame_rgb[fh - refl_h :, :]
            frame_rgb[fh - refl_h :, :] = np.clip(dst_slice + src_strip * fade, 0.0, 1.0)

        frame_im = Image.fromarray((np.clip(frame_rgb, 0.0, 1.0) * 255.0).astype(np.uint8))
        cx_cell = (idx % cols) * fw
        cy_cell = (idx // cols) * fh
        atlas.paste(frame_im, (cx_cell, cy_cell))
        frames_meta.append(
            {
                "index": idx,
                "time": round(idx / fps, 3),
                "x": cx_cell,
                "y": cy_cell,
                "width": fw,
                "height": fh,
            }
        )

    frame_set_info = {
        "fps": fps,
        "frameCount": total,
        "width": cols * fw,
        "height": rows * fh,
        "columns": cols,
        "rows": rows,
        "autoPlay": True,
        "frames": frames_meta,
    }
    return atlas, frame_set_info


def load_ui_font(size: int) -> tuple[Any, bool]:
    candidates = [
        "/System/Library/Fonts/Hiragino Sans GB.ttc",
        "/System/Library/Fonts/STHeiti Medium.ttc",
        "/System/Library/Fonts/PingFang.ttc",
        "/Library/Fonts/Arial Unicode.ttf",
        "C:/Windows/Fonts/msyh.ttc",
        "C:/Windows/Fonts/simhei.ttf",
        "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
        "/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc",
    ]
    for path in candidates:
        if os.path.exists(path):
            try:
                return ImageFont.truetype(path, size), True
            except Exception:
                pass
    return ImageFont.load_default(), False


def render_layers_overview(
    tex: dict[str, np.ndarray],
    face_uv: tuple[float, float, float],
    extra_face_uvs: list[tuple[float, float]] | None = None,
) -> Image.Image:
    """Create a crisp 3:4 (960x1280) 2x2 visual layer breakdown sheet with clear Chinese labels."""
    out_w, out_h = 960, 1280
    pw, ph = 350, 525
    gap_x, gap_y = 64, 72
    pad_x = (out_w - (pw * 2 + gap_x)) // 2
    pad_top = 96
    sheet = Image.new("RGB", (out_w, out_h), (14, 18, 28))
    dr = ImageDraw.Draw(sheet)

    title_font, has_cjk = load_ui_font(26)
    label_font, _ = load_ui_font(19)
    sub_font, _ = load_ui_font(15)

    header = "5 层真景深拆解（L1-L5 视差 + 鎏金卡背）" if has_cjk else "3D FOIL CARD 5-LAYER BREAKDOWN"
    dr.text((pad_x, 26), header, fill=(253, 230, 138), font=title_font)

    def to_card(arr: np.ndarray) -> Image.Image:
        return Image.fromarray((np.clip(arr, 0.0, 1.0) * 255.0).astype(np.uint8)).resize(
            (pw, ph), Image.Resampling.LANCZOS
        )

    # Panel 1: Clean Backdrop
    p1 = to_card(tex["background"])

    # Panel 2: Foreground Matte over dark checkerboard
    yy, xx = np.mgrid[0:H, 0:W]
    chk = (((xx // 32) + (yy // 32)) % 2).astype(np.float32)
    chk_rgb = np.stack([0.10 + 0.06 * chk, 0.12 + 0.06 * chk, 0.17 + 0.07 * chk], axis=-1)
    fig_a = tex["mask"][..., 0:1]
    p2 = to_card(chk_rgb * (1.0 - fig_a) + tex["repair"] * fig_a)

    # Panel 3: Color-coded 4-channel Depth Mask
    m = tex["mask"]
    mask_vis = np.zeros((H, W, 3), dtype=np.float32) + 0.06
    mask_vis += m[..., 0:1] * np.array([0.85, 0.28, 0.36], dtype=np.float32)
    mask_vis += m[..., 1:2] * np.array([0.16, 0.88, 0.98], dtype=np.float32)
    mask_vis += m[..., 2:3] * np.array([0.66, 0.42, 1.00], dtype=np.float32)
    mask_vis += m[..., 3:4] * np.array([1.00, 0.80, 0.24], dtype=np.float32)
    p3 = to_card(mask_vis)

    # Panel 4: Holographic Light Map + Face Guard Ring
    lt = tex["light"]
    light_vis = np.zeros((H, W, 3), dtype=np.float32) + 0.05
    light_vis += lt[..., 0:1] * np.array([0.24, 0.48, 0.92], dtype=np.float32)
    light_vis += lt[..., 1:2] * np.array([0.98, 0.76, 0.28], dtype=np.float32)
    light_vis += lt[..., 2:3] * np.array([0.22, 0.95, 1.00], dtype=np.float32)
    light_vis += lt[..., 3:4] * np.array([1.00, 0.88, 0.42], dtype=np.float32)
    p4 = to_card(light_vis)
    fu, fv, fstr = face_uv
    if fstr > 0.05:
        d4 = ImageDraw.Draw(p4)
        rx, ry = int(round(pw * 0.13)), int(round(ph * 0.10))
        for pfu, pfv in [(fu, fv), *(extra_face_uvs or [])]:
            cx_f, cy_f = int(round(pfu * pw)), int(round(pfv * ph))
            d4.ellipse([cx_f - rx, cy_f - ry, cx_f + rx, cy_f + ry], outline=(74, 222, 128), width=4)

    panels = [
        ("1. 深景背景（最远层）" if has_cjk else "1. Clean Backdrop", p1, (125, 211, 252)),
        ("2. 抠出主角（悬浮中层）" if has_cjk else "2. Hero Matte", p2, (248, 113, 113)),
        ("3. 景深分层（红主角·蓝武器·金框）" if has_cjk else "3. Depth Masks", p3, (251, 191, 36)),
        ("4. 镭射高光（绿圈护脸防过曝）" if has_cjk else "4. Foil Light & Face Guard", p4, (74, 222, 128)),
    ]
    for i, (label, im_card, accent) in enumerate(panels):
        col_i = i % 2
        row_i = i // 2
        x0 = pad_x + col_i * (pw + gap_x)
        y0 = pad_top + row_i * (ph + gap_y)
        dr.rounded_rectangle([x0 - 3, y0 - 3, x0 + pw + 3, y0 + ph + 3], radius=10, outline=(54, 66, 92), width=2)
        dr.rectangle([x0, y0 - 32, x0 + 8, y0 - 10], fill=accent)
        dr.text((x0 + 16, y0 - 33), label, fill=(226, 232, 240), font=label_font)
        sheet.paste(im_card, (x0, y0))

    footer = (
        "自动产出 8 张 1024×1536 贴图 · WebGL2 交互预览 · UrhoX 原生 BLGL Shader 套件"
        if has_cjk
        else "Outputs: 8x 1024x1536 textures · WebGL2 interactive viewer · UrhoX BLGL kit"
    )
    dr.text((pad_x, out_h - 38), footer, fill=(148, 163, 184), font=sub_font)
    return sheet


def render_template(src: str, mapping: dict[str, str]) -> str:
    out = src
    for k, v in mapping.items():
        out = out.replace("{{" + k + "}}", v)
    return out


def render_cyber_laser_plate(card_id: str, title: str) -> Image.Image:
    """
    Bake a crisp 1024x1536 RGB laser-engraving mask for native UrhoX cyber metallic cards:
      R = polished silver laser lines, side-rail markings, reticle & bottom info text
      G = anodized 5-tier header bar, big metallic title & accents
      B = dark engraved text cutout on top anodized bar
    """
    im = Image.new("RGB", (W, H), (0, 0, 0))
    dr = ImageDraw.Draw(im)

    cid = re.sub(r"^cyber_", "", card_id.strip()).replace("_", " ").upper() or "ALLOY"
    short_title = re.split(r"[·|]", title)[0].strip() or cid
    m_code = re.search(r"[A-Za-z]+[- ]?[0-9]+", short_title)
    mark = m_code.group(0) if m_code else cid

    foil = (255, 0, 0)
    anod = (0, 255, 0)
    ink = (0, 0, 255)

    def load_bold_font(sz: int):
        for fp in (
            "/System/Library/Fonts/Supplemental/Arial Black.ttf",
            "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
            "/System/Library/Fonts/Helvetica.ttc",
            "/System/Library/Fonts/Hiragino Sans GB.ttc",
        ):
            if os.path.exists(fp):
                try:
                    return ImageFont.truetype(fp, sz)
                except Exception:
                    pass
        return ImageFont.load_default()

    cjk_font, _ = load_ui_font(46)
    f_hdr = load_bold_font(28)
    f_sub = load_bold_font(25)
    f_mark = load_bold_font(40)
    f_big = load_bold_font(118)
    f_meta = load_bold_font(22)
    f_bot = load_bold_font(34)

    # Top anodized nameplate bar + dark cutout title
    dr.rectangle([0, 0, W, 74], fill=anod)
    dr.text((295, 22), "TITANIUM   /   LIMITED SERIES", fill=ink, font=f_hdr)

    # Crisp outer laser frame border + chamfered top corners
    dr.line([(56, 1396), (56, 124), (90, 90), (934, 90), (968, 124), (968, 1396), (56, 1396)], fill=(190, 0, 0), width=3)
    for i in range(8):
        dr.line([(86 + i * 22, 118), (120 + i * 22, 154)], fill=foil, width=8)
    dr.line([(272, 146), (710, 146), (744, 112), (942, 112)], fill=foil, width=4)
    dr.text((312, 112), "METAL SERIES", fill=foil, font=f_sub)
    dr.text((742, 124), mark, fill=anod, font=f_mark)

    # Big italicized metallic class name (ASSASSIN / MARKSMAN / GUARDIAN)
    txt_w = dr.textbbox((0, 0), cid, font=f_big)[2]
    scale_x = min(1.0, 840.0 / max(1, txt_w))
    big_layer = Image.new("L", (W, 180), 0)
    ImageDraw.Draw(big_layer).text((64, 18), cid, fill=255, font=f_big)
    if scale_x < 0.99:
        big_layer = big_layer.resize((max(1, int(W * scale_x)), 180), Image.Resampling.LANCZOS)
        padded = Image.new("L", (W, 180), 0)
        padded.paste(big_layer, ((W - big_layer.width) // 2, 0))
        big_layer = padded
    # Shear slightly for sporty metallic italic slant
    big_layer = big_layer.transform(big_layer.size, Image.Transform.AFFINE, (1, 0.22, -26, 0, 1, 0), resample=Image.Resampling.BILINEAR)
    im_arr = np.asarray(im, dtype=np.uint8).copy()
    g_slice = np.asarray(big_layer, dtype=np.uint8)
    im_arr[186 : 186 + 180, :, 1] = np.maximum(im_arr[186 : 186 + 180, :, 1], g_slice)
    im = Image.fromarray(im_arr)
    dr = ImageDraw.Draw(im)

    # Right-side instrument circuit traces & circular reticle stamp
    for i in range(5):
        ox = 640 + i * 17
        dr.line([(ox, 456), (ox + 112, 456), (ox + 156, 500), (ox + 156, 720), (ox + 72, 804)], fill=(96, 0, 0), width=3)
    rcx, rcy, rr = 770, 910, 62
    dr.ellipse([rcx - rr, rcy - rr, rcx + rr, rcy + rr], outline=foil, width=4)
    for k in range(24):
        a = k * math.pi * 2 / 24
        r0 = rr - (14 if k % 3 == 0 else 8)
        dr.line([(rcx + math.cos(a) * r0, rcy + math.sin(a) * r0), (rcx + math.cos(a) * rr, rcy + math.sin(a) * rr)], fill=foil, width=3)
    dia = [(rcx, rcy - 30), (rcx + 30, rcy), (rcx, rcy + 30), (rcx - 30, rcy)]
    dr.polygon(dia, outline=anod, width=6)

    # Bottom sculpted laser info panel
    dr.line([(96, 1044), (904, 1044), (928, 1068), (928, 1344), (96, 1344), (96, 1044)], fill=(210, 0, 0), width=3)
    dr.line([(468, 1084), (468, 1304)], fill=foil, width=3)
    dr.text((500, 1094), short_title, fill=foil, font=cjk_font)
    dr.text((500, 1170), "BRUSHED CHROME", fill=anod, font=f_meta)
    dr.text((500, 1218), "LASER ENGRAVED", fill=foil, font=f_meta)
    for i in range(11):
        c_bar = anod if i % 2 == 0 else foil
        dr.line([(160 + i * 18, 1272), (186 + i * 18, 1312)], fill=c_bar, width=7)

    # Footer Ti / Ag metal mark & side-rail ticks
    dr.text((438, 1418), "Ti   /   Ag", fill=foil, font=f_bot)
    for sx in (56, 968):
        for ytick in range(420, 1020, 18):
            dr.line([(sx - 8, ytick), (sx + 8, ytick)], fill=anod if (ytick // 18) % 4 == 0 else foil, width=2)
    return im


SHARED_SYNC_TEXTURES = (
    "print.png",
    "background.png",
    "repair.png",
    "mask.png",
    "light.png",
    "phase.png",
    "reverse.png",
    "finish.png",
    "layers_mid.png",
)


def _sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def compute_qa_metrics(
    front: np.ndarray,
    bg: np.ndarray,
    mask: np.ndarray,
    light: np.ndarray,
) -> dict[str, float]:
    """Compute quantitative matte completeness & dark-void leakage metrics."""
    fig = mask[..., 0]
    blade = mask[..., 1]
    chips = mask[..., 2]
    frame = mask[..., 3]

    fig_ratio = round(float(np.mean(fig > 0.35)), 4)
    weap_ratio = round(float(np.mean(blade > 0.35)), 4)
    chips_ratio = round(float(np.mean(chips > 0.35)), 4)
    frame_ratio = round(float(np.mean(frame > 0.35)), 4)
    light_ratio = round(float(np.mean(np.max(light, axis=-1) > 0.25)), 4)

    max_rgb = front.max(axis=-1)
    fg_opaque = fig > 0.50
    fg_count = int(np.sum(fg_opaque))
    dark_void_ratio = round(
        float(np.sum(fg_opaque & (max_rgb < (22.0 / 255.0)))) / max(fg_count, 1),
        4,
    )

    diff = compute_diff_map(front, bg)
    interior = frame < 0.30
    strong_diff = interior & (diff > 0.22)
    strong_count = int(np.sum(strong_diff))
    if strong_count >= 120:
        covered = np.maximum.reduce([fig, blade, chips]) > 0.25
        print_diff_recall = round(float(np.sum(strong_diff & covered)) / strong_count, 4)
    else:
        print_diff_recall = 1.0

    return {
        "figureRatio": fig_ratio,
        "weaponRatio": weap_ratio,
        "chipsRatio": chips_ratio,
        "frameRatio": frame_ratio,
        "lightCoverage": light_ratio,
        "darkVoidRatio": dark_void_ratio,
        "printDiffRecall": print_diff_recall,
    }


def render_qa_triptych(
    front: np.ndarray,
    repair: np.ndarray,
    mask: np.ndarray,
    qa_metrics: dict[str, Any],
    title: str,
    attach_render_path: Path | None = None,
) -> Image.Image:
    """Render high-res 3-panel Ground-Truth QA sheet (Original | Bright-Blue Matte | Render or 4-Ch Mask)."""
    pw, ph, hdr = 540, 810, 56
    canvas = Image.new("RGB", (pw * 3, ph + hdr), (14, 17, 24))
    draw = ImageDraw.Draw(canvas)
    font, _ = load_ui_font(18)

    # Panel 1: Ground-truth original artwork
    p1 = Image.fromarray((np.clip(front, 0.0, 1.0) * 255.0).astype(np.uint8)).resize(
        (pw, ph), Image.Resampling.LANCZOS
    )

    # Panel 2: Foreground matte over high-contrast bright sky blue (#3C82BE) to expose black voids / missing limbs
    alpha_fg = np.clip(np.maximum(mask[..., 0], mask[..., 1]), 0.0, 1.0)[..., None]
    blue_bg = np.array([60.0 / 255.0, 130.0 / 255.0, 190.0 / 255.0], dtype=np.float32)[None, None, :]
    matte_comp = repair * alpha_fg + blue_bg * (1.0 - alpha_fg)
    p2 = Image.fromarray((np.clip(matte_comp, 0.0, 1.0) * 255.0).astype(np.uint8)).resize(
        (pw, ph), Image.Resampling.LANCZOS
    )

    # Panel 3: Attached live render if provided; otherwise color-coded 4-channel mask breakdown
    if attach_render_path and attach_render_path.exists():
        p3 = Image.open(attach_render_path).convert("RGB").resize((pw, ph), Image.Resampling.LANCZOS)
        p3_label = "3. Live Render (Ground-Truth Compare)"
    else:
        r_ch, g_ch, b_ch, a_ch = mask[..., 0], mask[..., 1], mask[..., 2], mask[..., 3]
        vis = np.zeros((mask.shape[0], mask.shape[1], 3), dtype=np.float32)
        vis[..., 0] = np.clip(r_ch * 0.88 + b_ch * 0.95 + a_ch * 0.65, 0.0, 1.0)
        vis[..., 1] = np.clip(r_ch * 0.88 + g_ch * 0.95 + b_ch * 0.85, 0.0, 1.0)
        vis[..., 2] = np.clip(r_ch * 0.90 + g_ch * 0.95 + a_ch * 0.90, 0.0, 1.0)
        p3 = Image.fromarray((vis * 255.0).astype(np.uint8)).resize((pw, ph), Image.Resampling.LANCZOS)
        p3_label = "3. Mask Overlay (R=Fig G=Weap B=Chips A=Frame)"

    canvas.paste(p1, (0, hdr))
    canvas.paste(p2, (pw, hdr))
    canvas.paste(p3, (pw * 2, hdr))

    # Divider lines + non-overlapping clipped metrics header
    font, _ = load_ui_font(15)
    dv = qa_metrics.get("darkVoidRatio", 0.0)
    rc = qa_metrics.get("printDiffRecall", 1.0)
    sync_tag = "SYNC=OK" if qa_metrics.get("textureSyncOk", True) else "SYNC=FAIL"
    ph_tag = f"PH={qa_metrics.get('unresolvedPlaceholders', 0)}"
    short_title = title[:14] + ("…" if len(title) > 14 else "")
    headers = [
        (0, f"1. Original Art | {short_title}", (238, 244, 255)),
        (
            pw,
            f"2. Bright-Blue Matte | darkVoid={dv:.1%} recall={rc:.1%}",
            (255, 190, 110) if (dv > 0.06 or rc < 0.72) else (150, 240, 190),
        ),
        (pw * 2, f"{p3_label[:30]} | {sync_tag} {ph_tag}", (210, 224, 248)),
    ]
    for hx, htext, hcol in headers:
        draw.rectangle([(hx, 0), (hx + pw - 2, hdr - 1)], fill=(14, 17, 24))
        draw.text((hx + 12, 16), htext, fill=hcol, font=font)
    draw.line([(pw, 0), (pw, ph + hdr)], fill=(45, 55, 76), width=2)
    draw.line([(pw * 2, 0), (pw * 2, ph + hdr)], fill=(45, 55, 76), width=2)
    return canvas


def render_5layers_sheet(tex: dict[str, np.ndarray]) -> Image.Image:
    """Render 5-panel L1~L5 true-depth breakdown sheet for workflow & user inspection."""
    pw, ph, hdr, gap = 280, 420, 46, 12
    cols = 5
    w = cols * pw + (cols + 1) * gap
    h = ph + hdr + gap * 2
    canvas = Image.new("RGB", (w, h), (12, 15, 22))
    draw = ImageDraw.Draw(canvas)
    font, _ = load_ui_font(15)

    bg = tex["background"][..., :3]
    rep = tex["repair"][..., :3]
    mask = tex["mask"]
    light = tex["light"][..., :3]
    mid = tex.get("layers_mid")
    if mid is None:
        mid = np.zeros((bg.shape[0], bg.shape[1], 3), dtype=np.float32)
    else:
        mid = mid[..., :3]

    slate = np.array([22 / 255.0, 27 / 255.0, 40 / 255.0], dtype=np.float32)[None, None, :]
    sky = np.array([48 / 255.0, 108 / 255.0, 168 / 255.0], dtype=np.float32)[None, None, :]

    # L1: Clean deep background
    l1 = bg
    # L2: Mid-far atmospheric depth layer (background halo excluding core hero)
    l4_a = np.clip(np.maximum(mask[..., 0:1], mask[..., 1:2]), 0.0, 1.0)
    l2_a = np.clip(mid[..., 0:1] * (1.0 - l4_a * 0.85) * 1.45, 0.0, 1.0)
    l2 = rep * l2_a + slate * (1.0 - l2_a)
    # L3: Mid-near decorative props, rose/frame border & floating chips (excluding hero)
    l3_a = np.clip(
        np.maximum(np.maximum(mid[..., 1:2], mask[..., 2:3]), mask[..., 3:4] * 0.9) * (1.0 - l4_a * 0.75) * 1.35,
        0.0,
        1.0,
    )
    l3 = rep * l3_a + slate * (1.0 - l3_a)
    # L4: Primary hero / weapon cutout over high-contrast blue matte
    l4 = rep * l4_a + sky * (1.0 - l4_a)
    # L5: Foreground specular sparkle, weapon glow & prismatic stardust (gold-cyan studio tone)
    spec = np.clip(light[..., 0:1] * 0.55 + light[..., 1:2] * 0.85 + mask[..., 1:2] * 0.75 + mask[..., 3:4] * 0.55, 0.0, 1.0)
    l5_tint = np.concatenate([
        np.clip(spec * 1.05 + mask[..., 3:4] * 0.45, 0.0, 1.0),
        np.clip(spec * 0.92 + mask[..., 1:2] * 0.35, 0.0, 1.0),
        np.clip(spec * 0.78 + mask[..., 1:2] * 0.55, 0.0, 1.0),
    ], axis=-1)
    l5 = np.clip(l5_tint * (0.25 + 0.75 * spec) + slate * (1.0 - spec * 0.85), 0.0, 1.0)

    panels = [
        ("L1 远景深景底图", l1, (165, 210, 255)),
        ("L2 中远氛围层", l2, (180, 195, 245)),
        ("L3 漂浮装饰/中景", l3, (235, 200, 130)),
        ("L4 主体精抠层", l4, (135, 238, 195)),
        ("L5 前景星尘与锋光", l5, (255, 212, 125)),
    ]
    for i, (label, arr, col) in enumerate(panels):
        x = gap + i * (pw + gap)
        im = Image.fromarray((np.clip(arr, 0.0, 1.0) * 255.0).astype(np.uint8)).resize(
            (pw, ph), Image.Resampling.LANCZOS
        )
        canvas.paste(im, (x, hdr))
        draw.rectangle([(x, hdr), (x + pw - 1, hdr + ph - 1)], outline=(48, 58, 82), width=1)
        draw.text((x + 8, 14), label, fill=col, font=font)
    return canvas


def render_foil_channels_sheet(tex: dict[str, np.ndarray]) -> Image.Image:
    """Render 4-panel holographic foil & material channel sheet (Mask/Finish/Light/Phase)."""
    pw, ph, hdr, gap = 310, 465, 46, 12
    cols = 4
    w = cols * pw + (cols + 1) * gap
    h = ph + hdr + gap * 2
    canvas = Image.new("RGB", (w, h), (12, 15, 22))
    draw = ImageDraw.Draw(canvas)
    font, _ = load_ui_font(15)

    mask = tex["mask"]
    finish = tex["finish"]
    light = tex["light"]
    phase = tex["phase"]

    # Color-coded mask: R=Hero(coral), G=Weapon/Foil(cyan-gold), B=Chips(magenta), A=Frame(gold)
    m_vis = np.zeros((mask.shape[0], mask.shape[1], 3), dtype=np.float32)
    m_vis[..., 0] = np.clip(mask[..., 0] * 0.72 + mask[..., 2] * 0.95 + mask[..., 3] * 0.95, 0.0, 1.0)
    m_vis[..., 1] = np.clip(mask[..., 0] * 0.48 + mask[..., 1] * 0.95 + mask[..., 3] * 0.78, 0.0, 1.0)
    m_vis[..., 2] = np.clip(mask[..., 0] * 0.95 + mask[..., 1] * 0.82 + mask[..., 2] * 0.85, 0.0, 1.0)

    panels = [
        ("Mask 镭射分区遮罩", m_vis, (130, 230, 255)),
        ("Finish 金属/拉丝质感", finish[..., :3], (245, 210, 130)),
        ("Light 锋光与高光权重", light[..., :3], (255, 232, 185)),
        ("Phase 彩虹衍射相位", phase[..., :3], (215, 175, 255)),
    ]
    for i, (label, arr, col) in enumerate(panels):
        x = gap + i * (pw + gap)
        im = Image.fromarray((np.clip(arr, 0.0, 1.0) * 255.0).astype(np.uint8)).resize(
            (pw, ph), Image.Resampling.LANCZOS
        )
        canvas.paste(im, (x, hdr))
        draw.rectangle([(x, hdr), (x + pw - 1, hdr + ph - 1)], outline=(48, 58, 82), width=1)
        draw.text((x + 8, 14), label, fill=col, font=font)
    return canvas


def verify_card_integrity(out_dir: Path, strict: bool = True) -> dict[str, Any]:
    """Fail-fast post-build gate: verify SHA-256 sync (textures/ == urhox/assets/Foil/) and zero '{{' placeholders."""
    tex_dir = out_dir / "textures"
    urhox_foil_dir = out_dir / "urhox/assets/Foil"
    mismatches: list[str] = []
    for fname in SHARED_SYNC_TEXTURES:
        tp = tex_dir / fname
        fp = urhox_foil_dir / fname
        if tp.exists():
            if not fp.exists():
                mismatches.append(f"{fname}: missing in urhox/assets/Foil/")
            else:
                h1, h2 = _sha256_file(tp), _sha256_file(fp)
                if h1 != h2:
                    mismatches.append(f"{fname}: sha256 mismatch ({h1[:10]} != {h2[:10]})")

    unresolved: list[str] = []
    scan_globs = [
        out_dir / "web",
        out_dir / "urhox/scripts",
        out_dir / "urhox/assets/Shaders/BLGL",
    ]
    for root in scan_globs:
        if not root.is_dir():
            continue
        for fpath in sorted(root.rglob("*")):
            if fpath.suffix.lower() not in (".html", ".lua", ".glsl"):
                continue
            txt = fpath.read_text(encoding="utf-8", errors="replace")
            if "{{" in txt:
                lines = [str(i + 1) for i, ln in enumerate(txt.splitlines()) if "{{" in ln]
                unresolved.append(f"{fpath.relative_to(out_dir)}:L{','.join(lines[:5])}")

    result = {
        "textureSyncOk": len(mismatches) == 0,
        "textureMismatches": mismatches,
        "unresolvedPlaceholders": len(unresolved),
        "placeholderHits": unresolved,
    }
    if strict and (mismatches or unresolved):
        details = []
        if mismatches:
            details.append("Texture sync mismatch: " + "; ".join(mismatches))
        if unresolved:
            details.append("Unresolved template placeholders: " + "; ".join(unresolved))
        raise RuntimeError("Post-build integrity gate FAILED: " + " | ".join(details))
    return result


def emit_outputs(
    out_dir: Path,
    card_id: str,
    title: str,
    tex: dict[str, np.ndarray],
    face_uv: tuple[float, float, float],
    theme_name: str,
    theme: dict[str, Any],
    frame_mode: str,
    matting_method: str,
    depth_scale: float,
    foil_intensity: float,
    shadow_strength: float,
    standalone_html: bool,
    warnings: list[str],
    extra_face_uvs: list[tuple[float, float]] | None = None,
    default_rarity: str = "ssr",
    style_preset: str = "fantasy",
    edge_style: str = "auto",
    ult_video_path: Path | None = None,
    dark_matte_applied: bool = False,
    attach_render_path: Path | None = None,
    rebuild_atlas: bool = True,
    existing_frame_set_info: dict[str, Any] | None = None,
    dirty_textures: set[str] | None = None,
) -> dict[str, Any]:
    tex_dir = out_dir / "textures"
    web_dir = out_dir / "web"
    urhox_foil_dir = out_dir / "urhox/assets/Foil"
    urhox_shader_dir = out_dir / "urhox/assets/Shaders/BLGL"
    urhox_script_dir = out_dir / "urhox/scripts"
    for d in (tex_dir, web_dir, urhox_foil_dir, urhox_shader_dir, urhox_script_dir):
        d.mkdir(parents=True, exist_ok=True)

    # Save 1024x1536 PNG textures once to textures/ and byte-copy to urhox/assets/Foil/ (SSOT)
    for name, arr in tex.items():
        dst_tex = tex_dir / f"{name}.png"
        if dirty_textures is None or name in dirty_textures or not dst_tex.exists():
            im = Image.fromarray((np.clip(arr, 0.0, 1.0) * 255.0).astype(np.uint8))
            im.save(dst_tex, compress_level=6)
        shutil.copy2(dst_tex, urhox_foil_dir / f"{name}.png")

    # Render 4-panel QA overview, 5-layer depth sheet, 4-channel foil sheet, and preview atlas
    overview = render_layers_overview(tex, face_uv, extra_face_uvs=extra_face_uvs)
    overview_path = out_dir / "preview_layers_overview.png"
    overview.save(overview_path, optimize=True)
    render_5layers_sheet(tex).save(out_dir / "layers_sheet.png", optimize=True)
    render_foil_channels_sheet(tex).save(out_dir / "channels_sheet.png", optimize=True)

    safe_card_slug = re.sub(r"[^A-Za-z0-9_-]", "_", card_id)[:80] or "custom_card"
    atlas_path = out_dir / "preview_foil_anim.png"
    if rebuild_atlas or not atlas_path.exists() or not existing_frame_set_info:
        atlas, frame_set_info = render_preview_atlas(
            tex, face_uv, theme, depth_scale, foil_intensity, shadow_strength
        )
        frame_set_info["interactivePreviewPath"] = f"assets/FoilCard/{safe_card_slug}/web/index.html"
        atlas.save(atlas_path, optimize=True)
    else:
        frame_set_info = dict(existing_frame_set_info)
        frame_set_info.setdefault("interactivePreviewPath", f"assets/FoilCard/{safe_card_slug}/web/index.html")

    # Emit WebGL2 interactive viewer
    web_tmpl = resolve_asset("web/index.html.tmpl").read_text(encoding="utf-8")
    fu, fv, fstr = face_uv
    face_protect_2 = [
        float(extra_face_uvs[0][0]),
        float(extra_face_uvs[0][1]),
        fstr,
    ] if extra_face_uvs else [0.5, 0.25, 0.0]
    card_config = {
        "cardId": card_id,
        "title": title,
        "foilTheme": theme_name,
        "defaultRarity": default_rarity,
        "stylePreset": style_preset,
        **({"edgeStyle": edge_style} if edge_style and edge_style != "auto" else {}),
        "depthScale": depth_scale,
        "foilIntensity": foil_intensity,
        "shadowStrength": shadow_strength,
        "accentCool": theme["accentCool"],
        "accentWarm": theme["accentWarm"],
        "faceProtect": [fu, fv, fstr],
        "faceProtect2": face_protect_2,
    }
    rel_sources = {
        "print": "../textures/print.png",
        "mask": "../textures/mask.png",
        "light": "../textures/light.png",
        "bg": "../textures/background.png",
        "repair": "../textures/repair.png",
        "rev": "../textures/reverse.png",
        "finish": "../textures/finish.png",
        "phaseMap": "../textures/phase.png",
        "layersMid": "../textures/layers_mid.png",
    }
    common_web_map = {
        "CARD_TITLE": html.escape(title),
        "DEPTH_SCALE": f"{depth_scale:.2f}",
        "FOIL_INTENSITY": f"{foil_intensity:.2f}",
        "CARD_CONFIG_JSON": json.dumps(card_config, ensure_ascii=False),
    }
    (web_dir / "index.html").write_text(
        render_template(web_tmpl, {**common_web_map, "TEX_SOURCES_JSON": json.dumps(rel_sources)}),
        encoding="utf-8",
    )
    entrance_path: Path | None = None
    try:
        entrance_tmpl_path = resolve_asset("web/entrance.html.tmpl")
        entrance_tmpl = entrance_tmpl_path.read_text(encoding="utf-8")
        entrance_sources = dict(rel_sources)
        if ult_video_path and ult_video_path.exists():
            dst_vid = tex_dir / "ult_video.mp4"
            if ult_video_path.resolve() != dst_vid.resolve():
                shutil.copy2(ult_video_path, dst_vid)
            entrance_sources["ultVideo"] = "../textures/ult_video.mp4"
        entrance_path = web_dir / "entrance.html"
        entrance_path.write_text(
            render_template(entrance_tmpl, {**common_web_map, "TEX_SOURCES_JSON": json.dumps(entrance_sources)}),
            encoding="utf-8",
        )
    except FileNotFoundError:
        pass
    awakening_path: Path | None = None
    try:
        awaken_tmpl_path = resolve_asset("web/awakening.html.tmpl")
        awaken_tmpl = awaken_tmpl_path.read_text(encoding="utf-8")
        awaken_sources = dict(rel_sources)
        if "print_b" in tex:
            awaken_sources["printB"] = "../textures/print_b.png"
        awakening_path = web_dir / "awakening.html"
        awakening_path.write_text(
            render_template(awaken_tmpl, {**common_web_map, "TEX_SOURCES_JSON": json.dumps(awaken_sources)}),
            encoding="utf-8",
        )
    except FileNotFoundError:
        pass
    standalone_path: Path | None = None
    if standalone_html:
        import io
        inlined = {}
        key_to_file = {
            "print": ("print.png", True),
            "mask": ("mask.png", False),
            "light": ("light.png", False),
            "bg": ("background.png", True),
            "repair": ("repair.png", True),
            "rev": ("reverse.png", True),
            "finish": ("finish.png", False),
            "phaseMap": ("phase.png", False),
            "layersMid": ("layers_mid.png", False),
        }
        for key, (fname, use_jpeg) in key_to_file.items():
            if use_jpeg:
                buf = io.BytesIO()
                Image.open(tex_dir / fname).convert("RGB").save(buf, format="JPEG", quality=92, optimize=True)
                inlined[key] = "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode("ascii")
            else:
                raw = (tex_dir / fname).read_bytes()
                inlined[key] = "data:image/png;base64," + base64.b64encode(raw).decode("ascii")
        standalone_path = web_dir / "standalone.html"
        standalone_path.write_text(
            render_template(web_tmpl, {**common_web_map, "TEX_SOURCES_JSON": json.dumps(inlined)}),
            encoding="utf-8",
        )

    # Emit UrhoX native BLGL shaders, techniques, and Lua showcase script
    slug = sanitize_slug(card_id)
    is_cyber = (style_preset == "cyber")
    rarity_num_map = {"none": 0, "n": 1, "r": 2, "sr": 3, "ssr": 4, "ur": 5}
    default_rarity_num = rarity_num_map.get(default_rarity.lower(), 4)
    shader_name = f"FoilCardFront_{slug}V2"
    front_tmpl = resolve_asset("urhox/FoilCardFront.glsl.tmpl").read_text(encoding="utf-8")
    front_glsl = render_template(
        front_tmpl,
        {
            "SHADER_NAME": shader_name,
            "FACE_UV_X": f"{fu:.4f}",
            "FACE_UV_Y": f"{1.0 - fv:.4f}",
            "FACE_PROTECT_STRENGTH": f"{fstr:.2f}",
            "BLADE_FOIL_COOL": theme["bladeFoilCool"],
            "BLADE_FOIL_WARM": theme["bladeFoilWarm"],
            "GILT_BLADE_COOL": theme["giltBladeCool"],
            "GILT_BLADE_WARM": theme["giltBladeWarm"],
            "GILT_BLADE_GLOW": theme["giltBladeGlow"],
            "FRAME_FOIL_COOL": theme["frameFoilCool"],
            "FRAME_FOIL_WARM": theme["frameFoilWarm"],
            "SHADOW_BG_STRENGTH": f"{shadow_strength:.2f}",
            "SHADOW_FIG_STRENGTH": f"{max(0.28, shadow_strength * 0.85):.2f}",
        },
    )
    (urhox_shader_dir / f"{shader_name}.glsl").write_text(front_glsl, encoding="utf-8")
    if is_cyber:
        cyber_shader_name = f"FoilCyberFront_{slug}V2"
        cyber_tmpl = resolve_asset("urhox/FoilCyberFront.glsl.tmpl").read_text(encoding="utf-8")
        (urhox_shader_dir / f"{cyber_shader_name}.glsl").write_text(
            render_template(cyber_tmpl, {"SHADER_NAME": cyber_shader_name}),
            encoding="utf-8",
        )
        (urhox_foil_dir / "cyber_front.xml").write_text(
            f'<technique vs="{cyber_shader_name}" ps="{cyber_shader_name}">\n  <pass name="base" />\n</technique>\n',
            encoding="utf-8",
        )
        render_cyber_laser_plate(card_id, title).save(urhox_foil_dir / "laser_plate.png", optimize=True)
    for static_shader in ("FoilCardBack.glsl", "FoilEdge.glsl", "FoilStudioSky.glsl", "FoilStudioFloor.glsl"):
        shutil.copy2(resolve_asset(f"urhox/{static_shader}"), urhox_shader_dir / static_shader)
    shutil.copy2(resolve_asset("urhox/FoilAura.glsl"), urhox_shader_dir / "FoilAuraV5.glsl")

    plate_defs = [
        ("sky", "BACKGROUND_PLATE", '<pass name="base" />'),
        ("figure", "FIGURE_PLATE", '<pass name="alpha" depthwrite="false" blend="alpha" />'),
        ("blade", "BLADE_PLATE", '<pass name="alpha" depthwrite="false" blend="alpha" />'),
        ("frame", "FRAME_PLATE", '<pass name="alpha" depthwrite="false" blend="alpha" />'),
        ("chips", "CHIPS_PLATE", '<pass name="alpha" depthwrite="false" blend="alpha" />'),
    ]
    for pname, pdef, pass_xml in plate_defs:
        xml_txt = (
            f'<technique vs="{shader_name}" ps="{shader_name}" psdefines="{pdef}">\n'
            f"  {pass_xml}\n"
            f"</technique>\n"
        )
        (urhox_foil_dir / f"{pname}.xml").write_text(xml_txt, encoding="utf-8")

    for static_xml in ("back.xml", "edge.xml", "aura.xml", "studio_sky.xml", "studio_floor.xml", "reflect_path.xml"):
        shutil.copy2(resolve_asset(f"urhox/techniques/{static_xml}"), urhox_foil_dir / static_xml)

    lua_tmpl = resolve_asset("urhox/FoilCardShowcase.lua").read_text(encoding="utf-8")
    (urhox_script_dir / "FoilCardShowcase.lua").write_text(
        render_template(
            lua_tmpl,
            {
                "CARD_TITLE": title.replace("'", ""),
                "DEPTH_SCALE": f"{depth_scale:.2f}",
                "FOIL_INTENSITY": f"{foil_intensity:.2f}",
                "IS_CYBER": "true" if is_cyber else "false",
                "DEFAULT_RARITY_NUM": str(default_rarity_num),
            },
        ),
        encoding="utf-8",
    )

    qa_metrics = compute_qa_metrics(tex["print"], tex["background"], tex["mask"], tex["light"])
    fig_ratio = qa_metrics["figureRatio"]
    dark_void_ratio = qa_metrics["darkVoidRatio"]
    print_diff_recall = qa_metrics["printDiffRecall"]

    if fig_ratio < 0.08:
        warnings.append(f"Foreground figure coverage is very low ({fig_ratio:.3f}); check print/background alignment or pass --foreground-mask.")
    elif fig_ratio > 0.85:
        warnings.append(f"Foreground figure coverage is very high ({fig_ratio:.3f}); parallax depth reveal may be subtle.")
    if dark_void_ratio > 0.06:
        warnings.append(
            f"QA ALERT: darkVoidRatio={dark_void_ratio:.1%} (>6% pitch-black pixels trapped inside mask.r); inspect qa_review.png or re-run with --dark-matte force."
        )
    if style_preset != "cyber" and print_diff_recall < 0.72:
        warnings.append(
            f"QA ALERT: printDiffRecall={print_diff_recall:.1%} (<72% of strong print-vs-bg foreground captured); check qa_review.png for missing limbs, weapons, or foreground props."
        )

    integrity = verify_card_integrity(out_dir, strict=True)
    qa_block = {
        **qa_metrics,
        "darkMatteApplied": bool(dark_matte_applied),
        "textureSyncOk": integrity["textureSyncOk"],
        "unresolvedPlaceholders": integrity["unresolvedPlaceholders"],
        "warnings": warnings,
    }

    qa_triptych = render_qa_triptych(
        tex["print"],
        tex["repair"],
        tex["mask"],
        qa_block,
        title=title,
        attach_render_path=attach_render_path,
    )
    qa_review_path = out_dir / "qa_review.png"
    qa_triptych.save(qa_review_path, optimize=True)

    manifest = {
        "schema": "maker-3d-foil-card/v1",
        "cardId": card_id,
        "title": title,
        "shaderName": shader_name,
        "resolution": {"width": W, "height": H},
        "resolved": {
            "frameMode": frame_mode,
            "foilTheme": theme_name,
            "stylePreset": style_preset,
            "edgeStyle": edge_style,
            "defaultRarity": default_rarity,
            "mattingMethod": matting_method,
            "faceUV": [round(fu, 4), round(fv, 4)],
            "faceProtectStrength": round(fstr, 3),
            "depthScale": depth_scale,
            "foilIntensity": foil_intensity,
            "shadowStrength": shadow_strength,
        },
        "qa": qa_block,
        "outputs": {
            "textures": {name: f"textures/{name}.png" for name in tex},
            "layersOverview": "preview_layers_overview.png",
            "qaReview": "qa_review.png",
            "animationSheet": "preview_foil_anim.png",
            "webPreview": "web/index.html",
            **({"webEntrance": "web/entrance.html"} if entrance_path else {}),
            **({"webAwakening": "web/awakening.html"} if awakening_path else {}),
            **({"webStandalone": "web/standalone.html"} if standalone_path else {}),
            "urhoxDir": "urhox",
            "urhoxFrontShader": f"urhox/assets/Shaders/BLGL/{shader_name}.glsl",
            "urhoxShowcaseScript": "urhox/scripts/FoilCardShowcase.lua",
        },
        "frameSetInfo": frame_set_info,
    }
    (out_dir / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return manifest


def parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(description="Compile any 2:3 card design draft into a 3D multi-layer holographic foil card kit.")
    p.add_argument("--front", default=None, help="Path to 2:3 front card artwork PNG/JPG (required unless --refresh-only)")
    p.add_argument("--front-b", default=None, help="Optional aligned 2:3 Awakened Form B artwork PNG/JPG")
    p.add_argument("--bg", default=None, help="Path to clean AI-inpainted deep background PNG/JPG (required unless --refresh-only)")
    p.add_argument("--out", required=True, help="Output directory for textures, previews, WebGL2 & UrhoX kit")
    p.add_argument(
        "--refresh-only",
        action="store_true",
        help="Single-entry refresh mode: load existing textures/ & manifest.json, sync to urhox/assets/Foil/, re-render WebGL2 + UrhoX + qa_review.png, and enforce strict SHA-256 & zero-placeholder checks.",
    )
    p.add_argument(
        "--rebuild-atlas",
        action="store_true",
        help="When used with --refresh-only, also re-render the 36-frame preview_foil_anim.png atlas.",
    )
    p.add_argument(
        "--dark-matte",
        choices=["auto", "force", "off"],
        default="auto",
        help="Auto-strip trapped black background pockets & un-premultiply energy edges on dark-backdrop art (default: auto).",
    )
    p.add_argument(
        "--attach-render",
        default=None,
        help="Optional live WebGL2/UrhoX screenshot PNG to embed as Panel 3 in qa_review.png for ground-truth multimodal review.",
    )
    p.add_argument("--back", default=None, help="Optional custom card back artwork PNG/JPG")
    p.add_argument(
        "--back-style",
        choices=[
            "auto",
            "obsidian-astrolabe",
            "emerald-arch",
            "amethyst-serpent",
            "cyber-chrome",
            "chibi-candy",
            "otome-velvet",
        ],
        default="auto",
        help="Procedural card back style when --back is omitted",
    )
    p.add_argument(
        "--style-preset",
        choices=["fantasy", "cyber", "chibi", "otome"],
        default="fantasy",
        help="Visual material/shader genre preset (default: fantasy)",
    )
    p.add_argument(
        "--edge-style",
        choices=["auto", "gothic-gold", "gothic-silver", "cyber-milled", "pearl-twist"],
        default="auto",
        help="3D sculpted metallic side edge profile (default: auto-matched to style-preset)",
    )
    p.add_argument(
        "--rarity",
        choices=["none", "n", "r", "sr", "ssr", "ur"],
        default="ssr",
        help="Default universal 5-tier quality border glow (none|n|r|sr|ssr|ur, default: ssr)",
    )
    p.add_argument("--card-id", default="custom_card", help="Short ASCII slug for shader naming (default: custom_card)")
    p.add_argument("--title", default="3D 立体全息炫卡", help="Display title for preview HUD & window")
    p.add_argument("--spec", default=None, help="Optional card_spec.json path for fine-grained layer tuning")
    p.add_argument("--face-uv", default="auto", help="Face protection UV 'u,v', 'auto', or 'none' (default: auto)")
    p.add_argument("--frame-mode", choices=["auto", "hairline", "thick", "none"], default="auto")
    p.add_argument("--foil-theme", choices=["auto", "ice", "gold", "crimson", "emerald", "prism"], default="auto")
    p.add_argument("--depth", type=float, default=1.15, help="Default parallax depth scale (default: 1.15)")
    p.add_argument("--foil", type=float, default=1.32, help="Default holographic foil intensity (default: 1.32)")
    p.add_argument("--shadow", type=float, default=0.50, help="3D floating drop shadow strength (default: 0.50)")
    p.add_argument("--foreground-mask", default=None, help="Optional external grayscale foreground matte PNG")
    p.add_argument("--weapon-mask", default=None, help="Optional external grayscale raised weapon/prop mask PNG")
    p.add_argument("--ult-video", default=None, help="Optional MiniMax H3 Act-2 Ultimate video MP4 (seamlessly blended in entrance.html)")
    p.add_argument("--standalone-html", action="store_true", help="Also emit single-file web/standalone.html with inlined textures")
    return p.parse_args()


def _load_existing_png(path: Path, rgba: bool) -> np.ndarray:
    im = Image.open(path).convert("RGBA" if rgba else "RGB")
    if im.size != (W, H):
        im = im.resize((W, H), Image.Resampling.LANCZOS)
    return np.asarray(im, dtype=np.float32) / 255.0


def refresh_existing_card(args: argparse.Namespace) -> None:
    """Single-entry refresh: preserve existing textures/ & CARD_CONFIG, sync WebGL2 + UrhoX, and run strict QA gate."""
    out_dir = Path(args.out).resolve()
    tex_dir = out_dir / "textures"
    if not tex_dir.is_dir():
        raise FileNotFoundError(f"--refresh-only requires existing textures/ directory at {tex_dir}")

    existing_manifest: dict[str, Any] = {}
    manifest_path = out_dir / "manifest.json"
    if manifest_path.exists():
        existing_manifest = json.loads(manifest_path.read_text(encoding="utf-8"))

    existing_cfg: dict[str, Any] = {}
    web_html = out_dir / "web/index.html"
    if web_html.exists():
        m_cfg = re.search(r"const CARD_CONFIG = (\{.*?\});", web_html.read_text(encoding="utf-8"), re.S)
        if m_cfg:
            existing_cfg = json.loads(m_cfg.group(1))

    resolved = existing_manifest.get("resolved", {})
    card_id = str(existing_cfg.get("cardId") or existing_manifest.get("cardId") or out_dir.name)
    title = str(existing_cfg.get("title") or existing_manifest.get("title") or card_id)
    theme_name = str(existing_cfg.get("foilTheme") or resolved.get("foilTheme") or "ice")
    if theme_name not in FOIL_THEMES:
        theme_name = "ice"
    theme = FOIL_THEMES[theme_name]
    style_preset = str(existing_cfg.get("stylePreset") or resolved.get("stylePreset") or "fantasy")
    edge_style = str(existing_cfg.get("edgeStyle") or resolved.get("edgeStyle") or "auto")
    default_rarity = str(existing_cfg.get("defaultRarity") or resolved.get("defaultRarity") or "ssr")
    frame_mode = str(resolved.get("frameMode") or "hairline")
    matting_method = str(resolved.get("mattingMethod") or "refresh")
    depth_scale = float(existing_cfg.get("depthScale", resolved.get("depthScale", args.depth)))
    foil_intensity = float(existing_cfg.get("foilIntensity", resolved.get("foilIntensity", args.foil)))
    shadow_strength = float(existing_cfg.get("shadowStrength", resolved.get("shadowStrength", args.shadow)))

    fp1 = existing_cfg.get("faceProtect")
    if isinstance(fp1, list) and len(fp1) == 3:
        face_uv = (float(fp1[0]), float(fp1[1]), float(fp1[2]))
    else:
        fuv = resolved.get("faceUV", [0.5, 0.25])
        face_uv = (float(fuv[0]), float(fuv[1]), float(resolved.get("faceProtectStrength", 0.0)))
    extra_face_uvs: list[tuple[float, float]] = []
    fp2 = existing_cfg.get("faceProtect2")
    if isinstance(fp2, list) and len(fp2) == 3 and float(fp2[2]) > 0.05:
        extra_face_uvs.append((float(fp2[0]), float(fp2[1])))

    tex: dict[str, np.ndarray] = {
        "print": _load_existing_png(tex_dir / "print.png", rgba=False),
        "background": _load_existing_png(tex_dir / "background.png", rgba=False),
        "repair": _load_existing_png(tex_dir / "repair.png", rgba=False),
        "mask": _load_existing_png(tex_dir / "mask.png", rgba=True),
        "light": _load_existing_png(tex_dir / "light.png", rgba=True),
        "phase": _load_existing_png(tex_dir / "phase.png", rgba=True),
        "reverse": _load_existing_png(tex_dir / "reverse.png", rgba=False),
        "finish": _load_existing_png(tex_dir / "finish.png", rgba=True),
    }
    if (tex_dir / "layers_mid.png").exists():
        tex["layers_mid"] = _load_existing_png(tex_dir / "layers_mid.png", rgba=True)
    else:
        tex["layers_mid"] = build_mid_layers(
            tex["print"], tex["background"], tex["mask"][..., 0], tex["mask"][..., 1], tex["mask"][..., 2], tex["mask"][..., 3]
        )
    if (tex_dir / "print_b.png").exists():
        tex["print_b"] = _load_existing_png(tex_dir / "print_b.png", rgba=False)

    warnings: list[str] = []
    new_fig, new_blade, new_repair, dark_applied = refine_dark_backdrop_matte(
        tex["print"],
        tex["mask"][..., 0],
        tex["mask"][..., 1],
        tex["repair"],
        mode=args.dark_matte,
        warnings=warnings,
        style_preset=style_preset,
    )
    dirty_textures: set[str] = set()
    if dark_applied:
        tex["mask"][..., 0] = new_fig
        tex["mask"][..., 1] = new_blade
        tex["repair"] = new_repair
        dirty_textures.update(("mask", "repair"))
    if not (tex_dir / "layers_mid.png").exists():
        dirty_textures.add("layers_mid")

    ult_vid = Path(args.ult_video) if args.ult_video else (tex_dir / "ult_video.mp4" if (tex_dir / "ult_video.mp4").exists() else None)
    manifest = emit_outputs(
        out_dir=out_dir,
        card_id=card_id,
        title=title,
        tex=tex,
        face_uv=face_uv,
        theme_name=theme_name,
        theme=theme,
        frame_mode=frame_mode,
        matting_method=matting_method,
        depth_scale=depth_scale,
        foil_intensity=foil_intensity,
        shadow_strength=shadow_strength,
        standalone_html=bool(args.standalone_html),
        warnings=warnings,
        extra_face_uvs=extra_face_uvs,
        default_rarity=default_rarity,
        style_preset=style_preset,
        edge_style=edge_style,
        ult_video_path=ult_vid,
        dark_matte_applied=dark_applied,
        attach_render_path=Path(args.attach_render) if args.attach_render else None,
        rebuild_atlas=bool(args.rebuild_atlas),
        existing_frame_set_info=existing_manifest.get("frameSetInfo"),
        dirty_textures=dirty_textures,
    )
    print(json.dumps({"ok": True, "mode": "refresh", "outDir": str(out_dir), "manifest": str(out_dir / "manifest.json"), "qa": manifest["qa"]}, ensure_ascii=False))


def main() -> None:
    args = parse_args()
    if args.refresh_only:
        refresh_existing_card(args)
        return
    if not args.front or not args.bg:
        raise SystemExit("error: --front and --bg are required unless --refresh-only is set")
    spec: dict[str, Any] = {}
    if args.spec:
        spec = json.loads(Path(args.spec).read_text(encoding="utf-8"))

    warnings: list[str] = []
    front = load_card_image(Path(args.front), "front", warnings)
    bg = load_card_image(Path(args.bg), "background", warnings)
    diff = compute_diff_map(front, bg)

    frame_mode_req = str(spec.get("frameMode", args.frame_mode))
    frame_mask, resolved_frame_mode = extract_frame_mask(front, bg, diff, frame_mode_req, spec)

    fig_mask, matting_method = extract_foreground_mask(
        front,
        diff,
        frame_mask,
        resolved_frame_mode,
        Path(args.foreground_mask) if args.foreground_mask else None,
        spec,
        warnings,
    )

    face_uv = detect_face_uv(front, fig_mask, args.face_uv, spec)

    blade_mask, chips_mask, phase_blade = extract_weapon_and_chips(
        front,
        diff,
        fig_mask,
        frame_mask,
        face_uv,
        Path(args.weapon_mask) if args.weapon_mask else None,
        spec,
    )

    theme_req = str(spec.get("foilTheme", args.foil_theme))
    theme_name = detect_foil_theme(front, fig_mask, blade_mask, theme_req)
    theme = FOIL_THEMES[theme_name]

    # Build light.png & phase.png
    u = np.linspace(0.0, 1.0, W, dtype=np.float32)[None, :]
    v = np.linspace(0.0, 1.0, H, dtype=np.float32)[:, None]
    r, g, b = front[..., 0], front[..., 1], front[..., 2]
    luma = 0.299 * r + 0.587 * g + 0.114 * b
    cmax = np.maximum(np.maximum(r, g), b)
    cmin = np.minimum(np.minimum(r, g), b)
    sat = (cmax - cmin) / (cmax + 1e-5)
    gold_delta = (r + 0.65 * g) * 0.5 - b
    strict_gold = smoothstep(0.12, 0.32, gold_delta) * smoothstep(0.36, 0.72, luma)
    cyanness = smoothstep(0.14, 0.42, b - r * 0.78) * smoothstep(0.28, 0.76, b + g * 0.45)
    violetness = smoothstep(0.12, 0.36, np.minimum(r, b) - g * 0.85) * smoothstep(0.24, 0.72, r + b)

    bg_r, bg_g, bg_b = bg[..., 0], bg[..., 1], bg[..., 2]
    bg_luma = 0.299 * bg_r + 0.587 * bg_g + 0.114 * bg_b
    bg_gold = smoothstep(0.08, 0.30, (bg_r + 0.65 * bg_g) * 0.5 - bg_b) * smoothstep(0.30, 0.74, bg_luma)
    bg_cool = smoothstep(0.24, 0.72, bg_b + bg_g * 0.50 - bg_r * 0.40) * smoothstep(0.26, 0.72, bg_luma)
    bg_violet = smoothstep(0.10, 0.32, np.minimum(bg_r, bg_b) - bg_g * 0.85) * smoothstep(0.22, 0.70, bg_r + bg_b)
    light_r = np.clip(
        0.24 + bg_gold * 0.85 + bg_cool * 0.72 + bg_violet * 0.68 + smoothstep(0.58, 0.92, bg_luma) * 0.48,
        0.0,
        1.0,
    )

    fu, fv, fstr = face_uv
    extra_face_uvs = [
        (float(item[0]), float(item[1]))
        for item in (spec.get("extraFaceUVs") or [])
        if isinstance(item, (list, tuple)) and len(item) == 2
    ]
    face_protect = (
        1.0 - fstr * (1.0 - smoothstep(0.095, 0.160, np.hypot((u - fu) * 1.15, (v - fv) * 1.48)))
        if fstr > 0.05
        else np.ones((H, W), dtype=np.float32)
    )
    if fstr > 0.05:
        for efu, efv in extra_face_uvs:
            face_protect = np.minimum(
                face_protect,
                1.0 - fstr * (1.0 - smoothstep(0.095, 0.160, np.hypot((u - efu) * 1.15, (v - efv) * 1.48))),
            )
    armor_foil = fig_mask * np.clip(
        0.18
        + strict_gold * 0.78
        + cyanness * 0.52
        + violetness * 0.62
        + sat * smoothstep(0.30, 0.78, luma) * 0.45
        + smoothstep(0.68, 0.94, luma) * 0.32,
        0.0,
        1.0,
    )
    light_g = np.clip((edge_stroke(fig_mask, 1.1) * 0.58 + armor_foil * 0.78) * face_protect, 0.0, 1.0)

    blade_detail = np.clip(
        0.48 + strict_gold * 0.85 + cyanness * 0.72 + violetness * 0.80 + smoothstep(0.55, 0.92, luma) * 0.80,
        0.0,
        1.0,
    )
    light_b = np.clip(blade_mask * blade_detail * 0.92 + edge_stroke(blade_mask, 1.2) * 0.72, 0.0, 1.0)
    light_a = np.clip(frame_mask * (0.72 + 0.45 * np.maximum(strict_gold, smoothstep(0.45, 0.85, luma))), 0.0, 1.0)

    ang_frame = (np.arctan2((v - 0.50) * 1.5, u - 0.50) / (2.0 * math.pi)) % 1.0
    phase_chips = (u * 0.5 + v * 0.5) % 1.0
    phase_w = np.clip(np.maximum.reduce([light_g, light_b, light_a]), 0.0, 1.0)

    # Clean repair plate (erase floating weapon pixels outside hero silhouette)
    blade_in_air = blur_f(blade_mask * (1.0 - fig_mask * 0.78), 4.0)
    repair_plate = front * (1.0 - blade_in_air[..., None]) + bg * blade_in_air[..., None]

    # Auto-clean trapped black background voids on dark-backdrop weapon/VFX art
    style_preset_val = str(spec.get("stylePreset", args.style_preset))
    fig_mask, blade_mask, repair_plate, dark_matte_applied = refine_dark_backdrop_matte(
        front,
        fig_mask,
        blade_mask,
        repair_plate,
        mode=str(spec.get("darkMatte", args.dark_matte)),
        warnings=warnings,
        style_preset=style_preset_val,
    )

    # Card back (custom or synthesized genre-matched style)
    raw_back_style = str(spec.get("backStyle", args.back_style))
    if raw_back_style == "auto":
        raw_back_style = {
            "cyber": "cyber-chrome",
            "chibi": "chibi-candy",
            "otome": "otome-velvet",
        }.get(style_preset_val, "obsidian-astrolabe")
    rev, finish = compile_card_back(
        Path(args.back) if args.back else None,
        front,
        theme,
        warnings,
        back_style=raw_back_style,
    )

    # 5-layer depth mid-planes (L2 clouds/rings, L3 aura, L5 foreground stardust)
    layers_mid = build_mid_layers(front, bg, fig_mask, blade_mask, chips_mask, frame_mask)

    tex = {
        "print": front,
        "background": bg,
        "repair": repair_plate,
        "mask": np.stack([fig_mask, blade_mask, chips_mask, frame_mask], axis=-1),
        "light": np.stack([light_r, light_g, light_b, light_a], axis=-1),
        "phase": np.stack([ang_frame, phase_blade, phase_chips, phase_w], axis=-1),
        "reverse": rev,
        "finish": finish,
        "layers_mid": layers_mid,
    }
    if args.front_b:
        tex["print_b"] = load_card_image(Path(args.front_b), "front_b", warnings)

    depth_scale = float(spec.get("depthScale", args.depth))
    foil_intensity = float(spec.get("foilIntensity", args.foil))
    shadow_strength = float(spec.get("shadowStrength", args.shadow))

    out_dir = Path(args.out).resolve()
    manifest = emit_outputs(
        out_dir=out_dir,
        card_id=args.card_id,
        title=args.title,
        tex=tex,
        face_uv=face_uv,
        theme_name=theme_name,
        theme=theme,
        frame_mode=resolved_frame_mode,
        matting_method=matting_method,
        depth_scale=depth_scale,
        foil_intensity=foil_intensity,
        shadow_strength=shadow_strength,
        standalone_html=bool(args.standalone_html),
        warnings=warnings,
        extra_face_uvs=extra_face_uvs,
        default_rarity=str(spec.get("defaultRarity", args.rarity)),
        style_preset=str(spec.get("stylePreset", args.style_preset)),
        edge_style=str(spec.get("edgeStyle", args.edge_style)),
        ult_video_path=Path(args.ult_video) if args.ult_video else None,
        dark_matte_applied=dark_matte_applied,
        attach_render_path=Path(args.attach_render) if args.attach_render else None,
    )
    print(json.dumps({"ok": True, "outDir": str(out_dir), "manifest": str(out_dir / "manifest.json"), "qa": manifest["qa"]}, ensure_ascii=False))


if __name__ == "__main__":
    main()
