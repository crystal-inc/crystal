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
 * Every Component Set's outline, keyed by set id (in no promised order). A set with
 * fewer than two variants, or without measurable geometry, maps to `null`, so
 * the key set is exactly the page's Component Sets.
 */
export type ComponentSetOutlines = ReadonlyMap<string, FlatChromeRect | null>;

/** Persistent rectangular chrome for Component Sets containing 2+ variants. */
export function collectComponentSetOutlinesChrome(
  inputs: OutlineInputs,
): FlatChromeRect[] {
  return outlineRects(collectComponentSetOutlines(inputs));
}

/** The drawn outlines of `outlines`. */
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
 * descendant changed. A structural change (a node added, removed, moved or
 * retyped: one of `structuralIds`, or one the graph no longer holds) refreshes
 * every known set, since it may take a variant from one; a set it adds is
 * itself among the changed ids. The key set stays exact without a page walk.
 */
export function updateComponentSetOutlines(
  previous: ComponentSetOutlines,
  changedIds: ReadonlySet<string> | ReadonlyMap<string, unknown>,
  inputs: OutlineInputs,
  {
    previewOnly = false,
    structuralIds,
  }: {
    /**
     * A gesture preview moves nodes without adding, removing or retyping one,
     * so its ids need no structural check, and an id the graph does not hold
     * (a preview of a node removed since) places nothing.
     */
    previewOnly?: boolean;
    /** Changed ids whose change may be structural (no precise touches). */
    structuralIds?: ReadonlySet<string>;
  } = {},
): ComponentSetOutlines {
  const { graph } = inputs;
  const stale = new Set<string>();
  // Each ancestor is visited once however many changed nodes share it, so
  // this costs the changed ids plus their distinct ancestry, never a set's
  // whole subtree.
  const walked = new Set<string>();
  let structural = false;
  for (const id of changedIds.keys()) {
    const node = graph.getNode(id);
    if (!node) {
      if (!previewOnly) structural = true;
      continue;
    }
    if (!previewOnly) {
      if (hasComponent(node, 'componentSet') !== previous.has(id)) {
        structural = true;
        stale.add(id);
      } else if (structuralIds?.has(id)) structural = true;
    }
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
  // A set at or below the change: its world placement may have moved.
  for (const setId of previous.keys()) {
    if (stale.has(setId)) continue;
    if (structural) {
      stale.add(setId);
      continue;
    }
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
  for (const setId of stale) {
    const node = graph.getNode(setId);
    if (node && hasComponent(node, 'componentSet'))
      next.set(setId, componentSetOutline(setId, inputs, frame));
    else next.delete(setId);
  }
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
