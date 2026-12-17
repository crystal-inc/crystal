/**
 * Two lockstep worlds for the compact scene-graph differential test.
 *
 * `yjs`: the production `SceneGraph` over a Y.Doc, its history recorded by
 * `attachYjsHistoryRecorder` and inverted by `YjsHistoryTarget`; a remote peer
 * is a second Y.Doc, synced by explicit update exchange.
 *
 * `compact`: `CompactSceneGraph` over a `CompactDocument`, history recorded
 * and inverted natively; a remote peer is a second `CompactDocument`, and an
 * in-memory server orders, validates (`applyOps`) and answers every batch.
 *
 * Both worlds drive the same `HistoryManager`, the same clock, the same id
 * generator and the same `Math.random` sequence per action, so their reads,
 * change facts, journals, subscriptions, hooks and undo / redo results must
 * agree after every action.
 */
import * as Y from 'yjs';
import { setIdGenerator, uniformValue } from '@repo/shared';
import {
  applyOps,
  CompactDocumentState,
  decodeSnapshot,
  encodeSnapshot,
  type ClientBatch,
  type Rejection,
} from '@repo/document-ops';
import { SceneGraph, type SceneGraphLike } from '@repo/engine/scene';
import {
  attachCompactHistoryRecorder,
  CompactDocument,
  CompactHistoryTarget,
  CompactSceneGraph,
} from '@repo/engine/compact';
import {
  attachYjsHistoryRecorder,
  mergeYjsTextChanges,
  YjsHistoryTarget,
  type HistoryTarget,
} from '@repo/engine/history';
import type { SceneChangeFact } from '@repo/engine/scene';
import type { BaseNode, NodeType } from '@repo/engine/nodes';
import { createNode, textFragmentToPmJson } from '@repo/engine/nodes';
import { HistoryManager } from '../../../src/history/HistoryManager';

export const LOCAL_CLIENT = 101;
export const REMOTE_CLIENT = 202;
export const PAGE_ID = 'page';

/** Which peer made a node: only its maker edits it (no write conflicts). */
export const ownerOf = (id: string): 'local' | 'remote' =>
  id.startsWith('r') ? 'remote' : 'local';

export type Ref = number;

/** A write. Refs pick among the live nodes the peer may edit. */
export type Edit =
  | {
      kind: 'add';
      id: string;
      type: 'rect' | 'frame' | 'text';
      parent: Ref | null;
      index: number | null;
      fill: boolean;
    }
  | { kind: 'remove'; target: Ref }
  | { kind: 'removeLeaf'; target: Ref }
  | { kind: 'move'; target: Ref; parent: Ref | null; index: number | null }
  | { kind: 'reorder'; parent: Ref | null }
  | { kind: 'position'; target: Ref; x: number; y: number | null }
  | { kind: 'size'; target: Ref; width: number }
  | { kind: 'rotate'; target: Ref; rotation: number }
  | { kind: 'opacity'; target: Ref; value: number }
  | { kind: 'visible'; target: Ref; value: boolean }
  | { kind: 'rename'; target: Ref; name: string }
  | { kind: 'cornerRadius'; target: Ref; value: number }
  | { kind: 'prototype'; target: Ref; frame: Ref; flow: string | null }
  | { kind: 'removePrototype'; target: Ref }
  | { kind: 'removeCornerRadius'; target: Ref }
  | { kind: 'addFill'; target: Ref; color: number; index: number | null }
  | { kind: 'updateFill'; target: Ref; opacity: number }
  | { kind: 'removeFill'; target: Ref }
  | { kind: 'replaceFills'; target: Ref; color: number }
  | { kind: 'clearFillBlend'; target: Ref }
  | { kind: 'valueSource'; target: Ref; path: string | null }
  | { kind: 'themeOverride'; target: Ref; mode: string | null }
  | {
      kind: 'componentProperty';
      target: Ref;
      defId: string;
      value: string | null;
    }
  | { kind: 'text'; target: Ref; text: string }
  | { kind: 'type'; target: Ref; chars: string; at: number }
  | { kind: 'bold'; target: Ref; bold: boolean }
  | {
      kind: 'autoResize';
      target: Ref;
      value: 'auto-both' | 'auto-height' | 'fixed';
    }
  | { kind: 'removeText'; target: Ref }
  | { kind: 'batch'; edits: readonly Edit[] };

