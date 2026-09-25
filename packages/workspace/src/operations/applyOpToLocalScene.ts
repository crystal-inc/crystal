import * as Y from 'yjs';
import {
  applyListKindToYFragment,
  applyMarkToYFragment,
  applyParagraphAttrToYFragment,
  cloneNode,
  createInstanceNode,
  createNode,
  getAutoLayoutConfig,
  hasComponent,
  parseFinitePoint,
  parseNodeTransformGeometry,
  setPlainTextOnYFragment,
  type BaseNode,
  type NodeType,
} from '@repo/engine/nodes';
import {
  deepCloneSubtree,
  indexBetween,
  indicesBetween,
  isValidInstanceParent,
  resolveDropPoint,
  type LocalSceneComponentPatch,
  type OwnedLocalScene,
  type SceneGraphLike,
} from '@repo/engine/scene';
import {
  alignNodes,
  distributeNodes,
  planEditIntent,
  prepareDuplicateForest,
  type DuplicateForestPlacement,
} from '@repo/engine/operations';
import {
  DEFAULT_FLEX_LAYOUT,
  hasAutoLayout,
  type FlexLayout,
} from '@repo/engine/layout';
import type { TransformComponent } from '@repo/engine/nodes';
import type { Operation } from './types';
import type { ComponentRegistry } from '../indexes/ComponentRegistry';
import { resolveSetInstancePropertyIntent } from './resolveSetInstancePropertyIntent';

export interface LocalSceneOperationContext {
  readonly pageId: string;
  readonly components: ComponentRegistry;
}

/**
 * Effective node lookup — checks ghosts first, then the real scene. Lets
 * an op that references a previously-staged ghost (e.g. addVariant on a
 * ghost componentSet from an earlier batch) resolve correctly. Falls back
 * to mainScene for committed nodes.
 */
function getEffectiveNode(
  localScene: OwnedLocalScene,
  mainScene: SceneGraphLike,
  id: string,
): BaseNode | undefined {
  return localScene.getEffectiveNode(id) ?? mainScene.getNode(id);
}

