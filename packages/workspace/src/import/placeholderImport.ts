/**
 * An import that holds its place on the canvas while it is prepared.
 *
 * `beginPlaceholderImport` adds an empty frame where the content will land: a
 * real frame the user can move, resize or delete while the import runs, but
 * never part of undo history (`addNodesOutsideHistory`), so undo during the
 * import neither removes it nor brings it back. The content is written as a
 * held action (`WorkspaceDoc.holdAction`) that never queues other edits
 * behind it and enters history only at the reveal, as one undo step; the
 * frames leave outside history, so neither undo nor redo ever shows one again.
 * From the first content write to the reveal the document's outbound updates
 * are held, so peers never see the content (hidden or not) before it shows.
 *
 * `write` lands the IR's first page with every root hidden, with the shader
 * definitions and tokens it uses; `reveal` puts each
 * root in its placeholder's place (parent, index, position) and removes the
 * placeholders in one write, so the content appears at once wherever the user
 * left its frame. Roots after the first (component definitions beside a page)
 * get placeholders of their own as soon as the IR is known.
 */
import {
  importedPageNodes,
  validateSourceIRSteps,
  type SourceImportIR,
} from '@repo/engine/import';
import {
  canAcceptChildInGraph,
  createNode,
  type BaseNode,
} from '@repo/engine/nodes';
import { getWorldTransform } from '@repo/engine/geometry';
import type { SceneGraph } from '@repo/engine/scene';
import type {
  HeldAction,
  WorkspaceDoc,
  WorkspaceFontResource,
} from '../design-document/WorkspaceDoc';
import { addNodesOutsideHistory } from '../operations/addNodesOutsideHistory';
import {
  insertNodeForestInSlices,
  type ForestInsertSlices,
} from '../operations/insertNodeForest';
import {
  liftForeignChildren,
  removeOwnedNodes,
} from '../operations/removeOwnedNodes';
import { runStepsInSlices, writeInSlices } from '../operations/writeInSlices';
import { createWorkspaceMutationContext } from '../mutations/WorkspaceMutationContext';
import { prepareSourceFonts } from '../resources/prepareSourceFonts';
import { SourceImportValidationError } from './finalizeSourceImport';
import {
  bringDefinitions,
  sharedDefinitionsUnderWay,
} from './importedDefinitions';
import {
  bindSourceTokens,
  writeSourceTokens,
  type WrittenSourceTokens,
} from './writeSourceTokens';

/** The place an import holds before its content is known. */
export interface PlaceholderFrame {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly name: string;
}

/** What a frame shows of the content it waits for. */
export interface PlaceholderLead {
  readonly name: string;
  readonly width: number;
  readonly height: number;
}

export interface PlaceholderImport {
  /** The frames holding the import's place, the page's first. */
  placeholderIds(): readonly string[];
  /** The content roots written so far; hidden until `reveal`. */
  contentRootIds(): readonly string[];
  /** The import was taken away: its page frame deleted, or cancelled. */
  abandoned(): boolean;
  /**
   * Say more of the content before it is known: the page frame takes this name and, around the
   * same middle, this size. What the user gave it meanwhile stays.
   */
  describe(lead: PlaceholderLead): void;
  /**
   * Fit the placeholders to the IR's first page: the page frame takes the
   * size and name of its first root (a name the user gave it stays), every
   * further root gets a frame of its own. Rejects with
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
  /** Hide the content until `reveal`, as `hidden` would have: what is written now and the rest as it lands. */
  hide(): void;
  /**
   * Show the content in its placeholders' places and remove them; the
   * content enters history as the import's one undo step. Answers
   * placeholder id → content root id, or `null` when the import was taken
   * away (and has been cleaned up). Throws, with the content taken back
   * like `cancel`, when it cannot be shown.
   */
  reveal(): ReadonlyMap<string, string> | null;
  /** Take back the content and the placeholders, outside history. */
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
  fonts: readonly WorkspaceFontResource[],
  action: HeldAction,
  slices: ForestInsertSlices,
  turn: () => Promise<void>,
): Promise<void> {
  const pending: (() => void)[] = [];
  for (const [id, bytes] of ir.assets)
    if (!doc.hasImage(id)) pending.push(() => doc.addImage(id, bytes));
  for (const font of fonts) pending.push(() => doc.addFont(font));
  let next = 0;
  while (next < pending.length) {
    const started = performance.now();
    action.write(() => {
      do pending[next++]!();
      while (
        next < pending.length &&
        performance.now() - started < slices.budgetMs
      );
    });
    if (next < pending.length) await turn();
  }
}

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** How far a frame moves for the boxes, the first of them in it, to share its middle. */
function centering(
  frame: Box,
  boxes: readonly Box[],
): { x: number; y: number } {
  const [first] = boxes;
  if (!first) return { x: 0, y: 0 };
  const along = (at: 'x' | 'y', size: 'width' | 'height') => {
    let [start, end] = [Infinity, -Infinity];
    for (const box of boxes) {
      start = Math.min(start, box[at]);
      end = Math.max(end, box[at] + box[size]);
    }
    return Math.round(frame[size] / 2 - ((start + end) / 2 - first[at]));
  };
  return { x: along('x', 'width'), y: along('y', 'height') };
}

