/**
 * The workspace half of canvas sync: a `SyncDocumentPort` over a `WorkspaceDoc`.
 *
 * This is the one file where `@repo/canvas-sync` — which knows nothing about Yjs
 * — meets the document. It stays thin on purpose: the session already decided
 * WHAT to do, and this only has to do it the way the document expects.
 *
 * Two things it is careful about.
 *
 * **The neutral values are the SDK's, not ours.** Fills, strokes, effects and
 * corner radii cross the wire in `@glaze/universal-plugin`'s neutral shapes, and
 * the far side produces those same shapes from its own host. If this file
 * invented a second mapping, two readings of one red rectangle would differ,
 * every comparison would fail, and the two canvases would push the same fill at
 * each other forever. So it reuses the SDK's own glaze converter, in both
 * directions.
 *
 * **One incoming frame is one undo entry.** Everything lands through
 * `WorkspaceActionRunner`, the repository's single public labeled-action
 * boundary — an architecture invariant in `@repo/workspace` fails any writer
 * that opens `doc.atomic` directly.
 */

import { applyEditIntents, WorkspaceActionRunner, type WorkspaceDoc } from '@repo/workspace';
import { componentPatchEditIntents, type EditIntent } from '@repo/engine/operations';
import {
  createNode,
  NODE_TYPES,
  readPlainText,
  setPlainTextOnYFragment,
  type BaseNode,
  type CornerRadius,
  type NodeType,
} from '@repo/engine/nodes';
import { glazeConverter, glazeRichNodeToNeutral } from '@glaze/universal-plugin/glaze';
import type { Effect, Fill, Stroke } from '@repo/paint';
import {
  baseNodeToGlazeRich,
  fromGlazeCorner,
  fromGlazeFill,
  fromGlazeStroke,
} from '@/features/plugin-host/core/glazeNodeBridge';
import type { SyncPropertyBag, SyncPropertyValue } from '@repo/canvas-sync/properties';
import type {
  SyncDocumentCreated,
  SyncDocumentNode,
  SyncDocumentPage,
  SyncDocumentPort,
} from '@repo/canvas-sync/session';

/**
 * The capability-registry host profile a Crystal document is.
 *
 * Named here rather than at the call site because it is a fact about this port:
 * what it can do is what the registry's `glaze` column says it can do.
 */
export const CRYSTAL_CAPABILITY_HOST = 'glaze';

/**
 * Every node kind the engine and the SDK's neutral read model both name.
 *
 * They already agree word for word — `rect`, `ellipse`, `frame`, `text`, `line`,
 * `group`, … — so there is deliberately no translation table here. A kind the
 * capability registry cannot create never reaches this file: the boundary cut it
 * upstream, with a reason.
 */
const isNodeType = (kind: string): kind is NodeType => (NODE_TYPES as readonly string[]).includes(kind);

/** A `@repo/paint` value seen as the JSON it already is. */
const asJson = (value: unknown): SyncPropertyValue => value as SyncPropertyValue;

export interface WorkspaceDocumentPortOptions {
  readonly doc: WorkspaceDoc;
  /** Which page a pairing binds to. `null` when the editor has none open. */
  readonly currentPageId: () => string | null;
}

/**
 * The absolute index that puts a node immediately after a named sibling.
 *
 * An operation names a NEIGHBOUR rather than a number because the two pages do
 * not have the same children — content the boundary cut exists on one side only
 * — so an index counted over there would land somewhere else here and shove
 * everything behind it along. Resolving locally moves nothing but the node.
 *
 * `null` means "first": there is no carried sibling to sit after.
 */
function indexAfter(
  graph: { getChildIds(parentId: string | null): readonly string[] },
  parentId: string | null,
  after: string | null,
): number {
  if (after === null) return 0;
  const at = graph.getChildIds(parentId).indexOf(after);
  return at < 0 ? 0 : at + 1;
}

/** The geometry a node is BORN with, taken from a create operation's bag. */
const transformFrom = (properties: SyncPropertyBag): Record<string, number> => {
  const transform: Record<string, number> = {};
  for (const property of ['x', 'y', 'width', 'height', 'rotation'] as const) {
    const value = properties[property];
    if (typeof value === 'number') transform[property] = value;
  }
  return transform;
};

/** Geometry is set at birth, so a create must not re-state it afterwards. */
const GEOMETRY = new Set(['x', 'y', 'width', 'height', 'rotation']);

