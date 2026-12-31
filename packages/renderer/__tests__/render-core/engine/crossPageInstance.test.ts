import * as Y from 'yjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import { createNode } from '@repo/engine/nodes';
import { componentLayerId } from '@repo/engine/scene';
import type { DecodedShapeV2 } from '../delta/_deltaDecodeV2';
import {
  flushFrames,
  libraryDesign,
  probeEngine,
  stubFrames,
  type ProbeEngine,
} from './invariants/_componentSourceEngines';

beforeEach(() => stubFrames());
afterEach(() => vi.unstubAllGlobals());

const LIBRARY = 'library';
const lib = libraryDesign('x-');
const [set, variant, leaf] = lib.nodes.map(([node]) => node.id) as [
  string,
  string,
  string,
];

/** A document showing its first page, with the component's page never shown. */
async function openDesign() {
  const doc = await WorkspaceTesting.open({
    workspaceId: `cross-page-${Math.random()}`,
    backend: 'yjs',
  });
  const pageId = doc.getPages()[0]!.id;
  doc.addPage('Library', { id: LIBRARY });
  const live = probeEngine(doc, pageId, false);
  flushFrames(3);
  return {
    doc,
    pageId,
    live,
    destroy: async () => {
      live.engine.destroy();
      await doc.destroy();
    },
  };
}

type Design = Awaited<ReturnType<typeof openDesign>>;

/** `edit` made by an agent on its own copy, arriving the way its writes do. */
async function agentWrites(
  { doc, live }: Design,
  edit: (doc: WorkspaceDoc) => void,
): Promise<void> {
  const agent = await WorkspaceTesting.openFromUpdate(
    { workspaceId: doc.id },
    Y.encodeStateAsUpdate(doc.ydoc),
  );
  await agent.atomic('Agent', () => edit(agent));
  Y.applyUpdate(
    doc.ydoc,
    Y.encodeStateAsUpdate(agent.ydoc, Y.encodeStateVector(doc.ydoc)),
    { agent: true },
  );
  await agent.destroy();
  settle(live);
}

function settle(live: ProbeEngine): void {
  live.engine.markDirty();
  flushFrames(6);
  live.engine.settleToFull();
}

function addComponent(doc: WorkspaceDoc): void {
  const graph = doc.getPage(LIBRARY)!.sceneGraph;
  for (const [node, parent] of lib.nodes)
    graph.addNode(structuredClone(node), parent);
}

/** An auto-layout list: a page keeps the layout of a received one as a preview. */
function addList(doc: WorkspaceDoc, pageId: string, child = lib.instance) {
  const list = createNode('frame', {
    transform: { x: 0, y: 0, width: 336, height: 192, rotation: 0 },
    children: {
      clipContent: false,
      flexLayout: { ...DEFAULT_FLEX_LAYOUT, direction: 'vertical' },
    },
  });
  list.id = 'list';
  const graph = doc.getPage(pageId)!.sceneGraph;
  graph.addNode(list, null);
  graph.addNode(structuredClone(child), 'list');
}

function box(id: string) {
  const node = createNode('rect', {
    transform: { x: 77, y: 77, width: 10, height: 10, rotation: 0 },
  });
  node.id = id;
  return node;
}

/** What render-core holds for `id`. */
function held(live: ProbeEngine, id: string): DecodedShapeV2 | undefined {
  const interned = live.serializer().internedId(id);
  return interned === undefined ? undefined : live.pool.get(interned);
}

/** The instance draws its variant, whose set is there without being shown. */
function expectDrawn(live: ProbeEngine, instanceId = lib.instance.id): void {
  const interned = (id: string) => live.serializer().internedId(id);
  expect(held(live, instanceId)?.instanceVariant).toBe(interned(variant));
  expect(held(live, leaf)?.parent).toBe(interned(variant));
  expect(held(live, variant)?.parent).toBe(interned(set));
  expect(held(live, set)).toMatchObject({ parent: 0, visible: false });
}

