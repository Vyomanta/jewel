"""Render unmodified geometry with an offscreen OpenGL depth buffer."""
import argparse
from pathlib import Path
import numpy as np
import moderngl
from PIL import Image
import trimesh

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('mesh', type=Path)
parser.add_argument('output', type=Path)
args = parser.parse_args()
mesh = trimesh.load(args.mesh, force='mesh', process=False)
ctx = moderngl.create_standalone_context(backend='egl', require=330)
program = ctx.program(vertex_shader='''#version 330
in vec3 position; in vec3 normal; out vec3 n;
uniform mat4 mvp; uniform vec3 center; uniform float radius;
void main(){gl_Position=mvp*vec4((position-center)/radius,1);n=normal;}
''', fragment_shader='''#version 330
in vec3 n; out vec4 color;
void main(){float shade=0.3+0.7*abs(dot(normalize(n),normalize(vec3(0.4,-0.6,0.9))));
color=vec4(vec3(0.78,0.81,0.86)*shade,1);}
''')
data = np.column_stack([mesh.vertices, mesh.vertex_normals]).astype('f4')
vao = ctx.vertex_array(program, [(ctx.buffer(data.tobytes()), '3f 3f', 'position', 'normal')],
                       index_buffer=ctx.buffer(mesh.faces.astype('u4').tobytes()))
program['center'].value = tuple(mesh.bounds.mean(axis=0))
program['radius'].value = float(np.max(mesh.extents) * 0.58)
frame = ctx.simple_framebuffer((600, 600))
frame.use()
ctx.enable(moderngl.DEPTH_TEST)
canvas = Image.new('RGB', (1800, 600), 'white')
for index, direction in enumerate([[1, -1, 1], [0, 0, 1], [0, -1, 0]]):
    eye = np.array(direction, dtype=float)
    eye = eye / np.linalg.norm(eye) * 3
    forward = -eye / np.linalg.norm(eye)
    up = np.array([0, 1, 0] if abs(forward[2]) > 0.95 else [0, 0, 1], dtype=float)
    right = np.cross(forward, up)
    right /= np.linalg.norm(right)
    rotation = np.stack([right, np.cross(right, forward), -forward])
    view = np.eye(4)
    view[:3, :3] = rotation
    view[:3, 3] = -rotation @ eye
    projection = np.diag([1., 1., -2 / 9.9, 1.])
    projection[2, 3] = -10.1 / 9.9
    program['mvp'].write((projection @ view).astype('f4').T.tobytes())
    frame.clear(1, 1, 1, 1)
    vao.render(moderngl.TRIANGLES)
    picture = Image.frombytes('RGB', frame.size, frame.read(components=3)).transpose(Image.Transpose.FLIP_TOP_BOTTOM)
    canvas.paste(picture, (index * 600, 0))
canvas.save(args.output)
print({'renderer': ctx.info['GL_RENDERER'], 'output': str(args.output), 'faces': len(mesh.faces)})
