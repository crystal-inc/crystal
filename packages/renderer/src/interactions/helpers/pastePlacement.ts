import {
  concatAffine,
  getNodePositionBoundsInWorld,
  unionBounds,
  IDENTITY_AFFINE,
  invertAffine,
  mapAffinePoint,
  nodeWorldAffine,
  transformAffine,
  boundsFromPoints,
  type Affine2D,
  type Bounds,
  type Point,
} from '@repo/engine/geometry';
import {
  canAcceptChildInGraph,
  getParentingConfig,
  type BaseNode,
  type TransformComponent,
} from '@repo/engine/nodes';
import { hasAutoLayout } from '@repo/engine/layout';
import { insertionPointAfter } from '@repo/engine/operations';
import type { SceneGraphLike } from '@repo/engine/scene';

/** How far a pasted VARIANT's instance lands from its Component Set. */
export const PASTE_OFFSET = 20;

/**
 * Where a pasted variant's instance lands, beside its Component Set.
 * TODO(paste-placement): variant paste still goes through `createInstance`'s
 * world-point placement with this fixed nudge; route it through
 * `planPasteDestination` like every other pasted subtree, then remove this.
 */
export function pastedPosition(source: Point): Point {
  return { x: source.x + PASTE_OFFSET, y: source.y + PASTE_OFFSET };
}

/** What the canvas looks like at paste time. */
export interface PasteViewport {
  /** The visible world rectangle. */
  readonly bounds: Bounds;
  /** Its centre, in world space. */
  readonly center: Point;
}

/** What a paste is relative to, read once when it starts. */
export interface PasteContext {
  /** The eligible selected node ids, in selection order. */
  readonly selectedIds: readonly string[];
  /** Omitted: an off-screen paste is not re-centred. */
  readonly viewport?: PasteViewport;
}

/**
 * The selection's meaning for a paste, decided once for every pasted item:
 *  - `into`: one container is selected; paste inside it, as its last child;
 *  - `after`: anything else is selected; paste beside it, directly after
 *    `anchorId` (in an auto layout parent, next in the flow);
 *  - `original`: nothing usable is selected; paste where the source sat.
 *
 * `offset`, set by `pasteTargetInView`, moves every copied root by the same
 * amount, so a multi-layer paste keeps its arrangement.
 */
export type PasteTarget =
  | {
      readonly kind: 'into';
      readonly containerId: string;
      readonly offset?: Point;
    }
  | { readonly kind: 'after'; readonly anchorId: string }
  | { readonly kind: 'original'; readonly offset?: Point };

/**
 * Read the selection as a paste target. A container that is itself one of the
 * copied sources is pasted BESIDE, not into itself. A multi-selection sharing
 * one parent pastes after its last member in that parent's order; one spread
 * over several parents has no single place, so it falls back to `original`.
 */
export function resolvePasteTarget(
  graph: Pick<SceneGraphLike, 'getNode' | 'getChildIds'>,
  selectedIds: readonly string[],
  sourceIds: ReadonlySet<string>,
): PasteTarget {
  const selected = selectedIds
    .map((id) => graph.getNode(id))
    .filter((node): node is BaseNode => node !== undefined);
  if (selected.length === 0) return { kind: 'original' };
  if (selected.length === 1) {
    const only = selected[0]!;
    return getParentingConfig(only).acceptsChildren && !sourceIds.has(only.id)
      ? { kind: 'into', containerId: only.id }
      : { kind: 'after', anchorId: only.id };
  }
  const parentId = selected[0]!.parentId;
  if (selected.some((node) => node.parentId !== parentId)) {
    return { kind: 'original' };
  }
  const order = graph.getChildIds(parentId);
  const selectedSet = new Set(selected.map((node) => node.id));
  for (let i = order.length - 1; i >= 0; i--) {
    const id = order[i]!;
    if (selectedSet.has(id)) return { kind: 'after', anchorId: id };
  }
  return { kind: 'after', anchorId: selected[0]!.id };
}

type CopiedRoot = {
  readonly node: BaseNode;
  readonly parentId: string | null;
};

function centeredOffset(source: Bounds, point: Point): Point {
  return {
    x: point.x - source.x - source.width / 2,
    y: point.y - source.y - source.height / 2,
  };
}

/** A translation of a selection must preserve the distance between its roots.
 * Only compare original positions that share a coordinate system. */
