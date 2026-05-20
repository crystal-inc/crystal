type ShapeTag = 'rect' | 'circle' | 'ellipse' | 'line' | 'polyline' | 'polygon';

type Attrs = Record<string, string | undefined>;

function num(attrs: Attrs, key: string, fallback = 0): number {
  const v = attrs[key];
  if (v === undefined) return fallback;
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * Convert a primitive SVG shape element to a path `d` string.
 * Returns null when `tag` is not a recognized primitive shape.
 *
 * Rect with rx/ry is expanded to 4 arc corners using SVG `A` syntax
 * (which `svgpath().unarc()` will later flatten to cubic beziers).
 */
export function shapeToD(tag: string, attrs: Attrs): string | null {
  switch (tag as ShapeTag) {
    case 'rect': {
      const x = num(attrs, 'x');
      const y = num(attrs, 'y');
      const w = num(attrs, 'width');
      const h = num(attrs, 'height');
      // Per SVG spec, negative width/height makes the rect invalid; zero
      // size renders nothing. Drop both so the importer doesn't add
      // invisible degenerate paths to the tree (matches circle/ellipse).
      if (w <= 0 || h <= 0) return null;
      const rx0 = attrs.rx !== undefined ? num(attrs, 'rx') : NaN;
      const ry0 = attrs.ry !== undefined ? num(attrs, 'ry') : NaN;
      const rx = Number.isFinite(rx0) ? rx0 : Number.isFinite(ry0) ? ry0 : 0;
      const ry = Number.isFinite(ry0) ? ry0 : Number.isFinite(rx0) ? rx0 : 0;
      const cappedRx = Math.min(rx, w / 2);
      const cappedRy = Math.min(ry, h / 2);
      if (cappedRx === 0 && cappedRy === 0) {
        return `M ${x} ${y} H ${x + w} V ${y + h} H ${x} Z`;
      }
      return [
        `M ${x + cappedRx} ${y}`,
        `H ${x + w - cappedRx}`,
        `A ${cappedRx} ${cappedRy} 0 0 1 ${x + w} ${y + cappedRy}`,
        `V ${y + h - cappedRy}`,
        `A ${cappedRx} ${cappedRy} 0 0 1 ${x + w - cappedRx} ${y + h}`,
        `H ${x + cappedRx}`,
        `A ${cappedRx} ${cappedRy} 0 0 1 ${x} ${y + h - cappedRy}`,
        `V ${y + cappedRy}`,
        `A ${cappedRx} ${cappedRy} 0 0 1 ${x + cappedRx} ${y}`,
        'Z',
      ].join(' ');
    }
    case 'circle': {
      const cx = num(attrs, 'cx');
      const cy = num(attrs, 'cy');
      const r = num(attrs, 'r');
      if (r <= 0) return null;
      return `M ${cx - r} ${cy} A ${r} ${r} 0 1 0 ${cx + r} ${cy} A ${r} ${r} 0 1 0 ${cx - r} ${cy} Z`;
    }
    case 'ellipse': {
      const cx = num(attrs, 'cx');
      const cy = num(attrs, 'cy');
      const rx = num(attrs, 'rx');
      const ry = num(attrs, 'ry');
      if (rx <= 0 || ry <= 0) return null;
      return `M ${cx - rx} ${cy} A ${rx} ${ry} 0 1 0 ${cx + rx} ${cy} A ${rx} ${ry} 0 1 0 ${cx - rx} ${cy} Z`;
    }
    case 'line': {
      return `M ${num(attrs, 'x1')} ${num(attrs, 'y1')} L ${num(attrs, 'x2')} ${num(attrs, 'y2')}`;
    }
    case 'polyline':
    case 'polygon': {
      const pts = (attrs.points ?? '').trim();
      if (!pts) return null;
      const coords = pts.split(/[\s,]+/).map(Number);
      if (coords.length < 4 || coords.length % 2 !== 0) return null;
      const parts: string[] = [`M ${coords[0]} ${coords[1]}`];
      for (let i = 2; i < coords.length; i += 2) {
        parts.push(`L ${coords[i]} ${coords[i + 1]}`);
      }
      if (tag === 'polygon') parts.push('Z');
      return parts.join(' ');
    }
    default:
      return null;
  }
}
