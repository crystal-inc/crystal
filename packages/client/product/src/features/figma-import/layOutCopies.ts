/**
 * Where the layers of a resized instance go when the source does not say. Figma's
 * copies and links state none of it; a `.fig` file states all, and is left as it is.
 *
 * Every layer keeps to its parent by its constraints, measured by its bounds there,
 * so a turned layer follows the side it shows. A group has no say: the frame around
 * it places its layers, and it fits them. Auto layout places its own, the engine
 * works that out, except for the layers taken out of it.
 */
import type { ConstraintsComponent } from '@repo/engine/nodes';
import { resolveConstraints } from '@repo/engine/layout';
import type { FigmaTreeNode } from './buildTree';
import { convertConstraints } from './convertConstraints';
import type { FigmaMatrix, FigmaNodeChange, FigmaVector } from './parseFigFile';
import { scaleBox } from './scaleLayer';

interface Layer {
  readonly size: FigmaVector;
  readonly transform: FigmaMatrix;
}
interface Bounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}
/** A frame as it was and as it is, and what it holds its layers by. */
interface Resize {
  readonly before: FigmaVector;
  readonly after: FigmaVector;
  /** Set where every layer grows with the frame, whatever it says. */
  readonly isScaled?: boolean;
}

const SAME = 0.01;
const GROWS: ConstraintsComponent = { horizontal: 'scale', vertical: 'scale' };
const STAYS: ConstraintsComponent = { horizontal: 'min', vertical: 'min' };

/** Places `copies` of a component's layers for an instance that is `after` in size.
 *  A layer that stands elsewhere than in the component, `factor` applied, was put
 *  there by the designer and stays. */
export function layOutCopies(
  copies: readonly FigmaTreeNode[],
  component: FigmaNodeChange,
  after: FigmaVector,
  factor: number,
): void {
  const before = scaleBox(component, factor).size;
  if (before) layOutInside(copies, component, { before, after }, factor);
}

/** Whether a layer that `frame` shows goes elsewhere when the frame gets another size. */
export function followsSize(
  layers: readonly FigmaTreeNode[],
  frame: FigmaNodeChange,
  resize: {
    readonly isWider: boolean;
    readonly isTaller: boolean;
    readonly isShown: (layer: FigmaTreeNode) => boolean;
  },
): boolean {
  return layers.some((layer) => {
    if (isPlacedByLayout(layer.node, frame)) return false;
    const { horizontal, vertical } = convertConstraints(layer.node) ?? STAYS;
    const follows =
      (resize.isWider && horizontal !== 'min') ||
      (resize.isTaller && vertical !== 'min') ||
      (passesThrough(layer) && followsSize(layer.children, layer.node, resize));
    return follows && resize.isShown(layer);
  });
}

function layOutInside(
  copies: readonly FigmaTreeNode[],
  frame: FigmaNodeChange,
  resize: Resize,
  factor: number,
): void {
  for (const copy of copies) {
    const was = boxOf(copy, factor);
    if (!was) continue;
    const isFixed = isPlacedByLayout(copy.node, frame);
    place(copy, was, { x: 0, y: 0 }, isFixed ? null : resize, null, factor);
  }
}

/**
 * Puts one layer where `resize` takes it, and what is in it along. `origin` is where
 * its parent stood in the resized frame: a group's layers are placed in the frame
 * around it. Answers its bounds in that frame, before and after.
 */
function place(
  copy: FigmaTreeNode,
  was: Layer,
  origin: FigmaVector,
  resize: Resize | null,
  inherited: ConstraintsComponent | null,
  factor: number,
): { readonly before: Bounds; readonly after: Bounds } {
  const inFrame = moved(was, origin);
  const before = boundsOf(inFrame);
  const { size, transform } = copy.node;
  const own = { size: size ?? was.size, transform: transform ?? was.transform };
  if (!isSame(own, was)) {
    // The designer's own box: what is in it follows that one.
    layOutContents(copy, was.size, own.size, factor);
    return { before, after: boundsOf(moved(own, origin)) };
  }
  if (!resize) return { before, after: before };
  const constraints = resize.isScaled
    ? GROWS
    : (convertConstraints(copy.node) ?? inherited);
  if (passesThrough(copy) && !resize.isScaled)
    return fitGroup(copy, was, origin, resize, constraints, factor);
  const after = resolved(before, constraints ?? STAYS, resize);
  const now = withBounds(inFrame, before, after);
  copy.node = { ...copy.node, ...moved(now, { x: -origin.x, y: -origin.y }) };
  layOutContents(copy, was.size, now.size, factor);
  return { before, after };
}

/** What is inside a layer that got another size itself. */
function layOutContents(
  copy: FigmaTreeNode,
  before: FigmaVector,
  after: FigmaVector,
  factor: number,
): void {
  if (copy.children.length === 0 || isSameSize(before, after)) return;
  const isScaled = passesThrough(copy) || copy.type === 'BOOLEAN_OPERATION';
  layOutInside(copy.children, copy.node, { before, after, isScaled }, factor);
}

