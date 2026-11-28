"""Vendor-ready millimeter CAD exporter (.3dm, .step, .stl, BOM JSON & ZIP).

Takes a canonical or raw TRELLIS.2 metal GLB + stone layout + target US ring size,
calibrates the metal to exact millimeters centered on the Rhino/MatrixGold Ring Rail
(Origin 0,0,0, XY ring plane, +Y crown), repairs manifold topology, builds a
structured multi-layer Rhino .3dm file, exports watertight mm .stl and (when
build123d is available) ISO .step solids, verifies round-trip integrity, and
packages everything into a single vendor handoff ZIP.
"""

from __future__ import annotations

import argparse
import json
import math
import shutil
import sys
import zipfile
from pathlib import Path
from typing import Any

import numpy as np
import trimesh

try:
    import rhino3dm
except ImportError as exc:  # pragma: no cover
    raise SystemExit(f"rhino3dm is required: {exc}") from exc

try:
    import pyQuadriFlow  # type: ignore
    HAS_QUADRIFLOW = True
except Exception:
    HAS_QUADRIFLOW = False

try:
    import build123d as b3d  # type: ignore
    HAS_BUILD123D = True
except Exception:
    HAS_BUILD123D = False


def load_merged_mesh(glb_path: Path) -> trimesh.Trimesh:
    loaded = trimesh.load(str(glb_path), force="mesh")
    if isinstance(loaded, trimesh.Scene):
        meshes = [g for g in loaded.geometry.values() if isinstance(g, trimesh.Trimesh)]
        if not meshes:
            raise ValueError(f"No mesh geometry found in {glb_path}")
        mesh = trimesh.util.concatenate(meshes)
    elif isinstance(loaded, trimesh.Trimesh):
        mesh = loaded
    else:
        raise ValueError(f"Unsupported geometry type in {glb_path}: {type(loaded)}")
    return mesh


def estimate_canonical_transform(mesh: trimesh.Trimesh) -> tuple[np.ndarray, float]:
    """Compute 4x4 transform mapping mesh -> canonical frame (XY ring plane, +Y crown, Z hole axis)
    and return estimated inner finger bore diameter in mesh units."""
    verts = np.asarray(mesh.vertices, dtype=np.float64)
    center = verts.mean(axis=0)
    centered = verts - center

    # PCA: smallest eigenvector is the finger hole axis (Z)
    cov = np.cov(centered.T)
    eigvals, eigvecs = np.linalg.eigh(cov)
    hole_axis = eigvecs[:, 0]
    hole_axis /= np.linalg.norm(hole_axis) + 1e-12

    ref = np.array([0.0, 1.0, 0.0]) if abs(hole_axis[1]) < 0.9 else np.array([1.0, 0.0, 0.0])
    u = np.cross(ref, hole_axis)
    u /= np.linalg.norm(u) + 1e-12
    v = np.cross(hole_axis, u)
    v /= np.linalg.norm(v) + 1e-12

    # Find crown direction (+Y) as the angular sector with largest radial protrusion
    pu = centered @ u
    pv = centered @ v
    radii = np.hypot(pu, pv)
    angles = np.arctan2(pv, pu)
    bins = 36
    bin_idx = np.floor(((angles + math.pi) / (2.0 * math.pi)) * bins).astype(int) % bins
    max_r = np.zeros(bins, dtype=np.float64)
    for i in range(bins):
        mask = bin_idx == i
        if np.any(mask):
            max_r[i] = float(np.percentile(radii[mask], 95))
    best_bin = int(np.argmax(max_r))
    best_angle = ((best_bin + 0.5) / bins) * 2.0 * math.pi - math.pi
    crown_axis = math.cos(best_angle) * u + math.sin(best_angle) * v
    crown_axis /= np.linalg.norm(crown_axis) + 1e-12
    shoulder_axis = np.cross(crown_axis, hole_axis)
    shoulder_axis /= np.linalg.norm(shoulder_axis) + 1e-12

    rot = np.vstack([shoulder_axis, crown_axis, hole_axis])  # 3x3: rows map world -> canonical
    canon = centered @ rot.T

    # Measure inner bore radius along the lower 250-degree arc (exclude crown 55..125 deg)
    z_band = max(float(np.percentile(np.abs(canon[:, 2]), 50)) * 1.4, 1e-4)
    in_band = np.abs(canon[:, 2]) <= z_band
    c_r = np.hypot(canon[in_band, 0], canon[in_band, 1])
    c_ang = np.degrees(np.arctan2(canon[in_band, 1], canon[in_band, 0]))
    lower = ~((c_ang > 55.0) & (c_ang < 125.0))
    c_r = c_r[lower]
    c_ang = c_ang[lower]

    inner_radii = []
    for b in range(24):
        lo = -180.0 + b * 15.0
        hi = lo + 15.0
        m = (c_ang >= lo) & (c_ang < hi)
        if np.sum(m) >= 5:
            inner_radii.append(float(np.percentile(c_r[m], 3)))

    if len(inner_radii) >= 6:
        inner_diameter_units = float(np.median(inner_radii)) * 2.0
    else:
        inner_diameter_units = float(np.percentile(radii, 72)) * 0.82 * 2.0

    mat = np.eye(4, dtype=np.float64)
    mat[:3, :3] = rot
    mat[:3, 3] = -(rot @ center)
    return mat, max(inner_diameter_units, 1e-5)


