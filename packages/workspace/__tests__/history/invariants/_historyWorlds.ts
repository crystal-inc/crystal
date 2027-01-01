/**
 * Two lockstep "worlds" for the history differential test.
 *
 * Each world is a local document plus a remote peer (a second Y.Doc, synced
 * by explicit update exchange). Both worlds start from the same bytes, with
 * the same client ids, and receive the same action stream with the same
 * randomness, so until an undo or redo they are byte-identical. In the
 * `yjs` world `Y.UndoManager` performs undo (production; the history manager
 * shadows it); in the `history` world the history manager performs it. After
 * every step both local documents must hold the same document.
 *
 * Why two worlds rather than one document plus a clone: Yjs keeps the
 * "this item was restored as that one" links (`Item.redone`) in memory only,
 * so a clone made from encoded bytes cannot undo a text edit made before a
 * restore. Running the history manager on its own document is also exactly
 * the trajectory production runs: its redo entries are its own.
 */
import * as Y from 'yjs';
import { setIdGenerator } from '@repo/shared';
import { createNode, setPlainTextOnYFragment } from '@repo/engine/nodes';
import { parseTokenId } from '@repo/engine/tokens';
import type { SceneGraph } from '@repo/engine/scene';
import type { WorkspaceDoc } from '../../../src/design-document/WorkspaceDoc';
import { WorkspaceTesting } from '../../../src/testing';
import { YjsOracleUndo } from './_yjsUndoOracle';
import { differs, predict } from './_historyPrediction';

export const LOCAL_IDS = ['n0', 'n1', 'n2', 'n3', 'n4', 'n5'] as const;
export const REMOTE_IDS = ['r0', 'r1'] as const;
export const ALL_IDS = [...LOCAL_IDS, ...REMOTE_IDS] as const;
export const PAGE_IDS = ['p1', 'p2'] as const;
export const SET_IDS = ['s1', 's2'] as const;
export const TOKEN_IDS = ['t1', 't2', 't3'] as const;

export type NodeId = (typeof ALL_IDS)[number];

/** A write either peer can make. */
export type Edit =
  | { kind: 'addRect'; id: NodeId; parent: NodeId | null }
  | { kind: 'addText'; id: NodeId; text: string }
  | { kind: 'move'; target: NodeId; x: number }
  | { kind: 'rename'; target: NodeId; name: string }
  | { kind: 'reparent'; target: NodeId; parent: NodeId | null }
  | { kind: 'addFill'; target: NodeId; color: number }
  | { kind: 'editFill'; target: NodeId; color: number }
  | { kind: 'replaceFills'; target: NodeId; color: number }
  | { kind: 'remove'; target: NodeId }
  | { kind: 'textSet'; target: NodeId; text: string }
  | { kind: 'textBold'; target: NodeId; bold: boolean }
  | { kind: 'type'; target: NodeId; chars: string; at: number }
  | { kind: 'addPage'; id: (typeof PAGE_IDS)[number] }
  | { kind: 'renamePage'; id: (typeof PAGE_IDS)[number]; name: string }
  | { kind: 'removePage'; id: (typeof PAGE_IDS)[number] }
  | { kind: 'pageNode'; id: (typeof PAGE_IDS)[number]; x: number }
  | { kind: 'addSet'; id: (typeof SET_IDS)[number] }
  | { kind: 'renameSet'; id: (typeof SET_IDS)[number]; name: string }
  | {
      kind: 'setToken';
      set: (typeof SET_IDS)[number];
      token: (typeof TOKEN_IDS)[number];
      value: number;
    }
  | { kind: 'removeToken'; token: (typeof TOKEN_IDS)[number] }
  | { kind: 'meta'; size: number };

export type Action =
  | { kind: 'local'; edit: Edit }
  /** A labelled atomic action holding several edits. */
  | { kind: 'atomic'; edits: Edit[] }
  /** An atomic action that writes, then throws (rolled back). */
  | { kind: 'failing'; edits: Edit[] }
  /** Untracked typing-style writes (coalesce by time, no atomic). */
  | { kind: 'raw'; edit: Edit }
  | { kind: 'editing'; target: NodeId | null }
  | { kind: 'undo' }
  | { kind: 'redo' }
  | { kind: 'wait'; ms: number }
  | { kind: 'remote'; edit: Edit }
  | { kind: 'pull' }
  | { kind: 'push' };