/** Duplicate previews place every root at the forest's own destination. */
const NO_PLACEMENT: DuplicateForestPlacement = new Map();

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
 * Dispatches an `Operation` into `LocalScene` as a preview overlay sitting on
 * top of the real scene WITHOUT ever mutating it. Every op the agent can
 * buffer maps to one of LocalScene's five mechanics:
 *
 *  - **addNode** — new ghost nodes (insertNode, insertNodeAtPoint,
 *    createPresetFrame, addVariant, createInstance, createComponent,
 *    wrapInContainer, wrapVariantInComponentSet, duplicateNodes).
 *  - **override** — component patches on real nodes (updateComponent,
 *    collection-item insert/update/remove, auto-layout config, align/
 *    distribute transforms, setTextContent + text-mark/paragraph/list edits).
 *  - **reparent** — structural moves (moveNode, moveSelection, unwrapContainer
 *    child promotion; also createComponent / wrapInContainer / wrapVariant
 *    pulling sources into a ghost container).
 *  - **hide** — node removal (removeNode, unwrapContainer's container).
 *  - **reorder** — z-order changes (reorderChildren).
 *
 * Ops with no canvas-visible effect are DELIBERATE no-ops (not warns):
 * lock ops, token-authoring (TokenStore-only), applyToken /
 * clearTokenBinding (resolved value needs the TokenStore, unavailable
 * here; binding metadata is invisible), convertNodeType (type isn't a
 * component slot — flip is visually identical), renameSelection (name isn't a
 * component slot, surfaces only in labels/layers), and detachInstance
 * (rendered appearance is unchanged by detach).
 *
 * No op-kind falls through to a warn — the `default` arm is an exhaustiveness
 * check. The only `console.warn`s left are genuine error cases inside an
 * implemented op (missing componentSet, empty createComponent selection).
 */
export function applyOpToLocalScene(
  op: Operation,
  localScene: OwnedLocalScene,
  mainScene: SceneGraphLike,
  context?: LocalSceneOperationContext,
): void {
  switch (op.kind) {
    // ── Group A: new ghost node insertions ─────────────────────────────────

    case 'insertNode': {
      const geometry = parseNodeTransformGeometry(op.input, 'complete');
      if (!geometry.ok) return;
      const { node: raw, componentOverrides, transform } = geometry.value;
      const parentId = op.input.parentId ?? null;
      const created = createNode(raw.type, {
        ...componentOverrides,
        transform,
      });
      const base: BaseNode = {
        ...created,
        id: raw.id ?? created.id,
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
      localScene.addGhost(ghost, parentId, fracIndex);
      return;
    }

    case 'addVariant': {
      // Resolve through ghost-or-real so addVariant can target a ghost
      // componentSet staged earlier in the same preview batch.
      const set = getEffectiveNode(localScene, mainScene, op.input.setId);
      if (!set?.components.componentSet) return;
      const defaultId = set.components.componentSet.defaultVariantId;
      if (!getEffectiveNode(localScene, mainScene, defaultId)) return;
      const clones = deepCloneSubtree(mainScene, defaultId, 'variant');
      const root = clones[0];
      if (!root) return;
      // Reparent root clone into the component set
      clones[0] = { ...root, parentId: op.input.setId };
      for (const c of clones) {
        const ghost = patchOpacity(c, 0.5);
        localScene.addGhost(ghost, ghost.parentId ?? null);
      }
      return;
    }

    case 'createInstance': {
      // Resolve variantId the same way real createInstance does —
      // fall back to the set's defaultVariantId when the caller omits one.
      // Using the set id (a non-variant node) would break instance rendering
      // and child resolution downstream. Effective lookup so a ghost
      // componentSet staged earlier resolves too.
      const setNode = getEffectiveNode(
        localScene,
        mainScene,
        op.input.componentSetId,
      );
      const setComponent = setNode?.components.componentSet;
      if (!setComponent) {
        console.warn(
          '[applyOpToLocalScene] createInstance: componentSet not found',
          op.input.componentSetId,
        );
        return;
      }
      const variantId = op.input.variantId ?? setComponent.defaultVariantId;
      const activeVariant = getEffectiveNode(localScene, mainScene, variantId);
      if (!activeVariant) {
        console.warn(
          '[applyOpToLocalScene] createInstance: variant not found',
          variantId,
        );
        return;
      }
      const { width, height } = activeVariant.components.transform;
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
        (parent) =>
          isValidInstanceParent(
            parent,
            (id) => getEffectiveNode(localScene, mainScene, id),
            (id) => localScene.getEffectiveParent(id),
          ),
      );
      const base = createInstanceNode({
        transform: {
          x: localX,
          y: localY,
          width,
          height,
          rotation: 0,
        },
        componentSetId: op.input.componentSetId,
        variantId,
      });
      const ghost = patchOpacity(base, 0.5);
      localScene.addGhost(ghost, parentId);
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
      const setBase = createNode('frame', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      });
      const setNode: BaseNode = {
        ...setBase,
        name: 'Component',
        components: {
          ...setBase.components,
          componentSet: { defaultVariantId, variantAxes: [] },
        },
      };
      const ghostSet = patchOpacity(setNode, 0.5);
      localScene.addGhost(ghostSet, null);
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
      localScene.addGhost(ghost, null);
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
      const fracIndex = resolveInsertIndex(
        mainScene,
        op.input.newParentId,
        op.input.index,
      );
      localScene.reparent(op.input.nodeId, op.input.newParentId, fracIndex);
      return;
    }

    // ── Group C: real-node overrides (component patch) ────────────────────

    case 'updateComponent': {
      // Patch a single component. `localScene.override` no-ops on unknown ids
      // and never mutates the real scene — the merged view reads the patch.
      localScene.overrideNode(op.input.nodeId, {
        [op.input.key]: op.input.patch,
      } as LocalSceneComponentPatch);
      return;
    }

    case 'updateNode':
      // Node-level name/type changes do not alter component rendering in the
      // preview overlay. The canonical operation remains explicit and total.
      return;

    case 'replaceCollectionItems': {
      const { nodeId, collection, items } = op.input;
      if (collection === 'fills')
        localScene.overrideNode(nodeId, { fills: { fills: [...items] } });
      else if (collection === 'strokes')
        localScene.overrideNode(nodeId, { strokes: { strokes: [...items] } });
      else
        localScene.overrideNode(nodeId, { effects: { effects: [...items] } });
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
      // The component is `{ <collection>: Item[] }` for each of fills/strokes/
      // effects — read the same-named array slot via a record view so the
      // union key doesn't trip TS's index narrowing.
      const component = node.components[collection] as
        | Record<string, unknown>
        | undefined;
      const current = (component?.[collection] ?? []) as Record<
        string,
        unknown
      >[];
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
      localScene.overrideNode(op.input.nodeId, {
        [collection]: { [collection]: next },
      } as LocalSceneComponentPatch);
      return;
    }

    case 'removeNode': {
      // Hide each real id. `hide` is REAL-only by design and idempotent;
      // hidden parents make their whole subtree dark to the renderer.
      for (const id of op.input.nodeIds) {
        localScene.setHidden(id, true);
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

    // ── Auto-layout ghosts — override the frame's current flex slot ────────
    // Minimal scope: only host frames are ghosted. The real applyAutoLayout
    // also wraps primitives in a NEW frame; replicating that wrap-and-reparent
    // here is out of scope for the layout-config preview (the wrapInContainer
    // ghost path covers explicit wrapping). Non-host targets are skipped.

    case 'applyAutoLayout': {
      for (const id of op.input.nodeIds) {
        const node = getEffectiveNode(localScene, mainScene, id);
        if (!node || !getAutoLayoutConfig(node).hosts) continue;
        overrideFlexLayout(
          localScene,
          id,
          mergeFlexLayout(DEFAULT_FLEX_LAYOUT, op.input.config),
        );
      }
      return;
    }

    case 'removeAutoLayout': {
      for (const id of op.input.nodeIds) {
        const node = getEffectiveNode(localScene, mainScene, id);
        if (!node || !hasAutoLayout(node)) continue;
        overrideFlexLayout(localScene, id, null);
      }
      return;
    }

    case 'toggleAutoLayout': {
      for (const id of op.input.nodeIds) {
        const node = getEffectiveNode(localScene, mainScene, id);
        if (!node || !getAutoLayoutConfig(node).hosts) continue;
        if (hasAutoLayout(node)) {
          overrideFlexLayout(localScene, id, null);
        } else {
          overrideFlexLayout(
            localScene,
            id,
            mergeFlexLayout(DEFAULT_FLEX_LAYOUT, op.input.config),
          );
        }
      }
      return;
    }

    // ── Token binding — intentional no-op ──────────────────────────────
    // applyToken / clearTokenBinding need the TokenStore to resolve
    // the literal that lands on the bound component (fill color, width, …) —
    // and the interpreter only receives `localScene` + `mainScene`, never the
    // store. The binding METADATA (valueSources component) is invisible to
    // the renderer on its own, so overriding it would produce no visible
    // preview change. Deliberately drawn as nothing here rather than warned.
    case 'applyToken':
    case 'clearTokenBinding':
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
      localScene.overrideNode(op.input.nodeId, { text: { doc: fragment } });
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

    // ── New ghost-node insertions resolved at a world point ───────────────

    case 'insertNodeAtPoint': {
      const point = parseFinitePoint(op.input, {
        x: 'worldX',
        y: 'worldY',
      });
      if (!point.ok) return;
      const geometry = parseNodeTransformGeometry(op.input, 'insert-at-point');
      if (!geometry.ok) return;
      const { node: raw, componentOverrides, transform } = geometry.value;
      // Same world-point → (parent, localXY) resolution the real
      // insertNodeAtPoint uses, so the ghost lands where the committed op
      // would. No componentSet/component skipping — bare insert finds the
      // deepest containing frame.
      const { parentId, localX, localY } = resolveDropPoint(
        mainScene,
        point.value.x,
        point.value.y,
      );
      const created = createNode(raw.type, {
        ...componentOverrides,
        transform: { x: localX, y: localY, ...transform },
      });
      const base: BaseNode = {
        ...created,
        parentId,
        ...(raw.name !== undefined ? { name: raw.name } : {}),
      };
      localScene.addGhost(patchOpacity(base, 0.5), parentId);
      return;
    }

    case 'createPresetFrame': {
      // Mirror the real createPresetFrame: a root-level frame with the preset
      // dimensions at the requested position, named `<preset.name> <N>` where
      // N counts existing frames + 1.
      const existingFrames = [...mainScene.getAllNodes().values()].filter(
        (n) => n.type === 'frame',
      ).length;
      const base = createNode('frame', {
        transform: {
          x: op.input.position.x,
          y: op.input.position.y,
          width: op.input.preset.width,
          height: op.input.preset.height,
          rotation: 0,
        },
      });
      const named: BaseNode = {
        ...base,
        name: `${op.input.preset.name} ${existingFrames + 1}`,
      };
      localScene.addGhost(patchOpacity(named, 0.5), null);
      return;
    }

    case 'duplicateNodes': {
      // The preview shows exactly what the committed op would write: the same
      // duplicate forest, prepared from the same sources, with each root at the
      // forest's own default destination (its source's parent, or — for a
      // direct variant — a sibling of the ComponentSet the resulting instance
      // points at). No placement is supplied, so the preview chooses no
      // destination and owes no `canAcceptChildInGraph` check. For a generic
      // clone that is the case `DuplicateRootPlacement.parentId` calls always
      // safe — the copy lands under its source's own parent, which already
      // accepts the source. A direct VARIANT is not that case: an INSTANCE
      // lands under the SET's parent, a different kind of node at a destination
      // validated for the set. Nothing reachable makes that illegal today, and
      // a ghost is not a document node in any event; noted so the first half is
      // not read as covering both.
      //
      // Preparation is all-or-nothing, and so is this preview: a typed failure
      // (a source that vanished, an empty request, a variant with no finite
      // placement) draws NOTHING rather than a partial forest that the commit
      // would refuse to match.
      const prepared = prepareDuplicateForest(mainScene, op.input.nodeIds);
      if (!prepared.ok) return;
      prepared.prepared.project(localScene, NO_PLACEMENT, {
        mapNode: (node) => patchOpacity(node, 0.5),
      });
      return;
    }

    case 'wrapVariantInComponentSet': {
      const variant = getEffectiveNode(
        localScene,
        mainScene,
        op.input.variantId,
      );
      if (!variant) return;
      // A ghost componentSet sized to the variant, with the variant virtually
      // reparented inside it. Mirrors the createComponent ghost shape.
      const setBase = createNode('frame', {
        transform: { ...variant.components.transform },
      });
      const setNode: BaseNode = {
        ...setBase,
        name: 'Component',
        components: {
          ...setBase.components,
          children: { clipContent: false },
          componentSet: {
            defaultVariantId: op.input.variantId,
            variantAxes: [],
          },
        },
      };
      const ghostSet = patchOpacity(setNode, 0.5);
      localScene.addGhost(ghostSet, variant.parentId ?? null);
      localScene.reparent(op.input.variantId, ghostSet.id);
      return;
    }

    // ── Anchored multi-selection ──────────────────────────────────────────

    case 'moveSelection': {
      // Reparent every selected node onto the target parent. The precise
      // anchored ordering (dropIndex / DFS-relative placement) the committed
      // op computes is out of scope for the preview — the ghost shows the new
      // parent membership, which is the load-bearing visual change.
      for (const id of op.input.nodeIds) {
        localScene.reparent(id, op.input.targetParentId);
      }
      return;
    }

    case 'alignSelection': {
      const deltas = alignNodes(
        mainScene,
        op.input.nodeIds,
        op.input.axis,
        op.input.anchor,
      );
      for (const [id, delta] of deltas) {
        localScene.overrideNode(id, { transform: delta });
      }
      return;
    }

    case 'distributeSelection': {
      const deltas = distributeNodes(
        mainScene,
        op.input.nodeIds,
        op.input.axis,
      );
      for (const [id, delta] of deltas) {
        localScene.overrideNode(id, { transform: delta });
      }
      return;
    }

    // ── Text content edits — override a fresh, marked fragment ────────────
    // Each text op mutates a Y.XmlFragment in place. To keep the real node's
    // fragment pristine we clone the node (cloneNode regenerates an
    // independent fragment), apply the edit to the CLONE's fragment, then
    // override the real node's `text.doc` slot with the cloned fragment.

    case 'applyTextMark':
    case 'applyParagraphAttr':
    case 'applyListKind': {
      for (const id of op.input.nodeIds) {
        const node = mainScene.getNode(id);
        if (!node?.components.text) continue;
        const clone = cloneNode(node, 'variant');
        const fragment = clone.components.text!.doc;
        if (op.kind === 'applyTextMark') {
          applyMarkToYFragment(fragment, op.input.markName, op.input.value, {
            tokenRef: op.input.tokenRef ?? null,
            range: op.input.range,
          });
        } else if (op.kind === 'applyParagraphAttr') {
          applyParagraphAttrToYFragment(
            fragment,
            op.input.attrName,
            op.input.value,
            {
              range: op.input.range,
            },
          );
        } else {
          applyListKindToYFragment(fragment, op.input.kind, {
            range: op.input.range,
          });
        }
        localScene.overrideNode(id, { text: { doc: fragment } });
      }
      return;
    }

    // ── renameSelection — intentional no-op ───────────────────────────────
    // The rename only changes `BaseNode.name`, which (like `type`) is not a
    // component and so cannot ride a `LocalSceneComponentPatch`. Names surface
    // only in container labels / the layers panel, never in the canvas body,
    // so there is no visible canvas preview to draw. Deliberate no-op.
    case 'renameSelection':
      return;

    // ── setInstanceProperty — override the instance's resolved values ─────
    case 'setInstanceProperty': {
      if (context === undefined) {
        throw new Error(
          'setInstanceProperty preview requires a page-qualified component registry',
        );
      }
      const intent = resolveSetInstancePropertyIntent(
        mainScene,
        context.components,
        context.pageId,
        op.input,
      );
      const result = planEditIntent(
        {
          pageId: context.pageId,
          graph: mainScene,
          components: context.components,
        },
        intent,
      );
      if (!result.ok || result.plan === null) return;
      const write = result.plan.write;
      if (write.kind === 'instance-source-switch') {
        const root = mainScene.getNode(write.rootInstanceId);
        if (!root || !hasComponent(root, 'instance')) return;
        localScene.overrideNode(write.rootInstanceId, {
          ...(write.rootComponentSetId === undefined &&
          write.rootVariantId === undefined
            ? {}
            : {
                instance: {
                  ...root.components.instance,
                  componentSetId:
                    write.rootComponentSetId ??
                    root.components.instance.componentSetId,
                  variantId:
                    write.rootVariantId ?? root.components.instance.variantId,
                },
                transform: {
                  ...root.components.transform,
                  ...(write.rootSize ?? {}),
                },
              }),
          instanceOverrides: { properties: write.overrides },
        });
      } else if (write.kind === 'instance-property-override') {
        localScene.overrideNode(write.instanceId, {
          instanceOverrides: { properties: write.properties },
        });
      }
      return;
    }

    // ── detachInstance — intentional no-op ────────────────────────────────
    // Detaching swaps the read-only instance texture for editable cloned
    // children, but the RENDERED appearance is identical before and after —
    // the instance already paints the active variant's content. Nothing
    // visible changes in the preview, so this is a deliberate no-op rather
    // than a half-modelled ghost.
    case 'detachInstance':
      return;

    // ── Component-property authoring — set/child metadata, no canvas ghost ──
    // Creating/editing/deleting a typed property def, or binding a child's
    // visibility/text/swap to one, mutates the component set's defs or a child's
    // refs — authoring-time changes with no live-edit projection to draw (the
    // instance re-render is a committed effect, not a preview overlay).
    // Intentional no-op, like the token-authoring group below.
    case 'addComponentProperty':
    case 'editComponentProperty':
    case 'deleteComponentProperty':
    case 'setComponentPropertyRef':
      return;

    // ── Group D: lock ops — no visual representation, intentional no-op ──

    case 'setEscapeLock':
    case 'setEnterLock':
    case 'clearLocks':
      return;

    // ── Group F: token authoring — TokenStore mutations, no node visual ──
    // These never change a node's appearance, so the preview overlay has nothing
    // to draw. Intentional no-op (not a warn).
    case 'createTokenSet':
    case 'setToken':
    case 'removeToken':
    case 'renameToken':
    case 'createThemeGroup':
    case 'addTheme':
    case 'setActiveTheme':
      return;

    case 'unwrapContainer': {
      // Promote each container's children to its grandparent and hide the
      // container — the merged view drops the wrapper while keeping its
      // contents. Mirrors the engine's unwrapContainer effect without the
      // world-position recompute (overlay reparent keeps the child's local
      // transform, which previews acceptably for a non-rotated wrapper).
      for (const containerId of op.input.nodeIds) {
        const container = mainScene.getNode(containerId);
        if (!container) continue;
        const grandparentId = container.parentId;
        for (const childId of mainScene.getChildIds(containerId)) {
          localScene.reparent(childId, grandparentId);
        }
        localScene.setHidden(containerId, true);
      }
      return;
    }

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
  const next =
    clamped < entries.length ? (entries[clamped]?.index ?? null) : null;
  return indexBetween(prev, next);
}

/**
 * Override a node's current flex slot. `null` removes auto-layout in the
 * merged view; a `FlexLayout` adds it. The `children` component merge
 * preserves the existing `clipContent` flag (override is a shallow per-slot
 * merge), so only the layout sub-field changes.
 */
function overrideFlexLayout(
  localScene: OwnedLocalScene,
  nodeId: string,
  flexLayout: FlexLayout | null,
): void {
  localScene.overrideNode(nodeId, { children: { flexLayout } });
}

function mergeFlexLayout(
  base: FlexLayout,
  patch: Partial<FlexLayout> | undefined,
): FlexLayout {
  if (!patch) return base;
  return {
    ...base,
    ...patch,
    sizing: patch.sizing ?? base.sizing,
    alignment: patch.alignment ?? base.alignment,
    distribution: patch.distribution ?? base.distribution,
    counterAxis: patch.counterAxis ?? base.counterAxis,
    padding: patch.padding ?? base.padding,
  };
}

function bboxOf(nodes: readonly BaseNode[]): TransformComponent {
  if (nodes.length === 0) {
    return { x: 0, y: 0, width: 100, height: 100, rotation: 0 };
  }
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const n of nodes) {
    const t = n.components.transform;
    if (t.x < minX) minX = t.x;
    if (t.y < minY) minY = t.y;
    if (t.x + t.width > maxX) maxX = t.x + t.width;
    if (t.y + t.height > maxY) maxY = t.y + t.height;
  }
  return {
    x: minX,
    y: minY,
    width: maxX - minX,
    height: maxY - minY,
    rotation: 0,
  };
}
