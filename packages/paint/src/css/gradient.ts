import { createColorStop } from '../colorStop';
import {
  cssDegreesFromModelAngle,
  modelAngleFromCssDegrees,
} from '../gradientAngle';
import type {
  AngularGradientPaint,
  ColorStop,
  DiamondGradientPaint,
  GradientPaint,
  LinearGradientPaint,
  RadialGradientPaint,
} from '../types/paint';
import { firstExact, requireFinite } from './exact';
import {
  cssError,
  fail,
  ok,
  within,
  type CssDiagnostic,
  type CssParseResult,
} from './result';
import {
  clipStops,
  matchPremultipliedRamp,
  parseStops,
  printStops,
  type LineStop,
  type StopPositionKind,
} from './stops';
import {
  cssAngle,
  cssDimension,
  cssFunction,
  cssPercent,
  cssPx,
  formatCssNumber,
  formatCssPercent,
  splitCssList,
  splitCssWords,
} from './syntax';

export interface CssGradientOptions {
  /**
   * Id for the stop at `index` of the lowered gradient. The caller supplies
   * ids carried over from a source node; the default is deterministic.
   */
  readonly stopId?: (index: number) => string;
  /**
   * The element's size in px, when the caller knows it. Only pixel-sized
   * radial shapes (`circle`, px radii or px centres) need it; everything else
   * is read in the element's own normalised box.
   */
  readonly box?: { readonly width: number; readonly height: number };
}

export const EXPECTED_GRADIENT =
  'linear-gradient() | radial-gradient() | conic-gradient() | diamond-gradient()';

const defaultStopId = (index: number) => `s${index}`;

type Point = { x: number; y: number };

function toColorStops(
  stops: readonly LineStop[],
  options: CssGradientOptions,
): ColorStop[] {
  const id = options.stopId ?? defaultStopId;
  return stops.map((stop, index) =>
    createColorStop({
      id: id(index),
      position: stop.position,
      color: stop.color,
    }),
  );
}

function readStops(
  items: readonly string[],
  kind: StopPositionKind,
): CssParseResult<LineStop[]> {
  const result = parseStops(items, kind);
  return result.ok
    ? ok(matchPremultipliedRamp(result.value), result.notes)
    : result;
}

// ── linear ──────────────────────────────────────────────────────────────

/**
 * Model angles of the keyword directions. The model angle runs from left to
 * right (0) and turns clockwise (90 = top to bottom); `<angle>` is in CSS
 * degrees (0deg = to top), the number the inspector's Angle field shows, and
 * {@link modelAngleFromCssDegrees} turns it into the model angle.
 */
const KEYWORD_ANGLES: Record<string, number> = {
  right: 0,
  'bottom right': 45,
  bottom: 90,
  'bottom left': 135,
  left: 180,
  'left top': 225,
  top: 270,
  'right top': 315,
};

/** The keyword printed for each keyword angle, in the order CSS writes it. */
const ANGLE_KEYWORDS: Record<number, string> = {
  0: 'right',
  45: 'bottom right',
  135: 'bottom left',
  180: 'left',
  225: 'top left',
  270: 'top',
  315: 'top right',
};

/** No direction is `to bottom`, as in CSS. */
const DEFAULT_LINEAR_ANGLE = 90;

function readDirection(text: string): number | undefined {
  const words = splitCssWords(text.toLowerCase());
  if (words[0] !== 'to') {
    const degrees = cssAngle(text);
    return degrees === undefined
      ? undefined
      : modelAngleFromCssDegrees('linear-gradient', degrees);
  }
  const sides = words.slice(1).sort();
  if (sides.length < 1 || sides.length > 2) return undefined;
  const key = sides.length === 2 ? `${sides[0]} ${sides[1]}` : sides[0]!;
  return KEYWORD_ANGLES[key];
}

