import {
  IDENTITY_AFFINE,
  boundsFromPoints,
  getRotatedCornersWorld,
  isFinitePoint,
  mapAffinePoint,
  type Point,
  type WorldTransformCache,
} from '@repo/engine/geometry';
import { hasComponent } from '@repo/engine/nodes';
import { hasMultipleVariants, type SceneGraphLike } from '@repo/engine/scene';
import type { LocalPresenceReader } from '../../core/PresenceProvider';
import {
  createEffectiveTransformFrame,
  getEffectiveWorldCorners,
  resolveEffectiveLocalTransform,
  resolveEffectiveWorldAffine,
} from '../../core/effectiveTransform';
import { projectAutoFitContainer } from '../../rendering/helpers/autoFit';
import type { FlatChromeRect } from './encodeChrome';

interface OutlineInputs {
  graph: SceneGraphLike;
  presence: LocalPresenceReader;
  worldTransformCache: WorldTransformCache;
  transformFrame?: ReturnType<typeof createEffectiveTransformFrame>;
}

/**
 * Every Component Set's outline, keyed by set id in page order. A set with
 * fewer than two variants, or without measurable geometry, maps to `null`, so
 * the key set is exactly the page's Component Sets.
 */
export type ComponentSetOutlines = ReadonlyMap<string, FlatChromeRect | null>;

/** Above this many previewed nodes, stale sets are found from the sets' side. */
const PREVIEW_SCAN_FROM_SETS = 256;

/** Persistent rectangular chrome for Component Sets containing 2+ variants. */
export function collectComponentSetOutlinesChrome(
  inputs: OutlineInputs,
): FlatChromeRect[] {
  return outlineRects(collectComponentSetOutlines(inputs));
}

/** The drawn outlines of `outlines`, in page order. */
export function outlineRects(outlines: ComponentSetOutlines): FlatChromeRect[] {
  const rects: FlatChromeRect[] = [];
  for (const rect of outlines.values()) if (rect !== null) rects.push(rect);
  return rects;
}

/** Every Component Set's outline: one `getAllNodes()` walk. */
export function collectComponentSetOutlines(
  inputs: OutlineInputs,
): ComponentSetOutlines {
  const outlines = new Map<string, FlatChromeRect | null>();
  const localPresence = inputs.presence.getLocalPresence();
  const frame =
    inputs.transformFrame ?? createEffectiveTransformFrame(localPresence);
  for (const node of inputs.graph.getAllNodes().values()) {
    if (!hasComponent(node, 'componentSet')) continue;
    outlines.set(node.id, componentSetOutline(node.id, inputs, frame));
  }
  return outlines;
}

/**
 * `previous` with the outlines a change to `changedIds` can move recomputed.
 * A set's outline follows its own box, its variants' boxes and every
 * ancestor's transform, so a set is refreshed when it, an ancestor or a
 * descendant changed. `null` when the change can add or remove a Component
 * Set (the caller then walks the page): the key set must stay exact.
 */
export function updateComponentSetOutlines(
  previous: ComponentSetOutlines,
  changedIds: ReadonlySet<string> | ReadonlyMap<string, unknown>,
  inputs: OutlineInputs,
  /**
   * A gesture preview moves nodes without adding, removing or retyping one, so
   * its ids need no structural check and — when there are many of them — the
   * sets above a change are found from the sets' side instead.
   */
  { previewOnly = false }: { previewOnly?: boolean } = {},
): ComponentSetOutlines | null {
  const { graph } = inputs;
  const stale = new Set<string>();
  if (previewOnly && changedIds.size > PREVIEW_SCAN_FROM_SETS) {
    // A set above the change: one of its descendants is carried. Walking up
    // from every carried node costs the size of the gesture on every frame;
    // a page has few sets, and each is asked about its own subtree.
    for (const setId of previous.keys()) {
      if (
        graph.getDescendants(setId).some((node) => changedIds.has(node.id))
      )
        stale.add(setId);
    }
  } else {
    const walked = new Set<string>();
    for (const id of changedIds.keys()) {
      const node = graph.getNode(id);
      if (!node) {
        if (previewOnly) continue;
        return null;
      }
      if (
        !previewOnly &&
        hasComponent(node, 'componentSet') !== previous.has(id)
      )
        return null;
      // A set above the change: its variants (and so its fit) may have moved.
      for (
        let parentId = node.parentId;
        parentId !== null && !walked.has(parentId);
        parentId = graph.getNode(parentId)?.parentId ?? null
      ) {
        walked.add(parentId);
        if (previous.has(parentId)) stale.add(parentId);
      }
    }
  }
  // A set at or below the change: its world placement may have moved.
  for (const setId of previous.keys()) {
    if (stale.has(setId)) continue;
    const seen = new Set<string>();
    for (
      let id: string | null = setId;
      id !== null && !seen.has(id);
      id = graph.getNode(id)?.parentId ?? null
    ) {
      seen.add(id);
      if (changedIds.has(id)) {
        stale.add(setId);
        break;
      }
    }
  }
  if (stale.size === 0) return previous;
  const localPresence = inputs.presence.getLocalPresence();
  const frame =
    inputs.transformFrame ?? createEffectiveTransformFrame(localPresence);
  const next = new Map(previous);
  for (const setId of stale)
    next.set(setId, componentSetOutline(setId, inputs, frame));
  return next;
}

function componentSetOutline(
  setId: string,
  { graph, presence, worldTransformCache }: OutlineInputs,
  transformFrame: ReturnType<typeof createEffectiveTransformFrame>,
): FlatChromeRect | null {
  const localPresence = presence.getLocalPresence();
  {
    const node = graph.getNode(setId);
    if (!node) return null;
    const children = graph.getChildren(node.id);
    if (!hasMultipleVariants(node.id, () => children)) return null;
    const childTransformIsLive = children.some(
      ({ id }) => localPresence?.overrides.get(id)?.transform !== undefined,
    );
    let corners: readonly Point[] | null;
    if (childTransformIsLive) {
      const local = resolveEffectiveLocalTransform(
        graph,
        worldTransformCache,
        node.id,
        transformFrame,
      );
      const effectiveChildren = [];
      let hasInvalidChild = false;
      for (const child of children) {
        const transform = resolveEffectiveLocalTransform(
          graph,
          worldTransformCache,
          child.id,
          transformFrame,
        );
        if (!transform) {
          hasInvalidChild = true;
          break;
        }
        effectiveChildren.push({
          ...child,
          components: { ...child.components, transform },
        });
      }
      const projection =
        local && !hasInvalidChild
          ? projectAutoFitContainer(
              {
                ...node,
                components: { ...node.components, transform: local },
              },
              effectiveChildren,
            )
          : null;
      if (projection) {
        const parentWorld = node.parentId
          ? resolveEffectiveWorldAffine(
              graph,
              worldTransformCache,
              node.parentId,
              transformFrame,
            )
          : IDENTITY_AFFINE;
        const transform = projection.transform;
        const projected = getRotatedCornersWorld(
          transform.x,
          transform.y,
          transform.width,
          transform.height,
          transform.rotation,
          transform.skew ?? 0,
        ).map((corner) => mapAffinePoint(parentWorld, corner));
        corners = projected.every(isFinitePoint) ? projected : null;
      } else {
        corners = null;
      }
    } else {
      corners = getEffectiveWorldCorners(
        graph,
        worldTransformCache,
        presence,
        node.id,
        transformFrame,
      );
    }
    if (!corners) return null;
    const bounds = boundsFromPoints(corners);
    return {
      x: bounds.x,
      y: bounds.y,
      w: bounds.width,
      h: bounds.height,
    };
  }
}
