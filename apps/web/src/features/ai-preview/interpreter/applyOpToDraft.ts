import * as engine from '@repo/engine/nodes';
import { deepCloneSubtree } from '@repo/engine/scene';
import type { LocalScene } from '@repo/engine/scene';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { BaseNode, NodeType, NodeComponents } from '@repo/engine/nodes';
import type { Operation } from '@repo/ai/bridge';
import type { DraftScene } from '../DraftScene';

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
 * Dispatches an AI-bridge Operation into LocalScene as ghost nodes and records
 * each ghost id in DraftScene for telemetry / accept-flow cleanup.
 *
 * v1 AI integration scope: autocomplete-style inserts that produce new ghost
 * nodes. Ops that mutate existing real nodes (variable overrides, auto-layout
 * toggles, detachInstance) are intentionally out of scope and produce a
 * console.warn — the v1 autocomplete flow never emits them.
 */
export function applyOpToDraft(
  op: Operation,
  draft: DraftScene,
  localScene: LocalScene,
  mainScene: SceneGraphLike,
): void {
  switch (op.kind) {
    // ── Group A: new ghost node insertions ─────────────────────────────────

    case 'insertNode': {
      const raw = op.input.node as { type: NodeType; components?: Partial<NodeComponents> };
      const init = (raw.components ?? {}) as Parameters<typeof engine.createNode>[1];
      const base: BaseNode = {
        ...engine.createNode(raw.type, init),
        parentId: op.input.parentId ?? null,
      };
      const ghost = patchOpacity(base, 0.5);
      localScene.addNode(ghost, op.input.parentId ?? null);
      draft.add(ghost.id);
      return;
    }

    case 'addVariant': {
      const set = mainScene.getNode(op.input.setId);
      if (!set?.components.componentSet) return;
      const defaultId = set.components.componentSet.defaultVariantId;
      const source = mainScene.getNode(defaultId);
      if (!source) return;
      const clones = deepCloneSubtree(mainScene, defaultId);
      if (clones.length === 0) return;
      // Reparent root clone into the component set
      clones[0] = { ...clones[0], parentId: op.input.setId };
      for (const c of clones) {
        const ghost = patchOpacity(c, 0.5);
        localScene.addNode(ghost, ghost.parentId ?? null);
        draft.add(ghost.id);
      }
      return;
    }

    case 'createInstance': {
      const base = engine.createNode('frame', {
        transform: { x: op.input.position.x, y: op.input.position.y },
        instance: {
          mainComponentId: op.input.componentSetId,
          activeVariantId: op.input.variantId ?? op.input.componentSetId,
        },
      });
      const ghost = patchOpacity(base, 0.5);
      localScene.addNode(ghost, null);
      draft.add(ghost.id);
      return;
    }

    case 'createComponent': {
      const setBase = engine.createNode('frame', {});
      const setNode: BaseNode = {
        ...setBase,
        name: 'Component',
        components: {
          ...setBase.components,
          componentSet: { defaultVariantId: op.input.nodeIds[0] ?? setBase.id },
        },
      };
      const ghostSet = patchOpacity(setNode, 0.5);
      localScene.addNode(ghostSet, null);
      draft.add(ghostSet.id);
      // Reparent source real nodes into the ghost set
      for (const id of op.input.nodeIds) {
        const real = mainScene.getNode(id);
        if (real) localScene.reparent(id, ghostSet.id);
      }
      return;
    }

    case 'wrapInContainer': {
      const type = op.input.type ?? 'frame';
      const targets = op.input.nodeIds
        .map((id) => mainScene.getNode(id))
        .filter((n): n is BaseNode => n !== undefined);
      const bbox = bboxOf(targets);
      const base = engine.createNode(type as NodeType, { transform: bbox });
      const ghost = patchOpacity(base, 0.5);
      localScene.addNode(ghost, null);
      draft.add(ghost.id);
      // Reparent source nodes into the ghost container
      for (const id of op.input.nodeIds) {
        const real = mainScene.getNode(id);
        if (real) localScene.reparent(id, ghost.id);
      }
      return;
    }

    // ── Group B: reparent ─────────────────────────────────────────────────

    case 'moveNode': {
      // moveNode to a ghost parent would use localScene.reparent; moving to a
      // real parent is a real mutation — out of scope for v1.
      console.warn('[ai-preview] applyOpToDraft: moveNode is out of scope for v1 autocomplete', op.input);
      return;
    }

    // ── Group C: real-node overrides — out of scope for v1 ────────────────

    case 'detachInstance':
    case 'applyAutoLayout':
    case 'removeAutoLayout':
    case 'toggleAutoLayout':
    case 'applyVariable':
    case 'clearVariableBinding':
      console.warn('[ai-preview] applyOpToDraft skipped out-of-scope op kind for v1', op.kind);
      return;

    // ── Group D: lock ops — intentionally no-op in v1 ────────────────────

    case 'setEscapeLock':
    case 'setEnterLock':
    case 'clearLocks':
      // No visual representation in v1; no-op is correct.
      return;

    default: {
      const _exhaustive: never = op;
      return _exhaustive;
    }
  }
}

function bboxOf(nodes: readonly BaseNode[]): Partial<engine.TransformComponent> {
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