export function createWorkspaceDocumentPort(options: WorkspaceDocumentPortOptions): SyncDocumentPort {
  const { doc, currentPageId } = options;
  const runner = new WorkspaceActionRunner(doc);

  /**
   * One engine node in the SDK's neutral vocabulary.
   *
   * It goes through `glazeRichNodeToNeutral` — the SAME function the SDK's glaze
   * backend uses — rather than a mapping of its own, because the values have to
   * be identical to the ones the far side produces or nothing will ever compare
   * equal.
   */
  const propertiesOf = (node: BaseNode): SyncPropertyBag => {
    const components = node.components;
    // `baseNodeToGlazeRich` is the host binding the plugin host already uses;
    // `glazeRichNodeToNeutral` is the SDK's own read. Between them the values
    // are byte-for-byte what the far side of a pairing produces from its host,
    // which is what makes a comparison across the boundary mean anything.
    const neutral = glazeRichNodeToNeutral(baseNodeToGlazeRich(node, []));

    return {
      x: neutral.x,
      y: neutral.y,
      width: neutral.width,
      height: neutral.height,
      rotation: neutral.rotation,
      name: neutral.name,
      opacity: neutral.opacity,
      visible: neutral.visible,
      locked: neutral.locked,
      blendMode: neutral.blendMode,
      // Absent means "this node does not have it", which is a different fact
      // from "it is empty" and the one the reconciler needs.
      ...(components.fills === undefined ? {} : { fills: asJson(neutral.fills) }),
      ...(components.strokes === undefined ? {} : { strokes: asJson(neutral.strokes) }),
      ...(components.effects === undefined ? {} : { effects: asJson(neutral.effects) }),
      ...(components.cornerRadius === undefined ? {} : { cornerRadius: asJson(neutral.cornerRadius) }),
      ...(components.text === undefined ? {} : { characters: readPlainText(components.text.doc) }),
    };
  };

  /** Write one carried property onto a node, in the document's own terms. */
  const writeProperty = (
    page: NonNullable<ReturnType<WorkspaceDoc['getPage']>>,
    node: BaseNode,
    property: string,
    value: SyncPropertyValue,
    intents: EditIntent[],
  ): void => {
    const graph = page.sceneGraph;
    switch (property) {
      case 'x':
      case 'y':
      case 'width':
      case 'height':
      case 'rotation': {
        const projected = componentPatchEditIntents({ kind: 'node', nodeId: node.id }, 'transform', {
          [property]: value as number,
        });
        // A transform patch always projects; a refusal would mean the property
        // model moved underneath us, and guessing past that is worse than stopping.
        if (!projected.ok) throw new Error(`canvas sync cannot set ${projected.path.join('.')}`);
        intents.push(...projected.intents);
        return;
      }
      case 'name':
        graph.updateNode(node.id, { name: String(value) });
        return;
      case 'opacity':
      case 'visible':
      case 'locked':
      case 'blendMode':
        graph.updateComponent(node.id, 'appearance', { [property]: value } as never);
        return;
      case 'cornerRadius':
        graph.updateComponent(node.id, 'cornerRadius', { cornerRadius: neutralCorner(value) });
        return;
      // A paint set is a COLLECTION, and `updateComponent` is a documented
      // no-op on one. Replacing the whole ordered set in a single CRDT
      // transaction is the operation the scene graph offers for exactly this,
      // and it is what a carried `fills` value means: the set, entire.
      case 'fills':
        graph.replaceCollectionItems(node.id, 'fills', neutralFills(value));
        return;
      case 'strokes':
        graph.replaceCollectionItems(node.id, 'strokes', neutralStrokes(value));
        return;
      case 'effects':
        graph.replaceCollectionItems(node.id, 'effects', neutralEffects(value));
        return;
      case 'characters': {
        const text = node.components.text;
        // The boundary above only sends `characters` to a node that reported it,
        // so a node without a text component here is a disagreement between this
        // adapter and the registry, not a value to drop.
        if (text === undefined) throw new Error('canvas sync cannot set text on a node with no text content');
        setPlainTextOnYFragment(text.doc, String(value));
        return;
      }
      default:
        throw new Error(`canvas sync has no way to write "${property}"`);
    }
  };

  return {
    activePage(): SyncDocumentPage | null {
      const pageId = currentPageId();
      if (pageId === null) return null;
      const page = doc.getPage(pageId);
      return page === undefined ? null : { id: page.id, name: page.name };
    },

    readPage(pageId): readonly SyncDocumentNode[] {
      const page = doc.getPage(pageId);
      if (page === undefined) return [];
      const graph = page.sceneGraph;
      const nodes: SyncDocumentNode[] = [];

      // Parents before children, and each node's position among ALL its
      // siblings — the two facts a page read is for.
      const walk = (parentId: string | null): void => {
        graph.getChildIds(parentId).forEach((id, index) => {
          const node = graph.getNode(id);
          if (node === undefined) return;
          nodes.push({ id, kind: node.type, parentId, index, properties: propertiesOf(node) });
          walk(id);
        });
      };
      walk(null);
      return nodes;
    },

    async applyOperations(pageId, label, operations): Promise<readonly SyncDocumentCreated[]> {
      const page = doc.getPage(pageId);
      if (page === undefined) return [];
      const graph = page.sceneGraph;
      const created: SyncDocumentCreated[] = [];

      // ONE labeled action for the whole frame: the other side made one edit, so
      // this side grows one undo entry. A loop of actions would land the same
      // document and still be wrong.
      const result = await runner.run(label, (mutation) => {
        const intents: EditIntent[] = [];
        // A `ref` may name a node created earlier in this same batch, which is
        // how a whole subtree arrives as one action.
        const realOf = new Map<string, string>();
        const resolve = (key: string | null): string | null => (key === null ? null : (realOf.get(key) ?? key));

        for (const operation of operations) {
          switch (operation.kind) {
            case 'create': {
              if (!isNodeType(operation.nodeKind)) {
                throw new Error(`canvas sync cannot create a "${operation.nodeKind}"`);
              }
              // Born with its geometry rather than nudged into place afterwards.
              // An edit intent is planned against the document as this action
              // FOUND it, so one aimed at a node this same action just created
              // has nothing to plan against — and a create whose geometry
              // quietly did not land is re-sent on every pass, for ever.
              const node = createNode(operation.nodeKind, { transform: transformFrom(operation.properties) });
              const parent = resolve(operation.parentId);
              graph.addNode(node, parent, indexAfter(graph, parent, resolve(operation.after)));
              realOf.set(operation.ref, node.id);
              created.push({ ref: operation.ref, nodeId: node.id });
              const fresh = graph.getNode(node.id);
              if (fresh === undefined) throw new Error('canvas sync could not read back the node it created');
              for (const [property, value] of Object.entries(operation.properties)) {
                if (value !== undefined && !GEOMETRY.has(property)) {
                  writeProperty(page, fresh, property, value, intents);
                }
              }
              break;
            }
            case 'delete':
              graph.removeNode(operation.nodeId);
              break;
            case 'place': {
              const parent = resolve(operation.parentId);
              graph.moveNode(operation.nodeId, parent, indexAfter(graph, parent, resolve(operation.after)));
              break;
            }
            case 'update': {
              const node = graph.getNode(operation.nodeId);
              // A node that has gone between the decision and the write is not
              // an error: the deletion is on its way through the same channel.
              if (node === undefined) break;
              for (const [property, value] of Object.entries(operation.properties)) {
                if (value !== undefined) writeProperty(page, node, property, value, intents);
              }
              break;
            }
          }
        }

        if (intents.length > 0) applyEditIntents(doc, mutation, { pageId, intents });
      });
      if (!result.ok) throw new Error(`canvas sync could not apply a change: ${result.error.message}`);
      return created;
    },

    observe(pageId, onChanged): () => void {
      const page = doc.getPage(pageId);
      if (page === undefined) return () => undefined;
      // Every batch, including the ones `applyOperations` above just produced.
      // The session needs to hear its own writes — they are what moves the
      // baseline it decides everything else against — and it recognises them by
      // value rather than by being told who made them.
      //
      // `subscribeAll` fans out INSIDE the observer batch, and a scene mutation
      // from there is refused by design. The session only schedules work here,
      // so the read and the write both land after the batch has closed.
      return page.sceneGraph.subscribeAll(() => onChanged());
    },
  };
}