export type Action =
  | { kind: 'local'; edit: Edit }
  | { kind: 'remote'; edit: Edit }
  | { kind: 'undo' }
  | { kind: 'redo' }
  | { kind: 'burst'; edit: Edit }
  | { kind: 'sync' }
  | { kind: 'deliverRemote' };

/** What one graph published, normalized for comparison. */
export interface Observation {
  readonly batches: string[];
  readonly facts: string[];
  readonly hooks: string[];
  readonly structure: string[];
  readonly rootChildren: string[];
  readonly nodeEvents: string[];
}

interface Peer {
  readonly graph: SceneGraphLike & {
    subscribeAll: SceneGraph['subscribeAll'];
    subscribeStructure: SceneGraph['subscribeStructure'];
    subscribeChildren: SceneGraph['subscribeChildren'];
    subscribeNode: SceneGraph['subscribeNode'];
    setHooks: SceneGraph['setHooks'];
  };
  readonly observation: Observation;
}

export interface World {
  readonly name: 'yjs' | 'compact';
  readonly local: Peer;
  readonly remote: Peer;
  readonly history: HistoryManager;
  readonly target: HistoryTarget;
  sync(): void;
  deliverRemote(): void;
  readonly rejections: Rejection[];
  destroy(): void;
}

export const LOCAL_ORIGIN = Object.freeze({ kind: 'local-test' });

/** Reads taken inside batches, per graph (compared like everything else). */
export const midBatchReads = new WeakMap<SceneGraphLike, string[]>();
const REMOTE_ORIGIN = Object.freeze({ kind: 'remote-test' });
const SYNC_ORIGIN = Object.freeze({ kind: 'sync' });

function emptyObservation(): Observation {
  return {
    batches: [],
    facts: [],
    hooks: [],
    structure: [],
    rootChildren: [],
    nodeEvents: [],
  };
}

export function clearObservation(observation: Observation): void {
  for (const list of Object.values(observation)) (list as string[]).length = 0;
}

const factKey = (fact: SceneChangeFact, coarseBodies: boolean): string =>
  JSON.stringify(
    // A RECEIVING Yjs peer reports a body edit as "unknown" (`content`, no
    // formats) whenever the body's carrier was replaced since it last read it
    // (a restore re-creates the carrier); the compact body document outlives
    // a restore and still knows what the edit did. Receivers compare body
    // edits at that precision: an edit, of some kind.
    coarseBodies && fact.kind === 'textBody' && !fact.replaced
      ? { ...fact, content: true, formats: [] }
      : fact,
    (key, value) =>
      key === 'formats' ? [...(value as string[])].sort() : value,
  );

function observe(
  graph: Peer['graph'],
  observation: Observation,
  coarseBodies = false,
): void {
  graph.subscribeAll(
    (dirty, batch) => {
      observation.batches.push(
        JSON.stringify({
          dirty: [...dirty].sort(),
          transformOnly: batch.transformOnly,
          source: batch.source.kind,
        }),
      );
      observation.facts.push(
        JSON.stringify(
          [
            ...new Set(batch.facts.map((fact) => factKey(fact, coarseBodies))),
          ].sort(),
        ),
      );
    },
    { causal: true },
  );
  graph.subscribeStructure((change) =>
    observation.structure.push(
      JSON.stringify({
        added: [...change.added].sort(),
        removed: [...change.removed].sort(),
      }),
    ),
  );
  graph.subscribeChildren(null, (ids) =>
    observation.rootChildren.push(ids.join(',')),
  );
  graph.setHooks({
    onNodeAdded: (node) => observation.hooks.push(`added ${node.id}`),
    onNodeRemoved: (id) => observation.hooks.push(`removed ${id}`),
    onComponentChanged: (id, key) =>
      observation.hooks.push(`component ${id} ${key}`),
    onNodeMetadataChanged: (id) => observation.hooks.push(`metadata ${id}`),
    onNodeReparented: (id, from, to) =>
      observation.hooks.push(`reparented ${id} ${from} ${to}`),
  });
}

