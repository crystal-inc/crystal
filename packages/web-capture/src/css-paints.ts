import type { WebImportLayerNode } from '@repo/api-contracts';
import { cssToRgba, modelAngleFromCssDegrees, type RGBA } from '@repo/paint';

type Fill = WebImportLayerNode['fills'][number];
type Stop = { position: number; color: RGBA };

/** CSS lists split only at unquoted top-level commas (SVG data URLs often contain both). */
export function splitCssList(value: string): string[] {
  const result: string[] = [];
  let depth = 0,
    quote = '',
    start = 0;
  for (let i = 0; i < value.length; i++) {
    const c = value[i]!;
    if (c === '\\') {
      i++;
      continue;
    }
    if (quote) {
      if (c === quote) quote = '';
      continue;
    }
    if (c === '"' || c === "'") {
      quote = c;
      continue;
    }
    if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (c === ',' && depth === 0) {
      result.push(value.slice(start, i).trim());
      start = i + 1;
    }
  }
  result.push(value.slice(start).trim());
  return result.filter(Boolean);
}

/** Resolve stop fixup from CSS Images: multi-position stops, missing positions and monotone stops. */
function parseStops(parts: string[], length: number): Stop[] | null {
  const stops: { position?: number; color: RGBA }[] = [];
  for (const part of parts) {
    const positions: number[] = [];
    let colorText = part.trim();
    for (let i = 0; i < 2; i++) {
      const m = colorText.match(/\s+(-?(?:\d*\.)?\d+)(%|px)\s*$/);
      if (!m) break;
      positions.unshift(Number(m[1]) / (m[2] === '%' ? 100 : length));
      colorText = colorText.slice(0, m.index).trim();
    }
    const color = cssToRgba(colorText);
    if (!color) return null; // interpolation hints / unsupported color syntax must be reported
    if (positions.length)
      positions.forEach((position) => stops.push({ color, position }));
    else stops.push({ color });
  }
  if (stops.length < 2) return null;
  stops[0]!.position ??= 0;
  stops[stops.length - 1]!.position ??= 1;
  let previous = stops[0]!.position!;
  for (const stop of stops)
    if (stop.position !== undefined) {
      stop.position = Math.max(previous, stop.position);
      previous = stop.position;
    }
  for (let i = 0; i < stops.length - 1; i++) {
    if (stops[i + 1]!.position !== undefined) continue;
    let end = i + 1;
    while (stops[end]!.position === undefined) end++;
    for (let j = i + 1; j < end; j++)
      stops[j]!.position =
        stops[i]!.position! +
        ((stops[end]!.position! - stops[i]!.position!) * (j - i)) / (end - i);
  }
  // Out-of-range stops: evaluate the boundary color rather than clamp every stop's position.
  const colorAt = (position: number): RGBA => {
    const after = stops.findIndex((s) => s.position! > position);
    if (after === 0) return stops[0]!.color;
    if (after < 0) return stops[stops.length - 1]!.color;
    const a = stops[after - 1]!,
      b = stops[after]!;
    const t = (position - a.position!) / (b.position! - a.position!);
    const alpha = a.color.a * (1 - t) + b.color.a * t;
    const mix = (key: 'r' | 'g' | 'b') =>
      alpha > 0
        ? (a.color[key] * a.color.a * (1 - t) + b.color[key] * b.color.a * t) /
          alpha
        : 0;
    return { r: mix('r'), g: mix('g'), b: mix('b'), a: alpha };
  };
  let result = stops
    .filter((s) => s.position! >= 0 && s.position! <= 1)
    .map((s) => ({ position: s.position!, color: s.color }));
  if (stops[0]!.position! < 0)
    result.unshift({ position: 0, color: colorAt(0) });
  if (stops[stops.length - 1]!.position! > 1)
    result.push({ position: 1, color: colorAt(1) });
  if (result.length < 2)
    result = [
      { position: 0, color: colorAt(0) },
      { position: 1, color: colorAt(1) },
    ];
  // CSS interpolates premultiplied alpha; native gradients interpolate straight
  // colors. An outer zero-alpha stop has only one visible neighbor, so matching
  // its RGB preserves that fade exactly without inventing color in the ramp.
  for (const index of [0, result.length - 1]) {
    const endpoint = result[index]!,
      neighbor = result[index === 0 ? 1 : index - 1]!;
    if (endpoint.color.a === 0 && neighbor.color.a > 0)
      result[index] = { ...endpoint, color: { ...neighbor.color, a: 0 } };
  }
  return result;
}

