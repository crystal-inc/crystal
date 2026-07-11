import { getParentWorldOffset } from '@repo/engine/geometry';
import type { SceneGraphLike, CollectionKey, CollectionItem } from '@repo/engine/scene';
import type { BaseNode, NodeComponents, TransformComponent } from '@repo/engine/nodes';
import {
  CANVAS_BACKGROUND_GESTURE_SLOT,
  type NodeComponentOverride,
} from '../core/PresenceProvider';
import type { CanvasBackgroundState, CanvasStateProvider } from '../types';

const COLLECTION_KEYS: readonly CollectionKey[] = ['fills', 'strokes', 'effects'];
const COLLECTION_KEY_SET = new Set<keyof NodeComponents>(COLLECTION_KEYS);

/**
 * Apply the final gesture overlay to the committed SceneGraph — the single
 * write path a gesture's `commit` calls on pointerup. `overrides` is the same
 * `NodeComponentOverride` map presence carried during the drag (see
 * {@link NodeComponentOverride}): each present component is the ENTIRE component
 * value, layered wholesale over the committed node.
 *
 * NODE targets only — the sibling {@link writeDocStateOverrides} handles the
 * doc-level (docState) keyed slots (canvas background). Variable-value slots
 * remain deferred.
 *
 * Per (id, override), for each component key present:
 * - `transform` → its `x`/`y` are WORLD-space, so they are converted to the
 *   graph's LOCAL frame (world − parent world offset) before writing; the rest
 *   (`width`/`height`/`rotation`/…) is written verbatim.
 * - `fills` / `strokes` / `effects` → written per-item via `updateCollectionItem`
 *   when the length matches, else the collection is cleared and reinserted (ported
 *   from apps/web's `scrubSnapshot.restoreCollection`).
 * - any other scalar component → `updateComponent(id, key, value)`.
 */
export function writeOverridesToGraph(
  graph: SceneGraphLike,
  overrides: ReadonlyMap<string, NodeComponentOverride>,
): void {
  for (const [id, override] of overrides) {
    const node = graph.getNode(id);
    if (!node) continue;
    for (const key of Object.keys(override) as (keyof NodeComponents)[]) {
      const value = override[key];
      if (value === undefined) continue;
      if (key === 'transform') {
        writeTransform(graph, node, value as TransformComponent);
      } else if (COLLECTION_KEY_SET.has(key)) {
        writeCollection(graph, id, key as CollectionKey, value);
      } else {
        graph.updateComponent(id, key, value as Partial<NonNullable<NodeComponents[typeof key]>>);
      }
    }
  }
}

/**
 * Commit the doc-level (docState) keyed overlay slots a gesture accumulated to
 * the committed document — the write-back half of a `docState` preview, the
 * sibling of {@link writeOverridesToGraph} for NON-node targets. Called from
 * `LiveGesture.commit` INSIDE the single `state.commit(label, …)` atomic, so a
 * docState drag (e.g. a canvas-background color scrub) lands as ONE undo entry.
 *
 * `keyed` is the gesture's keyed-slot map (slot → last previewed value), slots
 * carrying the `gesture/` prefix. Only the canvas-background slot is written
 * today; variable-value slots (`gesture/variable/<path>`) are a DEFERRED phase
 * (7.2) — they stay a keyed preview only and are ignored here.
 */
export function writeDocStateOverrides(
  state: Pick<CanvasStateProvider, 'setCanvasBackground'>,
  keyed: ReadonlyMap<string, unknown>,
): void {
  const bg = keyed.get(CANVAS_BACKGROUND_GESTURE_SLOT);
  if (isCanvasBackgroundState(bg)) {
    state.setCanvasBackground(bg);
  }
  // TODO(phase-7.2): variable-value slots (`gesture/variable/<path>`) write
  // back here — deferred. Today they remain a keyed preview only.
}

/** Structural guard for a canvas-background docState value (crosses the keyed
 *  slot as `unknown`). Requires both fields so a malformed push is skipped
 *  rather than committing a partial background. */
function isCanvasBackgroundState(v: unknown): v is CanvasBackgroundState {
  if (v === null || typeof v !== 'object') return false;
  const bg = v as Partial<CanvasBackgroundState>;
  return typeof bg.color === 'string' && (bg.pattern === 'dots' || bg.pattern === 'plain');
}

/**
 * Write a WORLD-space transform override into the graph's LOCAL frame.
 *
 * The render merge (`NodeSyncRenderer.applyOverride` /
 * `effectiveTransform.getEffectiveWorldTransform`) treats the override x/y as
 * world and, for the body, subtracts `effectiveBodyParentOffset` — i.e.
 * `getParentWorldOffset` of the parent the mirror draws the node under. This is
 * the INVERSE, writing the persistent local value the render was displaying: we
 * subtract the SAME `getParentWorldOffset` primitive, resolved against the node's
 * committed `parentId` (there is no LocalScene at commit-time write-back, and the
 * committed parent is authoritative — a reparent has already landed in the graph
 * by the time this runs, so `node.parentId` is the destination frame). The offset
 * MATH lives in one place, so the merge and the write-back can't drift.
 * `width` / `height` / `rotation` are local, written verbatim.
 */
function writeTransform(graph: SceneGraphLike, node: BaseNode, transform: TransformComponent): void {
  const off = getParentWorldOffset(graph, node.parentId);
  graph.updateComponent(node.id, 'transform', {
    ...transform,
    x: transform.x - off.x,
    y: transform.y - off.y,
  });
}

/** Read the same-named `Item[]` slot from a `{ <key>: Item[] }` collection
 *  component through a record view, so the union key doesn't trip TS index
 *  narrowing (mirrors `scrubSnapshot`'s collection handling). */
function collectionItemsOf(component: unknown, key: CollectionKey): CollectionItem<CollectionKey>[] {
  const arr = (component as Record<string, unknown> | undefined)?.[key];
  return Array.isArray(arr) ? (arr as CollectionItem<CollectionKey>[]) : [];
}

/**
 * Write an array-backed component (fills / strokes / effects). Same shape as
 * apps/web's `scrubSnapshot.restoreCollection`: patch per index when the lengths
 * match, else clear + reinsert from the override rather than risk a misaligned
 * per-index patch.
 */
function writeCollection(
  graph: SceneGraphLike,
  id: string,
  key: CollectionKey,
  value: unknown,
): void {
  const newItems = collectionItemsOf(value, key);
  const curItems = collectionItemsOf(graph.getNode(id)?.components[key], key);
  if (newItems.length !== curItems.length) {
    for (let i = curItems.length - 1; i >= 0; i--) graph.removeCollectionItem(id, key, i);
    newItems.forEach((item, i) => graph.insertCollectionItem(id, key, item, i));
    return;
  }
  newItems.forEach((item, i) => graph.updateCollectionItem(id, key, i, item));
}