function makeHistory(target: HistoryTarget): HistoryManager {
  return new HistoryManager({
    mergeText: mergeYjsTextChanges,
    target,
    now: () => clock.now,
  });
}

export const clock = { now: 1_000_000 };

// --- Yjs world ---------------------------------------------------------------

function yjsPeer(
  clientID: number,
  origin: unknown,
  receiver = false,
): { doc: Y.Doc; peer: Peer } {
  const doc = new Y.Doc({ gc: false });
  doc.clientID = clientID;
  const nodes = doc.getMap<Y.Map<unknown>>('nodes');
  const graph = new SceneGraph(doc, nodes, origin);
  const observation = emptyObservation();
  observe(graph, observation, receiver);
  return { doc, peer: { graph, observation } };
}

export function createYjsWorld(): World {
  const local = yjsPeer(LOCAL_CLIENT, LOCAL_ORIGIN);
  const remote = yjsPeer(REMOTE_CLIENT, REMOTE_ORIGIN, true);
  const toRemote: Uint8Array[] = [];
  const toLocal: Uint8Array[] = [];
  local.doc.on('update', (update: Uint8Array, origin: unknown) => {
    if (origin !== SYNC_ORIGIN) toRemote.push(update);
  });
  remote.doc.on('update', (update: Uint8Array, origin: unknown) => {
    if (origin !== SYNC_ORIGIN) toLocal.push(update);
  });
  const roots = new Map([
    ['nodes', local.doc.getMap('nodes') as unknown as Y.AbstractType<unknown>],
  ]);
  const target = new YjsHistoryTarget(local.doc, roots as never);
  const history = makeHistory(target);
  const detach = attachYjsHistoryRecorder(local.doc, {
    roots: roots as never,
    accepts: () => true,
    onBatch: (batch, transaction) => {
      if (!transaction.local) history.recordForeign(batch);
      else if (transaction.origin === history.origin)
        history.recordHistory(batch);
      else if (transaction.origin === LOCAL_ORIGIN && batch.steps.length > 0)
        history.recordTracked(batch);
    },
  });
  return {
    name: 'yjs',
    local: local.peer,
    remote: remote.peer,
    history,
    target,
    rejections: [],
    sync() {
      for (const update of toLocal.splice(0))
        Y.applyUpdate(local.doc, update, SYNC_ORIGIN);
      for (const update of toRemote.splice(0))
        Y.applyUpdate(remote.doc, update, SYNC_ORIGIN);
    },
    deliverRemote() {
      for (const update of toLocal.splice(0))
        Y.applyUpdate(local.doc, update, SYNC_ORIGIN);
    },
    destroy() {
      detach();
      history.destroy();
      local.doc.destroy();
      remote.doc.destroy();
    },
  };
}

// --- Compact world -------------------------------------------------------------

/** An in-memory server: orders, validates and answers batches. */
export class TestServer {
  readonly state = new CompactDocumentState();
  seq = 0;
  private readonly queue: { client: string; batch: ClientBatch }[] = [];
  private readonly clients = new Map<string, CompactDocument>();
  readonly rejections: Rejection[] = [];

  attach(client: string, doc: CompactDocument): void {
    this.clients.set(client, doc);
  }

  submit(client: string, batch: ClientBatch): void {
    this.queue.push({ client, batch });
  }