function originalOffset(
  graph: SceneGraphLike,
  roots: readonly CopiedRoot[],
  source: Bounds,
  viewport: PasteViewport,
): Point | undefined {
  const parentId = roots[0]!.parentId;
  if (roots.some((root) => root.parentId !== parentId)) return;
  const parent = parentId === null ? undefined : graph.getNode(parentId);
  if (parent && hasAutoLayout(parent)) return;
  const world = parent ? nodeWorldAffine(graph, parent.id) : IDENTITY_AFFINE;
  const bounds = parent
    ? unionBounds(
        roots.map((root) => boxBoundsIn(world, root.node.components.transform)),
      )
    : source;
  if (!bounds || intersects(bounds, viewport.bounds)) return { x: 0, y: 0 };
  try {
    return centeredOffset(
      source,
      mapAffinePoint(invertAffine(world), viewport.center),
    );
  } catch {
    return;
  }
}

/**
 * Where in its target a paste lands, as one offset for all its roots. The
 * target itself is `resolvePasteTarget`'s and is never changed here; the
 * paste is brought into view after it is written (`revealPastedSelection`).
 *
 *  - `original`, several roots: kept together, where they sat when that is
 *    on screen, else centred on the view;
 *  - `into` a frame that cannot hold the copied block: the block centred in
 *    the frame, its arrangement kept;
 *  - `into` a frame larger than the view and partly on screen: the block in
 *    the visible part of the frame, kept inside the frame.
 */
export function pasteTargetInView(
  graph: SceneGraphLike,
  target: PasteTarget,
  viewport: PasteViewport | undefined,
  roots: readonly CopiedRoot[],
): PasteTarget {
  if (target.kind === 'after' || !roots.length) return target;
  if (target.kind === 'original' && (!viewport || roots.length === 1))
    return target;
  const source = unionBounds(
    roots.map(({ node }) =>
      boxBoundsIn(IDENTITY_AFFINE, node.components.transform),
    ),
  );
  if (!source) return target;
  if (target.kind === 'original') {
    const offset = viewport && originalOffset(graph, roots, source, viewport);
    return offset ? { ...target, offset } : target;
  }
  const container = graph.getNode(target.containerId);
  if (!container) return target;
  const { width, height } = container.components.transform;
  const flow = hasAutoLayout(container);
  const positionInFrame = () => {
    if (flow || roots.length === 1 || fitsInside(source, width, height))
      return target;
    return {
      ...target,
      offset: centeredOffset(source, { x: width / 2, y: height / 2 }),
    };
  };
  if (!viewport) return positionInFrame();
  const { bounds } = viewport;
  const frame = getNodePositionBoundsInWorld(graph, target.containerId);
  const oversized = frame.width > bounds.width || frame.height > bounds.height;
  if (!oversized || !intersects(frame, bounds) || flow)
    return positionInFrame();

  // Keep the copied group together inside the visible portion of a large
  // frame. Clamp in the frame's own axes, including for rotated ancestors.
  const visibleCenter = {
    x:
      (Math.max(frame.x, bounds.x) +
        Math.min(frame.x + frame.width, bounds.x + bounds.width)) /
      2,
    y:
      (Math.max(frame.y, bounds.y) +
        Math.min(frame.y + frame.height, bounds.y + bounds.height)) /
      2,
  };
  let local: Point;
  try {
    local = mapAffinePoint(
      invertAffine(nodeWorldAffine(graph, container.id)),
      visibleCenter,
    );
  } catch {
    return target;
  }
  const contain = (point: number, size: number, extent: number) =>
    size > extent
      ? extent / 2
      : Math.min(extent - size / 2, Math.max(size / 2, point));
  return {
    ...target,
    offset: centeredOffset(source, {
      x: contain(local.x, source.width, width),
      y: contain(local.y, source.height, height),
    }),
  };
}

/** Where one pasted root is written, and the position it takes there. */
export interface PasteDestination {
  /** Which rule placed it; a later item chains after an `after` placement. */
  readonly kind: 'into' | 'after' | 'original';
  readonly parentId: string | null;
  /** `undefined` appends as the parent's last child. */
  readonly index: number | undefined;
  /** The root's position in `parentId`'s local space. */
  readonly position: Point;
}

type DestinationCandidate =
  | { readonly kind: 'into'; readonly containerId: string }
  | { readonly kind: 'after'; readonly anchorId: string }
  | { readonly kind: 'original'; readonly parentId: string | null };

/**
 * Where ONE pasted root lands, given the paste's target. Candidates are tried
 * in order and each must pass `canAcceptChildInGraph`: the target itself, then
 * beside the selected container, then the source's own parent, then the page.
 *
 * `after` follows `afterId` (the anchor for the first item, the previously
 * pasted root for the next) so a multi-item paste keeps its order after the
 * anchor. Positions (all in the destination's local space):
 *  - into a container: the source's own relative position when the root fits
 *    inside the container, otherwise centred in it (an auto layout container
 *    re-positions it in its flow anyway);
 *  - after an anchor: the source's own local position;
 *  - original: the source's own position, centred in the viewport instead
 *    when that position is entirely off-screen.
 */
