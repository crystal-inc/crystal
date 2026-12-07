import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type MockInstance,
} from 'vitest';
import { act, cleanup, screen } from '@testing-library/react';
import { createTestNode } from '@repo/engine/testing';
import {
  componentLayerId,
  nodeSceneTarget,
  SYS_TYPE,
  TRANSFORM_BASIS,
} from '@repo/engine/scene';
import type { WorkspaceDoc } from '@repo/workspace';
import { Layers } from '@/features/editor/ui/layers';
import { LayerTreeProjector } from '@/features/editor/ui/layers/layerTreeProjection';
import { useLayerTreeProjector } from '@/features/editor/ui/layers/hooks/useLayerTreeProjector';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { createSceneSelection } from '@/features/editor/core/selection/sceneSelection';
import { renderWithDoc } from '../../../_test-utils';

let projection: MockInstance<LayerTreeProjector['project']>;
const projectRows = LayerTreeProjector.prototype.project;
beforeEach(() => {
  projection = vi.spyOn(LayerTreeProjector.prototype, 'project');
});
const docs: WorkspaceDoc[] = [];
const detachments: Array<() => void> = [];
afterEach(async () => {
  cleanup();
  for (const detach of detachments.splice(0)) detach();
  useSelectionStore.setState({
    selection: createSceneSelection(),
    hoveredTarget: null,
    dropTargetFrameId: null,
    editingPathId: null,
  });
  useActivePageStore.setState({ activePageId: null });
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
  setCurrentDoc(null);
  for (const doc of docs.splice(0)) await doc.destroy();
  vi.restoreAllMocks();
});
function Tree() {
  return (
    <Layers.Provider>
      <Layers.Tree />
    </Layers.Provider>
  );
}
async function mountTree(setup: (doc: WorkspaceDoc) => void) {
  const rendered = await renderWithDoc(<Tree />, {
    setup: (doc) => {
      setup(doc);
      const page = doc.getPages()[0]!;
      detachments.push(attachSceneGraph(page.sceneGraph));
      useActivePageStore.setState({ activePageId: page.id });
    },
  });
  docs.push(rendered.doc);
  return rendered;
}

