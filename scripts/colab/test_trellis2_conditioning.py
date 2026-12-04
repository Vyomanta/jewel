"""Offline unit tests for SAM 2 + TRELLIS.2 conditioning and mesh inspection."""

from __future__ import annotations

import unittest
import numpy as np
from PIL import Image

from trellis2_conditioning import (
    apply_recessed_metal_seat,
    box_norm_to_xyxy,
    center_pad_rgba,
    dilate_mask,
    erode_mask_for_prongs,
    polygon_stone_mask,
    render_pixel_mask_overlay,
    rescue_blurry_ring_alpha,
    select_trellis2_pipeline_type,
)


class TestTrellis2Conditioning(unittest.TestCase):
    def test_box_norm_to_xyxy(self) -> None:
        self.assertEqual(box_norm_to_xyxy([250, 100, 750, 900], 400, 200), (40, 50, 360, 150))

    def test_pipeline_type_matches_vram(self) -> None:
        self.assertEqual(select_trellis2_pipeline_type(40.0), "1024_cascade")
        self.assertEqual(select_trellis2_pipeline_type(22.5), "1024_cascade")
        self.assertEqual(select_trellis2_pipeline_type(15.0), "512")

    def test_rescue_blurry_ring_alpha_and_center_pad(self) -> None:
        # Uniform white studio backdrop with a soft rose-gold band pixel that rembg accidentally erased
        rgb = np.full((100, 100, 3), 245, dtype=np.uint8)
        rgb[40:60, 30:70] = [210, 165, 145]
        # Neutral grey drop-shadow on white backdrop must NOT be rescued as foreground
        rgb[70:85, 30:70] = [205, 205, 205]
        rembg_out = np.zeros((100, 100, 4), dtype=np.uint8)
        rembg_out[:, :, :3] = rgb
        rembg_out[40:50, 30:70, 3] = 255  # top half kept, bottom half erased (alpha=0)

        rescued = rescue_blurry_ring_alpha(Image.fromarray(rgb, "RGB"), Image.fromarray(rembg_out, "RGBA"))
        rescued_arr = np.asarray(rescued)
        self.assertEqual(int(rescued_arr[55, 50, 3]), 255)  # blurry rose-gold bottom half rescued!
        self.assertEqual(int(rescued_arr[75, 50, 3]), 0)    # neutral grey drop-shadow stays transparent!
        self.assertEqual(int(rescued_arr[5, 5, 3]), 0)      # corner backdrop stays transparent!

        padded = center_pad_rgba(rescued, target_size=256, margin_ratio=0.1)
        self.assertEqual(padded.size, (256, 256))

    def test_recessed_seat_preserves_ring_opacity_and_background_transparency(self) -> None:
        # 120x120 transparent canvas with an opaque yellow-gold ring square in the middle
        arr = np.zeros((120, 120, 4), dtype=np.uint8)
        arr[20:100, 20:100] = [215, 180, 95, 255]
        img = Image.fromarray(arr, mode="RGBA")

        stones = [{"id": "G001", "box": [350, 350, 650, 650], "contour": []}]
        mask = polygon_stone_mask(stones, 120, 120, mask_inset=0.05)
        eroded = erode_mask_for_prongs(mask, radius_px=1)
        self.assertLess(int(np.count_nonzero(eroded)), int(np.count_nonzero(mask)))

        out, seat_rgb = apply_recessed_metal_seat(img, eroded, feather_radius=1.0)
        out_arr = np.asarray(out)
        # Background corner remains fully transparent
        self.assertEqual(int(out_arr[5, 5, 3]), 0)
        # Center stone pixel is opaque recessed metal seat, not a transparent hole
        self.assertEqual(int(out_arr[60, 60, 3]), 255)
        self.assertLess(int(out_arr[60, 60, 0]), 135)
        # Warm yellow-gold seat has R > B
        self.assertGreater(seat_rgb[0], seat_rgb[2])

    def test_gate2_mesh_integrity_torus_vs_solid_sphere(self) -> None:
        try:
            import tempfile
            from pathlib import Path
            import trimesh
        except ImportError:
            self.skipTest("trimesh not installed in local Python")

        from trellis2_conditioning import validate_ring_mesh_integrity

        with tempfile.TemporaryDirectory() as tmp:
            torus = trimesh.creation.torus(major_radius=1.0, minor_radius=0.18, major_sections=64, minor_sections=32)
            torus_path = Path(tmp) / "ring.glb"
            torus.export(str(torus_path))
            res_ok = validate_ring_mesh_integrity(torus_path, min_faces=500)
            self.assertTrue(res_ok["pass"], msg=f"Torus should pass Gate 2: {res_ok}")
            self.assertTrue(res_ok["checks"]["hasOpenFingerHole"])
            self.assertTrue(res_ok["checks"]["singleComponent"])

            sphere = trimesh.creation.icosphere(subdivisions=3, radius=1.0)
            sphere_path = Path(tmp) / "solid.glb"
            sphere.export(str(sphere_path))
            res_bad = validate_ring_mesh_integrity(sphere_path, min_faces=500)
            self.assertFalse(res_bad["pass"])
            self.assertFalse(res_bad["checks"]["hasOpenFingerHole"])

    def test_articulated_parts_are_not_forced_into_one_fused_component(self):
        import tempfile
        from pathlib import Path
        import trimesh
        from trellis2_conditioning import validate_jewelry_mesh_integrity, render_metal_contact_sheet
        with tempfile.TemporaryDirectory() as tmp:
            a = trimesh.creation.icosphere(subdivisions=3, radius=.15)
            b = a.copy(); b.apply_translation([.4, 0, 0])
            path = Path(tmp) / "links.glb"
            trimesh.util.concatenate([a,b]).export(path)
            linked = validate_jewelry_mesh_integrity(path, category="bracelet", sub_type="tennis")
            self.assertTrue(linked["checks"]["componentStructureOk"])
            self.assertFalse(linked["checks"]["singleComponent"])
            ring = validate_jewelry_mesh_integrity(path, category="ring")
            self.assertFalse(ring["pass"])
            output = render_metal_contact_sheet(path, Path(tmp)/"proof.png", size=120)
            with Image.open(output) as proof:
                self.assertEqual(proof.size, (240,240))

    def test_pixel_mask_overlay_and_dilation(self) -> None:
        rgb = Image.new("RGB", (80, 80), (200, 200, 200))
        mask = np.zeros((80, 80), dtype=np.uint8)
        mask[30:50, 30:50] = 255
        dilated = dilate_mask(mask, radius_px=2)
        self.assertGreater(int(np.count_nonzero(dilated)), int(np.count_nonzero(mask)))
        fg = np.zeros((80, 80), dtype=np.uint8)
        fg[15:65, 15:65] = 255
        overlay = render_pixel_mask_overlay(rgb, mask, fg)
        self.assertEqual(overlay.size, (80, 80))
        arr = np.asarray(overlay)
        # Stone center is tinted vividly red (R >> G, B)
        self.assertGreater(int(arr[40, 40, 0]), int(arr[40, 40, 1]) + 60)
        # Metal region outside stone is tinted subtly cyan (B > R)
        self.assertGreater(int(arr[22, 22, 2]), int(arr[22, 22, 0]))


if __name__ == "__main__":
    unittest.main()
