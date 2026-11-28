"""Render unchanged mesh geometry for initial visual inspection using Agg."""
import argparse
from pathlib import Path
import numpy as np
import trimesh
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
from mpl_toolkits.mplot3d.art3d import Poly3DCollection

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('mesh', type=Path)
parser.add_argument('output', type=Path)
args = parser.parse_args()
mesh = trimesh.load(args.mesh, force='mesh', process=False)
triangles = mesh.vertices[mesh.faces]
normals = np.cross(triangles[:, 1] - triangles[:, 0], triangles[:, 2] - triangles[:, 0])
normals /= np.maximum(np.linalg.norm(normals, axis=1, keepdims=True), 1e-12)
light = np.array([0.3, -0.5, 0.8])
light /= np.linalg.norm(light)
intensity = 0.35 + 0.65 * np.maximum(normals @ light, 0)
colors = np.column_stack([intensity * 0.85, intensity * 0.87, intensity * 0.91, np.ones(len(intensity))])
fig = plt.figure(figsize=(12, 4), dpi=150)
center = mesh.bounds.mean(axis=0)
radius = np.max(mesh.extents) * 0.55
for index, (elev, azim) in enumerate([(20, -60), (0, -90), (90, -90)]):
    ax = fig.add_subplot(1, 3, index + 1, projection='3d')
    ax.add_collection3d(Poly3DCollection(triangles, facecolors=colors, edgecolors='none'))
    ax.set(xlim=(center[0] - radius, center[0] + radius),
           ylim=(center[1] - radius, center[1] + radius),
           zlim=(center[2] - radius, center[2] + radius))
    ax.set_box_aspect((1, 1, 1))
    ax.view_init(elev=elev, azim=azim)
    ax.set_axis_off()
fig.suptitle('TRELLIS single-image output — uncalibrated mesh, visual review only')
fig.tight_layout()
fig.savefig(args.output, bbox_inches='tight')
plt.close(fig)
print(args.output)
