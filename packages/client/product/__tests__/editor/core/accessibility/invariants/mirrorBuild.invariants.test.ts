// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, vi } from 'vitest';
import { fc, it } from '@fast-check/vitest';
import { createNode, type NodeType } from '@repo/engine/nodes';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import {
  nodeSceneTargets,
  type ComponentIndexReader,
  type SceneGraph,
} from '@repo/engine/scene';
import { solidFill } from '@repo/paint';
import { CanvasAccessibilityController } from '@/features/editor/core/accessibility/CanvasAccessibilityController';
import { createSceneSelection } from '@/features/editor/core/selection/sceneSelection';

const EMPTY_COMPONENT_INDEX: ComponentIndexReader = {
  resolveComponentSet: () => undefined,
  getComponentSet: () => undefined,
  getVariant: () => undefined,
  getVariantLayer: () => undefined,
  getInstances: () => [],
};

let frames: FrameRequestCallback[] = [];
let clock = 0;
beforeEach(() => {
  frames = [];
  clock = 0;
  // Every read advances the clock, so a build of more than a couple of nodes yields.
  vi.spyOn(performance, 'now').mockImplementation(() => (clock += 5));
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
    frames.push(callback),
  );
  vi.stubGlobal('cancelAnimationFrame', () => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const flushFrame = () => {
  const due = frames;
  frames = [];
  for (const callback of due) callback(16);
};
const flushAll = () => {
  for (let guard = 0; frames.length; guard++) {
    if (guard > 2000) throw new Error('mirror did not settle');
    flushFrame();
  }
};

let rebind: () => void = () => {};
function mount(graph: SceneGraph, selected: readonly string[] = []) {
  const host = document.createElement('div');
  const selection = createSceneSelection(nodeSceneTargets(selected));
  const controller = new CanvasAccessibilityController(
    host,
    {
      getGraph: () => graph,
      getActivePageId: () => 'page',
      getComponentIndex: () => EMPTY_COMPONENT_INDEX,
      getViewport: () => ({ x: 0, y: 0, scale: 1 }),
      getSelection: () => ({
        targets: selection.targets,
        hoveredTarget: null,
        dropTargetFrameId: null,
      }),
      getEditingState: () => ({
        nodeId: null,
        cursorPos: 0,
        selectionStart: null,
        selectionEnd: null,
      }),
      getActiveTool: () => ({ activeTool: 'move', activeSubTool: 'move' }),
      getEditingPathId: () => null,
      subscribe: () => () => {},
    },
    {
      getLocalScene: () => null,
      subscribeLocalScene: (changed) => {
        rebind = changed;
        return () => {};
      },
    },
  );
  controller.start();
  return { host, controller };
}

/** Attribute- and declaration-order independent shape of the mirrored scene. */
function snapshot(element: Element): unknown {
  const html = element as HTMLElement;
  const attributes = [...element.attributes]
    .filter((attribute) => attribute.name !== 'style')
    .map((attribute) => `${attribute.name}=${attribute.value}`)
    .sort();
  const style = [...html.style]
    .map((name) => `${name}:${html.style.getPropertyValue(name)}`)
    .sort();
  return { attributes, style, children: [...element.children].map(snapshot) };
}
const scene = (host: HTMLElement) =>
  snapshot(host.querySelector('[data-canvas-accessibility-scene]')!);

const node = (id: string, type: NodeType, visible: boolean) => ({
  ...createNode(type, {
    appearance: { visible },
    transform: {
      x: id.length * 7,
      y: id.length * 3,
      width: 40,
      height: 30,
      rotation: 0,
    },
  }),
  id,
  name: id,
});

const operation = fc.oneof(
  fc.record({ kind: fc.constant('rename' as const), at: fc.nat() }),
  fc.record({
    kind: fc.constant('move' as const),
    at: fc.nat(),
    to: fc.nat(),
    index: fc.nat({ max: 4 }),
  }),
  fc.record({ kind: fc.constant('reorder' as const), at: fc.nat() }),
  fc.record({ kind: fc.constant('toggle' as const), at: fc.nat() }),
  fc.record({
    kind: fc.constant('add' as const),
    to: fc.nat(),
    frame: fc.boolean(),
  }),
  fc.record({ kind: fc.constant('remove' as const), at: fc.nat() }),
  fc.record({ kind: fc.constant('nudge' as const), at: fc.nat() }),
  fc.record({ kind: fc.constant('frame' as const) }),
  fc.record({ kind: fc.constant('rebind' as const) }),
);
type Operation = typeof operation extends fc.Arbitrary<infer T> ? T : never;

let added = 0;
function apply(graph: SceneGraph, op: Operation): void {
  const ids = [...graph.getAllNodes().keys()].sort();
  const pick = (n: number) => ids[n % Math.max(1, ids.length)];
  const frames = ids.filter((id) => graph.getNode(id)?.type === 'frame');
  const isInside = (id: string, ancestor: string): boolean => {
    for (
      let at: string | null = id;
      at;
      at = graph.getNode(at)?.parentId ?? null
    )
      if (at === ancestor) return true;
    return false;
  };
  const id = 'at' in op ? pick(op.at) : undefined;
  switch (op.kind) {
    case 'rename':
      if (id) graph.updateNode(id, { name: `${id}-renamed` });
      break;
    case 'nudge':
      if (id)
        graph.updateComponent(id, 'transform', {
          x: (graph.getNode(id)!.components.transform.x + 11) % 97,
        });
      break;
    case 'toggle':
      if (id)
        graph.updateComponent(id, 'appearance', {
          visible: !graph.getNode(id)!.components.appearance.visible,
        });
      break;
    case 'remove':
      if (id) graph.removeNode(id);
      break;
    case 'reorder': {
      const parent = id ? (graph.getNode(id)?.parentId ?? null) : null;
      const siblings = [
        ...(parent === null ? graph.getRootIds() : graph.getChildIds(parent)),
      ];
      if (parent !== null && siblings.length > 1)
        graph.reorderChildren(parent, [...siblings.slice(1), siblings[0]!]);
      break;
    }
    case 'move': {
      const target =
        frames.length && op.to % (frames.length + 1) < frames.length
          ? frames[op.to % (frames.length + 1)]!
          : null;
      if (id && (target === null || !isInside(target, id)))
        graph.moveNode(id, target, op.index);
      break;
    }
    case 'add': {
      const parent =
        frames.length && op.to % (frames.length + 1) < frames.length
          ? frames[op.to % (frames.length + 1)]!
          : null;
      graph.addNode(
        node(`new-${added++}`, op.frame ? 'frame' : 'rect', true),
        parent,
      );
      break;
    }
    case 'frame':
      flushFrame();
      break;
    case 'rebind':
      rebind();
      break;
  }
}

const initial = fc.array(
  fc.record({
    parent: fc.nat(),
    frame: fc.boolean(),
    visible: fc.constantFrom(true, true, true, false),
  }),
  {
    minLength: 1,
    maxLength: 24,
  },
);

type Spec = typeof initial extends fc.Arbitrary<(infer T)[]> ? T : never;

/** Mount over `specs`, apply `operations` as the build runs, and compare with a fresh mount. */
function expectSettlesAsFresh(
  specs: readonly Spec[],
  operations: readonly Operation[],
  selectedAt: number | undefined,
): void {
  const graph = createStandaloneSceneGraph();
  specs.forEach((spec, i) => {
    const frames = [...graph.getAllNodes().values()].filter(
      (n) => n.type === 'frame',
    );
    const parent =
      frames.length && spec.parent % (frames.length + 1) < frames.length
        ? frames[spec.parent % (frames.length + 1)]!.id
        : undefined;
    graph.addNode(
      node(`n${i}`, spec.frame ? 'frame' : 'rect', spec.visible),
      parent,
    );
  });
  const selected =
    selectedAt === undefined ? [] : [`n${selectedAt % specs.length}`];
  const live = mount(graph, selected);
  for (const op of operations) apply(graph, op);
  flushAll();
  const fresh = mount(
    graph,
    selected.filter((id) => graph.getNode(id)),
  );
  flushAll();
  expect(
    live.host
      .querySelector('[data-canvas-accessibility-root]')!
      .hasAttribute('aria-busy'),
  ).toBe(false);
  expect(scene(live.host)).toEqual(scene(fresh.host));
  live.controller.destroy();
  fresh.controller.destroy();
}

it.prop(
  [
    initial,
    fc.array(operation, { maxLength: 30 }),
    fc.option(fc.nat(), { nil: undefined }),
  ],
  { numRuns: 150 },
)(
  'any edits during and after a chunked build settle to exactly what a fresh build shows',
  expectSettlesAsFresh,
);

// A few frames that keep moving into one another: the moves the property above rarely meets.
const nesting = fc.oneof(
  {
    weight: 6,
    arbitrary: fc.record({
      kind: fc.constant('move' as const),
      at: fc.nat(),
      to: fc.nat(),
      index: fc.nat({ max: 4 }),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant('rename' as const),
      at: fc.nat(),
    }),
  },
  { weight: 2, arbitrary: fc.constant({ kind: 'frame' as const }) },
  { weight: 1, arbitrary: operation },
);

it.prop(
  [
    fc.array(
      fc.record({
        parent: fc.nat(),
        frame: fc.constant(true),
        visible: fc.constantFrom(true, true, true, true, true, false),
      }),
      { minLength: 3, maxLength: 10 },
    ),
    fc.array(nesting, { maxLength: 30 }),
    fc.option(fc.nat(), { nil: undefined }),
  ],
  { numRuns: 150 },
)(
  'frames moved into one another settle to exactly what a fresh build shows',
  expectSettlesAsFresh,
);

it('rebuilds the branch of a node moved under a parent a non-reset build already expanded', () => {
  // Seed 525193199 of the property above, shrunk.
  const graph = createStandaloneSceneGraph();
  graph.addNode(node('n0', 'frame', true));
  graph.addNode(node('n1', 'frame', true));
  graph.addNode(node('n2', 'frame', true), 'n0');
  graph.addNode(node('n3', 'frame', true), 'n1');
  graph.addNode(node('n4', 'rect', true), 'n3');
  const live = mount(graph, ['n3']);
  flushFrame(); // the first build finishes
  graph.addNode(node('added', 'rect', true), 'n0');
  // A non-reset rebuild keeps n0's element and expands the selected n1 first.
  rebind();
  // n0 leaves its root listing for n1, whose children the build already listed.
  graph.moveNode('n0', 'n1', 0);
  flushAll();
  const fresh = mount(graph, ['n3']);
  flushAll();
  expect(live.host.querySelector('[data-node-id="added"]')).not.toBeNull();
  expect(scene(live.host)).toEqual(scene(fresh.host));
  live.controller.destroy();
  fresh.controller.destroy();
});

describe('a frame moved into what it used to hold, before the mirror caught up', () => {
  const expectFresh = (
    live: ReturnType<typeof mount>,
    graph: SceneGraph,
    selected: readonly string[] = [],
  ) => {
    flushAll();
    const fresh = mount(graph, selected);
    flushAll();
    expect(scene(live.host)).toEqual(scene(fresh.host));
    live.controller.destroy();
    fresh.controller.destroy();
  };

  it('swaps the two when the outer one is reconciled first', () => {
    // Seed -1576171801 of the property above, shrunk.
    const graph = createStandaloneSceneGraph();
    graph.addNode(node('outer', 'frame', true));
    graph.addNode(node('inner', 'frame', true), 'outer');
    const live = mount(graph);
    flushAll();
    graph.updateNode('outer', { name: 'renamed' });
    graph.moveNode('inner', null, 0);
    graph.moveNode('outer', 'inner', 0);
    expectFresh(live, graph);
  });

  it('shows a new frame between the two', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(node('outer', 'frame', true));
    graph.addNode(node('inner', 'frame', true), 'outer');
    const live = mount(graph);
    flushAll();
    graph.updateNode('outer', { name: 'renamed' });
    graph.moveNode('inner', null, 0);
    graph.addNode(node('between', 'frame', true), 'inner');
    graph.moveNode('outer', 'between', 0);
    expectFresh(live, graph);
  });

  it('keeps the new order of layers whose frame moves into a new one', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(node('kept', 'frame', true));
    graph.addNode(node('a', 'rect', true), 'kept');
    graph.addNode(node('b', 'rect', true), 'kept');
    const live = mount(graph);
    flushAll();
    graph.moveNode('b', 'kept', 0);
    graph.addNode(node('around', 'frame', true));
    graph.moveNode('kept', 'around', 0);
    expectFresh(live, graph);
  });

  it('shows the branch of a frame that moves as the last chunk of a build runs', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(node('first', 'frame', true));
    for (let i = 0; i < 4; i++)
      graph.addNode(node(`filler-${i}`, 'rect', true), 'first');
    graph.addNode(node('moved', 'frame', true));
    graph.addNode(node('inside', 'rect', true), 'moved');
    const live = mount(graph);
    flushFrame(); // `moved` is shown, `inside` is not yet
    expect(live.host.querySelector('[data-node-id="moved"]')).not.toBeNull();
    expect(live.host.querySelector('[data-node-id="inside"]')).toBeNull();
    rebind();
    graph.moveNode('moved', 'first', 0);
    expectFresh(live, graph);
  });

  it('lets a running build reach the outer one before the moves are reconciled', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(node('first', 'frame', true));
    for (let i = 0; i < 5; i++)
      graph.addNode(node(`filler-${i}`, 'rect', true), 'first');
    graph.addNode(node('last', 'frame', true), 'first');
    graph.addNode(node('outer', 'frame', true));
    const live = mount(graph, ['first']);
    flushAll();
    // The build visits `first`, then puts it under `outer`, which it has yet to visit.
    rebind();
    graph.moveNode('first', 'outer', 0);
    flushFrame();
    // `last` is still to be visited, and the build finds `outer` in it.
    graph.moveNode('first', null, 0);
    graph.moveNode('outer', 'last', 0);
    expectFresh(live, graph, ['first']);
  });
});

it('writes nothing to the scene for an edit the mirror does not describe', async () => {
  const graph = createStandaloneSceneGraph();
  graph.addNode(node('frame', 'frame', true));
  for (let i = 0; i < 5; i++)
    graph.addNode(node(`child-${i}`, 'rect', true), 'frame');
  const { host, controller } = mount(graph);
  flushAll();
  const sceneRoot = host.querySelector('[data-canvas-accessibility-scene]')!;
  const observer = new MutationObserver(() => {});
  observer.observe(sceneRoot, {
    subtree: true,
    childList: true,
    attributes: true,
    characterData: true,
  });
  graph.insertCollectionItem(
    'child-2',
    'fills',
    solidFill({ r: 1, g: 0, b: 0, a: 1 }),
  );
  flushAll();
  await Promise.resolve();
  expect(observer.takeRecords()).toEqual([]);
  observer.disconnect();
  controller.destroy();
});
