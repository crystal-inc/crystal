import {
  concatAffine,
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
 *  - `into`: one container is selected — paste inside it, as its last child;
 *  - `after`: anything else is selected — paste beside it, directly after
 *    `anchorId` (in an auto layout parent, next in the flow);
 *  - `original`: nothing usable is selected — paste where the source sat.
 */
export type PasteTarget =
  | { readonly kind: 'into'; readonly containerId: string }
  | { readonly kind: 'after'; readonly anchorId: string }
  | { readonly kind: 'original' };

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
 * `after` follows `afterId` — the anchor for the first item, the previously
 * pasted root for the next — so a multi-item paste keeps its order after the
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
  pointAfter: (
    anchorId: string,
  ) => ReturnType<typeof insertionPointAfter> = (anchorId) =>
    insertionPointAfter(graph, anchorId),
): PasteDestination {
  const candidates: DestinationCandidate[] = [];
  if (target.kind === 'into') {
    candidates.push(target);
    candidates.push({ kind: 'after', anchorId: target.containerId });
  } else if (target.kind === 'after') {
    candidates.push({ kind: 'after', anchorId: afterId ?? target.anchorId });
  }
  candidates.push({ kind: 'original', parentId: sourceParentId });

  const transform = root.components.transform;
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
        position: positionInContainer(transform, container),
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
      position: onScreenPosition(
        graph,
        transform,
        candidate.parentId,
        viewport,
      ),
    };
  }
  return {
    kind: 'original',
    parentId: null,
    index: undefined,
    position: onScreenPosition(graph, transform, null, viewport),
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

function positionInContainer(
  transform: TransformComponent,
  container: BaseNode,
): Point {
  const { width, height } = container.components.transform;
  const box = boxBoundsIn(IDENTITY_AFFINE, transform);
  const fits =
    box.x >= 0 &&
    box.y >= 0 &&
    box.x + box.width <= width &&
    box.y + box.height <= height;
  return fits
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
