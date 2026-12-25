import type { Affine2D } from '@repo/engine/geometry';
import type { NodeType, PathVertex, SubPath } from '@repo/engine/nodes';
import { computeSubPathsBounds, transformSubPath } from '@repo/engine/paths';
import {
  validatePathSubPaths,
  withPathSubPathDefaults,
} from '@repo/engine/serialization';
import { subPathsToPathD } from '@repo/engine/svg-export';
import {
  computeViewBoxTransform,
  convertPathD,
  parsePreserveAspectRatio,
  parseViewBox,
  pathDataError,
  viewBoxAffine,
} from '@repo/engine/svg-import';
import { attrGroupDefaults, excerptValue } from '../../model/attrs';
import { sameCanonical } from '../../model/canonical';
import { canonicalNumber } from '../../model/numbers';
import type { CrystalAttrValue, CrystalAttrs } from '../../model/types';
import { laidOutAxis } from './geometry';
import type { SourceReconciler } from './reconcile';

/**
 * A `Path`'s geometry as SVG writes it: `d` (path data in the element's own px), and with
 * `viewBox` the data is scaled into `w h` as an `<svg>` scales its content, by
 * `preserveAspectRatio`. A `viewBox` beside `subPaths` instead of `d` scales those vertices
 * the same way: a `set` of `viewBox` alone refits the Path's own geometry, so the part of
 * the drawing it names fills the box. Parse lowers them to `subPaths` (`lowerPathData`) and
 * never stores them; the agent view prints `d` wherever it reads back to the same `subPaths`.
 */
export const PATH_DATA_ATTRS: readonly string[] = [
  'd',
  'viewBox',
  'preserveAspectRatio',
];

/** Whether `attr` is a path-data attribute the agent dialect reads on a `type` node. */
export function isPathDataAttr(type: NodeType, attr: string): boolean {
  return type === 'path' && PATH_DATA_ATTRS.includes(attr);
}

/** A path-data value the dialect refuses, reported under `attr`. */
export interface PathDataProblem {
  readonly attr: string;
  readonly message: string;
  readonly expected: string;
  readonly got: string;
}

const D_EXPECTED = 'SVG path data, e.g. "M5 12L10 17L20 7"';
const VIEW_BOX_EXPECTED = '"minX minY width height" with width and height > 0';
const PAR_VALUES = ['xMidYMid meet', 'none'] as const;
const PAR_EXPECTED = PAR_VALUES.map((v) => `"${v}"`).join(' or ');

/** The digits `subPathsToPathD` prints: the format's canonical 4 decimals. */
const PRECISION = 4;

function withoutPathData(attrs: CrystalAttrs): CrystalAttrs {
  const out: Record<string, CrystalAttrValue> = { ...attrs };
  for (const attr of PATH_DATA_ATTRS) delete out[attr];
  return out;
}

/**
 * Parse side: `subPaths` lowered from `d` (through `viewBox` into `w h`), with a missing
 * `w` / `h` taken from the viewBox, or without one from the right / bottom edge of the
 * path's bounds, unless a layout decides that dimension (a `"fill"` / `"hug"` keyword):
 * `carryLaidOutGeometry` takes that number from the source. The path-data attributes
 * stay, so `AGENT_DEFAULTS` can see the path was written as `d`; `stripPathData` removes
 * them after. Without `d`, a `viewBox` scales the `subPaths` beside it into `w h` instead:
 * in a `set` those are the Path's own (the merged element), so `viewBox` alone refits the
 * drawing in its box. A refused value leaves every path-data attribute out and is reported.
 */