export interface World {
  readonly name: 'yjs' | 'history';
  readonly local: WorkspaceDoc;
  readonly remote: WorkspaceDoc;
  /**
   * Set once `Y.UndoManager` has produced one of its two known defects in
   * this world (see `history-semantics.test.ts`). The history manager does
   * not reproduce them, so the worlds deliberately part from there on.
   */
  readonly yjsDefect: { current: string | null };
}

/** `clientIds`: which of two concurrent writes Yjs puts first depends on them. */
export async function createWorlds(
  clientIds = { local: 1, remote: 2 },
): Promise<{ yjs: World; history: World }> {
  // The seed writes under a client id neither peer uses: a peer receiving
  // its own id from elsewhere would reassign itself a random one.
  const seed = await WorkspaceTesting.open({
    workspaceId: 'history',
    clientId: 99,
  });
  await deterministic(0, () => seedScene(seed));
  const update = Y.encodeStateAsUpdate(seed.ydoc);
  await seed.destroy();
  const open = (clientId: number) =>
    WorkspaceTesting.openFromUpdate(
      { workspaceId: 'history', clientId },
      update,
    );
  const yjs: World = {
    name: 'yjs',
    local: await WorkspaceTesting.openFromUpdate(
      { workspaceId: 'history', clientId: clientIds.local },
      update,
      YjsOracleUndo.factory,
    ),
    remote: await open(clientIds.remote),
    yjsDefect: { current: null },
  };
  const history: World = {
    name: 'history',
    local: await open(clientIds.local),
    remote: await open(clientIds.remote),
    yjsDefect: { current: null },
  };
  watchYjsDefects(yjs);
  return { yjs, history };
}

/** The `Y.UndoManager` oracle of the `yjs` world. */
export function oracleOf(world: World): YjsOracleUndo {
  if (!(world.local.undo instanceof YjsOracleUndo))
    throw new Error(`${world.name} world has no Y.UndoManager oracle`);
  return world.local.undo;
}

/** Items `transaction` created, without splitting any. */
function createdItems(transaction: Y.Transaction): Y.Item[] {
  const items: Y.Item[] = [];
  transaction.afterState.forEach((end, client) => {
    const start = transaction.beforeState.get(client) ?? 0;
    const structs = transaction.doc.store.clients.get(client) ?? [];
    for (let index = structs.length - 1; index >= 0; index -= 1) {
      const struct = structs[index]!;
      if (struct.id.clock + struct.length <= start) break;
      if (struct instanceof Y.Item && struct.id.clock < end) items.push(struct);
    }
  });
  return items;
}

/**
 * Watch the Yjs world for the `Y.UndoManager` defect the history manager
 * deliberately does not share: a peer wrote into an entity this document had
 * removed, and undo later restored that entity: Yjs refuses to restore every
 * key the peer touched, leaving the entity without them (a node without
 * `transform:x`).
 */
function watchYjsDefects(world: World): void {
  const tainted = new Set<Y.Item>();
  world.local.ydoc.on('afterTransaction', (transaction: Y.Transaction) => {
    const fromUndo = transaction.origin === oracleOf(world).manager;
    if (transaction.local && !fromUndo) return;
    for (const item of createdItems(transaction)) {
      const parent = (item.parent as Y.AbstractType<unknown>)._item;
      if (
        !transaction.local &&
        parent?.deleted &&
        !Y.isDeleted(transaction.deleteSet, parent.id)
      )
        tainted.add(parent);
    }
    if (fromUndo)
      for (const item of tainted)
        if (item.redone !== null)
          world.yjsDefect.current ??=
            'undo restored an entity a peer wrote into';
  });
}

/**
 * A starting document both peers already share, so most actions land on
 * something: a frame `n0` holding a filled rect `n1`, a text `n2` and a
 * filled rect `n3` at the root, a second page `p1`, and a Token Set `s1`
 * with Token `t1`.
 */
function seedScene(doc: WorkspaceDoc): void {
  doc.ydoc.transact(() => {
    applyEdit(doc, { kind: 'addRect', id: 'n0', parent: null });
    applyEdit(doc, { kind: 'addRect', id: 'n1', parent: 'n0' });
    applyEdit(doc, { kind: 'addFill', target: 'n1', color: 3 });
    applyEdit(doc, { kind: 'addText', id: 'n2', text: 'hello' });
    applyEdit(doc, { kind: 'addRect', id: 'n3', parent: 'n0' });
    applyEdit(doc, { kind: 'reparent', target: 'n3', parent: null });
    applyEdit(doc, { kind: 'addFill', target: 'n3', color: 5 });
    applyEdit(doc, { kind: 'addPage', id: 'p1' });
    applyEdit(doc, { kind: 'pageNode', id: 'p1', x: 1 });
    applyEdit(doc, { kind: 'addSet', id: 's1' });
    applyEdit(doc, { kind: 'setToken', set: 's1', token: 't1', value: 4 });
  }, 'seed');
}

