import * as Y from 'yjs';
import { createNode, getAutoLayoutConfig, hasComponent, setPlainTextOnYFragment, type BaseNode, type NodeType, type NodeComponents } from '@repo/engine/nodes';
import { deepCloneSubtree, indexBetween, indicesBetween, resolveDropPoint, type LocalScene, type LocalSceneComponentPatch, type SceneGraphLike } from '@repo/engine/scene';
import { DEFAULT_LAYOUT_CONFIG, hasAutoLayout, type LayoutConfig } from '@repo/engine/layout';
import type { TransformComponent } from '@repo/engine/nodes';
import type { Operation } from './types';

/**
 * Effective node lookup — checks ghosts first, then the real scene. Lets
 * an op that references a previously-staged ghost (e.g. addVariant on a
 * ghost componentSet from an earlier batch) resolve correctly. Falls back
 * to mainScene for committed nodes.
 */
function getEffectiveNode(
  localScene: LocalScene,
  mainScene: SceneGraphLike,
  id: string,
): BaseNode | undefined {
  return localScene.getNode(id) ?? mainScene.getNode(id);
}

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
      // Resolve through ghost-or-real so addVariant can target a ghost
      // componentSet staged earlier in the same preview batch.
      const set = getEffectiveNode(localScene, mainScene, op.input.setId);
      if (!set?.components.componentSet) return;
      const defaultId = set.components.componentSet.defaultVariantId;
      if (!getEffectiveNode(localScene, mainScene, defaultId)) return;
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
      // and child resolution downstream. Effective lookup so a ghost
      // componentSet staged earlier resolves too.
      const setNode = getEffectiveNode(localScene, mainScene, op.input.componentSetId);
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
      // offset before writing the local transform. Share the same engine
      // helper so the preview lands at the same on-screen spot as the
      // committed op.
      const { parentId, localX, localY } = resolveDropPoint(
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
      // Effective lookup so a wrap that includes ghosts staged earlier
      // contributes to the bbox calculation.
      const targets = op.input.nodeIds
        .map((id) => getEffectiveNode(localScene, mainScene, id))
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
      // Reparent the node under the requested parent — ghost, committed real
      // node, or the document root (null). `reparent` records a claim in the
      // overlay; the real SceneGraph is never mutated. A numeric `index` is
      // resolved to a fractional key against the destination's real children.
      const fracIndex = resolveInsertIndex(mainScene, op.input.newParentId, op.input.index);
      localScene.reparent(op.input.nodeId, op.input.newParentId, fracIndex);
      return;
    }

    // ── Group C: real-node overrides — out of scope here ──────────────────
    // duplicateNodes + wrapVariantInComponentSet are pure node-inserts whose
    // ghost previews land in Task 9; warn-grouped here for now so they compile.

    // ── Group C: real-node overrides (component patch) ────────────────────

    case 'updateComponent': {
      // Patch a single component. `localScene.override` no-ops on unknown ids
      // and never mutates the real scene — the merged view reads the patch.
      localScene.override(op.input.nodeId, {
        [op.input.key]: op.input.patch,
      } as LocalSceneComponentPatch);
      return;
    }

    case 'insertCollectionItem':
    case 'updateCollectionItem':
    case 'removeCollectionItem': {
      // Collection components (fills/strokes/effects) are array-backed and the
      // override merge replaces the slot wholesale, so compute the resulting
      // array from the effective node's current items + the edit, then override
      // with the full array. `getEffectiveNode` resolves ghosts-then-real so a
      // ghost staged earlier in the same batch is edited in place.
      const node = getEffectiveNode(localScene, mainScene, op.input.nodeId);
      if (!node) return;
      const collection = op.input.collection;
      const component = node.components[collection];
      const current = (component?.[collection] ?? []) as Record<string, unknown>[];
      const next = [...current];
      if (op.kind === 'insertCollectionItem') {
        const at = op.input.index ?? next.length;
        next.splice(Math.max(0, Math.min(at, next.length)), 0, op.input.item);
      } else if (op.kind === 'updateCollectionItem') {
        const existing = next[op.input.index];
        if (!existing) return;
        next[op.input.index] = { ...existing, ...op.input.patch };
      } else {
        if (op.input.index < 0 || op.input.index >= next.length) return;
        next.splice(op.input.index, 1);
      }
      localScene.override(op.input.nodeId, {
        [collection]: { [collection]: next },
      } as LocalSceneComponentPatch);
      return;
    }

    case 'removeNode': {
      // Hide each real id. `hide` is REAL-only by design and idempotent;
      // hidden parents make their whole subtree dark to the renderer.
      for (const id of op.input.nodeIds) {
        localScene.hide(id);
      }
      return;
    }

    case 'reorderChildren': {
      // Assign monotonically increasing fractional keys to the requested
      // order and reorder each id in the overlay. `reorder` is no-op on
      // unknown ids and never touches the real scene's sys:index.
      const ids = op.input.orderedChildIds;
      if (ids.length === 0) return;
      const keys = indicesBetween(null, null, ids.length);
      ids.forEach((id, i) => localScene.reorder(id, keys[i]!));
      return;
    }

    // ── Auto-layout ghosts — override the frame's `children.layout` slot ───
    // Minimal scope: only host frames are ghosted. The real applyAutoLayout
    // also wraps primitives in a NEW frame; replicating that wrap-and-reparent
    // here is out of scope for the layout-config preview (the wrapInContainer
    // ghost path covers explicit wrapping). Non-host targets are skipped.

    case 'applyAutoLayout': {
      for (const id of op.input.nodeIds) {
        const node = getEffectiveNode(localScene, mainScene, id);
        if (!node || !getAutoLayoutConfig(node).hosts) continue;
        overrideLayout(localScene, id, { ...DEFAULT_LAYOUT_CONFIG, ...op.input.config });
      }
      return;
    }

    case 'removeAutoLayout': {
      for (const id of op.input.nodeIds) {
        const node = getEffectiveNode(localScene, mainScene, id);
        if (!node || !hasAutoLayout(node)) continue;
        overrideLayout(localScene, id, null);
      }
      return;
    }

    case 'toggleAutoLayout': {
      for (const id of op.input.nodeIds) {
        const node = getEffectiveNode(localScene, mainScene, id);
        if (!node || !getAutoLayoutConfig(node).hosts) continue;
        if (hasAutoLayout(node)) {
          overrideLayout(localScene, id, null);
        } else {
          overrideLayout(localScene, id, { ...DEFAULT_LAYOUT_CONFIG, ...op.input.config });
        }
      }
      return;
    }

    // ── Variable binding — intentional no-op ──────────────────────────────
    // applyVariable / clearVariableBinding need the VariableStore to resolve
    // the literal that lands on the bound component (fill color, width, …) —
    // and the interpreter only receives `localScene` + `mainScene`, never the
    // store. The binding METADATA (variableBindings component) is invisible to
    // the renderer on its own, so overriding it would produce no visible
    // preview change. Deliberately drawn as nothing here rather than warned.
    case 'applyVariable':
    case 'clearVariableBinding':
      return;

    case 'setTextContent': {
      // Build a FRESH Y.XmlFragment from the plain text and override the
      // node's `text` component with it. The real node's `text.doc` fragment
      // is never touched — `setPlainTextOnYFragment` writes into our throwaway
      // doc, and the override merge swaps the slot's `doc` reference only.
      const node = getEffectiveNode(localScene, mainScene, op.input.nodeId);
      if (!node?.components.text) return;
      const tempDoc = new Y.Doc();
      const fragment = tempDoc.get('text-doc', Y.XmlFragment);
      setPlainTextOnYFragment(fragment, op.input.text);
      localScene.override(op.input.nodeId, { text: { doc: fragment } });
      return;
    }

    // ── convertNodeType — intentional no-op ───────────────────────────────
    // The conversion only flips `BaseNode.type` (all components are preserved).
    // `type` is NOT a component, and `LocalSceneComponentPatch` is keyed on
    // `keyof NodeComponents`, so the overlay patch type cannot carry it. The
    // visual result of a frame↔section flip is identical statically (only
    // clipping / descendant-scaling behaviour differs, which the preview's
    // static render doesn't exercise), so there is nothing to ghost. Drawn as
    // nothing rather than warned. Extending LocalScene with a `type` override
    // slot would be the path to a real ghost — out of scope (YAGNI).
    case 'convertNodeType':
      return;

    // ── TEMP: remaining op lands in 9h ────────────────────────────────────
    case 'detachInstance':
    case 'moveSelection':
    case 'renameSelection':
    case 'alignSelection':
    case 'distributeSelection':
    case 'applyTextMark':
    case 'applyParagraphAttr':
    case 'applyListKind':
    case 'duplicateNodes':
    case 'wrapVariantInComponentSet':
      console.warn('[applyOpToLocalScene] skipped out-of-scope op kind', op.kind);
      return;

    // ── Group D: lock ops — no visual representation, intentional no-op ──

    case 'setEscapeLock':
    case 'setEnterLock':
    case 'clearLocks':
      return;

    // ── Group F: variable authoring — VariableStore mutations, no node visual ──
    // These never change a node's appearance, so the preview overlay has nothing
    // to draw. Intentional no-op (not a warn).
    case 'createVariableSet':
    case 'setVariable':
    case 'removeVariable':
    case 'renameVariable':
    case 'createVariableCollection':
    case 'addVariableMode':
    case 'setActiveVariableMode':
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
      console.warn('[applyOpToLocalScene] preview not implemented for', op.kind);
      return;

    default: {
      const _exhaustive: never = op;
      return _exhaustive;
    }
  }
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

/**
 * Override a node's `children.layout` slot. `layout: null` removes auto-layout
 * in the merged view; a `LayoutConfig` adds it. The `children` component merge
 * preserves the existing `clipContent` flag (override is a shallow per-slot
 * merge), so only the layout sub-field changes.
 */
function overrideLayout(
  localScene: LocalScene,
  nodeId: string,
  layout: LayoutConfig | null,
): void {
  localScene.override(nodeId, { children: { layout } });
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