describe('Layers canonical metadata revision', () => {
  it('does no projection work when a real selected ordinary batch only moves', async () => {
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(
      function (this: HTMLElement) {
        return this.getAttribute('role') === 'tree' ? 480 : 50_000;
      },
    );
    const nodes = Array.from({ length: 64 }, (_, i) => ({
      ...createTestNode('rect'),
      id: 'n-' + i,
      name: 'Node ' + i,
    }));
    const rendered = await mountTree((doc) => {
      const graph = doc.getPages()[0]!.sceneGraph;
      graph.batchUpdate(() => {
        for (const node of nodes) graph.addNode(node);
      });
    });
    const graph = rendered.doc.getPages()[0]!.sceneGraph;
    act(() =>
      useSelectionStore.getState().setSelection(
        nodes.map((n) => nodeSceneTarget(n.id)),
        'preview',
      ),
    );
    projection.mockClear();
    act(() =>
      graph.batchUpdate(() => {
        for (const node of nodes)
          graph.updateComponent(node.id, 'transform', { x: 10, y: 30 });
      }),
    );
    expect(projection).not.toHaveBeenCalled();
    for (const node of nodes) {
      expect(graph.getNode(node.id)?.components.transform.y).toBe(30);
    }
    const rows = screen.getAllByRole('treeitem');
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.length).toBeLessThan(nodes.length);
    for (const row of rows)
      expect(row.getAttribute('aria-selected')).toBe('true');
    const visible = nodes.find(
      (node) => node.name === rows[0]!.getAttribute('aria-label'),
    )!;
    act(() => graph.updateNode(visible.id, { name: 'Renamed' }));
    expect(projection).toHaveBeenCalled();
    expect(screen.getByRole('treeitem', { name: 'Renamed' })).toBeTruthy();
    projection.mockClear();
    act(() =>
      graph.updateComponent(visible.id, 'appearance', { visible: false }),
    );
    expect(projection).toHaveBeenCalled();
    expect(
      screen.getByRole('button', { name: 'Show layer Renamed' }),
    ).toBeTruthy();
    projection.mockClear();
    act(() =>
      rendered.doc
        .getPages()[0]!
        .yNodes.get(visible.id)!
        .set(SYS_TYPE, 'ellipse'),
    );
    expect(projection).toHaveBeenCalled();
    expect(graph.getNode(visible.id)?.type).toBe('ellipse');
  });

  it('refreshes reordered and recreated layers and revokes position-only optimization after a rejected publication', async () => {
    const rendered = await mountTree((doc) => {
      const graph = doc.getPages()[0]!.sceneGraph;
      graph.addNode({
        ...createTestNode('frame'),
        id: 'parent',
        name: 'Parent',
      });
      graph.addNode(
        { ...createTestNode('rect'), id: 'a', name: 'First' },
        'parent',
      );
      graph.addNode(
        { ...createTestNode('rect'), id: 'b', name: 'Second' },
        'parent',
      );
    });
    await rendered.user.click(screen.getByRole('treeitem', { name: 'Parent' }));
    await rendered.user.keyboard('{ArrowRight}');
    const graph = rendered.doc.getPages()[0]!.sceneGraph;
    projection.mockClear();
    const first = screen.getByRole('treeitem', { name: 'First' });
    const second = screen.getByRole('treeitem', { name: 'Second' });
    act(() => graph.reorderChildren('parent', ['b', 'a']));
    expect(projection).toHaveBeenCalled();
    const ordered = screen
      .getAllByRole('treeitem')
      .map((r) => r.getAttribute('aria-label'));
    expect(ordered.indexOf('First')).toBeLessThan(ordered.indexOf('Second'));
    expect(screen.getByRole('treeitem', { name: 'First' })).toBe(first);
    expect(screen.getByRole('treeitem', { name: 'Second' })).toBe(second);
    act(() =>
      graph.batchUpdate(() => {
        graph.removeNodeOnly('a');
        graph.addNode(
          { ...createTestNode('ellipse'), id: 'a', name: 'Recreated' },
          'parent',
        );
      }),
    );
    expect(screen.queryByRole('treeitem', { name: 'First' })).toBeNull();
    expect(screen.getByRole('treeitem', { name: 'Recreated' })).toBeTruthy();
    act(() => graph.moveNode('a', null));
    expect(
      screen
        .getByRole('treeitem', { name: 'Recreated' })
        .getAttribute('aria-level'),
    ).toBe('1');

    expect(graph.hasCompleteShadowProjection()).toBe(true);
    projection.mockClear();
    act(() => graph.updateComponent('a', 'transform', { x: 10 }));
    expect(projection).not.toHaveBeenCalled();

    const raw = rendered.doc.getPages()[0]!.yNodes.get('a')!;
    expect(() =>
      act(() => raw.set(TRANSFORM_BASIS, { rotation: 'bad', skew: 0 })),
    ).toThrow();
    act(() => raw.set(TRANSFORM_BASIS, { rotation: 0, skew: 0 }));
    expect(graph.hasCompleteShadowProjection()).toBe(false);
    projection.mockClear();
    act(() => graph.updateComponent('a', 'transform', { x: 20 }));
    expect(projection).toHaveBeenCalled();
    expect(graph.getNode('a')?.components.transform.x).toBe(20);
  });

  it('updates a layer name without remeasuring off-screen fixed-height rows', async () => {
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(
      function (this: HTMLElement) {
        return this.getAttribute('role') === 'tree' ? 120 : 50_000;
      },
    );
    const readOffscreenKey = vi.fn();
    projection.mockImplementation(function (this: LayerTreeProjector, ...args) {
      const rows = projectRows.call(this, ...args);
      const last = rows.length - 1;
      const row = rows[last];
      if (row)
        rows[last] = {
          ...row,
          get key() {
            readOffscreenKey();
            return row.key;
          },
        };
      return rows;
    });
    const { doc } = await mountTree((workspace) => {
      const graph = workspace.getPages()[0]!.sceneGraph;
      graph.batchUpdate(() => {
        for (let i = 0; i < 48; i++)
          graph.addNode({
            ...createTestNode('frame'),
            id: 'frame-' + i,
            name: 'Frame ' + i,
          });
      });
    });
    const graph = doc.getPages()[0]!.sceneGraph;
    const first = screen.getByRole('treeitem', { name: 'Frame 47' });
    expect(screen.queryByRole('treeitem', { name: 'Frame 0' })).toBeNull();
    readOffscreenKey.mockClear();

    act(() => graph.updateNode('frame-47', { name: 'Renamed' }));

    expect(screen.getByRole('treeitem', { name: 'Renamed' })).toBe(first);
    expect(readOffscreenKey.mock.calls).toHaveLength(0);
  });

  it('refreshes foreign virtual names and keeps position-only batches free on instance pages', async () => {
    let sourceId = '';
    const rendered = await mountTree((doc) => {
      const graph = doc.getPages()[0]!.sceneGraph;
      sourceId = doc.addPage('Foreign source');
      const source = doc.getPage(sourceId)!.sceneGraph;
      source.addNode({
        ...createTestNode('frame', {
          componentSet: { defaultVariantId: 'variant', variantAxes: [] },
        }),
        id: 'set',
      });
      source.addNode(
        {
          ...createTestNode('frame', { componentVariant: { coordinates: {} } }),
          id: 'variant',
        },
        'set',
      );
      source.addNode(
        {
          ...createTestNode('rect', {
            componentLayer: { id: componentLayerId('leaf') },
          }),
          id: 'leaf',
          name: 'Foreign leaf',
        },
        'variant',
      );
      graph.addNode({
        ...createTestNode('frame', {
          instance: { componentSetId: 'set', variantId: 'variant' },
        }),
        id: 'instance',
      });
    });
    const graph = rendered.doc.getPages()[0]!.sceneGraph,
      source = rendered.doc.getPage(sourceId)!.sceneGraph;
    expect(screen.getByRole('treeitem', { name: 'Foreign leaf' })).toBeTruthy();
    projection.mockClear();
    act(() => source.updateNode('leaf', { name: 'Foreign renamed' }));
    expect(projection).toHaveBeenCalled();
    expect(
      screen.getByRole('treeitem', { name: 'Foreign renamed' }),
    ).toBeTruthy();
    act(() => source.updateComponent('leaf', 'transform', { x: 25 }));
    expect(
      screen.getByRole('treeitem', { name: 'Foreign renamed' }),
    ).toBeTruthy();
    // Position-only batches change no row, instance pages included.
    projection.mockClear();
    act(() => graph.updateComponent('instance', 'transform', { x: 300 }));
    expect(projection).not.toHaveBeenCalled();
    act(() => graph.removeComponent('instance', 'instance'));
    projection.mockClear();
    act(() => graph.updateComponent('instance', 'transform', { x: 350 }));
    expect(projection).not.toHaveBeenCalled();
    expect(
      screen.queryByRole('treeitem', { name: 'Foreign renamed' }),
    ).toBeNull();
  });
});