export async function destroyWorlds(...worlds: World[]): Promise<void> {
  for (const world of worlds) {
    await world.local.destroy();
    await world.remote.destroy();
  }
}

/** Run `fn` with deterministic ids and `Math.random` derived from `seed`. */
export async function deterministic<T>(
  seed: number,
  fn: () => Promise<T> | T,
): Promise<T> {
  const random = Math.random;
  let state = (seed * 2654435761) >>> 0 || 1;
  Math.random = () => {
    state = (state * 1103515245 + 12345) >>> 0;
    return (state >>> 8) / 0x1000000;
  };
  let counter = 0;
  setIdGenerator(() => `g${seed}-${(counter += 1)}`);
  try {
    return await fn();
  } finally {
    Math.random = random;
  }
}

function sync(from: WorkspaceDoc, to: WorkspaceDoc): void {
  const update = Y.encodeStateAsUpdate(from.ydoc, Y.encodeStateVector(to.ydoc));
  WorkspaceTesting.applyYUpdate(to, update);
}

function mainGraph(doc: WorkspaceDoc): SceneGraph {
  return doc.getPages()[0]!.sceneGraph;
}

const PALETTE = (value: number) => ({
  r: (value % 7) / 7,
  g: (value % 11) / 11,
  b: (value % 13) / 13,
  a: 1,
});

function solid(value: number) {
  return {
    paint: { type: 'solid' as const, color: PALETTE(value) },
    opacity: 1,
    visible: true,
  };
}

function textBody(graph: SceneGraph, id: string): Y.XmlText | null {
  const fragment = graph.textBodyFragment(id);
  const paragraph = fragment?.get(0);
  if (!(paragraph instanceof Y.XmlElement)) return null;
  const text = paragraph.get(0);
  return text instanceof Y.XmlText ? text : null;
}