export function lowerPathData(
  type: NodeType,
  attrs: CrystalAttrs,
): { readonly attrs: CrystalAttrs; readonly problems: PathDataProblem[] } {
  if (type !== 'path' || !PATH_DATA_ATTRS.some((a) => attrs[a] !== undefined))
    return { attrs, problems: [] };
  const refuse = (
    attr: string,
    message: string,
    expected: string,
  ): { attrs: CrystalAttrs; problems: PathDataProblem[] } => ({
    attrs: withoutPathData(attrs),
    problems: [
      {
        attr,
        message: `${attr}: ${message}`,
        expected,
        got: excerptValue(attrs[attr] ?? ''),
      },
    ],
  });

  const d = attrs.d;
  if (
    d === undefined &&
    (attrs.viewBox === undefined || attrs.subPaths === undefined)
  )
    return refuse(
      attrs.viewBox !== undefined ? 'viewBox' : 'preserveAspectRatio',
      attrs.viewBox !== undefined
        ? 'requires d, or the subPaths it scales'
        : 'requires a viewBox',
      attrs.viewBox !== undefined ? D_EXPECTED : VIEW_BOX_EXPECTED,
    );
  if (d !== undefined && typeof d !== 'string')
    return refuse('d', 'expected a string', D_EXPECTED);
  if (d !== undefined && attrs.subPaths !== undefined)
    return refuse('d', 'write either d or subPaths, not both', D_EXPECTED);
  if (typeof d === 'string' && d.trim() === '')
    return refuse('d', 'empty path data', D_EXPECTED);
  const syntax = typeof d === 'string' ? pathDataError(d) : undefined;
  if (syntax !== undefined) return refuse('d', syntax, D_EXPECTED);

  let transform = '';
  let affine: Affine2D | undefined;
  // Typed explicitly: an index-signature read is `CrystalAttrValue` without
  // `noUncheckedIndexedAccess`, and consumers compile this source without it.
  let w: CrystalAttrValue | undefined = attrs.w;
  let h: CrystalAttrValue | undefined = attrs.h;
  if (attrs.viewBox !== undefined) {
    const viewBox =
      typeof attrs.viewBox === 'string' ? parseViewBox(attrs.viewBox) : null;
    if (!viewBox) return refuse('viewBox', 'not a viewBox', VIEW_BOX_EXPECTED);
    const par = attrs.preserveAspectRatio;
    const parText =
      typeof par === 'string' ? par.trim().split(/\s+/).join(' ') : undefined;
    if (
      par !== undefined &&
      !PAR_VALUES.includes(parText as (typeof PAR_VALUES)[number])
    )
      return refuse('preserveAspectRatio', 'not supported', PAR_EXPECTED);
    if (
      (w !== undefined && typeof w !== 'number') ||
      (h !== undefined && typeof h !== 'number')
    )
      return refuse('viewBox', 'needs a numeric w and h', VIEW_BOX_EXPECTED);
    const aspect = viewBox.width / viewBox.height;
    const width = finiteCanonical(
      w ?? (h === undefined ? viewBox.width : h * aspect),
    );
    const height = finiteCanonical(
      h ?? (w === undefined ? viewBox.height : w / aspect),
    );
    if (width === undefined || height === undefined)
      return refuse('viewBox', 'gives no finite size', VIEW_BOX_EXPECTED);
    w = width;
    h = height;
    const size = { width, height };
    const aspectRatio = parsePreserveAspectRatio(parText);
    transform = computeViewBoxTransform(viewBox, size, aspectRatio);
    affine = viewBoxAffine(viewBox, size, aspectRatio);
  }

  if (d === undefined) {
    // `viewBox` beside `subPaths`: the vertices are in the viewBox's space.
    const stored = storedSubPaths(attrs.subPaths!);
    if (!stored)
      return refuse(
        'viewBox',
        'the subPaths it scales are not valid',
        D_EXPECTED,
      );
    const scaled = scaleSubPaths(stored, affine!);
    if (scaled === undefined)
      return refuse('viewBox', 'gives no finite geometry', VIEW_BOX_EXPECTED);
    return {
      attrs: {
        ...attrs,
        w: w!,
        h: h!,
        subPaths: scaled as unknown as CrystalAttrValue,
      },
      problems: [],
    };
  }

  const subPaths = readPathD(d, transform);
  if (subPaths === undefined)
    return refuse('d', 'coordinates must be finite', D_EXPECTED);
  if (subPaths.length === 0) return refuse('d', 'draws nothing', D_EXPECTED);

  const fromBounds = {
    w: w === undefined && !laidOutAxis('w', attrs),
    h: h === undefined && !laidOutAxis('h', attrs),
  };
  if (fromBounds.w || fromBounds.h) {
    const bounds = computeSubPathsBounds(subPaths);
    if (fromBounds.w) w = finiteCanonical(Math.max(0, bounds.maxX));
    if (fromBounds.h) h = finiteCanonical(Math.max(0, bounds.maxY));
    if ((fromBounds.w && w === undefined) || (fromBounds.h && h === undefined))
      return refuse('d', 'coordinates must be finite', D_EXPECTED);
  }
  return {
    attrs: {
      ...attrs,
      ...(w !== undefined ? { w } : {}),
      ...(h !== undefined ? { h } : {}),
      subPaths: subPaths as unknown as CrystalAttrValue,
    },
    problems: [],
  };
}