  /** Process queued batches (only `client`'s when given), answering each. */
  process(client?: string): void {
    const remaining: { client: string; batch: ClientBatch }[] = [];
    for (const entry of this.queue.splice(0)) {
      if (client !== undefined && entry.client !== client) {
        remaining.push(entry);
        continue;
      }
      const seq = this.seq + 1;
      const result = applyOps(this.state, entry.batch, seq);
      if (result.status === 'rejected') {
        this.rejections.push(result.rejection);
        this.clients
          .get(entry.client)
          ?.reject(entry.batch.opId, result.rejection);
        continue;
      }
      this.seq = seq;
      for (const [name, doc] of this.clients) {
        if (name === entry.client) doc.acknowledge(entry.batch.opId, seq);
        else
          doc.applyRemote({
            seq,
            opId: entry.batch.opId,
            actorId: entry.client,
            ops: entry.batch.ops,
          });
      }
    }
    this.queue.push(...remaining);
  }
}

function compactPeer(
  server: TestServer,
  name: string,
  clientID: number,
  origin: unknown,
  receiver = false,
) {
  const state = decodeSnapshot(encodeSnapshot(server.state, { clocks: true }));
  const doc = new CompactDocument(state, {
    clientID,
    outbox: { send: (batch) => server.submit(name, batch) },
  });
  server.attach(name, doc);
  const graph = new CompactSceneGraph(doc, PAGE_ID, { origin });
  const observation = emptyObservation();
  observe(graph, observation, receiver);
  return { doc, peer: { graph, observation } as Peer };
}

export function createCompactWorld(): World {
  const server = new TestServer();
  const seeded = applyOps(
    server.state,
    {
      opId: 'seed',
      baseSeq: 0,
      ops: [
        {
          op: 'create',
          kind: 'page',
          id: PAGE_ID,
          props: {
            'sys:name': 'Page',
            'sys:placement': { parentId: null, index: 'a0' },
          },
        },
      ],
    },
    1,
  );
  if (seeded.status !== 'accepted') throw new Error('seed refused');
  server.seq = 1;
  const local = compactPeer(server, 'local', LOCAL_CLIENT, LOCAL_ORIGIN);
  const remote = compactPeer(
    server,
    'remote',
    REMOTE_CLIENT,
    REMOTE_ORIGIN,
    true,
  );
  const target = new CompactHistoryTarget(local.doc);
  const history = makeHistory(target);
  const detach = attachCompactHistoryRecorder(local.doc, {
    onBatch: (batch, change) => {
      if (!change.provenance.local) history.recordForeign(batch);
      else if (change.provenance.origin === history.origin)
        history.recordHistory(batch);
      else if (
        change.provenance.origin === LOCAL_ORIGIN &&
        batch.steps.length > 0
      )
        history.recordTracked(batch);
    },
  });
  return {
    name: 'compact',
    local: local.peer,
    remote: remote.peer,
    history,
    target,
    rejections: server.rejections,
    sync() {
      server.process();
    },
    deliverRemote() {
      server.process('remote');
    },
    destroy() {
      detach();
      history.destroy();
      local.doc.destroy();
      remote.doc.destroy();
    },
  };
}

// --- Running actions -----------------------------------------------------------

/** Deterministic randomness: the same sequence in both worlds, per action. */
export function deterministic<T>(seed: number, fn: () => T): T {
  let state = seed * 7919 + 13;
  const random = Math.random;
  let id = 0;
  Math.random = () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
  setIdGenerator(() => `g${seed}.${++id}`);
  try {
    return fn();
  } finally {
    Math.random = random;
  }
}

function liveIds(graph: SceneGraphLike, owner: 'local' | 'remote'): string[] {
  return [...graph.getAllNodes().keys()]
    .filter((id) => ownerOf(id) === owner)
    .sort();
}

function pick(ids: readonly string[], ref: Ref): string | undefined {
  return ids.length === 0 ? undefined : ids[ref % ids.length];
}

const NODE_TYPES: Record<'rect' | 'frame' | 'text', NodeType> = {
  rect: 'rect',
  frame: 'frame',
  text: 'text',
};

