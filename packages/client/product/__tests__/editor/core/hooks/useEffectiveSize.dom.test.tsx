import { PrimaryPropertiesPanel } from '@/features/editor/templates/primary/PropertiesPanel';
import { act, renderHook, screen } from '@testing-library/react';
import { flushSync } from 'react-dom';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  LocalScene,
  nodeSceneTarget,
  resolveSceneTarget,
  resolveSceneTargets,
  componentLayerId,
} from '@repo/engine/scene';
import { createNode, createInstanceNode } from '@repo/engine/nodes';
import {
  DEFAULT_FLEX_LAYOUT,
  DEFAULT_FLEX_ITEM_LAYOUT,
} from '@repo/engine/layout';
import { effectiveSceneGraph } from '@repo/renderer';
import { createAuthoredEditProjectionPublisher } from '../../../../../../renderer/src/core/AuthoredEditProjection';
import { getCurrentPresence } from '@/features/editor/core/engine/presenceProvider';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useEffectiveSize } from '@/features/editor/core/hooks/useEffectiveSize';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import {
  renderEditorFixture,
  prepareEditorDrag,
  createNodePresenceSession,
} from '@test/editor/core/hooks/_editorFixture';
// The work contract is measured at the public occurrence resolver, with the
// real implementation retained. No hook/cache internals are inspected.
const effectiveSizeResolution = vi.hoisted(() => ({ calls: 0 }));
vi.mock('@repo/engine/scene', async (original) => {
  const actual = await original<typeof import('@repo/engine/scene')>();
  return {
    ...actual,
    resolveSceneTarget: (
      ...args: Parameters<typeof actual.resolveSceneTarget>
    ) => {
      effectiveSizeResolution.calls++;
      return actual.resolveSceneTarget(...args);
    },
  };
});
const reset = () => {
  effectiveSizeResolution.calls = 0;
};
const reads = () => effectiveSizeResolution.calls;
async function setup(options: { crossPage?: boolean; fill?: boolean } = {}) {
  const doc = await WorkspaceTesting.open({
    workspaceId: `causal-size-${crypto.randomUUID()}`,
  });
  const page = doc.getPages()[0]!;
  const graph = page.sceneGraph;
  const source = options.crossPage
    ? doc.getPage(doc.addPage('Source'))!.sceneGraph
    : graph;
  source.addNode({
    ...createNode('frame', {
      componentSet: { defaultVariantId: 'variant1', variantAxes: [] },
    }),
    id: 'set',
  });
  for (const [id, width] of [
    ['variant1', 100],
    ['variant2', 140],
  ] as const)
    source.addNode(
      {
        ...createNode('frame', {
          componentVariant: { coordinates: {} },
          transform: { width, height: 60 },
        }),
        id,
      },
      'set',
    );
  if (options.fill)
    graph.addNode({
      ...createNode('frame', {
        children: {
          flexLayout: {
            ...DEFAULT_FLEX_LAYOUT,
            sizing: { horizontal: 'fixed', vertical: 'fixed' },
          },
        },
      }),
      id: 'parent',
    });
  graph.addNode({ ...createNode('rect'), id: 'unrelated' });
  const instance = {
    ...createInstanceNode({
      componentSetId: 'set',
      variantId: 'variant1',
      transform: { x: 10, y: 20, width: 80, height: 60, rotation: 0 },
    }),
    id: 'instance',
  };
  if (options.fill)
    instance.components.layoutChild = {
      ...DEFAULT_FLEX_ITEM_LAYOUT,
      sizing: { horizontal: 'fill', vertical: 'fixed' },
    };
  graph.addNode(instance, options.fill ? 'parent' : null);
  const detach = attachSceneGraph(graph);
  setCurrentDoc(doc);
  const local = new LocalScene(graph);
  setCurrentLocalScene(local);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <WorkspaceDocProvider value={doc}>{children}</WorkspaceDocProvider>
  );
  // Fixed target addresses deliberately exercise this scalar source's own
  // subscriptions, rather than relying on a parent resolver rerender.
  const targets = resolveSceneTargets({
    pageId: page.id,
    graph,
    components: doc.componentIndex,
    targets: [nodeSceneTarget('instance')],
  });
  const hook = renderHook(() => useEffectiveSize(targets), { wrapper });
  const drag = prepareEditorDrag({ graph, local }, ['instance']);
  const move = (x: number) =>
    act(() =>
      drag.session.previewPresenceFrame(
        drag.prepared.project({ x, y: 30 }).presence,
      ),
    );
  return {
    doc,
    page,
    graph,
    source,
    local,
    hook,
    drag,
    move,
    wrapper,
    targets,
    async close() {
      act(() => drag.session.cancel());
      drag.prepared.dispose();
      hook.unmount();
      local.clearAll();
      setCurrentLocalScene(null);
      setCurrentDoc(null);
      detach();
      await doc.destroy();
    },
  };
}
it('filters only consecutive certified translation events and preserves start/end/revocation/resize', async () => {
  reset();
  const f = await setup();
  try {
    act(() => f.drag.session.begin());
    reset();
    f.move(20);
    expect(reads()).toBeGreaterThan(0);
    reset();
    f.move(21);
    expect(reads()).toBe(0);
    expect(f.hook.result.current.width).toBe(100);
    const copied = {
      ...f.drag.prepared.project({ x: 22, y: 30 }).presence,
      overrides: new Map(
        f.drag.prepared.project({ x: 22, y: 30 }).presence.overrides,
      ),
    };
    reset();
    act(() => f.drag.session.previewPresenceFrame(copied));
    expect(reads()).toBeGreaterThan(0);
    reset();
    f.move(23);
    expect(reads()).toBeGreaterThan(0);
    reset();
    f.move(24);
    expect(reads()).toBe(0);
    const final = f.drag.prepared.project({ x: 25, y: 30 }).presence;
    f.drag.prepared.dispose();
    reset();
    act(() => f.drag.session.previewPresenceFrame(final));
    expect(reads()).toBeGreaterThan(0);
    reset();
    act(() => f.drag.session.cancel());
    expect(reads()).toBeGreaterThan(0);
    const resize = createNodePresenceSession(f.local, 'resize');
    try {
      reset();
      act(() => {
        resize.begin();
        resize.previewPresenceFrame({
          nodeIds: ['instance'],
          transformSpace: 'world',
          overrides: new Map([
            [
              'instance',
              {
                transform: {
                  ...f.graph.getNode('instance')!.components.transform,
                  width: 210,
                },
              },
            ],
          ]),
        });
      });
      expect(f.hook.result.current.width).toBe(210);
      expect(reads()).toBeGreaterThan(0);
      reset();
      act(() => resize.cancel());
      expect(f.hook.result.current.width).toBe(100);
      expect(reads()).toBeGreaterThan(0);
    } finally {
      act(() => resize.cancel());
    }
  } finally {
    await f.close();
  }
});
it('subscribes the stable size source directly to cross-page registry and canonical override changes', async () => {
  reset();
  const f = await setup({ crossPage: true });
  try {
    act(() => f.drag.session.begin());
    f.move(20);
    reset();
    f.move(21);
    expect(reads()).toBe(0);
    reset();
    act(() =>
      f.source.updateComponent('variant1', 'transform', { width: 130 }),
    );
    expect(f.hook.result.current.width).toBe(130);
    expect(reads()).toBeGreaterThan(0);
    reset();
    f.move(22);
    expect(reads()).toBeGreaterThan(0);
    reset();
    f.move(23);
    expect(reads()).toBe(0);
    reset();
    act(() =>
      f.graph.updateComponent('instance', 'instance', {
        variantId: 'variant2',
      }),
    );
    expect(f.hook.result.current.width).toBe(140);
    expect(reads()).toBeGreaterThan(0);
  } finally {
    await f.close();
  }
});
it('keeps private Fill dimensions, pending-batch explicit reads and authored resize live', async () => {
  reset();
  const f = await setup({ fill: true });
  const owner = f.local.forOwner('geometry', { role: 'derived-background' });
  try {
    act(() => owner.overrideNode('instance', { transform: { width: 140 } }));
    expect(f.hook.result.current.width).toBe(140);
    act(() => f.drag.session.begin());
    f.move(20);
    reset();
    f.move(21);
    expect(reads()).toBe(0);
    reset();
    act(() => owner.overrideNode('instance', { transform: { width: 160 } }));
    expect(f.hook.result.current.width).toBe(160);
    expect(reads()).toBeGreaterThan(0);
    reset();
    f.move(22);
    expect(reads()).toBeGreaterThan(0);
    reset();
    f.move(23);
    expect(reads()).toBe(0);
    act(() =>
      owner.batch(() => {
        owner.overrideNode('instance', { transform: { width: 180 } });
        flushSync(() => f.hook.rerender());
        expect(f.hook.result.current.width).toBe(180);
        owner.overrideNode('instance', { transform: { width: 190 } });
        flushSync(() => f.hook.rerender());
        expect(f.hook.result.current.width).toBe(190);
      }),
    );
    expect(f.graph.getNode('instance')!.components.transform.width).toBe(80);
    act(() => f.drag.session.cancel());
    const resize = createNodePresenceSession(f.local, 'resize');
    try {
      act(() => {
        resize.begin();
        resize.previewPresenceFrame({
          nodeIds: ['instance'],
          transformSpace: 'world',
          overrides: new Map([
            [
              'instance',
              {
                transform: {
                  ...f.graph.getNode('instance')!.components.transform,
                  width: 210,
                },
              },
            ],
          ]),
        });
      });
      expect(f.hook.result.current.width).toBe(210);
    } finally {
      act(() => resize.cancel());
    }
    expect(f.hook.result.current.width).toBe(190);
    act(() => owner.clear());
    expect(f.hook.result.current.width).toBe(80);
  } finally {
    await f.close();
  }
});
it.each(['canonical', 'overlay'] as const)(
  'explicit size reads remain always live for mutable opaque %s inputs',
  async (source) => {
    reset();
    const f = await setup();
    const instance =
      source === 'canonical'
        ? f.graph.getNode('instance')!.components.instance!
        : { componentSetId: 'set', variantId: 'variant1' };
    if (source === 'overlay')
      act(() =>
        f.local.forOwner('opaque').overrideNode('instance', { instance }),
      );
    try {
      act(() => f.drag.session.begin());
      f.move(20);
      expect(f.hook.result.current.width).toBe(100);
      const version = f.graph.getVersion();
      instance.variantId = 'variant2';
      expect(f.graph.getVersion()).toBe(version);
      const live = resolveSceneTarget({
        pageId: f.page.id,
        graph: effectiveSceneGraph(f.graph, f.local),
        components: f.doc.componentIndex,
        target: nodeSceneTarget('instance'),
      });
      expect(live!.node.components.transform.width).toBe(140);
      // No scalar cache: an explicit React getSnapshot read sees borrowed mutation
      // even without a source notification or graph/version change.
      act(() => f.hook.rerender());
      expect(f.hook.result.current.width).toBe(140);
      reset();
      f.move(21);
      expect(reads()).toBe(0);
      expect(f.hook.result.current.width).toBe(140);
    } finally {
      await f.close();
    }
  },
);
it('tears down all subscriptions before reconnect and does not retain a translation proof', async () => {
  reset();
  const f = await setup();
  try {
    act(() => f.drag.session.begin());
    f.move(20);
    reset();
    f.move(21);
    expect(reads()).toBe(0);
    f.hook.unmount();
    reset();
    f.move(22);
    expect(reads()).toBe(0);
    act(() =>
      f.source.updateComponent('variant1', 'transform', { width: 170 }),
    );
    expect(reads()).toBe(0);
    const next = renderHook(() => useEffectiveSize(f.targets), {
      wrapper: f.wrapper,
    });
    try {
      expect(next.result.current.width).toBe(170);
      reset();
      f.move(23);
      expect(reads()).toBeGreaterThan(0);
    } finally {
      next.unmount();
    }
  } finally {
    await f.close();
  }
});

