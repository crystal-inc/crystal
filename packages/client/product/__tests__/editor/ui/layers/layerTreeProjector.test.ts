import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import { componentLayerId, type SceneTargetKey } from '@repo/engine/scene';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { LayerTreeProjector } from '@/features/editor/ui/layers/layerTreeProjection';
import { buildLayerTreeProjection, rowShape } from './_layerRows';

const docs: WorkspaceDoc[] = [];
afterEach(async () => {
  for (const doc of docs.splice(0)) await doc.destroy();
});

const BOARDS = 10;
const CHILDREN = 20;
const NONE: ReadonlySet<SceneTargetKey> = new Set();

async function boardsPage(withInstance: boolean) {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  docs.push(doc);
  const page = doc.getPages()[0]!;
  const graph = page.sceneGraph;
  graph.batchUpdate(() => {
    for (let b = 0; b < BOARDS; b++) {
      graph.addNode({
        ...createTestNode('frame'),
        id: 'board-' + b,
        name: 'Board ' + b,
      });
      for (let c = 0; c < CHILDREN; c++)
        graph.addNode(
          {
            ...createTestNode('rect'),
            id: `b${b}-c${c}`,
            name: `Child ${b}.${c}`,
          },
          'board-' + b,
        );
    }
    if (withInstance) {
      graph.addNode({
        ...createTestNode('frame', {
          componentSet: { defaultVariantId: 'variant', variantAxes: [] },
        }),
        id: 'set',
        name: 'Set',
      });
      graph.addNode(
        {
          ...createTestNode('frame', { componentVariant: { coordinates: {} } }),
          id: 'variant',
        },
        'set',
      );
      graph.addNode(
        {
          ...createTestNode('rect', {
            componentLayer: { id: componentLayerId('leaf') },
          }),
          id: 'leaf',
          name: 'Leaf',
        },
        'variant',
      );
      graph.addNode(
        {
          ...createTestNode('frame', {
            instance: { componentSetId: 'set', variantId: 'variant' },
          }),
          id: 'instance',
        },
        'board-0',
      );
    }
  });
  const projector = new LayerTreeProjector(
    page.id,
    graph,
    doc.componentRegistry,
  );
  const notify = vi.fn();
  const disconnect = projector.connect(doc.componentRegistry, notify);
  const project = () => projector.project(graph.getRootIds(), NONE);
  const full = () =>
    buildLayerTreeProjection({
      pageId: page.id,
      graph,
      components: doc.componentRegistry,
      rootIds: graph.getRootIds(),
      collapsedKeys: NONE,
    });
  return { doc, graph, projector, notify, disconnect, project, full };
}

describe('LayerTreeProjector', () => {
  it.each([false, true])(
    're-projects only the changed row and its ancestors (instance page: %s)',
    async (withInstance) => {
      const { graph, projector, notify, project, full } =
        await boardsPage(withInstance);
      expect(rowShape(project())).toEqual(rowShape(full()));
      expect(projector.stats.rowsProjected).toBeGreaterThan(BOARDS * CHILDREN);

      graph.updateNode('b5-c3', { name: 'Renamed' });
      const rows = project();
      expect(projector.stats).toEqual({
        rowsProjected: 2,
        instancesResolved: 0,
        slicesBuilt: 2,
      });
      expect(rowShape(rows)).toEqual(rowShape(full()));
      expect(rows.some((row) => row.node.name === 'Renamed')).toBe(true);

      // A position-only batch changes no row: no notification, no work.
      notify.mockClear();
      const revision = projector.getRevision();
      graph.updateComponent('b7-c1', 'transform', { x: 40, y: 50 });
      expect(notify).not.toHaveBeenCalled();
      expect(projector.getRevision()).toBe(revision);

      // Adding a child to one board re-projects that board's slice only.
      graph.addNode(
        { ...createTestNode('rect'), id: 'added', name: 'Added' },
        'board-2',
      );
      project();
      expect(projector.stats.rowsProjected).toBe(2);
      expect(projector.stats.instancesResolved).toBe(0);
    },
  );

  it('re-resolves only the instances a source edit reaches', async () => {
    const { graph, projector, project, full } = await boardsPage(true);
    project();
    graph.updateNode('leaf', { name: 'Leaf renamed' });
    const rows = project();
    expect(projector.stats.instancesResolved).toBe(1);
    // leaf + variant + set, and instance + its logical leaf + board-0.
    expect(projector.stats.rowsProjected).toBe(6);
    expect(rowShape(rows)).toEqual(rowShape(full()));
  });

  it('refreshes every instance row after a source rename with more than 4096 consumers', async () => {
    const { graph, project, disconnect } = await boardsPage(true);
    const instance = graph.getNode('instance')!;
    graph.batchUpdate(() => {
      for (let i = 1; i <= 4096; i++)
        graph.addNode(
          { ...instance, id: 'copy-' + i },
          'board-' + (i % BOARDS),
        );
    });
    const countInstancesWithName = (name: string) =>
      project().filter(
        (row) => row.target.kind === 'instance-layer' && row.node.name === name,
      ).length;
    expect(countInstancesWithName('Leaf')).toBe(4097);
    graph.updateNode('leaf', { name: 'New leaf' });
    expect(countInstancesWithName('New leaf')).toBe(4097);
    disconnect();
  });

  it('re-projects only the toggled row when a collapse key changes', async () => {
    const { graph, projector, full } = await boardsPage(false);
    const key = full().find((row) => row.node.id === 'board-3')!.key;
    projector.project(graph.getRootIds(), NONE);
    const collapsed = new Set([key]);
    const rows = projector.project(graph.getRootIds(), collapsed);
    expect(projector.stats.rowsProjected).toBe(1);
    expect(rows).toHaveLength(BOARDS * (CHILDREN + 1) - CHILDREN);
    projector.project(graph.getRootIds(), new Set());
    expect(projector.stats.rowsProjected).toBe(1);
  });

  it('drops the cache on disconnect and when the graph moved while detached', async () => {
    const { graph, projector, disconnect, project } = await boardsPage(false);
    project();
    disconnect();
    graph.updateNode('b1-c1', { name: 'Detached edit' });
    const rows = project();
    expect(projector.stats.rowsProjected).toBe(rows.length);
    const stop = projector.connect(docs.at(-1)!.componentRegistry, () => {});
    project();
    graph.updateNode('b1-c2', { name: 'Another' });
    expect(project().some((row) => row.node.name === 'Another')).toBe(true);
    stop();
  });
});
