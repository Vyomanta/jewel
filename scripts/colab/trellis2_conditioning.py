"""Pure, testable conditioning and mesh-inspection utilities for SAM 2 + TRELLIS.2."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image, ImageDraw, ImageFilter


def box_norm_to_xyxy(box: list[float], width: int, height: int) -> tuple[int, int, int, int]:
    """Convert normalized [ymin, xmin, ymax, xmax] (0..1000) to pixel [x0, y0, x1, y1]."""
    y0, x0, y1, x1 = box
    px0 = max(0, min(width - 1, int(round(x0 / 1000.0 * width))))
    py0 = max(0, min(height - 1, int(round(y0 / 1000.0 * height))))
    px1 = max(px0 + 1, min(width, int(round(x1 / 1000.0 * width))))
    py1 = max(py0 + 1, min(height, int(round(y1 / 1000.0 * height))))
    return px0, py0, px1, py1


def polygon_stone_mask(
    stones: list[dict[str, Any]],
    width: int,
    height: int,
    mask_inset: float = 0.08,
) -> np.ndarray:
    """Build a binary uint8 mask (255 = stone, 0 = non-stone) from reviewed contours or fallback ellipses."""
    mask = Image.new("L", (width, height), 0)
    draw = ImageDraw.Draw(mask)

    for stone in stones:
        points = stone.get("contour") or []
        if len(points) < 3:
            y0, x0, y1, x1 = stone["box"]
            cx, cy = (x0 + x1) / 2.0, (y0 + y1) / 2.0
            rx, ry = (x1 - x0) / 2.0, (y1 - y0) / 2.0
            angles = np.linspace(0, 2 * np.pi, 24, endpoint=False)
            points = [[cx + rx * float(np.cos(t)), cy + ry * float(np.sin(t))] for t in angles]

        arr = np.asarray(points, dtype=np.float64)
        center = arr.mean(axis=0)
        shrunk = center + (arr - center) * (1.0 - max(0.0, min(0.4, mask_inset)))
        poly = [(float(x) / 1000.0 * width, float(y) / 1000.0 * height) for x, y in shrunk]
        if len(poly) >= 3:
            draw.polygon(poly, fill=255)

    return np.asarray(mask, dtype=np.uint8)


def erode_mask_for_prongs(mask: np.ndarray, radius_px: int = 2) -> np.ndarray:
    """Gently shrink a binary stone mask so thin overlapping prongs and bezel walls survive."""
    if radius_px <= 0:
        return mask
    size = radius_px * 2 + 1
    eroded = Image.fromarray(mask, mode="L").filter(ImageFilter.MinFilter(size=size))
    return np.asarray(eroded, dtype=np.uint8)


def dilate_mask(mask: np.ndarray, radius_px: int = 2) -> np.ndarray:
    """Expand a binary stone mask slightly so bright stone edges do not bleed past the mask."""
    if radius_px <= 0:
        return mask
    size = radius_px * 2 + 1
    dilated = Image.fromarray(mask, mode="L").filter(ImageFilter.MaxFilter(size=size))
    return np.asarray(dilated, dtype=np.uint8)


def render_pixel_mask_overlay(
    rgb_image: Image.Image,
    stone_mask: np.ndarray,
    foreground_alpha: np.ndarray | None = None,
) -> Image.Image:
    """Render a pixel-exact stone (red) + metal silhouette (cyan edge) visual overlay for Gate 1 review."""
    rgb = np.asarray(rgb_image.convert("RGB"), dtype=np.float32)
    h, w = rgb.shape[:2]
    if stone_mask.shape[:2] != (h, w):
        stone_mask = np.asarray(
            Image.fromarray(stone_mask, mode="L").resize((w, h), Image.Resampling.NEAREST),
            dtype=np.uint8,
        )
    stone_bin = stone_mask >= 128
    out = rgb.copy()

    # Subtle cool cyan highlight on preserved metal architecture if foreground alpha is available
    if foreground_alpha is not None:
        if foreground_alpha.shape[:2] != (h, w):
            foreground_alpha = np.asarray(
                Image.fromarray(foreground_alpha, mode="L").resize((w, h), Image.Resampling.NEAREST),
                dtype=np.uint8,
            )
        fg_bin = foreground_alpha >= 96
        metal_bin = fg_bin & (~stone_bin)
        out[metal_bin] = out[metal_bin] * 0.82 + np.array([38.0, 198.0, 235.0], dtype=np.float32) * 0.18
        # Crisp cyan boundary on foreground silhouette
        fg_u8 = (fg_bin.astype(np.uint8) * 255)
        fg_edge = (dilate_mask(fg_u8, 1) > 0) & (~fg_bin)
        out[fg_edge] = np.array([0.0, 210.0, 255.0], dtype=np.float32)

    # Vivid translucent red fill + sharp red boundary on pixel-exact gemstone regions
    out[stone_bin] = out[stone_bin] * 0.48 + np.array([255.0, 48.0, 64.0], dtype=np.float32) * 0.52
    stone_u8 = (stone_bin.astype(np.uint8) * 255)
    stone_edge = (stone_u8 > 0) & (erode_mask_for_prongs(stone_u8, 1) == 0)
    out[stone_edge] = np.array([255.0, 28.0, 48.0], dtype=np.float32)
    return Image.fromarray(np.clip(np.round(out), 0, 255).astype(np.uint8), mode="RGB")


def estimate_metal_seat_rgb(rgba: np.ndarray, stone_mask: np.ndarray) -> tuple[int, int, int]:
    """Sample opaque non-stone ring metal pixels to compute a realistic darkened empty-seat tone."""
    alpha = rgba[:, :, 3]
    metal_region = (alpha >= 200) & (stone_mask < 128)
    if not np.any(metal_region):
        return (78, 72, 64)

    rgb = rgba[:, :, :3][metal_region]
    lum = 0.299 * rgb[:, 0] + 0.587 * rgb[:, 1] + 0.114 * rgb[:, 2]
    valid = (lum > 18) & (lum < 242)
    samples = rgb[valid] if np.count_nonzero(valid) >= 20 else rgb
    med = np.median(samples, axis=0)
    scale = 0.48
    return (
        int(np.clip(round(float(med[0]) * scale), 24, 130)),
        int(np.clip(round(float(med[1]) * scale), 24, 130)),
        int(np.clip(round(float(med[2]) * scale), 24, 130)),
    )


def apply_recessed_metal_seat(
    rgba_image: Image.Image,
    stone_mask: np.ndarray,
    feather_radius: float = 1.5,
) -> tuple[Image.Image, tuple[int, int, int]]:
    """
    Replace stone pixels inside an RGBA ring image with a darkened, softly feathered
    recessed metal seat while keeping the ring silhouette and prongs opaque.
    """
    rgba = np.asarray(rgba_image.convert("RGBA"), dtype=np.uint8).copy()
    if stone_mask.shape[:2] != rgba.shape[:2]:
        raise ValueError("stone_mask shape must match rgba_image dimensions")

    seat_rgb = estimate_metal_seat_rgb(rgba, stone_mask)
    if not np.any(stone_mask > 0):
        return Image.fromarray(rgba, mode="RGBA"), seat_rgb

    # Restrict edits to opaque foreground pixels so background transparency stays clean.
    fg_stone = np.where(rgba[:, :, 3] >= 128, stone_mask, 0).astype(np.uint8)
    soft_mask = Image.fromarray(fg_stone, mode="L")
    if feather_radius > 0:
        soft_mask = soft_mask.filter(ImageFilter.GaussianBlur(radius=feather_radius))

    blend = (np.asarray(soft_mask, dtype=np.float32) / 255.0)[:, :, None]
    seat = np.asarray(seat_rgb, dtype=np.float32)[None, None, :]
    out_rgb = rgba[:, :, :3].astype(np.float32) * (1.0 - blend) + seat * blend
    rgba[:, :, :3] = np.clip(np.round(out_rgb), 0, 255).astype(np.uint8)
    return Image.fromarray(rgba, mode="RGBA"), seat_rgb


def rescue_blurry_ring_alpha(rgb_image: Image.Image, rembg_rgba: Image.Image) -> Image.Image:
    """
    Prevent background removal from erasing soft/blurry sections of thin ring bands
    on uniform studio backdrops by rescuing foreground pixels that clearly differ from corners.
    """
    rgb = np.asarray(rgb_image.convert("RGB"), dtype=np.float32)
    rgba = np.asarray(rembg_rgba.convert("RGBA"), dtype=np.uint8).copy()
    h, w = rgb.shape[:2]

    # Sample the 4 corners to detect if the backdrop is relatively uniform.
    patch = max(8, min(h, w) // 20)
    corners = np.concatenate([
        rgb[:patch, :patch].reshape(-1, 3),
        rgb[:patch, -patch:].reshape(-1, 3),
        rgb[-patch:, :patch].reshape(-1, 3),
        rgb[-patch:, -patch:].reshape(-1, 3),
    ], axis=0)
    bg_std = float(np.std(corners))
    if bg_std < 18.0:
        bg_med = np.median(corners, axis=0)
        dist = np.linalg.norm(rgb - bg_med[None, None, :], axis=2)
        chroma = np.max(rgb, axis=2) - np.min(rgb, axis=2)
        # Rescue chromatic blurry bands (e.g. rose/yellow gold) or high-contrast dark metal,
        # while ignoring neutral-grey drop-shadows on white/light studio backdrops.
        rescued = (((chroma >= 14.0) & (dist > 24.0)) | (dist > 95.0)) & (rgba[:, :, 3] < 220)
        rgba[:, :, 3] = np.where(rescued, 255, rgba[:, :, 3]).astype(np.uint8)
        # Suppress faint background halo specks.
        rgba[:, :, 3] = np.where(rgba[:, :, 3] < 24, 0, rgba[:, :, 3]).astype(np.uint8)
    return Image.fromarray(rgba, mode="RGBA")


def strip_bottom_drop_shadow(rgba_image: Image.Image) -> Image.Image:
    """Remove dark neutral floor drop-shadow blobs under the bottom of a studio ring cutout."""
    arr = np.asarray(rgba_image.convert("RGBA"), dtype=np.uint8).copy()
    alpha = arr[:, :, 3]
    ys, _ = np.where(alpha > 24)
    if len(ys) < 20:
        return rgba_image
    y_min, y_max = int(ys.min()), int(ys.max())
    # Only inspect the lowest 14% of the silhouette where studio floor shadows appear
    y_cut = y_min + int((y_max - y_min) * 0.86)
    rgb = arr[y_cut:, :, :3].astype(np.float32)
    lum = 0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2]
    chroma = rgb.max(axis=2) - rgb.min(axis=2)
    shadow_mask = (arr[y_cut:, :, 3] > 0) & (lum < 28.0) & (chroma < 18.0)
    arr[y_cut:, :, 3] = np.where(shadow_mask, 0, arr[y_cut:, :, 3])
    return Image.fromarray(arr, mode="RGBA")


def center_pad_rgba(rgba_image: Image.Image, target_size: int = 1024, margin_ratio: float = 0.08) -> Image.Image:
    """Tightly crop to the ring alpha bounding box and center-pad into a square RGBA image."""
    rgba = rgba_image.convert("RGBA")
    alpha = np.asarray(rgba.getchannel("A"))
    ys, xs = np.where(alpha > 24)
    if len(xs) == 0 or len(ys) == 0:
        return rgba.resize((target_size, target_size), Image.Resampling.LANCZOS)

    x0, x1 = int(xs.min()), int(xs.max()) + 1
    y0, y1 = int(ys.min()), int(ys.max()) + 1
    cropped = rgba.crop((x0, y0, x1, y1))
    inner = int(round(target_size * (1.0 - 2.0 * margin_ratio)))
    cw, ch = cropped.size
    scale = min(inner / max(1, cw), inner / max(1, ch))
    nw, nh = max(1, int(round(cw * scale))), max(1, int(round(ch * scale)))
    resized = cropped.resize((nw, nh), Image.Resampling.LANCZOS)

    canvas = Image.new("RGBA", (target_size, target_size), (0, 0, 0, 0))
    canvas.paste(resized, ((target_size - nw) // 2, (target_size - nh) // 2), resized)
    return canvas


def center_stone_edit(cutout: Image.Image, stone_mask: Image.Image) -> tuple[Image.Image, Image.Image]:
    """Apply the same foreground crop and padding to the photo and its edit regions."""
    mask = stone_mask.convert("L").resize(cutout.size, Image.Resampling.NEAREST)
    mask_frame = Image.merge("RGBA", (mask, mask, mask, cutout.getchannel("A")))
    centered_mask = center_pad_rgba(mask_frame).getchannel("R")
    # Lanczos ringing just beyond a contour must not grant editing permission.
    return center_pad_rgba(cutout), centered_mask.point(lambda p: 255 if p >= 128 else 0)


def crop_primary_item(
    image: Image.Image,
    crop_box: list[float] | tuple[float, float, float, float],
    padding_ratio: float = 0.12,
) -> Image.Image:
    """Crop to a single primary jewelry item (e.g. one earring from a pair) with clean padding."""
    w, h = image.size
    px0, py0, px1, py1 = box_norm_to_xyxy(list(crop_box), w, h)
    bw, bh = max(1, px1 - px0), max(1, py1 - py0)
    pad_x = int(round(bw * padding_ratio))
    pad_y = int(round(bh * padding_ratio))
    x0 = max(0, px0 - pad_x)
    y0 = max(0, py0 - pad_y)
    x1 = min(w, px1 + pad_x)
    y1 = min(h, py1 + pad_y)
    if (x1 - x0) < 32 or (y1 - y0) < 32:
        return image
    return image.crop((x0, y0, x1, y1))


def select_trellis2_pipeline_type(vram_gib: float) -> str:
    """Pick the highest-fidelity TRELLIS.2 cascade that fits available GPU VRAM."""
    if vram_gib >= 20.0:
        return "1024_cascade"
    return "512"


def inspect_glb_mesh(glb_path: Path) -> dict[str, Any]:
    """Load an exported GLB and return objective geometric integrity statistics."""
    import trimesh

    loaded = trimesh.load(str(glb_path), force="scene")
    geometries = [loaded.to_geometry() if hasattr(loaded, "to_geometry") else trimesh.util.concatenate(tuple(loaded.dump()))] if isinstance(loaded, trimesh.Scene) else [loaded]
    if not geometries:
        raise ValueError("GLB reload produced no geometry")

    verts = sum(int(len(g.vertices)) for g in geometries)
    faces = sum(int(len(g.faces)) for g in geometries)
    bounds = loaded.bounds if hasattr(loaded, "bounds") and loaded.bounds is not None else geometries[0].bounds
    extents = [round(float(x), 4) for x in (bounds[1] - bounds[0])]

    # Count actual 3D spatial connected components (merge UV-seam duplicate vertices first!)
    topo_components = 0
    for g in geometries:
        try:
            welded = g.copy()
            welded.merge_vertices(merge_tex=True, merge_norm=True)
            parts = welded.split(only_watertight=False)
            # Ignore tiny floating dust specs (< 1% of total faces) when counting major components
            major = [p for p in parts if len(p.faces) >= max(50, int(faces * 0.01))]
            topo_components += max(1, len(major))
        except Exception:
            topo_components += 1

    return {
        "vertices": verts,
        "faces": faces,
        "watertight": bool(all(getattr(g, "is_watertight", False) for g in geometries)),
        "components": int(topo_components),
        "extents": extents,
        "fragmented": topo_components > 1,
        "glbReloaded": True,
    }


def _has_projected_bore(geometries, plane_u, plane_v, resolution=160):
    """Find an enclosed central opening in actual triangle silhouettes.

    Vertex density is not bore occupancy: dense crown/prong vertices can project
    into the core of an otherwise open ring. Keep that ratio as telemetry only.
    """
    from PIL import ImageDraw
    projections = [np.column_stack((np.asarray(g.vertices) @ plane_u, np.asarray(g.vertices) @ plane_v)) for g in geometries]
    joined = np.vstack(projections)
    lo, hi = joined.min(axis=0), joined.max(axis=0)
    span = np.maximum(hi-lo, 1e-8)
    image = Image.new("L", (resolution,resolution), 0)
    draw = ImageDraw.Draw(image)
    for g, projection in zip(geometries, projections):
        pixels = (projection-lo)/span*(resolution-5)+2
        for face in np.asarray(g.faces):
            draw.polygon([tuple(p) for p in pixels[face]], fill=255)
    occupied = np.asarray(image) > 0
    visited = occupied.copy()
    regions = []
    for y in range(resolution):
        for x in range(resolution):
            if visited[y,x]: continue
            stack=[(x,y)];visited[y,x]=True;area=0;sx=sy=0;border=False
            while stack:
                px,py=stack.pop();area+=1;sx+=px;sy+=py
                border |= px==0 or py==0 or px==resolution-1 or py==resolution-1
                for nx,ny in ((px-1,py),(px+1,py),(px,py-1),(px,py+1)):
                    if 0<=nx<resolution and 0<=ny<resolution and not visited[ny,nx]:visited[ny,nx]=True;stack.append((nx,ny))
            if not border:regions.append((area,sx/area,sy/area))
    return any(area>resolution*resolution*.025 and abs(cx/resolution-.5)<.36 and abs(cy/resolution-.5)<.36 for area,cx,cy in regions)


def validate_jewelry_mesh_integrity(
    glb_path: Path,
    min_faces: int = 2000,
    category: str = "ring",
    sub_type: str = "",
    shank_style: str = "",
) -> dict[str, Any]:
    """
    Gate 2 Automated 3D Mesh Integrity Check (Universal across all jewelry categories):
    - All categories: verifies (1) single intact component (not shattered) and (2) valid finite proportions.
    - Rings: verifies (3) genuine open inner finger bore and (4) 360° closed-hoop continuity
      (automatically exempts intentionally open/bypass cuff rings from the 360° closed hoop check).
    - Bangles / Closed Bracelets: verifies open inner wrist bore (exempting tennis/link/open cuffs).
    - Pendants / Earrings / Brooches / Necklaces / Cufflinks: allows thinner profile ratios (>= 0.04).
    """
    import trimesh

    stats = inspect_glb_mesh(glb_path)
    loaded = trimesh.load(str(glb_path), force="scene")
    geometries = [loaded.to_geometry() if hasattr(loaded, "to_geometry") else trimesh.util.concatenate(tuple(loaded.dump()))] if isinstance(loaded, trimesh.Scene) else [loaded]
    all_verts = np.vstack([np.asarray(g.vertices, dtype=np.float64) for g in geometries if len(g.vertices) > 0])

    cat = (category or "ring").lower()
    sub = (sub_type or "").lower()
    shank = (shank_style or "").lower()

    finite_ok = bool(np.all(np.isfinite(all_verts)))
    ext = np.asarray(stats["extents"], dtype=np.float64)
    max_ext = float(np.max(ext)) if len(ext) == 3 else 0.0
    min_ext = float(np.min(ext)) if len(ext) == 3 else 0.0
    min_aspect = 0.08 if cat == "ring" else 0.04
    proportions_ok = bool(
        finite_ok and stats["faces"] >= min_faces and max_ext > 1e-4 and (min_ext / max_ext) >= min_aspect
    )

    is_ring = cat == "ring"
    is_open_ring = is_ring and shank in ("open", "bypass")
    is_cuff = sub in ("cuff", "open_cuff") or shank in ("open", "bypass")
    is_closed_bangle = (cat == "bangle" or (cat == "bracelet" and sub == "hinged_bangle")) and not is_cuff
    needs_bore_check = (is_ring and not is_open_ring) or is_closed_bangle
    needs_closed_hoop = (is_ring and not is_open_ring) or (cat == "bangle" and not is_cuff)

    core_ratio = 0.0
    has_open_finger_hole = True
    hoop_coverage = 1.0
    closed_hoop_ok = True

    if needs_bore_check:
        centered = all_verts - all_verts.mean(axis=0, keepdims=True)
        cov = np.cov(centered.T)
        eigvals, eigvecs = np.linalg.eigh(cov)
        plane_u = eigvecs[:, 2]
        plane_v = eigvecs[:, 1]
        proj_u = centered @ plane_u
        proj_v = centered @ plane_v
        radius_est = float(np.percentile(np.hypot(proj_u, proj_v), 92))
        cu = float(np.median(proj_u))
        cv = float(np.median(proj_v))
        du = proj_u - cu
        dv = proj_v - cv
        core_dist = np.hypot(du, dv)
        core_ratio = float(np.mean(core_dist < (radius_est * 0.34))) if radius_est > 1e-5 else 1.0
        has_open_finger_hole = _has_projected_bore(geometries, plane_u, plane_v)

        if needs_closed_hoop:
            ring_mask = core_dist >= (radius_est * 0.30)
            angles = np.arctan2(dv[ring_mask], du[ring_mask])
            bins = np.floor(((angles + np.pi) / (2.0 * np.pi)) * 24).astype(int)
            bins = np.clip(bins, 0, 23)
            counts = np.bincount(bins, minlength=24)
            hoop_coverage = float(np.mean(counts > 0))
            closed_hoop_ok = bool(hoop_coverage >= 0.95)

    articulated = (cat == "bracelet" and sub in ("tennis", "link_bracelet", "charm_bracelet")) or (cat == "earring" and any(kind in sub for kind in ("drop", "chandelier", "dangle"))) or cat == "necklace"
    single_component = bool(stats["components"] == 1 or articulated)
    defects: list[str] = []
    if not single_component:
        defects.append(f"Mesh split into {stats['components']} major components (expected 1 intact {cat}).")
    if needs_bore_check and not has_open_finger_hole:
        bore_name = "finger" if is_ring else "wrist"
        defects.append(f"Inner {bore_name} bore appears filled or occluded (core vertex ratio {core_ratio:.3f}).")
    if needs_closed_hoop and not closed_hoop_ok:
        defects.append(f"{cat.capitalize()} band is broken open (C-shape gap; 360° hoop coverage {hoop_coverage:.2f}).")
    if not proportions_ok:
        defects.append(f"Degenerate mesh geometry (faces={stats['faces']}, extents={stats['extents']}).")

    passed = bool(single_component and has_open_finger_hole and closed_hoop_ok and proportions_ok)
    return {
        "pass": passed,
        "checks": {
            "category": cat,
            "subType": sub,
            "singleComponent": stats["components"] == 1,
            "componentStructureOk": single_component,
            "expectedTopology": "articulated components checked visually" if articulated else "one intact metal component",
            "hasOpenFingerHole": has_open_finger_hole,
            "closedHoopOk": closed_hoop_ok,
            "hoopCoverage": round(hoop_coverage, 3),
            "proportionsOk": proportions_ok,
            "coreVertexRatio": round(core_ratio, 4),
        },
        "defects": defects,
        "stats": stats,
    }


# Backward-compatible alias
validate_ring_mesh_integrity = validate_jewelry_mesh_integrity


def render_metal_contact_sheet(glb_path: Path, output_path: Path, size: int = 420, max_faces: int = 14000) -> Path:
    """Fast, canonical-aligned actual triangle inspection renders; never synthesizes geometry.

    Aligns the mesh to its principal axes (hole/thickness -> Z, primary -> Y), caps rendered
    faces to `max_faces` with backface culling for ~10x faster CPU rendering (~1-2s on Colab),
    and applies crisp metallic key/fill/specular shading so hollow seats and bores are unmistakable.
    """
    import trimesh
    from PIL import ImageDraw

    scene = trimesh.load(str(glb_path), force="scene")
    mesh = scene.to_geometry() if hasattr(scene, "to_geometry") else trimesh.util.concatenate(tuple(scene.dump()))
    vertices = np.asarray(mesh.vertices, dtype=np.float64)
    faces = np.asarray(mesh.faces, dtype=np.int64)
    if not len(vertices) or not len(faces) or not np.isfinite(vertices).all():
        raise ValueError("Cannot render invalid metal geometry")

    # Center and align to principal axes so Front / Side / Top / 3/4 views are upright & consistent
    centered = vertices - (vertices.max(axis=0) + vertices.min(axis=0)) / 2.0
    sample = centered[:: max(1, len(centered) // 8000)]
    if len(sample) >= 16:
        cov = np.cov(sample.T)
        _, eigvecs = np.linalg.eigh(cov)
        axis_z = eigvecs[:, 0].copy()  # smallest variance = finger hole / thickness
        axis_x = eigvecs[:, 1].copy()
        axis_y = eigvecs[:, 2].copy()  # largest variance = crown / vertical
        if abs(axis_z[1]) >= 0.5 and axis_z[1] > 0:
            axis_z = -axis_z
        elif abs(axis_z[1]) < 0.5 and axis_z[2] < 0:
            axis_z = -axis_z
        if axis_y[1] < 0:
            axis_y = -axis_y
        axis_x = np.cross(axis_y, axis_z)
        x_norm = float(np.linalg.norm(axis_x))
        if x_norm > 1e-8:
            axis_x /= x_norm
            axis_y = np.cross(axis_z, axis_x)
            rot = np.column_stack((axis_x, axis_y, axis_z))
            centered = centered @ rot

    scale = max(float(np.ptp(centered, axis=0).max()), 1e-6)
    vertices = centered / scale

    if len(faces) > max_faces:
        stride = max(1, len(faces) // max_faces)
        faces = faces[::stride]

    sheet = Image.new("RGB", (size * 2, size * 2), "#f5f5f5")
    views = [("Front", (0, 0, 1)), ("Side", (1, 0, 0)), ("Top", (0, 1, 0)), ("Three-quarter", (0.85, 0.72, 1.0))]
    key_light = np.array([-0.28, 0.55, 0.85], dtype=np.float64)
    key_light /= np.linalg.norm(key_light)
    fill_light = np.array([0.45, -0.20, 0.65], dtype=np.float64)
    fill_light /= np.linalg.norm(fill_light)
    half_vec = key_light + np.array([0.0, 0.0, 1.0], dtype=np.float64)
    half_vec /= np.linalg.norm(half_vec)

    for i, (label, direction) in enumerate(views):
        forward = np.asarray(direction, dtype=np.float64)
        forward /= np.linalg.norm(forward)
        up = np.array([0.0, 1.0, 0.0]) if abs(forward[1]) < 0.95 else np.array([0.0, 0.0, -1.0])
        right = np.cross(up, forward)
        right /= np.linalg.norm(right)
        up = np.cross(forward, right)

        projected = np.column_stack((vertices @ right, vertices @ up, vertices @ forward))
        tris = projected[faces]
        normals = np.cross(tris[:, 1] - tris[:, 0], tris[:, 2] - tris[:, 0])
        lengths = np.linalg.norm(normals, axis=1)
        valid = lengths > 1e-12
        tris = tris[valid]
        normals = normals[valid] / lengths[valid, None]

        # Backface cull closed surfaces (fallback to all faces if mesh has flipped winding)
        front_mask = normals[:, 2] >= -0.05
        if int(np.count_nonzero(front_mask)) >= max(20, len(tris) // 8):
            tris = tris[front_mask]
            normals = normals[front_mask]

        ndotl_key = np.abs(normals @ key_light)
        ndotl_fill = np.abs(normals @ fill_light)
        spec = np.power(np.abs(normals @ half_vec), 16.0)
        shades = np.clip(0.24 + 0.54 * ndotl_key + 0.18 * ndotl_fill + 0.28 * spec, 0.0, 1.0)

        tile = Image.new("RGB", (size, size), "#f5f5f5")
        draw = ImageDraw.Draw(tile)
        xy = tris[:, :, :2] * (size * 0.74)
        xy[:, :, 0] += size / 2.0
        xy[:, :, 1] = size / 2.0 - xy[:, :, 1]
        order = np.argsort(tris[:, :, 2].mean(axis=1))
        for j in order:
            v = int(68 + 180 * shades[j])
            draw.polygon(
                ((float(xy[j, 0, 0]), float(xy[j, 0, 1])),
                 (float(xy[j, 1, 0]), float(xy[j, 1, 1])),
                 (float(xy[j, 2, 0]), float(xy[j, 2, 1]))),
                fill=(v, v, v),
            )
        draw.text((12, 12), f"{label} - actual mesh", fill="#111111")
        sheet.paste(tile, ((i % 2) * size, (i // 2) * size))
    sheet.save(output_path)
    return output_path