/** Run every step even after one throws; rethrow the first failure. */
function runAll(steps: readonly (() => unknown)[]): void {
  let failure: { error: unknown } | null = null;
  for (const step of steps) {
    try {
      step();
    } catch (error) {
      failure ??= { error };
    }
  }
  if (failure) throw failure.error;
}

export async function beginPlaceholderImport(
  doc: WorkspaceDoc,
  options: {
    readonly label: string;
    readonly pageId: string;
    readonly frame: PlaceholderFrame;
    /** The content's middle goes where the frame's was, not its top left corner. */
    readonly centered?: boolean;
  },
): Promise<PlaceholderImport> {
  const page = doc.getPage(options.pageId);
  if (!page) throw new Error(`No page ${options.pageId}`);
  const graph: SceneGraph = page.sceneGraph;
  const frames = addNodesOutsideHistory(doc, page.id, [
    placeholderNode(options.frame),
  ]);
  const first = frames.ids()[0]!;
  const action = doc.holdAction(options.label);
  // From the first content write until the reveal, updates to peers wait
  // (this device's other edits too), so they get the content and its reveal
  // as one. Not while the page is captured: edits then reach them as usual.
  let releaseOutbound: (() => void) | null = null;
  const releaseHold = () => {
    releaseOutbound?.();
    releaseOutbound = null;
  };
  const holdings: Holding[] = [];
  let content: readonly BaseNode[] = [];
  let source: SourceImportIR | null = null;
  /** Takes back the shader definitions and tokens the content brought. */
  let removeShared: (() => void) | null = null;
  /** Lets the next import that shares those definitions go on. */
  let endShared = () => {};
  // The content is the held action's alone until it shows: what the user
  // does to it meanwhile (deleting a hidden root from the layers panel) never
  // enters their history, so undo cannot bring back a root never shown.
  let releaseContent: (() => void) | null = null;
  const releaseContentHistory = () => {
    releaseContent?.();
    releaseContent = null;
  };
  let ended = false;
  // Cancelled imports count as abandoned, so every later step stops promptly.
  let cancelled = false;

  // While it loads, a frame holds nobody else's content: whatever is put in
  // it moves out at once, to where the frame sits, as part of the edit that
  // put it there. So deleting a frame never takes it along, undo never
  // restores it under a frame that is gone, and undoing that edit undoes it.
  const watches: (() => void)[] = [];
  let liftQueued = false;
  const liftOut = () => {
    liftQueued = false;
    if (ended) return;
    const ids = frames.ids();
    try {
      doc.writeFollowingUp(() => liftForeignChildren(graph, new Set(ids), ids));
    } catch {
      // Not allowed to write now: the end lifts it out instead.
    }
  };
  const watch = (ids: readonly string[]) => {
    for (const id of ids)
      watches.push(
        graph.subscribeChildren(id, (children) => {
          if (children.length === 0 || liftQueued) return;
          liftQueued = true;
          // Subscribers must not write synchronously.
          queueMicrotask(liftOut);
        }),
      );
  };
  const unwatch = () => {
    for (const stop of watches.splice(0)) stop();
  };
  watch([first]);

  const abandoned = () =>
    cancelled || (!ended && graph.getNode(first) === undefined);

  const takeBack = () => {
    cancelled = true;
    unwatch();
    let removed = false;
    runAll([
      () => {
        // Only the import's own nodes: what the user put in them stays.
        frames.write(() =>
          removeOwnedNodes(graph, new Set(content.map((node) => node.id))),
        );
        if (removeShared) doc.writeOutsideHistory(removeShared);
        removed = true;
      },
      // Content that could not be taken back lands, for undo to take back.
      () => (removed ? action.discard() : action.commit()),
      releaseContentHistory,
      frames.remove,
      releaseHold,
      endShared,
    ]);
  };
  const cancel = () => {
    if (ended) return;
    ended = true;
    takeBack();
  };

  let told: PlaceholderLead = options.frame;
  /** Names the page frame after the content, unless the user named it. */
  const nameFrame = (name: string) => {
    if (graph.getNode(first)?.name === told.name)
      graph.updateNode(first, { name });
  };
  const describe = (lead: PlaceholderLead) => {
    const frame = graph.getNode(first);
    if (ended || !frame || holdings.length > 0) return;
    const own = frame.components.transform;
    const isSized = own.width !== told.width || own.height !== told.height;
    frames.write(() => {
      nameFrame(lead.name);
      if (!isSized)
        graph.updateComponent(first, 'transform', {
          x: Math.round(own.x + (own.width - lead.width) / 2),
          y: Math.round(own.y + (own.height - lead.height) / 2),
          width: lead.width,
          height: lead.height,
        });
    });
    told = lead;
  };

  const turnOf = (slices: ForestInsertSlices) => async () => {
    await slices.yield();
    if (abandoned()) throw new PlaceholderImportAbandoned();
  };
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
    const fonts = await prepareSourceFonts(ir.fonts ?? []);
    await turnOf(slices)();
    // The registry checks every image's bytes against its key: a large
    // import's images take longer than a frame, so they go in slices too,
    // all before any content refers to them.
    await registerResourcesInSlices(
      doc,
      ir,
      fonts,
      action,
      slices,
      turnOf(slices),
    );

    const { nodes } = importedPageNodes(irPage);
    const byId = new Map(nodes.map((node) => [node.id, node]));
    // Every top-level node is placed and held, declared root or not (a
    // definition beside a page); the first declared root sits in the frame.
    const lead = byId.get(irPage.rootIds[0] ?? '');
    const roots = [
      ...(lead ? [lead] : []),
      ...nodes.filter((node) => node.parentId === null && node !== lead),
    ];
    const anchor = roots[0]?.components.transform;
    const own = graph.getNode(first)!.components.transform;
    const shift = options.centered
      ? centering(
          own,
          roots.map((root) => root.components.transform),
        )
      : { x: 0, y: 0 };
    // Roots and further frames land on the page: the frame's world place.
    const at = getWorldTransform(graph, first);
    const held = { x: at.x + shift.x, y: at.y + shift.y };
    const landed = new Map<string, BaseNode>();
    const more: BaseNode[] = [];
    roots.forEach((root, index) => {
      const transform = root.components.transform;
      // Every root keeps its offset from the first, which sits in the frame.
      const x = held.x + transform.x - (anchor?.x ?? 0);
      const y = held.y + transform.y - (anchor?.y ?? 0);
      let placeholderId = first;
      if (index > 0) {
        const frame = placeholderNode({
          x,
          y,
          width: transform.width,
          height: transform.height,
          name: root.name,
        });
        more.push(frame);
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
    // Once the content is known, the page frame takes its size and name.
    if (roots[0]) {
      const { name, components } = roots[0];
      const { width, height } = components.transform;
      frames.write(() => {
        nameFrame(name);
        graph.updateComponent(first, 'transform', {
          x: own.x + shift.x,
          y: own.y + shift.y,
          width,
          height,
        });
      });
    }
    if (more.length > 0) {
      frames.add(more);
      watch(more.map((frame) => frame.id));
    }
    content = nodes.map((node) => landed.get(node.id) ?? node);
    source = ir;
    // One import at a time brings a definition, so each lands, and is undone, with its own.
    for (;;) {
      const other = sharedDefinitionsUnderWay(doc, ir);
      if (!other) break;
      await other;
    }
    if (ended) throw new PlaceholderImportAbandoned();
    endShared = bringDefinitions(doc, ir);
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
    hidden ||= options.hidden === true;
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
    releaseContent ??= doc.keepNodesOutOfHistory(
      content.map((node) => node.id),
    );
    const turn = turnOf(slices);
    await turn();
    const tokens = writeShared();
    await insertNodeForestInSlices(graph, nodes, {
      ...slices,
      write: (slice) =>
        action.write(() => {
          slice();
          if (hidden) hideWrittenRoots();
        }),
      yield: turn,
    });
    if (tokens) await bindContent(tokens, slices, turn);
  };

  /** What the content refers to but the document keeps for every page. */
  const writeShared = (): WrittenSourceTokens | undefined => {
    let tokens: WrittenSourceTokens | undefined;
    action.write(() => {
      const added = (source?.programs ?? []).filter(
        ({ id }) => !doc.programs.has(id),
      );
      // Set first: a refusal below still takes back what was written before it.
      removeShared = () => {
        tokens?.remove();
        for (const { id } of added) doc.programs.remove(id);
      };
      for (const program of added) doc.programs.upsert(program);
      if (source?.tokens)
        tokens = writeSourceTokens(doc.tokenStore, source.tokens);
    });
    return tokens;
  };

  const bindContent = async (
    tokens: WrittenSourceTokens,
    slices: ForestInsertSlices,
    turn: () => Promise<void>,
  ) => {
    const mutation = createWorkspaceMutationContext(doc);
    try {
      const steps = bindSourceTokens(
        doc,
        mutation.context,
        source!.tokens!,
        tokens,
        new Map(content.map((node) => [node.id, page.id])),
      );
      await turn();
      await writeInSlices(
        { budgetMs: slices.budgetMs, yield: turn, write: action.write },
        (more) => {
          let done: boolean | undefined;
          do done = steps.next().done;
          while (!done && more());
          return !done;
        },
      );
    } finally {
      mutation.close();
    }
  };

  const hideWrittenRoots = () => {
    for (const { rootId } of holdings)
      if (graph.getNode(rootId)?.components.appearance.visible)
        graph.updateComponent(rootId, 'appearance', { visible: false });
  };

  const hide = () => {
    if (ended || hidden) return;
    hidden = true;
    action.write(hideWrittenRoots);
  };

  /** Place a root where its frame is, writing only what changed. */
  const moveToFrame = (rootId: string, placeholderId: string) => {
    const rootNode = graph.getNode(rootId);
    const frameNode = graph.getNode(placeholderId);
    if (!rootNode || !frameNode) return;
    const root = rootNode.components.transform;
    // A root outside its frame's container sits on the page: the world place.
    const frame =
      rootNode.parentId === frameNode.parentId
        ? frameNode.components.transform
        : getWorldTransform(graph, placeholderId);
    if (root.x === frame.x && root.y === frame.y) return;
    graph.updateComponent(rootId, 'transform', { x: frame.x, y: frame.y });
  };

  const align = () => {
    if (ended || abandoned()) return;
    action.write(() => {
      for (const { placeholderId, rootId } of holdings)
        moveToFrame(rootId, placeholderId);
    });
  };

  const holdingRoots = () => holdings.map((holding) => holding.rootId);

  /** The content in its frames' places: the import's one undo step. */
  const showContent = (shown: Map<string, string>) => {
    for (const { placeholderId, rootId, visible } of holdings) {
      const root = graph.getNode(rootId);
      const placeholder = graph.getNode(placeholderId);
      // A placeholder the user deleted takes its content with it.
      if (!placeholder) {
        if (root) graph.removeNode(rootId);
        continue;
      }
      if (!root) continue;
      // Into the container the user moved its frame to, at the frame's
      // place. On the page itself it moves only past someone else's node:
      // moving it again would lay the whole page out anew.
      const parentId = placeholder.parentId;
      const parent = parentId ? graph.getNode(parentId) : undefined;
      if (parent && canAcceptChildInGraph(graph, parent, root)) {
        const index = graph.getChildIds(parentId!).indexOf(placeholderId);
        graph.moveNode(rootId, parentId, index);
      } else if (parentId === null && root.parentId === null) {
        const siblings = graph.getChildIds(null);
        const from = siblings.indexOf(placeholderId);
        const to = siblings.indexOf(rootId);
        const own = new Set([...frames.ids(), ...holdingRoots()]);
        const between = siblings.slice(
          Math.min(from, to) + 1,
          Math.max(from, to),
        );
        if (between.some((id) => !own.has(id)))
          graph.moveNode(rootId, null, from);
      }
      moveToFrame(rootId, placeholderId);
      // The content keeps its own name, or takes the one the user gave its frame.
      if (root.name !== placeholder.name)
        graph.updateNode(rootId, { name: placeholder.name });
      if (hidden) graph.updateComponent(rootId, 'appearance', { visible });
      shown.set(placeholderId, rootId);
    }
  };

  const reveal = (): ReadonlyMap<string, string> | null => {
    if (ended) return null;
    if (abandoned()) {
      cancel();
      return null;
    }
    ended = true;
    unwatch();
    const shown = new Map<string, string>();
    // The content lands as one entry; the frames go outside history, so
    // neither undo nor redo shows one again. What the user put into a frame
    // meanwhile stays where it is.
    try {
      action.write(() => showContent(shown));
    } catch (error) {
      // Content that cannot show never lands hidden: it is taken back.
      try {
        takeBack();
      } catch {
        // The failure to show is the one reported.
      }
      throw error;
    }
    runAll([
      action.commit,
      releaseContentHistory,
      frames.remove,
      releaseHold,
      endShared,
    ]);
    return shown;
  };

  return {
    placeholderIds: () => frames.ids(),
    contentRootIds: () => holdings.map((holding) => holding.rootId),
    abandoned,
    describe,
    place,
    write,
    align,
    hide,
    reveal,
    cancel,
  };
}