function parseLinear(
  args: string[],
  options: CssGradientOptions,
): CssParseResult<LinearGradientPaint> {
  let angle = DEFAULT_LINEAR_ANGLE;
  const head = args[0] ?? '';
  const direction = readDirection(head);
  let directionError: CssDiagnostic | undefined;
  if (direction !== undefined) {
    angle = direction;
    args = args.slice(1);
  } else if (/^to\b/i.test(head) || cssDimension(head)) {
    const bare = cssDimension(head);
    directionError = cssError(
      '<angle> | to <side-or-corner>',
      head,
      'argument 1',
      bare && bare.unit === '' ? 'add a unit, e.g. 45deg' : undefined,
    );
    args = args.slice(1);
  }
  const stops = readStops(args, 'percent');
  if (directionError || !stops.ok) {
    return fail(
      ...(directionError ? [directionError] : []),
      ...(stops.ok ? [] : stops.errors),
    );
  }
  return ok(
    {
      type: 'linear-gradient',
      angle,
      stops: toColorStops(clipStops(stops.value), options),
    },
    stops.notes,
  );
}

// ── shared radial / diamond / conic geometry ────────────────────────────

const POSITION_KEYWORDS: Record<
  string,
  { axis: 'x' | 'y' | 'any'; value: number }
> = {
  left: { axis: 'x', value: 0 },
  right: { axis: 'x', value: 1 },
  top: { axis: 'y', value: 0 },
  bottom: { axis: 'y', value: 1 },
  center: { axis: 'any', value: 0.5 },
};

const NEEDS_BOX_HINT =
  'pixel sizes need the element size here; use percentages of the element';

/** A length-percentage along one axis, as a fraction of that axis. */
function fractionOf(
  word: string,
  axis: 'x' | 'y',
  options: CssGradientOptions,
): CssParseResult<number> {
  const percent = cssPercent(word);
  if (percent !== undefined) return ok(percent);
  const px = cssPx(word);
  if (px !== undefined && cssDimension(word)?.unit === 'px') {
    if (!options.box)
      return fail(cssError('<percentage>', word, undefined, NEEDS_BOX_HINT));
    const size = axis === 'x' ? options.box.width : options.box.height;
    if (!(size > 0))
      return fail(cssError('<percentage>', word, undefined, NEEDS_BOX_HINT));
    return ok(px / size);
  }
  return fail(cssError('<percentage>', word));
}

function readCenter(
  words: readonly string[],
  options: CssGradientOptions,
): CssParseResult<Point> {
  const expected = '<position> (1 or 2 values)';
  if (words.length < 1 || words.length > 2)
    return fail(cssError(expected, words.join(' ') || '(none)'));
  let [first, second = 'center'] = words.map((w) => w.toLowerCase()) as [
    string,
    string?,
  ];
  const kw = (w: string) => POSITION_KEYWORDS[w];
  if (kw(first)?.axis === 'y' || kw(second)?.axis === 'x')
    [first, second] = [second, first];
  if (kw(first)?.axis === 'y' || kw(second)?.axis === 'x')
    return fail(cssError(expected, words.join(' ')));
  const x = kw(first) ? ok(kw(first)!.value) : fractionOf(first, 'x', options);
  const y = kw(second)
    ? ok(kw(second)!.value)
    : fractionOf(second, 'y', options);
  if (!x.ok || !y.ok)
    return fail(...(x.ok ? [] : x.errors), ...(y.ok ? [] : y.errors));
  return ok({ x: x.value, y: y.value });
}

/** Splits `[shape and size] [at <position>]` into its two halves. */
function splitAt(spec: string): { size: string[]; at: string[] | undefined } {
  const words = splitCssWords(spec);
  const index = words.findIndex((w) => w.toLowerCase() === 'at');
  if (index < 0) return { size: words, at: undefined };
  return { size: words.slice(0, index), at: words.slice(index + 1) };
}

/** Whether a gradient's first argument is a stop (starts with a colour) rather than a spec. */
function isSpec(arg: string): boolean {
  const first = splitCssWords(arg)[0]?.toLowerCase() ?? '';
  return (
    first === 'at' ||
    first === 'from' ||
    first === 'circle' ||
    first === 'ellipse' ||
    /^(closest|farthest)-(side|corner)$/.test(first) ||
    cssDimension(first) !== undefined
  );
}

const SIZE_KEYWORDS = /^(closest|farthest)-(side|corner)$/;