/** Parse side, after `AGENT_DEFAULTS`: the path-data attributes, already lowered, removed. */
export function stripPathData(
  type: NodeType,
  attrs: CrystalAttrs,
): CrystalAttrs {
  return type === 'path' && PATH_DATA_ATTRS.some((a) => attrs[a] !== undefined)
    ? withoutPathData(attrs)
    : attrs;
}

function finiteCanonical(value: number): number | undefined {
  if (!Number.isFinite(value)) return undefined;
  const rounded = canonicalNumber(value);
  return Number.isFinite(rounded) ? rounded : undefined;
}

function canonicalHandle(
  handle: { x: number; y: number } | null,
): { x: number; y: number } | null | undefined {
  if (handle === null) return null;
  const x = finiteCanonical(handle.x);
  const y = finiteCanonical(handle.y);
  return x === undefined || y === undefined ? undefined : { x, y };
}

/**
 * `subPaths` through `matrix` at the format's canonical 4 decimals, each vertex keeping its
 * type; `undefined` when a coordinate is not finite.
 */
function scaleSubPaths(
  subPaths: readonly SubPath[],
  matrix: Affine2D,
): SubPath[] | undefined {
  const out: SubPath[] = [];
  for (const subPath of subPaths) {
    const mapped = transformSubPath(subPath, matrix);
    const vertices: PathVertex[] = [];
    for (const vertex of mapped.vertices) {
      const x = finiteCanonical(vertex.x);
      const y = finiteCanonical(vertex.y);
      const handleIn = canonicalHandle(vertex.handleIn);
      const handleOut = canonicalHandle(vertex.handleOut);
      if (
        x === undefined ||
        y === undefined ||
        handleIn === undefined ||
        handleOut === undefined
      )
        return undefined;
      vertices.push({ ...vertex, x, y, handleIn, handleOut });
    }
    out.push({ ...mapped, vertices });
  }
  return out;
}

/**
 * `d` through `transform` as the format stores a path: `convertPathD` (arcs and quadratics
 * as cubics), every number at the canonical 4 decimals, a closed subpath's explicit return
 * to its start (`… C … x0 y0 Z`, what `subPathsToPathD` prints for a curved closing
 * segment) folded into its first vertex, and each vertex typed by its handles (`straight`
 * without any, else `disconnected`). `undefined` when a coordinate is not finite.
 */
function readPathD(d: string, transform: string): SubPath[] | undefined {
  let converted: SubPath[];
  try {
    converted = convertPathD(d, transform).subPaths;
  } catch {
    return undefined;
  }
  const out: SubPath[] = [];
  for (const subPath of converted) {
    const vertices: Omit<PathVertex, 'vertexType'>[] = [];
    for (const vertex of subPath.vertices) {
      const x = finiteCanonical(vertex.x);
      const y = finiteCanonical(vertex.y);
      const handleIn = canonicalHandle(vertex.handleIn);
      const handleOut = canonicalHandle(vertex.handleOut);
      if (
        x === undefined ||
        y === undefined ||
        handleIn === undefined ||
        handleOut === undefined
      )
        return undefined;
      vertices.push({ x, y, handleIn, handleOut });
    }
    const first = vertices[0];
    const last = vertices[vertices.length - 1];
    if (
      subPath.closed &&
      first &&
      last &&
      vertices.length > 1 &&
      first.x === last.x &&
      first.y === last.y
    ) {
      first.handleIn = last.handleIn;
      vertices.pop();
    }
    out.push({
      closed: subPath.closed,
      vertices: vertices.map((vertex) => ({
        ...vertex,
        vertexType:
          vertex.handleIn === null && vertex.handleOut === null
            ? 'straight'
            : 'disconnected',
      })),
    });
  }
  return out;
}