/** Apply one edit to `doc`; a stale target is skipped (in both worlds alike). */
export function applyEdit(doc: WorkspaceDoc, edit: Edit): void {
  const graph = mainGraph(doc);
  const has = (id: string | null) =>
    id === null || graph.getNode(id) !== undefined;
  switch (edit.kind) {
    case 'addRect': {
      if (has(edit.id) || !has(edit.parent)) return;
      const parent = edit.parent === null ? null : graph.getNode(edit.parent)!;
      if (parent && parent.type !== 'frame') return;
      const node = createNode(edit.parent === null ? 'frame' : 'rect', {
        transform: { x: 10, y: 10, width: 40, height: 30 },
      });
      graph.addNode(
        { ...node, id: edit.id, name: edit.id },
        edit.parent ?? undefined,
      );
      return;
    }
    case 'addText': {
      if (has(edit.id)) return;
      const node = createNode('text', {
        transform: { x: 5, y: 5, width: 100, height: 20 },
      });
      graph.addNode({ ...node, id: edit.id, name: edit.id });
      graph.editTextBody(edit.id, (body) => body.setPlainText(edit.text));
      return;
    }
    case 'move':
      if (!has(edit.target)) return;
      graph.updateComponent(edit.target, 'transform', { x: edit.x });
      return;
    case 'rename':
      if (!has(edit.target)) return;
      graph.updateNode(edit.target, { name: edit.name });
      return;
    case 'reparent': {
      if (!has(edit.target) || !has(edit.parent) || edit.target === edit.parent)
        return;
      const parent = edit.parent === null ? null : graph.getNode(edit.parent)!;
      if (parent && parent.type !== 'frame') return;
      if (
        edit.parent !== null &&
        graph.getAncestors(edit.parent).some((node) => node.id === edit.target)
      )
        return;
      graph.moveNode(edit.target, edit.parent);
      return;
    }
    case 'addFill':
      if (!has(edit.target)) return;
      graph.insertCollectionItem(edit.target, 'fills', solid(edit.color));
      return;
    case 'editFill': {
      const first = graph.getNode(edit.target)?.components.fills?.fills[0] as
        { referenceId?: string } | undefined;
      if (!first?.referenceId) return;
      graph.updateCollectionItem(edit.target, 'fills', first.referenceId, {
        opacity: (edit.color % 10) / 10,
      });
      return;
    }
    case 'replaceFills':
      if (!has(edit.target)) return;
      graph.replaceCollectionItems(edit.target, 'fills', [
        solid(edit.color),
        solid(edit.color + 1),
      ]);
      return;
    case 'remove':
      if (!has(edit.target)) return;
      graph.removeNode(edit.target);
      return;
    case 'textSet':
      if (!graph.textBodyFragment(edit.target)) return;
      graph.editTextBody(edit.target, (body) => body.setPlainText(edit.text));
      return;
    case 'textBold':
      if (!graph.textBodyFragment(edit.target)) return;
      graph.editTextBody(edit.target, (body) =>
        body.applyMark('fontWeight', edit.bold ? 700 : 400),
      );
      return;
    case 'type': {
      const text = textBody(graph, edit.target);
      if (!text) {
        const fragment = graph.textBodyFragment(edit.target);
        if (fragment) setPlainTextOnYFragment(fragment, edit.chars);
        return;
      }
      text.insert(Math.min(edit.at, text.length), edit.chars);
      return;
    }
    case 'addPage':
      if (doc.getPage(edit.id)) return;
      doc.addPage(edit.id, { id: edit.id });
      return;
    case 'renamePage':
      if (!doc.getPage(edit.id)) return;
      doc.renamePage(edit.id, edit.name);
      return;
    case 'removePage':
      if (!doc.getPage(edit.id)) return;
      doc.removePage(edit.id);
      return;
    case 'pageNode': {
      const page = doc.getPage(edit.id);
      if (!page) return;
      const pageGraph = page.sceneGraph;
      if (pageGraph.getNode(`${edit.id}-n`))
        pageGraph.updateComponent(`${edit.id}-n`, 'transform', { x: edit.x });
      else
        pageGraph.addNode({
          ...createNode('rect', {
            transform: { x: edit.x, y: 0, width: 10, height: 10 },
          }),
          id: `${edit.id}-n`,
        });
      return;
    }
    case 'addSet':
      if (doc.tokenStore.getSet(edit.id)) return;
      doc.tokenStore.addSet({ id: edit.id, name: edit.id, tokens: {} });
      return;
    case 'renameSet':
      if (!doc.tokenStore.getSet(edit.id)) return;
      doc.tokenStore.updateSet(edit.id, { name: edit.name });
      return;
    case 'setToken': {
      if (!doc.tokenStore.getSet(edit.set)) return;
      const id = parseTokenId(edit.token);
      const existing = doc.tokenStore.getToken(id);
      if (existing && existing.setId !== edit.set) return;
      doc.tokenStore.setToken(edit.set, id, {
        id,
        setId: edit.set,
        path: `size.${edit.token}`,
        name: `size.${edit.token}`,
        type: 'number',
        value: { type: 'number', source: String(edit.value) },
      });
      return;
    }
    case 'removeToken': {
      const id = parseTokenId(edit.token);
      if (!doc.tokenStore.getToken(id)) return;
      doc.tokenStore.removeToken(id);
      return;
    }
    case 'meta':
      doc.ydoc.getMap('meta').set('baseFontSize', edit.size);
      return;
  }
}

/** Run one action in one world. Errors from the action itself are swallowed
 * identically in both worlds; only state is compared. */
export async function runAction(world: World, action: Action): Promise<void> {
  const doc = world.local;
  switch (action.kind) {
    case 'local':
      await doc.atomic(action.edit.kind, () => applyEdit(doc, action.edit));
      return;
    case 'atomic':
      await doc.atomic('Batch', () => {
        for (const edit of action.edits) applyEdit(doc, edit);
      });
      return;
    case 'failing':
      await doc
        .atomic('Failing', () => {
          for (const edit of action.edits) applyEdit(doc, edit);
          throw new Error('rejected');
        })
        .catch(() => undefined);
      return;
    case 'raw':
      // A tracked transaction outside any action: what a ProseMirror binding
      // writes per keystroke.
      doc.ydoc.transact(() => applyEdit(doc, action.edit), doc);
      return;
    case 'editing':
      if (action.target !== null && !mainGraph(doc).getNode(action.target))
        return;
      await doc.atomic('Enter editing', () =>
        doc.setLocalEditingNodeId(action.target),
      );
      return;
    case 'undo':
      await doc.undo.undoAsync();
      return;
    case 'redo':
      await doc.undo.redoAsync();
      return;
    case 'wait':
      return;
    case 'remote':
      world.remote.ydoc.transact(
        () => applyEdit(world.remote, action.edit),
        'peer',
      );
      return;
    case 'pull':
      sync(world.remote, doc);
      return;
    case 'push':
      sync(doc, world.remote);
      return;
  }
}

