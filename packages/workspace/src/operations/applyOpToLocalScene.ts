import { createNode, hasComponent, type BaseNode, type NodeType, type NodeComponents } from '@repo/engine/nodes';
import { deepCloneSubtree, findFrameAtPoint, indexBetween, type LocalScene, type SceneGraphLike } from '@repo/engine/scene';
import { getParentWorldOffset } from '@repo/engine/geometry';
import type { TransformComponent } from '@repo/engine/nodes';
import type { Operation } from './types';

/**
 * Reduces the appearance opacity of a ghost node so it reads as a preview.
 * Multiplies by 0.5 — if the node already has 80% opacity the ghost shows at 40%.
 */
function patchOpacity(node: BaseNode, alpha: number): BaseNode {
  const a = node.components.appearance;
  return {
    ...node,
    components: {
      ...node.components,
      appearance: { ...a, opacity: (a.opacity ?? 1) * alpha },
    },
  };
}

/**
 * Dispatches an `Operation` into `LocalScene` as ghost nodes — a preview
 * overlay sitting on top of the real scene without mutating it.
 *
 * Current scope: autocomplete-style inserts that produce new ghost nodes. Ops
 * that mutate existing real nodes (variable overrides, auto-layout toggles,
 * detachInstance) are out of scope here and produce a console.warn.
 */
export function applyOpToLocalScene(
  op: Operation,
  localScene: LocalScene,
  mainScene: SceneGraphLike,
): void {
  switch (op.kind) {
    // ── Group A: new ghost node insertions ─────────────────────────────────

    case 'insertNode': {
      const raw = op.input.node as {
        type: NodeType;
        name?: string;
        components?: Partial<NodeComponents>;
      };
      const init = (raw.components ?? {}) as Parameters<typeof createNode>[1];
      const parentId = op.input.parentId ?? null;
      const created = createNode(raw.type, init);
      const base: BaseNode = {
        ...created,
        parentId,
        // Thread `name` so the ghost label matches what the real insertNode
        // would produce — otherwise the preview shows the factory default.
        ...(raw.name !== undefined ? { name: raw.name } : {}),
      };
      const ghost = patchOpacity(base, 0.5);
      // Translate the caller's numeric `index` into a fractional index by
      // slotting between the real children's keys at that position. The
      // merged view also includes ghosts / reparented entries, but the
      // real-children slice is the only stable reference the producer can
      // reason about — matches what the committed `insertNode` would do.
      const fracIndex = resolveInsertIndex(mainScene, parentId, op.input.index);
      localScene.addNode(ghost, parentId, fracIndex);
      return;
    }

    case 'addVariant': {
      const set = mainScene.getNode(op.input.setId);
      if (!set?.components.componentSet) return;
      const defaultId = set.components.componentSet.defaultVariantId;
      if (!mainScene.getNode(defaultId)) return;
      const clones = deepCloneSubtree(mainScene, defaultId);
      const root = clones[0];
      if (!root) return;
      // Reparent root clone into the component set
      clones[0] = { ...root, parentId: op.input.setId };
      for (const c of clones) {
        const ghost = patchOpacity(c, 0.5);
        localScene.addNode(ghost, ghost.parentId ?? null);
      }
      return;
    }

    case 'createInstance': {
      // Resolve activeVariantId the same way real createInstance does —
      // fall back to the set's defaultVariantId when the caller omits one.
      // Using the set id (a non-variant node) would break instance rendering
      // and child resolution downstream.
      const setNode = mainScene.getNode(op.input.componentSetId);
      const setComponent = setNode?.components.componentSet;
      if (!setComponent) {
        console.warn(
          '[applyOpToLocalScene] createInstance: componentSet not found',
          op.input.componentSetId,
        );
        return;
      }
      const activeVariantId = op.input.variantId ?? setComponent.defaultVariantId;
      // Real createInstance treats `position` as a WORLD point: it routes
      // through insertAtWorldPoint, which finds the frame at the world point,
      // skips component-system parents, and subtracts the parent's world
      // offset before writing the local transform. Mirror the same flow here
      // so the preview lands at the same on-screen spot as the committed op.
      const { parentId, localX, localY } = resolveWorldDrop(
        mainScene,
        op.input.position.x,
        op.input.position.y,
        (parent) => !hasComponent(parent, 'componentSet') && !hasComponent(parent, 'component'),
      );
      const base = createNode('frame', {
        transform: { x: localX, y: localY },
        instance: {
          mainComponentId: op.input.componentSetId,
          activeVariantId,
        },
      });
      const ghost = patchOpacity(base, 0.5);
      localScene.addNode(ghost, parentId);
      return;
    }

    case 'createComponent': {
      // Need at least one source to act as the default variant — the set id
      // itself is NOT a valid fallback (it's not a variant, would break
      // instance rendering / child resolution). Mirror real createComponent
      // which rejects empty selections with a `no-selection` error.
      const defaultVariantId = op.input.nodeIds[0];
      if (defaultVariantId === undefined) {
        console.warn('[applyOpToLocalScene] createComponent: empty nodeIds');
        return;
      }
      const setBase = createNode('frame', {});
      const setNode: BaseNode = {
        ...setBase,
        name: 'Component',
        components: {
          ...setBase.components,
          componentSet: { defaultVariantId },
        },
      };
      const ghostSet = patchOpacity(setNode, 0.5);
      localScene.addNode(ghostSet, null);
      // Reparent source real nodes into the ghost set. `localScene.reparent`
      // already no-ops on unknown real ids, so no upfront mainScene lookup.
      for (const id of op.input.nodeIds) {
        localScene.reparent(id, ghostSet.id);
      }
      return;
    }

    case 'wrapInContainer': {
      const type = op.input.type ?? 'frame';
      const targets = op.input.nodeIds
        .map((id) => mainScene.getNode(id))
        .filter((n): n is BaseNode => n !== undefined);
      const bbox = bboxOf(targets);
      const base = createNode(type as NodeType, { transform: bbox });
      const ghost = patchOpacity(base, 0.5);
      localScene.addNode(ghost, null);
      // Reparent source nodes into the ghost container — `reparent`
      // short-circuits unknown ids, so the per-iteration lookup is redundant.
      for (const id of op.input.nodeIds) {
        localScene.reparent(id, ghost.id);
      }
      return;
    }

    // ── Group B: reparent ─────────────────────────────────────────────────

    case 'moveNode': {
      // moveNode to a ghost parent would use localScene.reparent; moving to a
      // real parent is a real mutation — out of scope for the preview overlay.
      console.warn('[applyOpToLocalScene] moveNode is out of scope', op.input);
      return;
    }

    // ── Group C: real-node overrides — out of scope here ──────────────────

    case 'detachInstance':
    case 'applyAutoLayout':
    case 'removeAutoLayout':
    case 'toggleAutoLayout':
    case 'applyVariable':
    case 'clearVariableBinding':
      console.warn('[applyOpToLocalScene] skipped out-of-scope op kind', op.kind);
      return;

    // ── Group D: lock ops — no visual representation, intentional no-op ──

    case 'setEscapeLock':
    case 'setEnterLock':
    case 'clearLocks':
      return;

    // ── Group E: web-orchestration kinds — preview not implemented in v1 ───
    // These ops are part of the surface contract but their preview semantics
    // (resolving a world point to a parent / preset to a frame / unwrap /
    // type-flip on real nodes) sit outside the autocomplete-ghost-insertion
    // scope this interpreter covers. Warn and drop so untyped LLM output
    // never silently mutates the ghost overlay.
    case 'insertNodeAtPoint':
    case 'createPresetFrame':
    case 'unwrapContainer':
    case 'convertNodeType':
      console.warn('[applyOpToLocalScene] preview not implemented for', op.kind);
      return;

    default: {
      const _exhaustive: never = op;
      return _exhaustive;
    }
  }
}

