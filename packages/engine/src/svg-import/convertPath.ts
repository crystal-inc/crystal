import svgpath from 'svgpath';
import type {
  FillRule,
  PathComponent,
  PathVertex,
  SubPath,
} from '../nodes/types';

/**
 * The syntax error `svgpath` finds in an SVG `d` string, or `undefined` when it reads whole.
 * `convertPathD` keeps the segments before such an error and drops the rest silently, so a
 * reader that must refuse a malformed `d` asks this first.
 */
export function pathDataError(d: string): string | undefined {
  // `err` is set by the parser at runtime; the package's own typings leave it out.
  const { err } = svgpath(d) as unknown as { readonly err: string };
  return err || undefined;
}

/**
 * Parse an SVG `d` string with an accumulated SVG transform string, and emit
 * a `PathComponent` with cubic-only segments.
 *
 * Pipeline: `.transform(t)` applies the SVG transform string,
 * `.abs()` makes commands absolute, `.unarc()` converts arcs to cubics,
 * `.unshort()` expands shorthand `S`/`T` to `C`/`Q`. After this, we only
 * see `M`, `L`, `Q`, `C`, `Z`, `H`, `V`: note that `.abs()` makes commands
 * absolute but does NOT collapse `H`/`V` to `L`. We handle them explicitly.
 *
 * `Q` segments are converted to cubic for `PathComponent`'s cubic-only model.
 */
export function convertPathD(
  d: string,
  transformStr: string,
  fillRule: FillRule = 'nonzero',
): PathComponent {
  const pipeline = svgpath(d).transform(transformStr).abs().unarc().unshort();

  const subPaths: SubPath[] = [];
  let current: PathVertex[] | null = null;
  let lastX = 0;
  let lastY = 0;

  function pushVertex(
    x: number,
    y: number,
    handleIn: { x: number; y: number } | null,
  ) {
    current!.push({
      x,
      y,
      handleIn,
      handleOut: null,
      vertexType: 'disconnected',
    });
    lastX = x;
    lastY = y;
  }

  pipeline.iterate((seg) => {
    const cmd = seg[0];
    if (cmd === 'M') {
      if (current && current.length > 0) {
        subPaths.push({ vertices: current, closed: false });
      }
      current = [];
      pushVertex(seg[1] as number, seg[2] as number, null);
    } else if (cmd === 'L') {
      if (!current) return;
      pushVertex(seg[1] as number, seg[2] as number, null);
    } else if (cmd === 'H') {
      if (!current) return;
      pushVertex(seg[1] as number, lastY, null);
    } else if (cmd === 'V') {
      if (!current) return;
      pushVertex(lastX, seg[1] as number, null);
    } else if (cmd === 'C') {
      if (!current) return;
      const [, cp1x, cp1y, cp2x, cp2y, x, y] = seg as [
        string,
        number,
        number,
        number,
        number,
        number,
        number,
      ];
      if (current.length > 0) {
        current[current.length - 1]!.handleOut = {
          x: cp1x - lastX,
          y: cp1y - lastY,
        };
      }
      pushVertex(x, y, { x: cp2x - x, y: cp2y - y });
    } else if (cmd === 'Q') {
      if (!current) return;
      const [, qcx, qcy, x, y] = seg as [
        string,
        number,
        number,
        number,
        number,
      ];
      const cp1x = lastX + (2 / 3) * (qcx - lastX);
      const cp1y = lastY + (2 / 3) * (qcy - lastY);
      const cp2x = x + (2 / 3) * (qcx - x);
      const cp2y = y + (2 / 3) * (qcy - y);
      if (current.length > 0) {
        current[current.length - 1]!.handleOut = {
          x: cp1x - lastX,
          y: cp1y - lastY,
        };
      }
      pushVertex(x, y, { x: cp2x - x, y: cp2y - y });
    } else if (cmd === 'Z' || cmd === 'z') {
      if (!current) return;
      subPaths.push({ vertices: current, closed: true });
      current = null;
    }
  });

  // TS narrows `current` to `never` at this point because it tracks all
  // assignments inside the iterate callback statically. The cast re-widens to
  // the actual runtime type, which is either the open sub-path array or null.
  const tail = current as PathVertex[] | null;
  if (tail && tail.length > 0) {
    subPaths.push({ vertices: tail, closed: false });
  }

  return { subPaths, fillRule };
}