function linearGradient(
  parts: string[],
  width: number,
  height: number,
): Fill | null {
  let degrees = 180;
  const direction = parts[0]!;
  const angle = direction.match(/^(-?[\d.]+)(deg|rad|turn|grad)$/);
  if (angle) {
    degrees =
      Number(angle[1]) *
      ({ deg: 1, rad: 180 / Math.PI, turn: 360, grad: 0.9 }[angle[2]!] ?? 1);
    parts.shift();
  } else if (direction.startsWith('to ')) {
    const x = direction.includes('right')
      ? 1
      : direction.includes('left')
        ? -1
        : 0;
    const y = direction.includes('bottom')
      ? 1
      : direction.includes('top')
        ? -1
        : 0;
    if (!x && !y) return null;
    // CSS corner directions are perpendicular to the opposite-corner diagonal.
    degrees =
      (Math.atan2(x * (y ? height : 1), -y * (x ? width : 1)) * 180) / Math.PI;
    parts.shift();
  }
  const dx = Math.sin((degrees * Math.PI) / 180),
    dy = -Math.cos((degrees * Math.PI) / 180);
  const length = Math.abs(width * dx) + Math.abs(height * dy);
  const stops = parseStops(parts, length);
  if (!stops || !(length > 0)) return null;
  return {
    type: 'linear-gradient',
    angle: modelAngleFromCssDegrees('linear-gradient', degrees),
    stops,
    transform: [
      (width * dx) / length,
      (height * dy) / length,
      0.5 - (width * dx + height * dy) / (2 * length),
      (-width * dy) / length,
      (height * dx) / length,
      0,
    ],
  };
}

function radialGradient(
  parts: string[],
  width: number,
  height: number,
): Fill | null {
  let spec = '';
  if (
    !cssToRgba(
      parts[0]!.replace(/\s+-?[\d.]+(?:%|px)(?:\s+-?[\d.]+(?:%|px))?$/, ''),
    )
  )
    spec = parts.shift()!;
  const [shape = '', position = '50% 50%'] = spec.split(/\s+at\s+/);
  const coord = (v: string, dimension: number): number | null => {
    if (v === 'center') return dimension / 2;
    if (v === 'left' || v === 'top') return 0;
    if (v === 'right' || v === 'bottom') return dimension;
    if (!/^-?[\d.]+(?:%|px)$/.test(v)) return null;
    return parseFloat(v) * (v.endsWith('%') ? dimension / 100 : 1);
  };
  const pos = position.trim().split(/\s+/);
  const cx = coord(pos[0]!, width),
    cy = coord(pos[1] ?? '50%', height);
  if (cx === null || cy === null) return null;
  const closest = shape.includes('closest'),
    circle = shape.includes('circle');
  const dx = closest ? Math.min(cx, width - cx) : Math.max(cx, width - cx);
  const dy = closest ? Math.min(cy, height - cy) : Math.max(cy, height - cy);
  const corner = shape.includes('corner') || !/(side|px|%)/.test(shape);
  let rx = dx,
    ry = dy;
  const explicit = shape.match(/([\d.]+(?:px|%))(?:\s+([\d.]+(?:px|%)))?/);
  if (explicit) {
    rx = coord(explicit[1]!, width)!;
    ry = coord(explicit[2] ?? explicit[1]!, height)!;
  } else if (circle)
    rx = ry = corner
      ? Math.hypot(dx, dy)
      : closest
        ? Math.min(dx, dy)
        : Math.max(dx, dy);
  else if (corner) {
    rx *= Math.SQRT2;
    ry *= Math.SQRT2;
  }
  if (!(rx > 0 && ry > 0)) return null;
  const stops = parseStops(parts, rx);
  return stops
    ? {
        type: 'radial-gradient',
        stops,
        center: { x: cx / width, y: cy / height },
        radius: { x: rx / width, y: ry / height },
      }
    : null;
}