/** `subPaths` with the engine's defaults filled in, or `undefined` when they are not valid. */
function storedSubPaths(value: CrystalAttrValue): SubPath[] | undefined {
  const subPaths = withPathSubPathDefaults(value);
  try {
    validatePathSubPaths(subPaths, 'subPaths');
  } catch {
    return undefined;
  }
  return subPaths;
}

const sameNumber = (a: number, b: number): boolean =>
  canonicalNumber(a) === canonicalNumber(b);

function sameHandle(
  a: { x: number; y: number } | null,
  b: { x: number; y: number } | null,
): boolean {
  return sameNumber(a?.x ?? 0, b?.x ?? 0) && sameNumber(a?.y ?? 0, b?.y ?? 0);
}

const isZeroHandle = (handle: { x: number; y: number } | null): boolean =>
  sameHandle(handle, null);

/**
 * A closed subpath whose last vertex sits on its first, joined to it by a zero-length
 * straight segment, drawn with that vertex folded into the first: what `readPathD` reads
 * for `… C … x0 y0 Z`. SVG import stores such a path whenever the data returns to its start
 * with a curve, so without this its `d` never reads back to it.
 */
function withoutClosingDuplicate(subPath: SubPath): SubPath {
  const { vertices } = subPath;
  const first = vertices[0];
  const last = vertices[vertices.length - 1];
  if (
    !subPath.closed ||
    vertices.length < 2 ||
    !first ||
    !last ||
    !sameNumber(first.x, last.x) ||
    !sameNumber(first.y, last.y) ||
    !isZeroHandle(last.handleOut) ||
    !isZeroHandle(first.handleIn)
  )
    return subPath;
  return {
    ...subPath,
    vertices: [{ ...first, handleIn: last.handleIn }, ...vertices.slice(1, -1)],
  };
}

/**
 * Whether `a` and `b` draw the same path at the format's 4 decimals: what `d` keeps. It
 * cannot say a vertex's type, a missing handle from a zero one, or the handles an open
 * subpath's ends carry past its first and last segment, so those are not compared.
 */
