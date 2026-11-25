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
  validateSourceIRSteps,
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
import { runStepsInSlices } from '../operations/writeInSlices';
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
  /** The import was taken away: its page frame deleted, undone, or cancelled. */
  abandoned(): boolean;
  /**
   * Fit the placeholders to the IR's first page: the page frame takes its
   * size, every further root gets a frame of its own. Rejects with
   * `PlaceholderImportAbandoned` once the import was taken away.
   */
  place(ir: SourceImportIR, slices: ForestInsertSlices): Promise<void>;
  /** Write the placed content in slices. Rejects like `place`. */
  write(
    slices: ForestInsertSlices,
    options?: PlaceholderWriteOptions,
  ): Promise<void>;
  /** Move the written content to where its frames are now. */
  align(): void;
  /**
   * Show the content in its placeholders' places and remove them, as part of
   * the import's one undo step. Answers placeholder id → content root id, or
   * `null` when the import was taken away (and has been cleaned up).
   */
  reveal(): ReadonlyMap<string, string> | null;
  /** Take back the content and the placeholders. */
  cancel(): void;
}

export interface PlaceholderWriteOptions {
  /**
   * Hide the content in the document until `reveal`: for when no canvas
   * keeps it off screen while it lands. A canvas does not lay out hidden
   * content, so it is laid out when shown.
   */
  readonly hidden?: boolean;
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
  // No paint of its own: the canvas draws the import's loading look over it,
  // and a fill would show the frame's every change of size before that look.
  const node = createNode('frame', {
    transform: {
      x: frame.x,
      y: frame.y,
      width: frame.width,
      height: frame.height,
    },
    fills: { fills: [] },
  });
  node.name = frame.name;
  return node;
}

/**
 * An import's images and fonts into the document, each slice of them in one
 * write under `slices.budgetMs`, waiting for `turn` between slices.
 */