function makeNode(
  id: string,
  type: 'rect' | 'frame' | 'text',
  fill: boolean,
): BaseNode {
  const node = createNode(
    NODE_TYPES[type],
    { transform: { x: 10, y: 20, width: 100, height: 50 } },
    {},
  );
  const withId = { ...node, id, name: id };
  if (!fill) {
    const { fills: _fills, ...components } = withId.components;
    return { ...withId, components: components as BaseNode['components'] };
  }
  return withId;
}

function firstFillId(graph: SceneGraphLike, id: string): string | undefined {
  return graph.ensureCollectionItemId(id, 'fills', 0);
}

function insertChars(fragment: Y.XmlFragment, at: number, chars: string): void {
  const walk = (node: Y.XmlFragment | Y.XmlElement): Y.XmlText | null => {
    for (const child of node.toArray()) {
      if (child instanceof Y.XmlText) return child;
      if (child instanceof Y.XmlElement) {
        const found = walk(child);
        if (found) return found;
      }
    }
    return null;
  };
  const text = walk(fragment);
  if (text) text.insert(Math.min(at, text.length), chars);
}

/** Is `candidate` the node or one of its descendants? */
function inSubtree(
  graph: SceneGraphLike,
  root: string,
  candidate: string,
): boolean {
  let current: string | null = candidate;
  while (current !== null) {
    if (current === root) return true;
    current = graph.getNode(current)?.parentId ?? null;
  }
  return false;
}