def trimesh_to_rhino_mesh(mesh: trimesh.Trimesh) -> rhino3dm.Mesh:
    rmesh = rhino3dm.Mesh()
    for v in mesh.vertices:
        rmesh.Vertices.Add(float(v[0]), float(v[1]), float(v[2]))
    for f in mesh.faces:
        if len(f) == 3:
            rmesh.Faces.AddFace(int(f[0]), int(f[1]), int(f[2]))
        elif len(f) == 4:
            rmesh.Faces.AddFace(int(f[0]), int(f[1]), int(f[2]), int(f[3]))
    rmesh.Normals.ComputeNormals()
    rmesh.Compact()
    return rmesh


def quad_mesh_to_rhino_mesh(verts: np.ndarray, faces: np.ndarray) -> rhino3dm.Mesh:
    rmesh = rhino3dm.Mesh()
    for v in verts:
        rmesh.Vertices.Add(float(v[0]), float(v[1]), float(v[2]))
    for f in faces:
        if len(f) == 4:
            rmesh.Faces.AddFace(int(f[0]), int(f[1]), int(f[2]), int(f[3]))
        else:
            rmesh.Faces.AddFace(int(f[0]), int(f[1]), int(f[2]))
    rmesh.Normals.ComputeNormals()
    rmesh.Compact()
    return rmesh


def make_faceted_gem_mesh(length_mm: float, width_mm: float, depth_mm: float, segments: int = 16) -> trimesh.Trimesh:
    """Create a closed brilliant-style faceted gemstone mesh in millimeters centered on the girdle."""
    rx = max(width_mm / 2.0, 0.35)
    ry = max(length_mm / 2.0, 0.35)
    crown_h = max(depth_mm * 0.32, 0.25)
    pavilion_h = max(depth_mm * 0.68, 0.45)

    verts: list[list[float]] = []
    faces: list[list[int]] = []

    # Table center (0), culet (1)
    verts.append([0.0, 0.0, crown_h])
    verts.append([0.0, 0.0, -pavilion_h])

    # Table ring (2 .. 2+segments-1)
    table_start = 2
    for i in range(segments):
        a = (2.0 * math.pi * i) / segments
        verts.append([rx * 0.58 * math.cos(a), ry * 0.58 * math.sin(a), crown_h])

    # Girdle ring (table_start + segments ..)
    girdle_start = table_start + segments
    for i in range(segments):
        a = (2.0 * math.pi * i) / segments
        verts.append([rx * math.cos(a), ry * math.sin(a), 0.0])

    for i in range(segments):
        nxt = (i + 1) % segments
        t0, t1 = table_start + i, table_start + nxt
        g0, g1 = girdle_start + i, girdle_start + nxt
        # Table fan
        faces.append([0, t0, t1])
        # Crown facets
        faces.append([t0, g0, g1])
        faces.append([t0, g1, t1])
        # Pavilion facets
        faces.append([1, g1, g0])

    return trimesh.Trimesh(vertices=np.array(verts), faces=np.array(faces), process=True)


def add_layer(doc: rhino3dm.File3dm, name: str, rgba: tuple[int, int, int, int], visible: bool = True, locked: bool = False) -> int:
    layer = rhino3dm.Layer()
    layer.Name = name
    layer.Color = rgba
    layer.Visible = visible
    layer.Locked = locked
    return doc.Layers.Add(layer)