/**
 * Whether a gradient's `background-size` draws it over the whole box. A
 * gradient has no intrinsic size, so `auto` (and `cover` / `contain`) is the
 * box itself; a lone value sizes the width and leaves the height `auto`.
 */
function gradientCoversBox(size: string, width: number, height: number) {
  const value = size.trim();
  if (value === 'cover' || value === 'contain') return true;
  const [w = 'auto', h = 'auto'] = value.split(/\s+/);
  const resolve = (dimension: string, box: number): number | null => {
    if (dimension === 'auto') return box;
    const m = dimension.match(/^(-?(?:\d*\.)?\d+)(%|px)$/);
    if (!m) return null;
    return m[2] === '%' ? (Number(m[1]) * box) / 100 : Number(m[1]);
  };
  const tileWidth = resolve(w, width);
  const tileHeight = resolve(h, height);
  return (
    tileWidth !== null &&
    tileHeight !== null &&
    Math.abs(tileWidth - width) < 0.5 &&
    Math.abs(tileHeight - height) < 0.5
  );
}

/** `in oklab`, `in hsl longer hue`: the colour space a gradient is mixed in. */
const INTERPOLATION =
  /\s*\bin [a-z][a-z\d-]*(?: (?:shorter|longer|increasing|decreasing) hue)?\b\s*/;

/** A gradient's arguments without the colour space it is mixed in. */
function withoutInterpolation(parts: string[]): string[] {
  const [spec = '', ...stops] = parts;
  const bare = spec.replace(INTERPOLATION, ' ').trim();
  return bare === spec.trim() ? parts : bare ? [bare, ...stops] : stops;
}

/** A conic gradient's colours side by side: what is left of it where nothing can photograph it. */
function conicAsLinear(
  parts: string[],
  width: number,
  height: number,
): Fill | null {
  const stops = /^(from|at)\b/.test(parts[0] ?? '') ? parts.slice(1) : parts;
  return linearGradient(
    [
      '90deg',
      ...stops.map((stop) =>
        stop.replace(
          /(-?[\d.]+)deg\b/g,
          (_, degrees: string) => `${Number(degrees) / 3.6}%`,
        ),
      ),
    ],
    width,
    height,
  );
}

/**
 * Fills in engine order (bottom-to-top). Unsupported paints are explicit, never silently black.
 * `withoutPixels`: nothing can photograph an unsupported paint, so the nearest editable one is
 * answered instead: a gradient mixed in another colour space keeps its own stops, and a conic one
 * its colours (still reported).
 */