export function planPasteDestination(
  graph: SceneGraphLike,
  root: BaseNode,
  sourceParentId: string | null,
  target: PasteTarget,
  afterId: string | null,
  viewport: PasteViewport | undefined,
  /**
   * Where a node lands directly after an anchor. A caller placing a run of
   * roots one after another already knows it for the root it just placed.
   */
  pointAfter: (anchorId: string) => ReturnType<typeof insertionPointAfter> = (
    anchorId,
  ) => insertionPointAfter(graph, anchorId),
): PasteDestination {
  const transform = root.components.transform;
  const translated = (offset: Point) => ({
    x: transform.x + offset.x,
    y: transform.y + offset.y,
  });
  const candidates: DestinationCandidate[] = [];
  if (target.kind === 'into') {
    candidates.push(target);
    candidates.push({ kind: 'after', anchorId: target.containerId });
  } else if (target.kind === 'after') {
    candidates.push({ kind: 'after', anchorId: afterId ?? target.anchorId });
  }
  candidates.push({ kind: 'original', parentId: sourceParentId });

  const originalPosition = (parentId: string | null) =>
    target.kind === 'original' && target.offset
      ? translated(target.offset)
      : onScreenPosition(graph, transform, parentId, viewport);
  for (const candidate of candidates) {
    if (candidate.kind === 'into') {
      const container = graph.getNode(candidate.containerId);
      if (!container || !canAcceptChildInGraph(graph, container, root)) {
        continue;
      }
      return {
        kind: 'into',
        parentId: container.id,
        index: undefined,
        position:
          target.kind === 'into' && target.offset
            ? translated(target.offset)
            : positionInContainer(transform, container),
      };
    }
    if (candidate.kind === 'after') {
      const point = pointAfter(candidate.anchorId);
      if (!point || !accepts(graph, point.parentId, root)) continue;
      return {
        kind: 'after',
        parentId: point.parentId,
        index: point.index,
        position: { x: transform.x, y: transform.y },
      };
    }
    if (!accepts(graph, candidate.parentId, root)) continue;
    return {
      kind: 'original',
      parentId: candidate.parentId,
      index: undefined,
      position: originalPosition(candidate.parentId),
    };
  }
  return {
    kind: 'original',
    parentId: null,
    index: undefined,
    position: originalPosition(null),
  };
}

/** The page always accepts; any other parent must exist and pass the rules. */
function accepts(
  graph: SceneGraphLike,
  parentId: string | null,
  root: BaseNode,
): boolean {
  if (parentId === null) return true;
  const parent = graph.getNode(parentId);
  return parent !== undefined && canAcceptChildInGraph(graph, parent, root);
}

/** The root box's four corners mapped by `toSpace ∘ local`. */
function boxBoundsIn(toSpace: Affine2D, transform: TransformComponent): Bounds {
  const local = concatAffine(toSpace, transformAffine(transform));
  const { width, height } = transform;
  return boundsFromPoints(
    [
      { x: 0, y: 0 },
      { x: width, y: 0 },
      { x: width, y: height },
      { x: 0, y: height },
    ].map((corner) => mapAffinePoint(local, corner)),
  );
}

/** The position that puts the box's centre on `center` (both in one space). */
function centredAt(transform: TransformComponent, center: Point): Point {
  return {
    x: center.x - transform.width / 2,
    y: center.y - transform.height / 2,
  };
}

function fitsInside(box: Bounds, width: number, height: number): boolean {
  return (
    box.x >= 0 &&
    box.y >= 0 &&
    box.x + box.width <= width &&
    box.y + box.height <= height
  );
}

function positionInContainer(
  transform: TransformComponent,
  container: BaseNode,
): Point {
  const { width, height } = container.components.transform;
  const box = boxBoundsIn(IDENTITY_AFFINE, transform);
  return fitsInside(box, width, height)
    ? { x: transform.x, y: transform.y }
    : centredAt(transform, { x: width / 2, y: height / 2 });
}

function onScreenPosition(
  graph: SceneGraphLike,
  transform: TransformComponent,
  parentId: string | null,
  viewport: PasteViewport | undefined,
): Point {
  const original = { x: transform.x, y: transform.y };
  if (!viewport) return original;
  const parentWorld =
    parentId === null ? IDENTITY_AFFINE : nodeWorldAffine(graph, parentId);
  if (intersects(boxBoundsIn(parentWorld, transform), viewport.bounds)) {
    return original;
  }
  let toParent: Affine2D;
  try {
    toParent = invertAffine(parentWorld);
  } catch {
    return original;
  }
  return centredAt(transform, mapAffinePoint(toParent, viewport.center));
}

function intersects(a: Bounds, b: Bounds): boolean {
  return (
    a.x <= b.x + b.width &&
    b.x <= a.x + a.width &&
    a.y <= b.y + b.height &&
    b.y <= a.y + a.height
  );
}