function normalize(value: unknown): unknown {
  if (value instanceof Y.XmlFragment) return { body: value.toJSON() };
  if (value instanceof Uint8Array) return [...value];
  if (Array.isArray(value)) return value.map(normalize);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort())
      out[key] = normalize((value as Record<string, unknown>)[key]);
    return out;
  }
  return value;
}

/** Everything a user can see of the document, plus this view's editing target. */
export function documentState(doc: WorkspaceDoc): unknown {
  const pages = doc.getPages().map((page) => {
    const graph = page.sceneGraph;
    const nodes = [...graph.getAllNodes().values()]
      .sort((a, b) => (a.id < b.id ? -1 : 1))
      .map((node) => ({
        ...node,
        components: {
          ...node.components,
          text: node.components.text
            ? { ...node.components.text, doc: graph.readTextBody(node.id) }
            : undefined,
        },
        children: graph.getChildIds(node.id),
      }));
    return { id: page.id, name: page.name, roots: graph.getRootIds(), nodes };
  });
  const sets = [...doc.tokenStore.getSets().values()].map((set) => ({
    id: set.id,
    name: set.name,
    tokens: Object.values(set.tokens)
      .map((token) => ({ path: token.path, value: token.value }))
      .sort((a, b) => (a.path < b.path ? -1 : 1)),
  }));
  return normalize({
    pages,
    sets,
    order: doc.tokenStore.getSetOrder(),
    meta: doc.ydoc.getMap('meta').get('baseFontSize'),
    editing: doc.getLocalEditingNodeId(),
  });
}

export function historyState(doc: WorkspaceDoc): unknown {
  return {
    undo: doc.undo.undoStackLength,
    canRedo: doc.undo.canRedo(),
    undoLabel: doc.undo.peekUndoLabel(),
    redoLabel: doc.undo.peekRedoLabel(),
  };
}

/**
 * Run one action in both worlds. For an undo / redo, judge first what the
 * history manager will do with its top entry, and with the ones below it that
 * it reaches when the entries above change nothing, then whether the oracle
 * did the same (`ruleDifference`: a documented, intended difference).
 */
export async function runInBoth(
  yjs: World,
  history: World,
  action: Action,
  seed: number,
): Promise<{ ruleDifference: boolean }> {
  const kind = action.kind;
  const manager = history.local.undo.history;
  // Newest first, as undo and redo reach them.
  const entries =
    kind === 'undo'
      ? [...manager.undoEntries()].reverse()
      : kind === 'redo'
        ? [...manager.redoEntries()].reverse()
        : [];
  const target = history.local.undo.target;
  // The top entry always; an older one only below entries that write nothing.
  const reached: ReturnType<typeof predict>[] = [];
  for (const entry of entries) {
    const predictions = predict(entry.steps, target);
    reached.push(predictions);
    if (predictions.some((prediction) => prediction.writes)) break;
  }
  const depth = () => (kind === 'undo' ? manager.undoDepth : manager.redoDepth);
  const depthBefore = depth();
  const oracleItems =
    entries.length === 0
      ? []
      : [
          ...(kind === 'undo'
            ? oracleOf(yjs).undoEntries()
            : oracleOf(yjs).redoEntries()),
        ].reverse();
  await deterministic(seed, () => runAction(yjs, action));
  let ruleDifference = false;
  let oracleSkipped = false;
  if (entries.length > 0) {
    const oracle = oracleOf(yjs);
    const popped = oracle.lastAction?.popped ?? null;
    for (const [index, predictions] of reached.entries()) {
      const undone = popped !== null && popped === oracleItems[index];
      ruleDifference ||= differs(predictions, undone, oracle.target);
      if (undone) break;
      // Skipped: it dropped its top item, whether it reached an older one or,
      // with none left that changes anything, emptied its stack.
      if (index === 0) oracleSkipped = oracle.lastAction?.top != null;
    }
  }
  await deterministic(seed, () => runAction(history, action));
  // A dead entry a write outside history replaced is consumed as its own step
  // (`HistoryManager.pop`), where the oracle skips past it to an older one.
  if (
    !ruleDifference &&
    oracleSkipped &&
    !reached[0]!.some((prediction) => prediction.writes) &&
    depth() === depthBefore - 1
  )
    ruleDifference = true;
  return { ruleDifference };
}