async function registerResourcesInSlices(
  doc: WorkspaceDoc,
  ir: SourceImportIR,
  continuation: ActionContinuation,
  slices: ForestInsertSlices,
  turn: () => Promise<void>,
): Promise<void> {
  const pending: (() => void)[] = [];
  for (const [id, bytes] of ir.assets)
    if (!doc.hasImage(id)) pending.push(() => doc.addImage(id, bytes));
  for (const font of ir.fonts ?? []) pending.push(() => doc.addFont(font));
  let next = 0;
  while (next < pending.length) {
    const started = performance.now();
    continuation.write(() => {
      do pending[next++]!();
      while (
        next < pending.length &&
        performance.now() - started < slices.budgetMs
      );
    });
    if (next < pending.length) await turn();
  }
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
  const continuation: ActionContinuation = doc.continueAction(started.origin);
  // From the first content write until the reveal, peers' updates wait, so
  // they get the content and its reveal as one. Not while the page is
  // captured: edits made meanwhile reach them as usual.
  let releaseOutbound: (() => void) | null = null;
  const finish = () => {
    try {
      continuation.commit();
    } finally {
      releaseOutbound?.();
      releaseOutbound = null;
    }
  };
  /** The import's last write: whatever it throws, the import is settled. */
  const end = (last: () => void) => {
    ended = true;
    try {
      continuation.write(last);
    } finally {
      finish();
    }
  };
  const placeholders = [first.id];
  const holdings: Holding[] = [];
  let ended = false;
  // Cancelled imports count as abandoned, so every later step stops promptly.
  let cancelled = false;

  const abandoned = () =>
    cancelled ||
    (!ended &&
      (!continuation.isLive() || graph.getNode(first.id) === undefined));

  const removeAll = () => {
    for (const id of [...holdings.map((h) => h.rootId), ...placeholders])
      if (graph.getNode(id)) graph.removeNode(id);
  };

  const cancel = () => {
    if (ended) return;
    cancelled = true;
    // Joined, the import's step undoes to nothing and is passed over; when it
    // can no longer join, the removal simply stands.
    end(removeAll);
  };

  const turnOf = (slices: ForestInsertSlices) => async () => {
    await slices.yield();
    if (abandoned()) throw new PlaceholderImportAbandoned();
  };
  let content: readonly BaseNode[] = [];

  let hidden = false;
  const place = async (ir: SourceImportIR, slices: ForestInsertSlices) => {
    if (abandoned()) throw new PlaceholderImportAbandoned();
    // Validated in turns, like every other step of a landing: a large IR
    // takes longer than a frame. Nothing is written before it passes.
    const validation = await runStepsInSlices(
      validateSourceIRSteps(ir),
      slices,
      turnOf(slices),
    );
    if (!validation.ok)
      throw new SourceImportValidationError(validation.problems);
    const irPage = ir.pages[0];
    if (!irPage) return;
    await turnOf(slices)();
    // The registry checks every image's bytes against its key: a large
    // import's images take longer than a frame, so they go in slices too,
    // all before any content refers to them.
    await registerResourcesInSlices(
      doc,
      ir,
      continuation,
      slices,
      turnOf(slices),
    );

    const nodes = bindImageNodeAssets(irPage);
    const byId = new Map(nodes.map((node) => [node.id, node]));
    // Every top-level node is placed and held, declared root or not (a
    // definition beside a page); the first declared root sits in the frame.
    const lead = byId.get(irPage.rootIds[0] ?? '');
    const roots = [
      ...(lead ? [lead] : []),
      ...nodes.filter((node) => node.parentId === null && node !== lead),
    ];
    const anchor = roots[0]?.components.transform;
    const held = graph.getNode(first.id)!.components.transform;
    const landed = new Map<string, BaseNode>();
    continuation.write(() => {
      roots.forEach((root, index) => {
        const transform = root.components.transform;
        // Every root keeps its offset from the first, which sits in the frame.
        const x = held.x + transform.x - (anchor?.x ?? 0);
        const y = held.y + transform.y - (anchor?.y ?? 0);
        // Once the content is known, the page frame takes its size.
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
          },
        });
        holdings.push({
          placeholderId,
          rootId: root.id,
          visible: root.components.appearance.visible,
        });
      });
    });
    content = nodes.map((node) => landed.get(node.id) ?? node);
    // A canvas takes the frames in before anything lands behind them, so a
    // landing opened next never counts them as its own.
    await turnOf(slices)();
  };

  const write = async (
    slices: ForestInsertSlices,
    options: PlaceholderWriteOptions = {},
  ) => {
    // Ended, nothing would release a hold taken now.
    if (ended) throw new PlaceholderImportAbandoned();
    hidden = options.hidden === true;
    releaseOutbound ??= doc.holdOutboundForAtomic();
    const roots = new Set(holdings.map((holding) => holding.rootId));
    const nodes = hidden
      ? content.map((node) =>
          roots.has(node.id)
            ? {
                ...node,
                components: {
                  ...node.components,
                  appearance: { ...node.components.appearance, visible: false },
                },
              }
            : node,
        )
      : content;
    const turn = turnOf(slices);
    await turn();
    await insertNodeForestInSlices(graph, nodes, {
      ...slices,
      write: continuation.write,
      yield: turn,
    });
  };

  /** Place a root where its frame is, writing only what changed. */
  const moveToFrame = (rootId: string, placeholderId: string) => {
    const root = graph.getNode(rootId)?.components.transform;
    const frame = graph.getNode(placeholderId)?.components.transform;
    if (!root || !frame || (root.x === frame.x && root.y === frame.y)) return;
    graph.updateComponent(rootId, 'transform', { x: frame.x, y: frame.y });
  };

  const align = () => {
    if (ended || abandoned()) return;
    continuation.write(() => {
      for (const { placeholderId, rootId } of holdings)
        moveToFrame(rootId, placeholderId);
    });
  };

  const reveal = (): ReadonlyMap<string, string> | null => {
    if (ended) return null;
    if (abandoned()) {
      cancel();
      return null;
    }
    const shown = new Map<string, string>();
    end(() => {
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
        // Into the container the user moved its frame to, at the frame's
        // place. On the page itself it already sits just above the frame:
        // moving it again would lay the whole page out anew.
        const parentId = placeholder.parentId;
        const parent = parentId ? graph.getNode(parentId) : undefined;
        if (parent && canAcceptChildInGraph(graph, parent, root)) {
          const index = graph.getChildIds(parentId!).indexOf(placeholderId);
          graph.moveNode(rootId, parentId, index);
        }
        moveToFrame(rootId, placeholderId);
        // The content keeps the name its frame showed (or the user gave it).
        if (root.name !== placeholder.name)
          graph.updateNode(rootId, { name: placeholder.name });
        if (hidden) graph.updateComponent(rootId, 'appearance', { visible });
        // What the user put into the frame meanwhile stays where it is.
        for (const childId of [...graph.getChildIds(placeholderId)])
          moveNodePreservingWorldPosition(graph, childId, parentId);
        graph.removeNode(placeholderId);
        shown.set(placeholderId, rootId);
      }
    });
    return shown;
  };

  return {
    placeholderIds: () => placeholders,
    contentRootIds: () => holdings.map((holding) => holding.rootId),
    abandoned,
    place,
    write,
    align,
    reveal,
    cancel,
  };
}
