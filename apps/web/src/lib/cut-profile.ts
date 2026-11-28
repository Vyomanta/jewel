import type { Stone } from './lab-schema';
type Point = [number, number];

/** Idealized outline only. It is not a facet reconstruction or a measured stone. */
export function cutProfile(cut: Stone['cut']): Point[] {
  const polygon = (points: Point[]) => points;
  if (cut === 'princess' || cut === 'baguette' || cut === 'inlay') {
    return polygon([[-1, -1], [1, -1], [1, 1], [-1, 1]]);
  }
  if (cut === 'emerald' || cut === 'radiant' || cut === 'asscher') {
    return polygon([[-.65, -1], [.65, -1], [1, -.65], [1, .65], [.65, 1], [-.65, 1], [-1, .65], [-1, -.65]]);
  }
  if (cut === 'trillion') {
    return polygon([[-.12, -1], [.12, -1], [1, .72], [.88, .88], [-.88, .88], [-1, .72]]);
  }
  if (cut === 'kite') {
    return polygon([[0, -1], [.85, -.15], [0, 1], [-.85, -.15]]);
  }
  if (cut === 'shield') {
    return polygon([[-.85, -1], [.85, -1], [1, -.2], [0, 1], [-1, -.2]]);
  }
  if (cut === 'hexagon') {
    return polygon([[0, -1], [.87, -.5], [.87, .5], [0, 1], [-.87, .5], [-.87, -.5]]);
  }
  return Array.from({ length: 64 }, (_, i): Point => {
    const t = i * Math.PI / 32, c = Math.cos(t), s = Math.sin(t);
    if (cut === 'cushion') return [Math.sign(c) * Math.abs(c) ** .5, Math.sign(s) * Math.abs(s) ** .5];
    if (cut === 'pear') return [s * (.65 + .35 * c), -c];
    if (cut === 'marquise') return [c, Math.sign(s) * (1 - Math.abs(c)) ** .65];
    if (cut === 'heart') return [Math.sin(t) ** 3, -(13 * c - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)) / 17];
    return [c, s];
  });
}

export function cutOutlineSvg(cut: Stone['cut'], cx: number, cy: number, rx: number, ry: number) {
  return `<polygon data-cut="${cut}" points="${cutProfile(cut).map(([x, y]) => `${(cx + x * rx).toFixed(2)},${(cy + y * ry).toFixed(2)}`).join(' ')}"/>`;
}
