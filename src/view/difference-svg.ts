// Difference-field view (ROADMAP-#10 "Differenzfeld-Ansicht"), renderer-free:
// a deterministic SVG string, one hex panel per z-layer. Kept outside the
// simulation core (CHARTER: renderer separated from the kernel).
//
// Colour: ColorBrewer RdBu (diverging, avoids the red-green axis) with
// SYMMETRIC limits [-max|d|, +max|d|], so zero is always the neutral midpoint;
// data-driven min/max limits would shift the neutral colour off zero.
// Positive d = a - b is red, negative is blue, exact zero is neutral grey-white.
// The visual gate (Optik) remains Marco's.
import { axialToCartesian, type GridShape } from '../hex/grid.js';

/** ColorBrewer RdBu, 7 classes, blue (negative) -> neutral -> red (positive). */
export const RDBU_7 = ['#2166ac', '#67a9cf', '#d1e5f0', '#f7f7f7', '#fddbc7', '#ef8a62', '#b2182b'] as const;
const NEUTRAL = RDBU_7[3];

function hexToRgb(hex: string): readonly [number, number, number] {
  return [1, 3, 5].map((k) => Number.parseInt(hex.slice(k, k + 2), 16)) as unknown as readonly [number, number, number];
}

/** Piecewise-linear RdBu colour for t in [-1, 1] (sRGB interpolation, 2-digit hex). */
export function divergingColour(t: number): string {
  if (!Number.isFinite(t) || t < -1 || t > 1) throw new RangeError('t must be in [-1, 1]');
  if (t === 0) return NEUTRAL;
  const x = (t + 1) * 3; // 0..6
  const k = Math.min(5, Math.floor(x));
  const f = x - k;
  const a = hexToRgb(RDBU_7[k]!);
  const b = hexToRgb(RDBU_7[k + 1]!);
  return `#${a.map((c, i) => Math.round(c + (b[i]! - c) * f).toString(16).padStart(2, '0')).join('')}`;
}

export interface DifferenceSvgOptions {
  readonly title?: string;
  /** Hex circumradius in px. */
  readonly radius?: number;
}

function fmt(x: number): string {
  // Fixed 2-decimal coordinates: deterministic and compact.
  const s = x.toFixed(2);
  return s === '-0.00' ? '0.00' : s;
}

function escapeXml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Renders d (length W*H*D, index I = z*W*H + r*W + q) as one panel per layer. */
export function differenceFieldSvg(d: Float64Array, shape: GridShape, options: DifferenceSvgOptions = {}): string {
  const cells = shape.width * shape.height * shape.depth;
  if (!(d instanceof Float64Array) || d.length !== cells) throw new RangeError('difference field must match the shape');
  let limit = 0;
  let argmax = -1;
  for (let i = 0; i < d.length; i += 1) {
    const v = d[i]!;
    if (!Number.isFinite(v)) throw new RangeError(`difference at cell ${i} is not finite`);
    if (Math.abs(v) > limit) {
      limit = Math.abs(v);
      argmax = i;
    }
  }
  const radius = options.radius ?? 14;
  const title = options.title ?? 'Differenzfeld a - b';
  const corners = Array.from({ length: 6 }, (_, k) => {
    const angle = (Math.PI / 180) * (60 * k - 30); // pointy-top, matching axialToCartesian
    return [radius * Math.cos(angle), radius * Math.sin(angle)] as const;
  });
  // Panel extent from the cell centres of one layer.
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = 0;
  for (let r = 0; r < shape.height; r += 1) {
    for (let q = 0; q < shape.width; q += 1) {
      const [x, y] = axialToCartesian(q, r, radius);
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }
  const pad = radius + 4;
  const panelWidth = maxX - minX + 2 * pad;
  const labelBand = 18; // room for the layer label above the top row
  const panelHeight = maxY + 2 * pad + labelBand;
  const legendHeight = 52;
  const width = Math.max(panelWidth * shape.depth, 260);
  const height = panelHeight + legendHeight + 28;
  const layer = shape.width * shape.height;
  const out: string[] = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${fmt(width)} ${fmt(height)}" width="${fmt(width)}" height="${fmt(height)}" role="img" aria-labelledby="t">`);
  out.push(`<title id="t">${escapeXml(title)}</title>`);
  out.push(`<rect width="100%" height="100%" fill="#ffffff"/>`);
  out.push(`<text x="8" y="18" font-family="sans-serif" font-size="13" fill="#222">${escapeXml(title)}</text>`);
  for (let z = 0; z < shape.depth; z += 1) {
    const ox = z * panelWidth + pad - minX;
    const oy = 28 + labelBand + pad;
    out.push(`<g transform="translate(${fmt(ox)} ${fmt(oy)})">`);
    out.push(`<text x="${fmt(minX - radius)}" y="${fmt(-radius - 6)}" font-family="sans-serif" font-size="11" fill="#444">z = ${z}</text>`);
    for (let r = 0; r < shape.height; r += 1) {
      for (let q = 0; q < shape.width; q += 1) {
        const i = z * layer + r * shape.width + q;
        const v = d[i]!;
        const fill = limit === 0 || v === 0 ? NEUTRAL : divergingColour(v / limit);
        const [cx, cy] = axialToCartesian(q, r, radius);
        const points = corners.map(([dx, dy]) => `${fmt(cx + dx)},${fmt(cy + dy)}`).join(' ');
        const stroke = i === argmax ? ' stroke="#000" stroke-width="2"' : ' stroke="#bbb" stroke-width="0.5"';
        out.push(`<polygon points="${points}" fill="${fill}"${stroke}><title>cell ${i} (q=${q}, r=${r}, z=${z}): ${v.toPrecision(4)}</title></polygon>`);
      }
    }
    out.push('</g>');
  }
  // Legend: symmetric limits, so the midpoint is exactly zero.
  const ly = panelHeight + 28;
  const steps = 21;
  const lw = Math.min(width - 16, 240);
  for (let k = 0; k < steps; k += 1) {
    const t = -1 + (2 * k) / (steps - 1);
    out.push(`<rect x="${fmt(8 + (k * lw) / steps)}" y="${fmt(ly)}" width="${fmt(lw / steps + 0.5)}" height="12" fill="${divergingColour(t)}"/>`);
  }
  const label = limit === 0 ? '0' : limit.toPrecision(3);
  out.push(`<text x="8" y="${fmt(ly + 26)}" font-family="sans-serif" font-size="11" fill="#222">-${label}</text>`);
  out.push(`<text x="${fmt(8 + lw / 2)}" y="${fmt(ly + 26)}" font-family="sans-serif" font-size="11" fill="#222" text-anchor="middle">0</text>`);
  out.push(`<text x="${fmt(8 + lw)}" y="${fmt(ly + 26)}" font-family="sans-serif" font-size="11" fill="#222" text-anchor="end">+${label}</text>`);
  out.push(`<text x="8" y="${fmt(ly + 42)}" font-family="sans-serif" font-size="11" fill="#444">max |a-b| = ${label} at cell ${argmax} (black outline)</text>`);
  out.push('</svg>');
  return `${out.join('\n')}\n`;
}