/** Apply one edit on a peer's graph. Picks targets from the graph's state. */
export function applyEdit(
  graph: SceneGraphLike,
  owner: 'local' | 'remote',
  edit: Edit,
): void {
  const own = liveIds(graph, owner);
  const target = (ref: Ref) => pick(own, ref);
  switch (edit.kind) {
    case 'batch':
      graph.batchUpdate(() => {
        for (const inner of edit.edits) {
          applyEdit(graph, owner, inner);
          // Read-your-own-writes: every read inside the batch is compared.
          midBatchReads
            .get(graph)
            ?.push(JSON.parse(JSON.stringify(graphState(graph))) as never);
        }
      });
      return;
    case 'add': {
      const id = owner === 'remote' ? `r${edit.id}` : `l${edit.id}`;
      if (graph.getNode(id)) return;
      // A remote node lives under a remote node (it never deletes one).
      const candidates =
        owner === 'remote' ? own : [...graph.getAllNodes().keys()].sort();
      const parent =
        edit.parent === null ? null : (pick(candidates, edit.parent) ?? null);
      graph.addNode(
        makeNode(id, edit.type, edit.fill),
        parent,
        edit.index ?? undefined,
      );
      return;
    }
    case 'remove': {
      const id = target(edit.target);
      if (id) graph.removeNode(id);
      return;
    }
    case 'removeLeaf': {
      const id = target(edit.target);
      if (id && graph.getChildIds(id).length === 0) graph.removeNodeOnly(id);
      return;
    }
    case 'move': {
      const id = target(edit.target);
      if (!id) return;
      const all = [...graph.getAllNodes().keys()].sort();
      const parent =
        edit.parent === null ? null : (pick(all, edit.parent) ?? null);
      if (parent !== null && inSubtree(graph, id, parent)) return;
      graph.moveNode(id, parent, edit.index ?? undefined);
      return;
    }
    case 'reorder': {
      const all = [...graph.getAllNodes().keys()].sort();
      const parent =
        edit.parent === null ? null : (pick(all, edit.parent) ?? null);
      if (parent === null) return;
      const children = graph
        .getChildIds(parent)
        .filter((child) => ownerOf(child) === owner);
      if (children.length < 2) return;
      graph.reorderChildren(parent, [...children].reverse());
      return;
    }
    case 'position': {
      const id = target(edit.target);
      if (id)
        graph.updateComponent(
          id,
          'transform',
          edit.y === null ? { x: edit.x } : { x: edit.x, y: edit.y },
        );
      return;
    }
    case 'size': {
      const id = target(edit.target);
      if (id) graph.updateComponent(id, 'transform', { width: edit.width });
      return;
    }
    case 'rotate': {
      const id = target(edit.target);
      if (id)
        graph.updateComponent(id, 'transform', { rotation: edit.rotation });
      return;
    }
    case 'opacity': {
      const id = target(edit.target);
      if (id) graph.updateComponent(id, 'appearance', { opacity: edit.value });
      return;
    }
    case 'visible': {
      const id = target(edit.target);
      if (id) graph.updateComponent(id, 'appearance', { visible: edit.value });
      return;
    }
    case 'rename': {
      const id = target(edit.target);
      if (id) graph.updateNode(id, { name: edit.name });
      return;
    }
    case 'cornerRadius': {
      const id = target(edit.target);
      if (id)
        graph.updateComponent(id, 'cornerRadius', {
          cornerRadius: uniformValue(edit.value),
        });
      return;
    }
    case 'removeCornerRadius': {
      const id = target(edit.target);
      if (id) graph.removeComponent(id, 'cornerRadius');
      return;
    }
    case 'prototype': {
      // One stored value: a write replaces the whole component.
      const id = target(edit.target);
      const frameId = target(edit.frame);
      if (!id || !frameId) return;
      graph.updateComponent(id, 'prototype', {
        interactions: [
          {
            id: 'go',
            trigger: { kind: 'click' },
            action: {
              kind: 'navigate',
              frameId,
              transition: {
                kind: 'dissolve',
                durationMs: 200,
                easing: 'ease-out',
              },
            },
          },
        ],
        flowStart: edit.flow === null ? undefined : { name: edit.flow },
      });
      return;
    }
    case 'removePrototype': {
      const id = target(edit.target);
      if (id) graph.removeComponent(id, 'prototype');
      return;
    }
    case 'addFill': {
      const id = target(edit.target);
      if (!id) return;
      graph.insertCollectionItem(
        id,
        'fills',
        {
          paint: {
            type: 'solid',
            color: { r: edit.color / 10, g: 0, b: 0, a: 1 },
          },
          opacity: 1,
          visible: true,
        },
        edit.index ?? undefined,
      );
      return;
    }
    case 'updateFill': {
      const id = target(edit.target);
      const fill = id ? firstFillId(graph, id) : undefined;
      if (id && fill)
        graph.updateCollectionItem(id, 'fills', fill, {
          opacity: edit.opacity,
        });
      return;
    }
    case 'removeFill': {
      const id = target(edit.target);
      const fill = id ? firstFillId(graph, id) : undefined;
      if (id && fill) graph.removeCollectionItem(id, 'fills', fill);
      return;
    }
    case 'replaceFills': {
      const id = target(edit.target);
      if (!id) return;
      graph.replaceCollectionItems(id, 'fills', [
        {
          paint: {
            type: 'solid',
            color: { r: 0, g: edit.color / 10, b: 0, a: 1 },
          },
          opacity: 0.5,
          visible: true,
        },
      ]);
      return;
    }
    case 'clearFillBlend': {
      const id = target(edit.target);
      const fill = id ? firstFillId(graph, id) : undefined;
      if (id && fill) {
        graph.updateCollectionItem(id, 'fills', fill, {
          blendMode: 'multiply',
        });
        graph.clearCollectionItemField(id, 'fills', fill, 'blendMode');
      }
      return;
    }
    case 'valueSource': {
      const id = target(edit.target);
      if (!id) return;
      if (edit.path === null) graph.removeComponent(id, 'valueSources');
      else
        graph.updateComponent(id, 'valueSources', {
          sources: { 'appearance:opacity': { source: `{${edit.path}}` } },
        });
      return;
    }
    case 'themeOverride': {
      const id = target(edit.target);
      if (!id) return;
      if (edit.mode === null) graph.removeComponent(id, 'themeOverrides');
      else
        graph.updateComponent(id, 'themeOverrides', {
          overrides: { group: edit.mode },
        });
      return;
    }
    case 'componentProperty': {
      const id = target(edit.target);
      if (!id) return;
      if (edit.value === null)
        graph.removeComponentPropertyValue(id, edit.defId);
      else
        graph.updateComponent(id, 'componentProperties', {
          values: { [edit.defId]: edit.value },
        });
      return;
    }
    case 'text': {
      const id = target(edit.target);
      if (id) graph.editTextBody(id, (body) => body.setPlainText(edit.text));
      return;
    }
    case 'type': {
      const id = target(edit.target);
      if (id)
        graph.editTextBody(id, (body) =>
          insertChars(body.fragment, edit.at, edit.chars),
        );
      return;
    }
    case 'bold': {
      const id = target(edit.target);
      if (id)
        graph.editTextBody(id, (body) =>
          body.applyMark('fontWeight', edit.bold ? 700 : 400),
        );
      return;
    }
    case 'autoResize': {
      const id = target(edit.target);
      if (id && graph.getNode(id)?.components.text)
        graph.updateComponent(id, 'text', { autoResize: edit.value });
      return;
    }
    case 'removeText': {
      const id = target(edit.target);
      if (id && graph.getNode(id)?.components.text)
        graph.removeComponent(id, 'text');
      return;
    }
  }
}