export function parseBackground(
  image: string,
  size: string,
  width: number,
  height: number,
  { withoutPixels = false }: { withoutPixels?: boolean } = {},
): {
  fills: Fill[];
  unsupported: string[];
  imageLayers: {
    fill: Extract<Fill, { type: 'image' }>;
    size: string;
    index: number;
  }[];
} {
  const fills: Fill[] = [],
    unsupported: string[] = [];
  const imageLayers: {
    fill: Extract<Fill, { type: 'image' }>;
    size: string;
    index: number;
  }[] = [];
  const sizes = splitCssList(size);
  const layers = splitCssList(image);
  layers.forEach((layer, index) => {
    if (layer === 'none') return;
    const url = layer.match(/^url\(([\s\S]*)\)$/);
    if (url) {
      let assetId = url[1]!.trim();
      if (
        (assetId.startsWith('"') && assetId.endsWith('"')) ||
        (assetId.startsWith("'") && assetId.endsWith("'"))
      )
        assetId = assetId.slice(1, -1);
      assetId = assetId.replace(/\\(["'\\])/g, '$1');
      const scaleMode =
        sizes[index % Math.max(1, sizes.length)] === 'contain' ? 'fit' : 'fill';
      const fill: Extract<Fill, { type: 'image' }> = {
        type: 'image',
        assetId,
        scaleMode,
      };
      fills.unshift(fill);
      imageLayers.push({
        fill,
        size: sizes[index % Math.max(1, sizes.length)] ?? 'auto',
        index,
      });
      return;
    }
    const gradient = layer.match(
      /^(linear-gradient|radial-gradient|conic-gradient)\(([\s\S]*)\)$/,
    );
    const args = gradient ? splitCssList(gradient[2]!) : [];
    const conic = gradient?.[1] === 'conic-gradient';
    const parse = conic
      ? withoutPixels
        ? conicAsLinear
        : null
      : gradient?.[1] === 'linear-gradient'
        ? linearGradient
        : radialGradient;
    const fill =
      gradient && parse
        ? parse(
            withoutPixels ? withoutInterpolation(args) : args,
            width,
            height,
          )
        : null;
    const tileSize = sizes[index % Math.max(1, sizes.length)] ?? 'auto';
    if (fill && !gradientCoversBox(tileSize, width, height))
      // A fill paints the whole box: a gradient drawn as a smaller tile
      // (a corner, an edge strip, a repeated pattern) would be stretched.
      unsupported.push(`Background gradient size: ${tileSize}`);
    else if (fill) {
      fills.unshift(fill);
      if (conic) unsupported.push(layer.slice(0, 120));
    } else unsupported.push(layer.slice(0, 120));
  });
  return { fills, unsupported, imageLayers };
}

export function parseBoxShadows(
  value: string,
): NonNullable<WebImportLayerNode['effects']> {
  if (value === 'none') return [];
  return splitCssList(value).flatMap((shadow) => {
    const colorToken = shadow.match(
      /(?:rgba?|hsla?|color|oklch|oklab)\([^)]*\)|#[\da-f]+|\b(?:black|white|transparent)\b/i,
    )?.[0];
    if (!colorToken) return [];
    const color = cssToRgba(colorToken);
    const lengths =
      shadow
        .replace(colorToken, '')
        .match(/-?[\d.]+px/g)
        ?.map(parseFloat) ?? [];
    if (!color || lengths.length < 2) return [];
    return [
      {
        type: shadow.includes('inset')
          ? ('inner-shadow' as const)
          : ('drop-shadow' as const),
        color,
        offset: { x: lengths[0]!, y: lengths[1]! },
        blur: Math.max(0, lengths[2] ?? 0),
        spread: lengths[3] ?? 0,
      },
    ];
  });
}

/**
 * The blurs and drop shadows of a CSS `filter`. A filter's shadow is given its blur's deviation,
 * which is half of what a `box-shadow` of the same softness is written with.
 */
export function parseFilterEffects(
  value: string,
  type: 'layer-blur' | 'background-blur',
): NonNullable<WebImportLayerNode['effects']> {
  const calls = value.matchAll(/([a-z-]+)\(((?:[^()]|\([^()]*\))*)\)/g);
  return [...calls].flatMap(([, name, argument = '']) => {
    if (name === 'blur') {
      const blur = parseFloat(argument);
      return blur > 0 ? [{ type, blur }] : [];
    }
    return name === 'drop-shadow'
      ? parseBoxShadows(argument).map((shadow) => ({
          ...shadow,
          blur: shadow.blur * 2,
        }))
      : [];
  });
}