/** Places the layers of a group in the frame around it, and the group around them. */
function fitGroup(
  group: FigmaTreeNode,
  was: Layer,
  origin: FigmaVector,
  resize: Resize,
  constraints: ConstraintsComponent | null,
  factor: number,
): { readonly before: Bounds; readonly after: Bounds } {
  const inside = {
    x: origin.x + was.transform.m02,
    y: origin.y + was.transform.m12,
  };
  const before = boundsOf(moved(was, origin));
  const placed = group.children.flatMap((child) => {
    const box = boxOf(child, factor);
    return box ? [place(child, box, inside, resize, constraints, factor)] : [];
  });
  if (placed.length === 0) return { before, after: before };
  const [from, to] = [
    union(placed.map((child) => child.before)),
    union(placed.map((child) => child.after)),
  ];
  const after = {
    x: before.x + (to.x - from.x),
    y: before.y + (to.y - from.y),
    width: Math.max(0, before.width + (to.width - from.width)),
    height: Math.max(0, before.height + (to.height - from.height)),
  };
  const shift = { x: before.x - after.x, y: before.y - after.y };
  for (const child of group.children) {
    const { size, transform } = child.node;
    if (size && transform && (shift.x !== 0 || shift.y !== 0))
      child.node = { ...child.node, ...moved({ size, transform }, shift) };
  }
  group.node = {
    ...group.node,
    size: { x: after.width, y: after.height },
    transform: {
      ...was.transform,
      m02: after.x - origin.x,
      m12: after.y - origin.y,
    },
  };
  return { before, after };
}

/** Whether the frame around a layer places what is in it: a group that stands
 *  straight. A `.fig` file keeps groups as frames that fit their layers. */
function passesThrough({ type, node }: FigmaTreeNode): boolean {
  if (type !== 'GROUP' && !(type === 'FRAME' && node.resizeToFit)) return false;
  const { m00 = 1, m01 = 0, m10 = 0, m11 = 1 } = node.transform ?? {};
  return [m00 - 1, m01, m10, m11 - 1].every((part) => Math.abs(part) < 1e-5);
}

function isPlacedByLayout(
  layer: FigmaNodeChange,
  frame: FigmaNodeChange,
): boolean {
  return (
    (frame.stackMode ?? 'NONE') !== 'NONE' &&
    (layer.layoutPositioning ?? layer.stackPositioning) !== 'ABSOLUTE'
  );
}

/** The box a copy had in its component. */
function boxOf({ copyOf }: FigmaTreeNode, factor: number): Layer | null {
  if (!copyOf) return null;
  const { size, transform } = scaleBox(copyOf.node, factor);
  return size && transform ? { size, transform } : null;
}

function moved({ size, transform }: Layer, by: FigmaVector): Layer {
  return {
    size,
    transform: {
      ...transform,
      m02: transform.m02 + by.x,
      m12: transform.m12 + by.y,
    },
  };
}

function boundsOf({ size, transform }: Layer): Bounds {
  const { m00, m01, m02, m10, m11, m12 } = transform;
  const [ax, bx] = [m00 * size.x, m01 * size.y];
  const [ay, by] = [m10 * size.x, m11 * size.y];
  return {
    x: m02 + Math.min(0, ax) + Math.min(0, bx),
    y: m12 + Math.min(0, ay) + Math.min(0, by),
    width: Math.abs(ax) + Math.abs(bx),
    height: Math.abs(ay) + Math.abs(by),
  };
}

function resolved(
  transform: Bounds,
  constraints: ConstraintsComponent,
  { before, after }: Resize,
): Bounds {
  const patch = resolveConstraints(
    { width: before.x, height: before.y },
    { width: after.x, height: after.y },
    [{ id: '', transform, constraints }],
  ).get('');
  return { ...transform, ...patch };
}

/** `layer`, turned as it is, with other bounds. */
function withBounds(layer: Layer, before: Bounds, after: Bounds): Layer {
  const size = sizeFor(layer, before, after);
  const now = boundsOf({ ...layer, size });
  return moved(
    { ...layer, size },
    {
      x: after.x + (after.width - now.width) / 2 - now.x,
      y: after.y + (after.height - now.height) / 2 - now.y,
    },
  );
}

function sizeFor(
  { size, transform }: Layer,
  before: Bounds,
  after: Bounds,
): FigmaVector {
  if (
    Math.abs(before.width - after.width) < 1e-6 &&
    Math.abs(before.height - after.height) < 1e-6
  )
    return size;
  const [a, b] = [Math.abs(transform.m00), Math.abs(transform.m01)];
  const [c, d] = [Math.abs(transform.m10), Math.abs(transform.m11)];
  const determinant = a * d - b * c;
  if (Math.abs(determinant) > 0.1) {
    const x = (d * after.width - b * after.height) / determinant;
    const y = (a * after.height - c * after.width) / determinant;
    // A line has no thickness to grow.
    if (x >= 0 && y >= 0)
      return { x: size.x === 0 ? 0 : x, y: size.y === 0 ? 0 : y };
  }
  // No size gives a layer at such an angle these bounds: it grows evenly.
  const share = (now: number, was: number) => (was > 0 ? now / was : 1);
  const factor = Math.sqrt(
    share(after.width, before.width) * share(after.height, before.height),
  );
  return { x: size.x * factor, y: size.y * factor };
}

function union(all: readonly Bounds[]): Bounds {
  return all.reduce((a, b) => {
    const x = Math.min(a.x, b.x);
    const y = Math.min(a.y, b.y);
    return {
      x,
      y,
      width: Math.max(a.x + a.width, b.x + b.width) - x,
      height: Math.max(a.y + a.height, b.y + b.height) - y,
    };
  });
}

const isSameSize = (a: FigmaVector, b: FigmaVector) =>
  Math.abs(a.x - b.x) < SAME && Math.abs(a.y - b.y) < SAME;

const isSame = (a: Layer, b: Layer) =>
  isSameSize(a.size, b.size) &&
  Math.abs(a.transform.m02 - b.transform.m02) < SAME &&
  Math.abs(a.transform.m12 - b.transform.m12) < SAME &&
  (['m00', 'm01', 'm10', 'm11'] as const).every(
    (part) => Math.abs(a.transform[part] - b.transform[part]) < 1e-5,
  );