/**
 * Neutral values back in the document's own shapes.
 *
 * Each is the SDK converter followed by the plugin host's binding — the exact
 * inverse of the read above, in the same two steps and the same order, so a
 * value that crosses and comes home is the value that left.
 */
function neutralCorner(value: SyncPropertyValue): CornerRadius {
  return fromGlazeCorner(
    typeof value === 'number'
      ? { radius: value }
      : {
          topLeft: (value as readonly number[])[0] ?? 0,
          topRight: (value as readonly number[])[1] ?? 0,
          bottomRight: (value as readonly number[])[2] ?? 0,
          bottomLeft: (value as readonly number[])[3] ?? 0,
        },
  );
}

function neutralFills(value: SyncPropertyValue): Fill[] {
  return (value as readonly unknown[]).map((paint) => {
    // The neutral model folds a fill's opacity onto the paint, which is what
    // the read direction unfolded; putting it back is the exact inverse.
    const opacity = (paint as { opacity?: number }).opacity;
    return fromGlazeFill({
      paint: glazeConverter.paintToHost(paint as never).value,
      opacity: opacity ?? 1,
      visible: true,
    });
  });
}

function neutralStrokes(value: SyncPropertyValue): Stroke[] {
  return (value as readonly unknown[]).map((stroke) =>
    fromGlazeStroke(glazeConverter.strokeToHost(stroke as never).value),
  );
}

function neutralEffects(value: SyncPropertyValue): Effect[] {
  return (value as readonly unknown[]).map((effect) => glazeConverter.effectToHost(effect as never).value as Effect);
}
