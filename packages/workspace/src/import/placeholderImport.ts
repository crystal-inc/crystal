/**
 * An import that holds its place on the canvas while it is prepared.
 *
 * `beginPlaceholderImport` opens the import as one labelled action that adds
 * an empty frame where the content will land: a real frame the user can move,
 * resize or delete while the import runs. Everything after that is written as
 * a continuation of the same action (`WorkspaceDoc.continueAction`), so it
 * never holds other edits back, and one undo takes the whole import back.
 *
 * `write` lands the IR's first page with every root hidden; `reveal` puts each
 * root in its placeholder's place (parent, index, position) and removes the
 * placeholders in one write, so the content appears at once wherever the user
 * left its frame. Roots after the first (component definitions beside a page)
 * get placeholders of their own as soon as the IR is known.
 */
import {
  bindImageNodeAssets,
  validateSourceIR,
  type SourceImportIR,
} from '@repo/engine/import';
import {
  canAcceptChildInGraph,
  createNode,
  type BaseNode,
} from '@repo/engine/nodes';
import { moveNodePreservingWorldPosition } from '@repo/engine/operations';
import type { SceneGraph } from '@repo/engine/scene';
import type {
  ActionContinuation,
  WorkspaceDoc,
} from '../design-document/WorkspaceDoc';
import { WorkspaceActionRunner } from '../mutations';
import {
  insertNodeForestInSlices,
  type ForestInsertSlices,
} from '../operations/insertNodeForest';
import { SourceImportValidationError } from './finalizeSourceImport';

/** The place an import holds before its content is known. */
export interface PlaceholderFrame {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly name: string;
}

export interface PlaceholderImport {
  /** The frames holding the import's place, the page's first. */
  placeholderIds(): readonly string[];
  /** The content roots written so far; hidden until `reveal`. */
  contentRootIds(): readonly string[];
  /** The user took the import away: deleted its page frame, or undid it. */
  abandoned(): boolean;
  /**
   * Land the IR's first page, hidden, sized into placeholders. Rejects with
   * `PlaceholderImportAbandoned` once the import was taken away.
   */
  write(ir: SourceImportIR, slices: ForestInsertSlices): Promise<void>;
  /**
   * Show the content in its placeholders' places and remove them, as part of
   * the import's one undo step. Answers placeholder id → content root id, or
   * `null` when the import was taken away (and has been cleaned up).
   */
  reveal(): ReadonlyMap<string, string> | null;
  /** Take back the content and the placeholders. */
  cancel(): void;
}

/** The user took the import away while it was being written. */
export class PlaceholderImportAbandoned extends Error {
  readonly code = 'PlaceholderImportAbandoned' as const;
  constructor() {
    super('The import was removed while it was being written');
  }
}

interface Holding {
  readonly placeholderId: string;
  readonly rootId: string;
  readonly visible: boolean;
}

function placeholderNode(frame: PlaceholderFrame): BaseNode {
  const node = createNode('frame', {
    transform: {
      x: frame.x,
      y: frame.y,
      width: frame.width,
      height: frame.height,
    },
  });
  node.name = frame.name;
  return node;
}