export function runAction(world: World, action: Action): string | null {
  try {
    runActionUnguarded(world, action);
    return null;
  } catch (error) {
    return error instanceof Error
      ? `${error.name}: ${error.message}`
      : String(error);
  }
}

function runActionUnguarded(world: World, action: Action): void {
  switch (action.kind) {
    case 'local':
    case 'burst':
      applyEdit(world.local.graph, 'local', action.edit);
      return;
    case 'remote':
      applyEdit(world.remote.graph, 'remote', action.edit);
      return;
    case 'undo':
      world.history.undo(world.target);
      return;
    case 'redo':
      world.history.redo(world.target);
      return;
    case 'sync':
      world.sync();
      return;
    case 'deliverRemote':
      world.deliverRemote();
      return;
  }
}

// --- What is compared ------------------------------------------------------------

export function normalizeNode(node: BaseNode | undefined): unknown {
  if (!node) return undefined;
  const { text, ...components } = node.components;
  return {
    ...node,
    components: text
      ? {
          ...components,
          text: { ...text, doc: textFragmentToPmJson(text.doc) },
        }
      : components,
  };
}

export function graphState(graph: SceneGraphLike): unknown {
  const nodes = [...graph.getAllNodes().values()]
    .map((node) => normalizeNode(node))
    .sort((a, b) => ((a as BaseNode).id < (b as BaseNode).id ? -1 : 1));
  const children: Record<string, unknown> = { '': graph.getChildEntries(null) };
  for (const id of graph.getAllNodes().keys()) {
    const entries = graph.getChildEntries(id);
    if (entries.length > 0) children[id] = entries;
  }
  const bodies: Record<string, unknown> = {};
  for (const id of graph.getAllNodes().keys()) {
    const body = graph.readTextBody(id);
    if (body !== undefined) bodies[id] = body;
  }
  return { nodes, children, bodies };
}

export function journalState(graph: SceneGraphLike): unknown {
  return [...graph.getRecentNodeChanges()]
    .map(([id, row]) => [
      id,
      row.touched ? [...row.touched].sort() : null,
      row.positionOnly ?? null,
    ])
    .sort((a, b) => ((a[0] as string) < (b[0] as string) ? -1 : 1));
}

export function observationState(observation: Observation): unknown {
  return {
    batches: observation.batches,
    facts: observation.facts,
    hooks: [...observation.hooks].sort(),
    structure: observation.structure,
    rootChildren: observation.rootChildren,
  };
}

export function historyState(world: World): unknown {
  return { undo: world.history.undoDepth, redo: world.history.redoDepth };
}