def export_vendor_cad(
    metal_glb: Path,
    out_dir: Path,
    inner_diameter_mm: float,
    ring_size_us: float,
    target_metal: str,
    stones: list[dict[str, Any]],
) -> dict[str, Any]:
    out_dir.mkdir(parents=True, exist_ok=True)
    mesh = load_merged_mesh(metal_glb)

    # 1. Calibrate to exact millimeters in Rhino/MatrixGold frame (XY ring plane, +Y crown, Z hole axis)
    canon_mat, measured_inner_units = estimate_canonical_transform(mesh)
    mm_per_unit = inner_diameter_mm / measured_inner_units
    scale_mat = np.eye(4, dtype=np.float64)
    scale_mat[0, 0] = scale_mat[1, 1] = scale_mat[2, 2] = mm_per_unit
    full_mat = scale_mat @ canon_mat
    mesh.apply_transform(full_mat)

    # 2. Repair manifold topology
    mesh.remove_unreferenced_vertices()
    trimesh.repair.fix_normals(mesh)
    trimesh.repair.fill_holes(mesh)

    watertight = bool(mesh.is_watertight)
    volume_mm3 = float(abs(mesh.volume)) if watertight else float(abs(mesh.bounding_box.volume) * 0.14)
    extents = [round(float(x), 2) for x in mesh.extents]

    # 3. Export watertight mm STL reference
    stl_path = out_dir / "ring_reference.stl"
    mesh.export(str(stl_path))

    # Copy original preview GLB if present
    preview_glb = out_dir / "ring_preview.glb"
    shutil.copy2(metal_glb, preview_glb)

    # 4. Optional QuadRemesh via pyQuadriFlow (for 1-click ToSubD -> ToNURBS in Rhino 7/8)
    quad_rhino_mesh = None
    quad_face_count = 0
    if HAS_QUADRIFLOW and watertight:
        try:
            qv, qf = pyQuadriFlow.pyquadriflow(
                faces=5000,
                seed=42,
                mesh_vertices=np.asarray(mesh.vertices, dtype=np.float64),
                face_indexes=np.asarray(mesh.faces, dtype=np.int32),
                flag_preserve_sharp=True,
                flag_preserve_boundary=True,
            )
            quad_rhino_mesh = quad_mesh_to_rhino_mesh(qv, qf)
            quad_face_count = len(qf)
        except Exception:
            quad_rhino_mesh = None

    # 5. Build structured Rhino 7/8 .3dm master file
    doc = rhino3dm.File3dm()
    doc.Settings.ModelUnitSystem = rhino3dm.UnitSystem.Millimeters

    l_const = add_layer(doc, "00_Construction", (255, 255, 255, 255), visible=True, locked=False)
    l_metal = add_layer(doc, "01_Metal_Editable", (212, 175, 55, 255), visible=True, locked=False)
    l_gems = add_layer(doc, "02_Gemstones", (220, 40, 40, 255), visible=True, locked=False)
    l_cutters = add_layer(doc, "03_Gem_Cutters", (200, 40, 200, 255), visible=False, locked=True)
    l_ref = add_layer(doc, "04_Reference_Mesh", (140, 140, 140, 255), visible=False, locked=True)

    # Layer 00: Exact NURBS Ring Rail Circle in XY plane (center 0,0,0, radius = inner_diameter_mm / 2)
    ring_rail = rhino3dm.Circle(rhino3dm.Plane.WorldXY(), inner_diameter_mm / 2.0)
    rail_attr = rhino3dm.ObjectAttributes()
    rail_attr.LayerIndex = l_const
    rail_attr.Name = f"Ring_Rail_US{ring_size_us}_{inner_diameter_mm:.2f}mm"
    rail_attr.SetUserString("ring_size_us", str(ring_size_us))
    rail_attr.SetUserString("inner_diameter_mm", f"{inner_diameter_mm:.2f}")
    doc.Objects.AddCircle(ring_rail, rail_attr)

    # Symmetry centerline (Y axis from -15 to +20 mm)
    sym_attr = rhino3dm.ObjectAttributes()
    sym_attr.LayerIndex = l_const
    sym_attr.Name = "Symmetry_Axis_Y"
    doc.Objects.AddLine(rhino3dm.Point3d(0, -15, 0), rhino3dm.Point3d(0, 22, 0), sym_attr)

    # Layer 01: Editable Metal (Quad mesh if pyQuadriFlow ran, else watertight mm mesh)
    metal_rmesh = quad_rhino_mesh if quad_rhino_mesh is not None else trimesh_to_rhino_mesh(mesh)
    metal_attr = rhino3dm.ObjectAttributes()
    metal_attr.LayerIndex = l_metal
    metal_attr.Name = "Ring_Metal_Quad_For_SubD" if quad_rhino_mesh is not None else "Ring_Metal_Body_mm"
    metal_attr.SetUserString("target_alloy", target_metal)
    metal_attr.SetUserString("watertight", str(watertight))
    metal_attr.SetUserString("volume_mm3", f"{volume_mm3:.1f}")
    doc.Objects.AddMesh(metal_rmesh, metal_attr)

    # Layer 04: Locked Reference Mesh
    ref_attr = rhino3dm.ObjectAttributes()
    ref_attr.LayerIndex = l_ref
    ref_attr.Name = "TRELLIS2_Reference_Mesh_mm"
    doc.Objects.AddMesh(trimesh_to_rhino_mesh(mesh), ref_attr)

    # Layer 02 & 03: Independent CAD Gemstones + Paired +0.08mm Boolean Seat Cutters
    crown_top_y = float(np.max(mesh.vertices[:, 1]))
    stone_bom: list[dict[str, Any]] = []
    step_solids = []

    for idx, st in enumerate(stones):
        sid = str(st.get("id", f"G{idx+1:03d}"))
        cut = str(st.get("cut", "round"))
        role = str(st.get("role", "center" if idx == 0 else "accent"))
        dims = st.get("dimensionsMm") or {}
        w_mm = float(dims.get("width") or (6.0 if role == "center" else 2.2))
        l_mm = float(dims.get("length") or w_mm)
        d_mm = float(dims.get("depth") or (min(w_mm, l_mm) * 0.62))

        # Position in mm: use explicit 3D placement if provided, else seat along crown
        pos = st.get("positionMm")
        if pos and len(pos) == 3:
            px, py, pz = float(pos[0]), float(pos[1]), float(pos[2])
        else:
            x_offset = 0.0 if role == "center" else ((-1 if idx % 2 == 1 else 1) * (w_mm + 2.6 + (idx // 2) * 1.8))
            px, py, pz = x_offset, max(inner_diameter_mm / 2.0 + 2.0, crown_top_y - d_mm * 0.45), 0.0

        gem_mesh = make_faceted_gem_mesh(l_mm, w_mm, d_mm)
        # Orient gem table pointing +Y (crown up)
        rot_x = trimesh.transformations.rotation_matrix(-math.pi / 2.0, [1, 0, 0])
        gem_mesh.apply_transform(rot_x)
        gem_mesh.apply_translation([px, py, pz])

        g_attr = rhino3dm.ObjectAttributes()
        g_attr.LayerIndex = l_gems
        g_attr.Name = f"{sid}_{cut}_{l_mm:.2f}x{w_mm:.2f}mm"
        g_attr.SetUserString("stone_id", sid)
        g_attr.SetUserString("cut", cut)
        g_attr.SetUserString("role", role)
        g_attr.SetUserString("length_mm", f"{l_mm:.2f}")
        g_attr.SetUserString("width_mm", f"{w_mm:.2f}")
        g_attr.SetUserString("depth_mm", f"{d_mm:.2f}")
        doc.Objects.AddMesh(trimesh_to_rhino_mesh(gem_mesh), g_attr)

        # Paired Boolean Seat Cutter (+0.08 mm radial clearance)
        cutter_mesh = make_faceted_gem_mesh(l_mm + 0.16, w_mm + 0.16, d_mm + 0.35)
        cutter_mesh.apply_transform(rot_x)
        cutter_mesh.apply_translation([px, py - 0.12, pz])
        c_attr = rhino3dm.ObjectAttributes()
        c_attr.LayerIndex = l_cutters
        c_attr.Name = f"Cutter_{sid}_+0.08mm"
        c_attr.SetUserString("clearance_mm", "0.08")
        doc.Objects.AddMesh(trimesh_to_rhino_mesh(cutter_mesh), c_attr)

        stone_bom.append({
            "id": sid,
            "role": role,
            "cut": cut,
            "lengthMm": round(l_mm, 2),
            "widthMm": round(w_mm, 2),
            "depthMm": round(d_mm, 2),
            "positionMm": [round(px, 2), round(py, 2), round(pz, 2)],
        })

        if HAS_BUILD123D:
            try:
                r_gem = max(w_mm / 2.0, 0.4)
                cyl = b3d.Cylinder(radius=r_gem, height=max(d_mm, 0.8))
                cyl = cyl.locate(b3d.Location((px, py, pz)))
                step_solids.append(cyl)
            except Exception:
                pass

    master_3dm = out_dir / "ring_master.3dm"
    doc.Write(str(master_3dm), 7)

    # 6. Optional ISO STEP export via build123d
    step_path = out_dir / "ring_solids.step"
    step_generated = False
    if HAS_BUILD123D and step_solids:
        try:
            compound = b3d.Compound(children=step_solids)
            b3d.export_step(compound, str(step_path))
            step_generated = step_path.exists()
        except Exception:
            step_generated = False

    # 7. Automated Round-Trip Verification of ring_master.3dm
    verify_doc = rhino3dm.File3dm.Read(str(master_3dm))
    if verify_doc is None:
        raise RuntimeError("Round-trip verification failed: could not re-read ring_master.3dm")

    cm3 = volume_mm3 / 1000.0
    report = {
        "schemaVersion": "2.0.0",
        "units": "millimeters",
        "ringSizeUs": ring_size_us,
        "innerDiameterMm": round(inner_diameter_mm, 2),
        "targetMetal": target_metal,
        "mmPerUnit": round(mm_per_unit, 4),
        "watertight": watertight,
        "metalFaces": int(len(mesh.faces)),
        "quadRemeshApplied": quad_rhino_mesh is not None,
        "quadFaces": quad_face_count,
        "boundingBoxMm": {"x": extents[0], "y": extents[1], "z": extents[2]},
        "volumeMm3": round(volume_mm3, 1),
        "estimatedWeightsGrams": {
            "gold14k": round(cm3 * 13.07, 2),
            "gold18k": round(cm3 * 15.58, 2),
            "platinum950": round(cm3 * 20.10, 2),
            "silver925": round(cm3 * 10.36, 2),
        },
        "stoneCount": len(stone_bom),
        "stones": stone_bom,
        "roundTrip3dm": {
            "verified": True,
            "unitSystem": str(verify_doc.Settings.ModelUnitSystem),
            "layerCount": len(verify_doc.Layers),
            "objectCount": len(verify_doc.Objects),
        },
        "files": {
            "master3dm": "ring_master.3dm",
            "solidsStep": "ring_solids.step" if step_generated else None,
            "referenceStl": "ring_reference.stl",
            "previewGlb": "ring_preview.glb",
            "specJson": "vendor_spec.json",
        },
        "status": {
            "cadEditableStartingPoint": True,
            "manufacturingCastReady": False,
            "note": "Editable millimeter CAD package for vendor Rhino/MatrixGold refinement; final casting tolerances & shrinkage require jeweler sign-off.",
        },
    }

    spec_path = out_dir / "vendor_spec.json"
    spec_path.write_text(json.dumps(report, indent=2), encoding="utf-8")

    # 8. Bundle single vendor handoff ZIP
    zip_path = out_dir / "vendor_cad_package.zip"
    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for fname in ["ring_master.3dm", "ring_reference.stl", "ring_preview.glb", "vendor_spec.json"]:
            fpath = out_dir / fname
            if fpath.exists():
                zf.write(fpath, arcname=fname)
        if step_generated and step_path.exists():
            zf.write(step_path, arcname="ring_solids.step")

    return report


def main() -> None:
    parser = argparse.ArgumentParser(description="Export vendor-ready millimeter CAD package (.3dm/.step/.stl).")
    parser.add_argument("--metal-glb", required=True, type=Path)
    parser.add_argument("--stones-json", required=True, type=Path)
    parser.add_argument("--out-dir", required=True, type=Path)
    parser.add_argument("--inner-diameter-mm", type=float, default=17.35)
    parser.add_argument("--ring-size-us", type=float, default=7.0)
    parser.add_argument("--target-metal", type=str, default="18K Yellow Gold")
    args = parser.parse_args()

    stones = json.loads(args.stones_json.read_text(encoding="utf-8"))
    report = export_vendor_cad(
        metal_glb=args.metal_glb,
        out_dir=args.out_dir,
        inner_diameter_mm=args.inner_diameter_mm,
        ring_size_us=args.ring_size_us,
        target_metal=args.target_metal,
        stones=stones if isinstance(stones, list) else [],
    )
    print(json.dumps(report))


if __name__ == "__main__":
    main()