function radiusFor(keyword: string, center: Point): Point {
  const pick = keyword.startsWith('closest') ? Math.min : Math.max;
  const rx = pick(center.x, 1 - center.x);
  const ry = pick(center.y, 1 - center.y);
  // An ellipse sized to a corner keeps the side ellipse's aspect ratio and
  // passes through the corner: √2 times the side ellipse.
  const scale = keyword.endsWith('corner') ? Math.SQRT2 : 1;
  return { x: rx * scale, y: ry * scale };
}

function circleRadius(
  keyword: string,
  center: Point,
  box: { width: number; height: number },
): number {
  const pick = keyword.startsWith('closest') ? Math.min : Math.max;
  const dx = pick(center.x, 1 - center.x) * box.width;
  const dy = pick(center.y, 1 - center.y) * box.height;
  return keyword.endsWith('corner') ? Math.hypot(dx, dy) : pick(dx, dy);
}

const EXPECTED_DIAMOND_SIZE = '<percentage> <percentage> [at <position>]';

const EXPECTED_RADIAL_SIZE =
  '[ellipse] [<percentage> <percentage> | closest-side | farthest-side | closest-corner | farthest-corner] [at <position>]';

function readEllipse(
  spec: string,
  options: CssGradientOptions,
  kind: 'radial' | 'diamond',
): CssParseResult<{ center: Point; radius: Point }> {
  const { size, at } = splitAt(spec);
  if (kind === 'diamond') {
    // A diamond's keyword sizes would follow other geometry than an
    // ellipse's; it is always written with its two percentages.
    if (size.length !== 2 || !size.every((w) => cssDimension(w)))
      return fail(cssError(EXPECTED_DIAMOND_SIZE, spec));
  }
  const center = at ? readCenter(at, options) : ok({ x: 0.5, y: 0.5 });
  if (!center.ok) return center;
  let shape: 'ellipse' | 'circle' | undefined;
  let keyword: string | undefined;
  const lengths: string[] = [];
  for (const word of size) {
    const lower = word.toLowerCase();
    if ((lower === 'circle' || lower === 'ellipse') && !shape) shape = lower;
    else if (SIZE_KEYWORDS.test(lower) && !keyword && !lengths.length)
      keyword = lower;
    else if (cssDimension(word) && !keyword) lengths.push(word);
    else return fail(cssError(EXPECTED_RADIAL_SIZE, spec));
  }
  if (lengths.length > 2) return fail(cssError(EXPECTED_RADIAL_SIZE, spec));
  shape ??= lengths.length === 1 ? 'circle' : 'ellipse';
  if (shape === 'circle') {
    const box = options.box;
    if (!box || !(box.width > 0 && box.height > 0)) {
      return fail(
        cssError(
          EXPECTED_RADIAL_SIZE,
          spec,
          undefined,
          'a circle is sized in pixels; use ellipse percentages, e.g. 50% 50% at 50% 50%',
        ),
      );
    }
    if (lengths.length > 1) return fail(cssError(EXPECTED_RADIAL_SIZE, spec));
    let r: number;
    if (lengths.length === 1) {
      const d = cssDimension(lengths[0]!)!;
      if (d.unit !== 'px' && !(d.unit === '' && d.value === 0))
        return fail(
          cssError(
            '<length> in px',
            lengths[0]!,
            undefined,
            'a circle radius cannot be a percentage',
          ),
        );
      r = d.value;
    } else r = circleRadius(keyword ?? 'farthest-corner', center.value, box);
    return ok({
      center: center.value,
      radius: { x: r / box.width, y: r / box.height },
    });
  }
  if (lengths.length === 1) return fail(cssError(EXPECTED_RADIAL_SIZE, spec));
  if (lengths.length === 2) {
    const rx = fractionOf(lengths[0]!, 'x', options);
    const ry = fractionOf(lengths[1]!, 'y', options);
    if (!rx.ok || !ry.ok)
      return fail(...(rx.ok ? [] : rx.errors), ...(ry.ok ? [] : ry.errors));
    return ok({ center: center.value, radius: { x: rx.value, y: ry.value } });
  }
  return ok({
    center: center.value,
    radius: radiusFor(keyword ?? 'farthest-corner', center.value),
  });
}