function sameDrawnPath(a: readonly SubPath[], b: readonly SubPath[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((sa, i) => {
    const pa = withoutClosingDuplicate(sa);
    const pb = withoutClosingDuplicate(b[i]!);
    if (pa.closed !== pb.closed || pa.vertices.length !== pb.vertices.length)
      return false;
    const lastIndex = pa.vertices.length - 1;
    return pa.vertices.every((va, j) => {
      const vb = pb.vertices[j]!;
      return (
        sameNumber(va.x, vb.x) &&
        sameNumber(va.y, vb.y) &&
        (!pa.closed && j === 0 ? true : sameHandle(va.handleIn, vb.handleIn)) &&
        (!pa.closed && j === lastIndex
          ? true
          : sameHandle(va.handleOut, vb.handleOut))
      );
    });
  });
}

/**
 * `subPathsToPathD` at the format's precision in its shortest spelling: absolute `M L C Z`,
 * no space around a command, `0.5` as `.5`, and `-` as a separator (`M19.542 .038C23-.362`).
 */
function printPathD(subPaths: readonly SubPath[]): string {
  let out = '';
  let previous: 'command' | 'number' | undefined;
  for (const token of subPathsToPathD(subPaths, PRECISION).split(' ')) {
    if (token === '') continue;
    if (/^[A-Za-z]$/.test(token)) {
      out += token;
      previous = 'command';
      continue;
    }
    const number = token.replace(/^(-?)0\./, '$1.');
    if (previous === 'number' && !number.startsWith('-')) out += ' ';
    out += number;
    previous = 'number';
  }
  return out;
}

/**
 * The `d` the agent view prints for `subPaths`, or `undefined` when `d` would not read back
 * to them: an empty subpath, anything `sameDrawnPath` tells apart. What `d` cannot say
 * (`sameDrawnPath`), `subPathsReconciler` takes back from the node the writer read.
 * Printed as `readPathD` reads it, a closing duplicate folded (`M0 0L0 0Z` reads back as
 * `M0 0Z`), and only when it prints the same again, so the view is a fixed point.
 */
export function pathDOf(value: CrystalAttrValue): string | undefined {
  const subPaths = storedSubPaths(value);
  if (!subPaths || subPaths.length === 0) return undefined;
  const d = printPathD(subPaths.map(withoutClosingDuplicate));
  if (d === '') return undefined;
  const read = readPathD(d, '');
  return read && sameDrawnPath(read, subPaths) && printPathD(read) === d
    ? d
    : undefined;
}

/** The paint groups a `Path` written as `d` reads with SVG's defaults rather than its type's. */
const PATH_PAINTS = ['fill', 'stroke'] as const;

/**
 * Print side of `lowerPathData`: `subPaths` spelled as `d` when it draws them, with the
 * fill and stroke stated (a group the attributes leave out at its type default), since a
 * `Path` written as `d` means SVG's paint where a v1 one means its type's. The caller
 * keeps it only when it reads back exactly (`printAgentAttrs`).
 */
export function printPathData(
  type: NodeType,
  attrs: CrystalAttrs,
): CrystalAttrs {
  if (type !== 'path' || attrs.subPaths === undefined) return attrs;
  const d = pathDOf(attrs.subPaths);
  if (d === undefined) return attrs;
  const out: Record<string, CrystalAttrValue> = { ...attrs };
  delete out.subPaths;
  out.d = d;
  for (const attr of PATH_PAINTS) {
    const { members, defaults } = attrGroupDefaults(type, attr);
    if (members.every((member) => out[member] === undefined))
      Object.assign(out, defaults);
  }
  return out;
}

/**
 * Parse side, after `AGENT_DEFAULTS` gave a `d` path SVG's paint: a paint group that ends
 * up exactly at the type's default is left out, as a node read from the workspace leaves
 * it, so the agent view's stated default reads back to the same model. A group the node the
 * writer read (`source`) holds at that same value stays: a workspace node may store its
 * default explicitly (an icon's `fill={[]}` beside its stroke), and the view reads back to
 * exactly that node.
 */
export function withoutTypeDefaultPaints(
  type: NodeType,
  attrs: CrystalAttrs,
  source?: CrystalAttrs,
): CrystalAttrs {
  let out: Record<string, CrystalAttrValue> | undefined;
  for (const attr of PATH_PAINTS) {
    const { members, defaults } = attrGroupDefaults(type, attr);
    const present = members.filter((member) => attrs[member] !== undefined);
    if (
      present.length === 0 ||
      present.length !== Object.keys(defaults).length ||
      !present.every((member) =>
        sameCanonical(attrs[member], defaults[member]),
      ) ||
      (source !== undefined &&
        present.every((member) => sameCanonical(source[member], attrs[member])))
    )
      continue;
    out ??= { ...attrs };
    for (const member of present) delete out[member];
  }
  return out ?? attrs;
}

/**
 * `subPaths` read from `d` that draw what the source's draw take the source's back, with
 * its vertex types and its exact handles (`null` or zero), so an unchanged `d` written back
 * is no change. Only for a `d` (`reconcileWithSource` runs it only when the text spelled
 * `subPaths` that way): subPaths written as JSON say all of that themselves.
 */
export const subPathsReconciler: SourceReconciler = {
  attr: 'subPaths',
  reconcile(written, source) {
    const read = storedSubPaths(written);
    const previous = storedSubPaths(source);
    return read && previous && sameDrawnPath(read, previous)
      ? source
      : undefined;
  },
};