it('replaces graph subscriptions and releases both owned subscriptions on unmount', async () => {
  function Probe({ pageId }: { pageId: string }) {
    const doc = useWorkspaceDoc();
    const graph = doc.getPage(pageId)!.sceneGraph;
    const { revision } = useLayerTreeProjector(doc, graph, pageId);
    return <output aria-label='Layer revision'>{revision}</output>;
  }
  let firstId = '',
    secondId = '';
  const rendered = await renderWithDoc(<div />, {
    setup: (doc) => {
      firstId = doc.getPages()[0]!.id;
      secondId = doc.addPage('Second');
    },
  });
  docs.push(rendered.doc);
  const first = rendered.doc.getPage(firstId)!.sceneGraph,
    second = rendered.doc.getPage(secondId)!.sceneGraph;
  const stopFirst = vi.fn(),
    stopSecond = vi.fn(),
    stopIndex = vi.fn();
  const subscribeFirst = first.subscribeAll.bind(first),
    subscribeSecond = second.subscribeAll.bind(second);
  const subscribeIndex =
    rendered.doc.componentRegistry.subscribeComponentIndex.bind(
      rendered.doc.componentRegistry,
    );
  vi.spyOn(first, 'subscribeAll').mockImplementation((listener) => {
    const stop = subscribeFirst(listener);
    return () => {
      stopFirst();
      stop();
    };
  });
  vi.spyOn(second, 'subscribeAll').mockImplementation((listener) => {
    const stop = subscribeSecond(listener);
    return () => {
      stopSecond();
      stop();
    };
  });
  vi.spyOn(
    rendered.doc.componentRegistry,
    'subscribeComponentIndex',
  ).mockImplementation((listener) => {
    const stop = subscribeIndex(listener);
    return () => {
      stopIndex();
      stop();
    };
  });
  rendered.rerender(<Probe pageId={firstId} />);
  expect(screen.getByLabelText('Layer revision').textContent).toMatch(/^\d+$/);
  rendered.rerender(<Probe pageId={secondId} />);
  expect(stopFirst).toHaveBeenCalledTimes(1);
  expect(stopIndex).toHaveBeenCalledTimes(1);
  rendered.unmount();
  expect(stopSecond).toHaveBeenCalledTimes(1);
  expect(stopIndex).toHaveBeenCalledTimes(2);
});