/**
 * Radial stops past 100% extend the shape; the renderer clamps positions to
 * 0–1, so the radius grows to the last stop and positions shrink to match:
 * the same picture.
 */
function fitRadius(
  stops: readonly LineStop[],
  radius: Point,
): { stops: LineStop[]; radius: Point } {
  const last = stops[stops.length - 1]!.position;
  if (last <= 1) return { stops: clipStops(stops), radius };
  const scaled = stops.map((s) => ({ ...s, position: s.position / last }));
  return {
    stops: clipStops(scaled),
    radius: { x: radius.x * last, y: radius.y * last },
  };
}

function parseRadialLike<T extends 'radial-gradient' | 'diamond-gradient'>(
  type: T,
  args: string[],
  options: CssGradientOptions,
): CssParseResult<
  T extends 'radial-gradient' ? RadialGradientPaint : DiamondGradientPaint
> {
  let shape: CssParseResult<{ center: Point; radius: Point }> = ok({
    center: { x: 0.5, y: 0.5 },
    radius: radiusFor('farthest-corner', { x: 0.5, y: 0.5 }),
  });
  const spec = args[0] ?? '';
  if (args[0] !== undefined && isSpec(args[0])) {
    shape = within(
      'argument 1',
      readEllipse(
        args[0],
        options,
        type === 'radial-gradient' ? 'radial' : 'diamond',
      ),
    );
    args = args.slice(1);
  } else if (type === 'diamond-gradient') {
    shape = fail(
      cssError(
        EXPECTED_DIAMOND_SIZE,
        args[0] ?? '',
        'argument 1',
        'a diamond names its size, e.g. 50% 50% at 50% 50%',
      ),
    );
  }
  const stops = readStops(args, 'percent');
  if (!shape.ok || !stops.ok)
    return fail(
      ...(shape.ok ? [] : shape.errors),
      ...(stops.ok ? [] : stops.errors),
    );
  const fitted = fitRadius(stops.value, shape.value.radius);
  const radius = fitted.radius;
  if (!(radius.x > 0 && radius.y > 0)) {
    return fail(cssError('a shape with a nonzero size', spec, 'argument 1'));
  }
  const paint = {
    type,
    center: shape.value.center,
    radius,
    stops: toColorStops(fitted.stops, options),
  };
  return ok(paint as never, stops.notes);
}

function parseConic(
  args: string[],
  options: CssGradientOptions,
): CssParseResult<AngularGradientPaint> {
  let from = 0;
  let center: Point = { x: 0.5, y: 0.5 };
  const errors = [];
  if (args[0] !== undefined && isSpec(args[0])) {
    const words = splitCssWords(args[0]);
    let rest = words;
    if (words[0]?.toLowerCase() === 'from') {
      const degrees = words[1] === undefined ? undefined : cssAngle(words[1]);
      if (degrees === undefined)
        errors.push(cssError('from <angle>', args[0], 'argument 1'));
      else from = degrees;
      rest = words.slice(2);
    }
    if (rest.length) {
      if (rest[0]!.toLowerCase() !== 'at') {
        errors.push(
          cssError('[from <angle>] [at <position>]', args[0], 'argument 1'),
        );
      } else {
        const read = within('argument 1', readCenter(rest.slice(1), options));
        if (read.ok) center = read.value;
        else errors.push(...read.errors);
      }
    }
    args = args.slice(1);
  }
  const stops = readStops(args, 'percent-or-angle');
  if (!stops.ok) errors.push(...stops.errors);
  if (errors.length || !stops.ok) return fail(...errors);
  return ok(
    {
      type: 'angular-gradient',
      angle: modelAngleFromCssDegrees('angular-gradient', from),
      center,
      stops: toColorStops(clipStops(stops.value), options),
    },
    stops.notes,
  );
}