export async function beginPlaceholderImport(
  doc: WorkspaceDoc,
  options: {
    readonly label: string;
    readonly pageId: string;
    readonly frame: PlaceholderFrame;
  },
): Promise<PlaceholderImport> {
  const page = doc.getPage(options.pageId);
  if (!page) throw new Error(`No page ${options.pageId}`);
  const graph: SceneGraph = page.sceneGraph;
  const first = placeholderNode(options.frame);
  const started = await new WorkspaceActionRunner(doc, {
    ownerId: 'placeholder-import',
  }).run(options.label, (mutation) => {
    mutation.scene(page.id).addNode(first, null);
  });
  if (!started.ok)
    throw started.error.cause ?? new Error(started.error.message);
  // Peers get the content and its reveal as one update.
  const continuation: ActionContinuation = doc.continueAction(started.origin, {
    holdOutbound: true,
  });
  const placeholders = [first.id];
  const holdings: Holding[] = [];
  let ended = false;

  const abandoned = () =>
    !ended && (!continuation.isLive() || graph.getNode(first.id) === undefined);

  const removeAll = () => {
    for (const id of [...holdings.map((h) => h.rootId), ...placeholders])
      if (graph.getNode(id)) graph.removeNode(id);
  };

  const cancel = () => {
    if (ended) return;
    ended = true;
    continuation.write(removeAll);
    // Joined, the import's step undoes to nothing and is passed over; when it
    // can no longer join, the removal simply stands.
    continuation.commit();
  };

  const write = async (ir: SourceImportIR, slices: ForestInsertSlices) => {
    const validation = validateSourceIR(ir);
    if (!validation.ok)
      throw new SourceImportValidationError(validation.problems);
    const irPage = ir.pages[0];
    if (!irPage) return;
    const turn = async () => {
      await slices.yield();
      if (abandoned()) throw new PlaceholderImportAbandoned();
    };
    await turn();

    const nodes = bindImageNodeAssets(irPage);
    const byId = new Map(nodes.map((node) => [node.id, node]));
    const roots = irPage.rootIds
      .map((id) => byId.get(id))
      .filter((node): node is BaseNode => node !== undefined);
    const anchor = roots[0]?.components.transform;
    const held = graph.getNode(first.id)!.components.transform;
    const landed = new Map<string, BaseNode>();
    continuation.write(() => {
      for (const [id, bytes] of ir.assets)
        if (!doc.hasImage(id)) doc.addImage(id, bytes);
      for (const font of ir.fonts ?? []) doc.addFont(font);
      roots.forEach((root, index) => {
        const transform = root.components.transform;
        // Every root keeps its offset from the first, which sits in the frame.
        const x = held.x + transform.x - (anchor?.x ?? 0);
        const y = held.y + transform.y - (anchor?.y ?? 0);
        let placeholderId = first.id;
        if (index === 0)
          graph.updateComponent(first.id, 'transform', {
            width: transform.width,
            height: transform.height,
          });
        else {
          const frame = placeholderNode({
            x,
            y,
            width: transform.width,
            height: transform.height,
            name: root.name,
          });
          graph.addNode(frame, null);
          placeholders.push(frame.id);
          placeholderId = frame.id;
        }
        landed.set(root.id, {
          ...root,
          components: {
            ...root.components,
            transform: { ...transform, x, y },
            appearance: { ...root.components.appearance, visible: false },
          },
        });
        holdings.push({
          placeholderId,
          rootId: root.id,
          visible: root.components.appearance.visible,
        });
      });
    });
    await turn();

    await insertNodeForestInSlices(
      graph,
      nodes.map((node) => landed.get(node.id) ?? node),
      { ...slices, write: continuation.write, yield: turn },
    );
  };

  const reveal = (): ReadonlyMap<string, string> | null => {
    if (ended) return null;
    if (abandoned()) {
      cancel();
      return null;
    }
    ended = true;
    const shown = new Map<string, string>();
    continuation.write(() => {
      for (const { placeholderId, rootId, visible } of holdings) {
        const root = graph.getNode(rootId);
        const placeholder = graph.getNode(placeholderId);
        // A placeholder the user deleted takes its content with it.
        if (!placeholder) {
          if (root) graph.removeNode(rootId);
          continue;
        }
        if (!root) {
          graph.removeNode(placeholderId);
          continue;
        }
        const parentId = placeholder.parentId;
        const parent = parentId ? graph.getNode(parentId) : undefined;
        if (parent && canAcceptChildInGraph(graph, parent, root)) {
          const index = graph.getChildIds(parentId!).indexOf(placeholderId);
          graph.moveNode(rootId, parentId, index);
        } else {
          const index = graph.getRootIds().indexOf(placeholderId);
          graph.moveNode(rootId, null, index);
        }
        const { x, y } = placeholder.components.transform;
        graph.updateComponent(rootId, 'transform', { x, y });
        graph.updateComponent(rootId, 'appearance', { visible });
        // What the user put into the frame meanwhile stays where it is.
        for (const childId of [...graph.getChildIds(placeholderId)])
          moveNodePreservingWorldPosition(graph, childId, parentId);
        graph.removeNode(placeholderId);
        shown.set(placeholderId, rootId);
      }
    });
    continuation.commit();
    return shown;
  };

  return {
    placeholderIds: () => placeholders,
    contentRootIds: () => holdings.map((holding) => holding.rootId),
    abandoned,
    write,
    reveal,
    cancel,
  };
}