it('notifies a new gesture even if it reuses the same current prepared plan', async () => {
  reset();
  const f = await setup();
  const first = createAuthoredEditProjectionPublisher(
    getCurrentPresence(),
    'first',
  );
  const second = createAuthoredEditProjectionPublisher(
    getCurrentPresence(),
    'second',
  );
  const frame = (x: number) => f.drag.prepared.project({ x, y: 30 }).presence;
  try {
    act(() =>
      first.publish({ ...frame(20), kind: 'drag', gestureId: 'first' }),
    );
    reset();
    act(() =>
      first.publish({ ...frame(21), kind: 'drag', gestureId: 'first' }),
    );
    expect(reads()).toBe(0);
    reset();
    act(() =>
      second.publish({ ...frame(22), kind: 'drag', gestureId: 'second' }),
    );
    expect(reads()).toBeGreaterThan(0);
    reset();
    act(() =>
      second.publish({ ...frame(23), kind: 'drag', gestureId: 'second' }),
    );
    expect(reads()).toBe(0);
    reset();
    act(() => second.clear());
    expect(reads()).toBeGreaterThan(0);
  } finally {
    act(() => {
      second.clear();
      first.clear();
    });
    await f.close();
  }
});

it.each([
  { roots: 1, layers: 128 },
  { roots: 32, layers: 32 },
])(
  'actual Panel preserves fields without size work on pure position: $roots×$layers',
  async ({ roots, layers }) => {
    reset();
    const ids = Array.from({ length: roots }, (_, i) => `root-${i}`);
    const nodes = [{ ...createNode('rect'), id: 'unrelated' }];
    nodes.push({
      ...createNode('frame', {
        componentSet: { defaultVariantId: 'variant', variantAxes: [] },
      }),
      id: 'set',
    });
    nodes.push({
      ...createNode('frame', {
        componentVariant: { coordinates: {} },
        transform: { width: 100, height: 60 },
      }),
      id: 'variant',
      parentId: 'set',
    });
    for (let i = 0; i < layers; i++)
      nodes.push({
        ...createNode('rect', {
          componentLayer: { id: componentLayerId(`layer-${i}`) },
          transform: { x: i, width: 1, height: 1 },
        }),
        id: `child-${i}`,
        parentId: 'variant',
      });
    for (const id of ids)
      nodes.push({
        ...createInstanceNode({
          componentSetId: 'set',
          variantId: 'variant',
          transform: { x: 10, y: 20, width: 100, height: 60, rotation: 0 },
        }),
        id,
      });
    const mounted = await renderEditorFixture(<PrimaryPropertiesPanel />, {
      nodes,
      ids,
    });
    const drag = prepareEditorDrag(mounted, ids);
    const value = (name: string) => {
      const element = screen.getByLabelText(name);
      if (!(element instanceof HTMLInputElement))
        throw new Error('Expected numeric property input');
      return element.value;
    };
    try {
      expect(value('Width')).toBe('100');
      expect(value('Height')).toBe('60');
      expect(value('X')).toBe('10');
      expect(value('Y')).toBe('20');
      act(() => drag.session.begin());
      reset();
      act(() =>
        drag.session.previewPresenceFrame(
          drag.prepared.project({ x: drag.start.x + 1, y: drag.start.y + 2 })
            .presence,
        ),
      );
      const first = reads();
      reset();
      for (let i = 2; i <= 6; i++)
        act(() =>
          drag.session.previewPresenceFrame(
            drag.prepared.project({
              x: drag.start.x + i,
              y: drag.start.y + i * 2,
            }).presence,
          ),
        );
      const repeated = reads();
      expect(value('X')).toBe('16');
      expect(value('Y')).toBe('32');
      expect(value('Width')).toBe('100');
      expect(value('Height')).toBe('60');
      expect(mounted.graph.getNode(ids[0])!.components.transform.x).toBe(10);
      expect(first).toBeGreaterThan(0);
      expect(repeated).toBe(0);
    } finally {
      act(() => drag.session.cancel());
      drag.prepared.dispose();
      await mounted.close();
    }
  },
);