/**
 * World-point → (frame parent + local coords). Mirrors `insertAtWorldPoint`
 * semantics without actually inserting: picks the frame containing the
 * world point (subject to the parent predicate, e.g. skip ComponentSets),
 * then converts the world point into that frame's local space. Falls back
 * to root when no frame qualifies.
 */
function resolveWorldDrop(
  mainScene: SceneGraphLike,
  worldX: number,
  worldY: number,
  parentPredicate: (parent: BaseNode) => boolean,
): { parentId: string | null; localX: number; localY: number } {
  const rawFrameId = findFrameAtPoint(mainScene, worldX, worldY);
  const rawFrame = rawFrameId ? mainScene.getNode(rawFrameId) : null;
  const accept = rawFrame ? parentPredicate(rawFrame) : false;
  const parentId = accept ? rawFrameId : null;
  const offset = getParentWorldOffset(mainScene, parentId);
  return { parentId, localX: worldX - offset.x, localY: worldY - offset.y };
}

/**
 * Translate a numeric insertion index into a fractional key by slotting
 * between the real children's keys at that position. Returns `undefined`
 * when the caller didn't specify an index — LocalScene then leaves the
 * ghost without an index, which the merged-view sort places at the end.
 */
function resolveInsertIndex(
  mainScene: SceneGraphLike,
  parentId: string | null,
  numericIndex: number | undefined,
): string | undefined {
  if (numericIndex === undefined) return undefined;
  const entries = mainScene.getChildEntries(parentId);
  if (entries.length === 0) return indexBetween(null, null);
  const clamped = Math.max(0, Math.min(numericIndex, entries.length));
  const prev = clamped > 0 ? (entries[clamped - 1]?.index ?? null) : null;
  const next = clamped < entries.length ? (entries[clamped]?.index ?? null) : null;
  return indexBetween(prev, next);
}

function bboxOf(nodes: readonly BaseNode[]): Partial<TransformComponent> {
  if (nodes.length === 0) return { x: 0, y: 0, width: 100, height: 100 };
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const n of nodes) {
    const t = n.components.transform;
    if (t.x < minX) minX = t.x;
    if (t.y < minY) minY = t.y;
    if (t.x + t.width > maxX) maxX = t.x + t.width;
    if (t.y + t.height > maxY) maxY = t.y + t.height;
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}
