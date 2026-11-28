"""Prepare reviewed experimental inputs, not an automatic vision/CAD pipeline.

The stone mask is an explicit manual annotation. Proxy dimensions and hidden
structure are inferred design assumptions, not measurements of the photograph.
"""
import hashlib
import json
import os
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw
import moderngl
import rembg
import trimesh

project = Path('/content/drive/MyDrive/RoyalBrilliance_VisionToCAD')
root = project / 'experiments/solitaire_bezel'
out = root / 'comparison-inputs-v3'
out.mkdir(exist_ok=False)
original = root / 'inputs/original.jpg'
os.environ['U2NET_HOME'] = str(project / 'trellis_cache/rembg')

# Annotation is deliberately separate from background segmentation.
with Image.open(original) as image:
    rgba = rembg.remove(image.convert('RGB'), session=rembg.new_session('u2net'))
    stone_mask = Image.new('L', image.size, 0)
    ImageDraw.Draw(stone_mask).ellipse((200, 262, 294, 353), fill=255)
    alpha = np.array(rgba.getchannel('A'))
    alpha[np.array(stone_mask) > 0] = 0
    rgba.putalpha(Image.fromarray(alpha))
    pixels = np.array(rgba)
    pixels[alpha == 0, :3] = 0  # Remove hidden RGB too; some previewers ignore alpha.
    rgba = Image.fromarray(pixels)
    rgba.save(out / 'metal-only.png')
    stone_mask.save(out / 'stone-removal-mask.png')

# Closed rectangular shank with a wider shoulder. Ring-hole axis is +Y;
# +Z points toward the stone, +X runs left/right; coordinates are assumed mm.
segments = 256
vertices, faces = [], []
for i in range(segments):
    theta = 2 * np.pi * i / segments
    width = 4 + 3 * ((1 + np.cos(theta)) / 2) ** 2
    for radius, y in [(9, -width / 2), (11, -width / 2), (11, width / 2), (9, width / 2)]:
        vertices.append([radius * np.sin(theta), y, radius * np.cos(theta)])
for i in range(segments):
    for j in range(4):
        a, b = i * 4 + j, ((i + 1) % segments) * 4 + j
        c, d = ((i + 1) % segments) * 4 + (j + 1) % 4, i * 4 + (j + 1) % 4
        faces.extend([[a, b, c], [a, c, d]])
band = trimesh.Trimesh(vertices=vertices, faces=faces, process=False)
band.fix_normals()
bezel = trimesh.creation.annulus(r_min=2.8, r_max=3.4, height=1.8, sections=96)
bezel.apply_translation([0, 0, 11.4])
mesh = trimesh.util.concatenate([band, bezel])
mesh.export(out / 'shared-metal-proxy.glb')
proxy_revision = hashlib.sha256((out / 'shared-metal-proxy.glb').read_bytes()).hexdigest()

ctx = moderngl.create_standalone_context(backend='egl', require=330)
program = ctx.program(vertex_shader='''#version 330
in vec3 position; in vec3 normal; out vec3 n;
uniform mat4 mvp; uniform vec3 center; uniform float radius;
void main(){gl_Position=mvp*vec4((position-center)/radius,1);n=normal;}
''', fragment_shader='''#version 330
in vec3 n;out vec4 color;
void main(){float v=0.35+0.65*abs(dot(normalize(n),normalize(vec3(0.4,-0.6,0.9))));
color=vec4(vec3(0.8,0.82,0.86)*v,1);}
''')
data = np.column_stack([mesh.vertices, mesh.vertex_normals]).astype('f4')
vao = ctx.vertex_array(program, [(ctx.buffer(data.tobytes()), '3f 3f', 'position', 'normal')],
                       index_buffer=ctx.buffer(mesh.faces.astype('u4').tobytes()))
center = mesh.bounds.mean(axis=0)
radius = float(np.max(mesh.extents) * 0.6)
program['center'].value = tuple(center)
program['radius'].value = radius
frame = ctx.simple_framebuffer((512, 512), components=4)
frame.use()
ctx.enable(moderngl.DEPTH_TEST)
views = {'front': [0, -1, 0], 'side': [1, 0, 0], 'top': [0, 0, 1], 'rear': [0, 1, 0]}
camera_metadata = {}
for name, direction in views.items():
    eye = np.array(direction, dtype=float) * 3
    forward = -eye / np.linalg.norm(eye)
    up = np.array([0, 1, 0] if abs(forward[2]) > 0.95 else [0, 0, 1], dtype=float)
    right = np.cross(forward, up)
    right /= np.linalg.norm(right)
    rotation = np.stack([right, np.cross(right, forward), -forward])
    view = np.eye(4)
    view[:3, :3], view[:3, 3] = rotation, -rotation @ eye
    projection = np.diag([1., 1., -2 / 9.9, 1.])
    projection[2, 3] = -10.1 / 9.9
    program['mvp'].write((projection @ view).astype('f4').T.tobytes())
    frame.clear(0, 0, 0, 0)
    vao.render(moderngl.TRIANGLES)
    picture = Image.frombytes('RGBA', frame.size, frame.read(components=4)).transpose(Image.Transpose.FLIP_TOP_BOTTOM)
    picture.save(out / f'metal-{name}.png')
    camera_metadata[name] = {'view_matrix_normalized_proxy': view.tolist(), 'projection_matrix': projection.tolist()}

metadata = {
    'proxy_revision': proxy_revision, 'renderer': ctx.info['GL_RENDERER'],
    'geometry_origin': 'ring hole center', 'ring_hole_axis': '+Y', 'stone_axis': '+Z',
    'proxy_units': 'assumed_mm_not_photo_calibrated',
    'inner_diameter_assumed_mm': 18, 'radial_band_thickness_assumed_mm': 2,
    'band_width_assumed_mm': [4, 7], 'bezel_outer_diameter_assumed_mm': 6.8,
    'all_proxy_geometry_source': 'inferred; manually constructed common proxy',
    'proxy_warning': 'Approximation; no hidden geometry observed or recovered. Intersecting components are not a validated CAD union.',
    'stone_mask': {'source': 'agent manual ellipse annotation', 'bounds_pixels': [200, 262, 294, 353],
                   'hidden_metal_recovery': False, 'inpainting': False},
    'cameras': camera_metadata, 'center_proxy_mm': center.tolist(), 'orthographic_half_span_assumed_mm': radius,
    'interpretation': 'C changes geometry prior and view count; an improvement cannot be attributed to view count alone.',
}
(out / 'input-provenance.json').write_text(json.dumps(metadata, indent=2))
manifest = {
    'checkpoint_path': '/content/jewel-checkpoint',
    'checkpoint_revision': '25e0d31ffbebe4b5a97464dd851910efc3002d96',
    'same_ring_reviewed': False, 'metal_masks_reviewed': False,
    'view_provenance': 'shared_proxy', 'proxy_revision': proxy_revision,
    'view_labels': list(views),
    'inputs': {'A': ['../inputs/original.jpg'], 'B': ['metal-only.png'],
               'C': [f'metal-{name}.png' for name in views]},
}
(out / 'manifest.json').write_text(json.dumps(manifest, indent=2))
print(out)
