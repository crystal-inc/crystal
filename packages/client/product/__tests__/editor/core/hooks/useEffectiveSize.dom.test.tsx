import { act, renderHook } from '@testing-library/react';
import { flushSync } from 'react-dom';
import type { ReactNode } from 'react';
import { expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  LocalScene,
  nodeSceneTarget,
  resolveSceneTargets,
} from '@repo/engine/scene';
import { createNode, createInstanceNode } from '@repo/engine/nodes';
import {
  DEFAULT_FLEX_LAYOUT,
  DEFAULT_FLEX_ITEM_LAYOUT,
} from '@repo/engine/layout';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useEffectiveSize } from '@/features/editor/core/hooks/useEffectiveSize';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import {
  prepareEditorDrag,
  createNodePresenceSession,
} from '@test/editor/core/hooks/_editorFixture';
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
it('subscribes the stable size source directly to cross-page registry and canonical override changes', async () => {
  const f = await setup({ crossPage: true });
  try {
    act(() => f.drag.session.begin());
    f.move(20);

    f.move(21);

    act(() =>
      f.source.updateComponent('variant1', 'transform', { width: 130 }),
    );
    expect(f.hook.result.current.width).toBe(130);

    f.move(22);

    f.move(23);

    act(() =>
      f.graph.updateComponent('instance', 'instance', {
        variantId: 'variant2',
      }),
    );
    expect(f.hook.result.current.width).toBe(140);
  } finally {
    await f.close();
  }
});
it('keeps private Fill dimensions, pending-batch explicit reads and authored resize live', async () => {
  const f = await setup({ fill: true });
  const owner = f.local.forOwner('geometry', { role: 'derived-background' });
  try {
    act(() => owner.overrideNode('instance', { transform: { width: 140 } }));
    expect(f.hook.result.current.width).toBe(140);
    act(() => f.drag.session.begin());
    f.move(20);

    f.move(21);

    act(() => owner.overrideNode('instance', { transform: { width: 160 } }));
    expect(f.hook.result.current.width).toBe(160);

    f.move(22);

    f.move(23);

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