describe('an instance of a component on a page never shown', () => {
  it('is drawn when an agent writes both in one auto-layout edit', async () => {
    const design = await openDesign();
    await agentWrites(design, (doc) => {
      addComponent(doc);
      addList(doc, design.pageId);
    });
    expectDrawn(design.live);
    await design.destroy();
  });

  it('is drawn when placed on a page that previews another layout', async () => {
    const design = await openDesign();
    const { doc, pageId, live } = design;
    await doc.atomic('Component', () => addComponent(doc));
    await agentWrites(design, (agent) => addList(agent, pageId, box('row')));
    expect(live.context().localScene!.isEmpty()).toBe(false);
    await doc.atomic('Place', () =>
      doc
        .getPage(pageId)!
        .sceneGraph.addNode(structuredClone(lib.instance), null),
    );
    settle(live);
    expectDrawn(live);
    await design.destroy();
  });

  it('is drawn while it is only a preview', async () => {
    const design = await openDesign();
    const { doc, live } = design;
    await doc.atomic('Component', () => addComponent(doc));
    settle(live);
    const ghost = structuredClone(lib.instance);
    ghost.id = 'ghost';
    live.context().localScene!.forOwner('drag').addGhost(ghost, null, 'zzz');
    settle(live);
    expectDrawn(live, 'ghost');
    await design.destroy();
  });

  it('follows a later edit of the component', async () => {
    const design = await openDesign();
    const { doc, pageId, live } = design;
    await agentWrites(design, (agent) => {
      addComponent(agent);
      addList(agent, pageId);
    });
    const width = () =>
      live.context().localScene!.getEffectiveNode(lib.instance.id)!.components
        .transform.width;
    const before = { leaf: held(live, leaf)!.w, instance: width() };
    await doc.atomic('Resize', () =>
      doc
        .getPage(LIBRARY)!
        .sceneGraph.updateComponent(leaf, 'transform', { width: 60 }),
    );
    flushFrames(6);
    expect(held(live, leaf)!.w).toBe(60);
    expect(held(live, lib.instance.id)!.w - before.instance).toBe(
      60 - before.leaf,
    );
    expectDrawn(live);
    await design.destroy();
  });

  it.each([false, true])(
    'retires the last foreign use on undo (received layout: %s)',
    async (receivedLayout) => {
      const design = await openDesign();
      const { doc, pageId, live } = design;
      try {
        await doc.atomic('Component', () => addComponent(doc));
        if (receivedLayout) {
          await agentWrites(design, (agent) =>
            addList(agent, pageId, box('row')),
          );
        }
        expect(live.context().localScene!.isEmpty()).toBe(!receivedLayout);
        const graph = doc.getPage(pageId)!.sceneGraph;
        await doc.atomic('Place', () =>
          graph.addNode(structuredClone(lib.instance), null),
        );
        flushFrames(6);
        expectDrawn(live);
        const oldRoot = live.serializer().internedId(set)!;
        await doc.undo.undoAsync();
        flushFrames(6);
        expect(graph.getNode(lib.instance.id)).toBeUndefined();
        expect(live.serializer().internedId(set)).toBeUndefined();
        expect(live.pool.get(oldRoot)).toBeUndefined();
        expect(live.context().localScene!.isEmpty()).toBe(!receivedLayout);

        await doc.undo.redoAsync();
        flushFrames(6);
        expectDrawn(live);
        expect(live.serializer().internedId(set)).not.toBe(oldRoot);
        await doc.undo.undoAsync();
        flushFrames(6);

        const wakes = live.wakes.length;
        await doc.atomic('Resize former source', () =>
          doc
            .getPage(LIBRARY)!
            .sceneGraph.updateComponent(leaf, 'transform', { width: 60 }),
        );
        flushFrames(6);
        expect(live.wakes.slice(wakes)).toEqual([]);
        expect(held(live, set)).toBeUndefined();

        await doc.atomic('Place again', () =>
          graph.addNode(structuredClone(lib.instance), null),
        );
        flushFrames(6);
        expectDrawn(live);
        expect(held(live, leaf)?.w).toBe(60);
      } finally {
        await design.destroy();
      }
    },
  );

  it('is re-derived alone when a component nested in its own changes', async () => {
    const design = await openDesign();
    const { doc, pageId, live } = design;
    const outer = libraryDesign('outer-');
    await agentWrites(design, (agent) => {
      addComponent(agent);
      const graph = agent.getPage(LIBRARY)!.sceneGraph;
      const [[outerSet], [outerVariant]] = outer.nodes as [
        (typeof outer.nodes)[number],
        (typeof outer.nodes)[number],
      ];
      graph.addNode(structuredClone(outerSet), null);
      graph.addNode(structuredClone(outerVariant), outerSet.id);
      const nested = structuredClone(lib.instance);
      nested.components.componentLayer = { id: componentLayerId(nested.id) };
      graph.addNode(nested, outerVariant.id);
      addList(agent, pageId, outer.instance);
    });
    expect(held(live, leaf)).toBeDefined();
    const width = held(live, outer.instance.id)!.w;
    const wakes = live.wakes.length;
    const projections = live.projections.length;
    await doc.atomic('Resize', () =>
      doc
        .getPage(LIBRARY)!
        .sceneGraph.updateComponent(leaf, 'transform', { width: 60 }),
    );
    flushFrames(6);
    expect(held(live, outer.instance.id)!.w).toBe(width + 40);
    expect(new Set(live.wakes.slice(wakes))).toEqual(
      new Set(['component-source']),
    );
    expect(live.projections.slice(projections)).not.toContain('full');
    await design.destroy();
  });
});