/**
 * Reads one CSS gradient into the paint model, in the element's normalised
 * box:
 * - `linear-gradient(<angle> | to <side-or-corner>, stops)`: the model's
 *   linear gradient at that angle, with no `transform`. `<angle>` is CSS
 *   degrees, the number the inspector's Angle field shows (0deg = to top,
 *   90deg = to right, 180deg = to bottom); `to <corner>` is the diagonal
 *   (CSS 45, 135, 225, 315), not CSS's box-dependent corner angle.
 * - `radial-gradient([ellipse] [size] [at <position>], stops)`: exact;
 *   `circle` and px sizes need `options.box`.
 * - `conic-gradient([from <angle>] [at <position>], stops)`: exact; `from`
 *   is the inspector's Angle field, and equals the model angle.
 * - `diamond-gradient(<rx%> <ry%> [at <position>], stops)`: Crystal's own
 *   gradient, written in the same shape as `radial-gradient`.
 */
export function parseCssGradient(
  text: string,
  options: CssGradientOptions = {},
): CssParseResult<GradientPaint> {
  return requireFinite(readGradient(text, options), text);
}

function readGradient(
  text: string,
  options: CssGradientOptions,
): CssParseResult<GradientPaint> {
  const fn = cssFunction(text);
  if (!fn) return fail(cssError(EXPECTED_GRADIENT, text));
  const args = splitCssList(fn.inner);
  switch (fn.name) {
    case 'linear-gradient':
      return parseLinear(args, options);
    case 'radial-gradient':
      return parseRadialLike('radial-gradient', args, options);
    case 'diamond-gradient':
      return parseRadialLike('diamond-gradient', args, options);
    case 'conic-gradient':
      return parseConic(args, options);
    case 'repeating-linear-gradient':
    case 'repeating-radial-gradient':
    case 'repeating-conic-gradient':
      return fail(
        cssError(
          EXPECTED_GRADIENT,
          text,
          undefined,
          'repeating gradients are not supported',
        ),
      );
    default:
      return fail(cssError(EXPECTED_GRADIENT, text));
  }
}

/** Whether `text` names a gradient function this codec owns, read or not. */
export function isCssGradient(text: string): boolean {
  const name = cssFunction(text)?.name ?? '';
  return /^(repeating-)?(linear|radial|conic|diamond)-gradient$/.test(name);
}

const centerSuffix = (center: Point, prefix: string) =>
  center.x === 0.5 && center.y === 0.5
    ? ''
    : `${prefix}at ${formatCssPercent(center.x)} ${formatCssPercent(center.y)}`;

function candidate(paint: GradientPaint): string | null {
  const stops = printStops(paint.stops);
  if (stops === null) return null;
  switch (paint.type) {
    case 'linear-gradient': {
      // A transform places the line freely, which no angle says.
      if (paint.transform) return null;
      const keyword = ANGLE_KEYWORDS[paint.angle];
      const head =
        paint.angle === DEFAULT_LINEAR_ANGLE
          ? ''
          : keyword
            ? `to ${keyword}, `
            : `${formatCssNumber(cssDegreesFromModelAngle('linear-gradient', paint.angle))}deg, `;
      return `linear-gradient(${head}${stops})`;
    }
    case 'radial-gradient':
    case 'diamond-gradient': {
      const size = `${formatCssPercent(paint.radius.x)} ${formatCssPercent(paint.radius.y)}`;
      return `${paint.type}(${size}${centerSuffix(paint.center, ' ')}, ${stops})`;
    }
    case 'angular-gradient': {
      const degrees = cssDegreesFromModelAngle('angular-gradient', paint.angle);
      const from = degrees === 0 ? '' : `from ${formatCssNumber(degrees)}deg`;
      const at = centerSuffix(paint.center, from ? ' ' : '');
      const head = from || at ? `${from}${at}, ` : '';
      return `conic-gradient(${head}${stops})`;
    }
  }
}

/**
 * Prints a gradient as CSS when that reads back to exactly the same model
 * value, else `null` (the caller keeps JSON). Gradients carrying a
 * `transform` (imported, or edited with a free transform) and values with
 * more precision than the text writes print `null`.
 */
export function printCssGradient(paint: GradientPaint): string | null {
  return firstExact(paint, [candidate(paint)], (text) =>
    parseCssGradient(text),
  );
}
