#!/usr/bin/env python3
"""Unit tests for build_foil_card.py post-build integrity gates, dark-backdrop matte cleanup, and QA triptych."""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

import numpy as np
from PIL import Image

import build_foil_card as bfc


class FoilCardQualityGateTests(unittest.TestCase):
    def test_dark_backdrop_matte_strips_trapped_black_voids(self) -> None:
        h, w = 256, 170
        front = np.zeros((h, w, 3), dtype=np.float32)
        # Solid silver metallic sword spine down center
        front[40:210, 76:94, :] = 0.78
        # Swirling purple luminous energy arcs with wide pitch-black gaps between arcs and spine
        front[80:90, 42:128, 0] = 0.72
        front[80:90, 42:128, 1] = 0.35
        front[80:90, 42:128, 2] = 0.95
        front[140:150, 38:132, 0] = 0.70
        front[140:150, 38:132, 1] = 0.32
        front[140:150, 38:132, 2] = 0.92

        # Fat silhouette mask trapping large pitch-black voids between y=90..140 around spine
        fig_mask = np.zeros((h, w), dtype=np.float32)
        fig_mask[36:214, 34:136] = 1.0
        blade_mask = fig_mask.copy()
        repair = front.copy()
        warnings: list[str] = []

        new_fig, new_blade, new_repair, applied = bfc.refine_dark_backdrop_matte(
            front, fig_mask, blade_mask, repair, mode="auto", warnings=warnings, style_preset="fantasy"
        )
        self.assertTrue(applied)
        # Trapped pitch-black gap region (y=100..130, x=45..68) must become transparent
        self.assertLess(float(new_fig[100:130, 45:68].mean()), 0.02)
        # Solid metallic sword spine must remain opaque
        self.assertGreater(float(new_fig[60:190, 80:90].mean()), 0.95)
        # Blade channel stays bounded by cleaned figure mask
        self.assertLessEqual(float(np.max(new_blade - new_fig)), 1e-5)
        # Cyber style should NOT auto-strip obsidian metallic cores unless forced
        _, _, _, cyber_applied = bfc.refine_dark_backdrop_matte(
            front, fig_mask, blade_mask, repair, mode="auto", warnings=[], style_preset="cyber"
        )
        self.assertFalse(cyber_applied)

    def test_verify_card_integrity_catches_stale_urhox_and_placeholders(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            tex_dir = root / "textures"
            foil_dir = root / "urhox/assets/Foil"
            web_dir = root / "web"
            lua_dir = root / "urhox/scripts"
            for d in (tex_dir, foil_dir, web_dir, lua_dir):
                d.mkdir(parents=True, exist_ok=True)

            sample_png = Image.new("RGBA", (16, 16), (120, 80, 200, 255))
            for fname in bfc.SHARED_SYNC_TEXTURES:
                sample_png.save(tex_dir / fname)
                sample_png.save(foil_dir / fname)
            (web_dir / "index.html").write_text("<html><body>1.15 / 1.32</body></html>", encoding="utf-8")
            (lua_dir / "FoilCardShowcase.lua").write_text("local x = 1.15\n", encoding="utf-8")

            ok = bfc.verify_card_integrity(root, strict=True)
            self.assertTrue(ok["textureSyncOk"])
            self.assertEqual(ok["unresolvedPlaceholders"], 0)

            # 1. Corrupt 1 texture in urhox/assets/Foil/ (simulating stale UrhoX mask bug)
            Image.new("RGBA", (16, 16), (10, 10, 10, 255)).save(foil_dir / "mask.png")
            with self.assertRaises(RuntimeError) as ctx1:
                bfc.verify_card_integrity(root, strict=True)
            self.assertIn("mask.png", str(ctx1.exception))
            self.assertIn("sha256 mismatch", str(ctx1.exception))

            # Restore sync, then inject unresolved template placeholder
            sample_png.save(foil_dir / "mask.png")
            (web_dir / "index.html").write_text("<html><span>{{DEPTH_SCALE}}</span></html>", encoding="utf-8")
            with self.assertRaises(RuntimeError) as ctx2:
                bfc.verify_card_integrity(root, strict=True)
            self.assertIn("web/index.html", str(ctx2.exception))
            self.assertIn("Unresolved template placeholders", str(ctx2.exception))

    def test_qa_triptych_renders_high_res_three_panels(self) -> None:
        front = np.full((120, 80, 3), 0.25, dtype=np.float32)
        front[30:90, 25:55, :] = 0.85
        bg = np.full((120, 80, 3), 0.25, dtype=np.float32)
        mask = np.zeros((120, 80, 4), dtype=np.float32)
        mask[30:90, 25:55, 0] = 1.0
        light = np.zeros((120, 80, 4), dtype=np.float32)

        metrics = bfc.compute_qa_metrics(front, bg, mask, light)
        self.assertEqual(metrics["darkVoidRatio"], 0.0)
        self.assertGreater(metrics["printDiffRecall"], 0.99)

        triptych = bfc.render_qa_triptych(
            front, front, mask, {**metrics, "textureSyncOk": True, "unresolvedPlaceholders": 0}, title="Unit Test Card"
        )
        self.assertEqual(triptych.size, (1620, 866))
        # Center panel corner should be high-contrast bright blue (#3C82BE)
        px = triptych.getpixel((540 + 10, 56 + 10))
        self.assertGreater(px[2], 170)
        self.assertLess(px[0], 80)


if __name__ == "__main__":
    unittest.main()
