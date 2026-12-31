import { layerRowRange } from '@/features/editor/ui/layers/layerRowRange';
import { rowsLockedByAncestor } from '@/features/editor/ui/layers/lockedByAncestor';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import {
  componentLayerId,
  nodeSceneTarget,
  sceneTargetKey,
  type SceneTargetKey,
} from '@repo/engine/scene';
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

  describe('a frame that was already collapsed when its children arrived', () => {
    /** outer > frame (collapsed) > children; none of the children ever had a row. */
    async function collapsedFrame(children: readonly string[]) {
      const page = await boardsPage(false);
      const { graph, projector, doc } = page;
      graph.batchUpdate(() => {
        graph.addNode({ ...createTestNode('frame'), id: 'outer' });
        graph.addNode({ ...createTestNode('frame'), id: 'frame' }, 'outer');
        for (const id of children)
          graph.addNode({ ...createTestNode('frame'), id }, 'frame');
      });
      const collapsed: ReadonlySet<SceneTargetKey> = new Set([
        sceneTargetKey(nodeSceneTarget('frame')),
      ]);
      const projectChecked = (
        keys: ReadonlySet<SceneTargetKey> = collapsed,
      ) => {
        const rows = projector.project(graph.getRootIds(), keys);
        expect(rowShape(rows)).toEqual(
          rowShape(
            buildLayerTreeProjection({
              pageId: doc.getPages()[0]!.id,
              graph,
              components: doc.componentRegistry,
              rootIds: graph.getRootIds(),
              collapsedKeys: keys,
            }),
          ),
        );
        return rows;
      };
      const hasChildren = () =>
        projectChecked().find((row) => row.node.id === 'frame')!.hasChildren;
      expect(hasChildren()).toBe(true);
      return { ...page, projectChecked, hasChildren };
    }

    it.each([
      ['the page', null],
      ['its grandparent', 'outer'],
      ['another board', 'board-1'],
    ])('has no children after the last one moves to %s', async (_, parent) => {
      const { graph, hasChildren, notify } = await collapsedFrame(['only']);
      notify.mockClear();
      graph.moveNode('only', parent);
      expect(notify).toHaveBeenCalledOnce();
      expect(hasChildren()).toBe(false);
      graph.moveNode('only', 'frame');
      expect(hasChildren()).toBe(true);
    });

    it('has no children after the last one is deleted', async () => {
      const { graph, hasChildren } = await collapsedFrame(['first', 'last']);
      graph.removeNode('first');
      expect(hasChildren()).toBe(true);
      graph.removeNode('last');
      expect(hasChildren()).toBe(false);
    });

    it('follows undo and redo of the move and of the deletion', async () => {
      const { doc, graph, hasChildren } = await collapsedFrame(['only']);
      const { undo } = doc;
      for (const edit of [
        () => graph.moveNode('only', null),
        () => graph.removeNode('only'),
      ]) {
        undo.stopCapturing();
        edit();
        expect(hasChildren()).toBe(false);
        undo.undo();
        expect(hasChildren()).toBe(true);
        undo.redo();
        expect(hasChildren()).toBe(false);
        undo.undo();
        expect(hasChildren()).toBe(true);
      }
    });

    it('expands to its current children after hidden edits', async () => {
      const { graph, projectChecked } = await collapsedFrame(['a', 'b']);
      graph.moveNode('a', 'b');
      projectChecked();
      graph.moveNode('a', null);
      projectChecked();
      const rows = projectChecked(NONE);
      expect(rows.some((row) => row.node.id === 'b' && row.depth === 2)).toBe(
        true,
      );
      graph.moveNode('b', null);
      projectChecked(NONE);
      projectChecked();
    });

    it('re-projects only the rows the move reaches', async () => {
      const { graph, projector, projectChecked } = await collapsedFrame([
        'only',
      ]);
      graph.moveNode('only', null);
      projectChecked();
      // The moved row, the emptied frame and the frame's parent.
      expect(projector.stats.rowsProjected).toBe(3);
    });
  });
});

describe('Layers viewport', () => {
  it('builds one slice per frame and resolves only requested leaves', async () => {
    const { graph, projector, full } = await boardsPage(false);
    const window = projector.project(graph.getRootIds(), NONE, () => false);
    expect(projector.stats).toEqual({
      slicesBuilt: BOARDS,
      rowsProjected: BOARDS,
      instancesResolved: 0,
    });
    expect(window.length).toBe(BOARDS * (CHILDREN + 1));
    expect(window.at(-1)).toBeUndefined();
    expect(window.at(window.length)).toBeUndefined();
    expect(rowShape(window.slice())).toEqual(rowShape(full()));
    graph.updateNode('b5-c3', { name: 'Renamed' });
    const next = projector.project(graph.getRootIds(), NONE, () => false);
    expect(projector.stats.slicesBuilt).toBe(1);
    expect(rowShape(next.slice())).toEqual(rowShape(full()));
    const index = window.indexOfTarget({ kind: 'node', nodeId: 'b5-c3' });
    expect(window.at(index)?.node.name).toBe('Child 5.3');
    expect(next.at(index)?.node.name).toBe('Renamed');
  });

  it('preserves order, hidden imports, locks and logical rows through move and collapse', async () => {
    const { graph, projector, full } = await boardsPage(true);
    graph.updateComponent('board-5', 'appearance', { locked: true });
    const hidden = new Set(['b6-c8', 'board-5', 'b5-c3']);
    const check = () => {
      const window = projector.project(graph.getRootIds(), NONE, (id) =>
        hidden.has(id),
      );
      const rows = full();
      const held = rowsLockedByAncestor(rows);
      const expected = rows.filter((row) => !hidden.has(row.node.id));
      expect(rowShape(window.slice())).toEqual(rowShape(expected));
      expect(expected.map((_, i) => window.lockedAt(i))).toEqual(
        expected.map((row) => held.has(row.key)),
      );
      expect(layerRowRange(window, 'b6-c3', expected[2]!.target)).toEqual(
        layerRowRange(expected, 'b6-c3', expected[2]!.target),
      );
      expect(expected.map((row) => window.indexOfTarget(row.target))).toEqual(
        expected.map((_, i) => i),
      );
    };
    check();
    graph.moveNode('b5-c9', 'board-6', 1);
    check();
    graph.removeNode('b6-c10');
    check();
    const collapsed = new Set([
      sceneTargetKey({ kind: 'node', nodeId: 'board-6' }),
    ]);
    const window = projector.project(
      graph.getRootIds(),
      collapsed,
      () => false,
    );
    expect(window.slice().some((row) => row.node.id === 'b5-c9')).toBe(false);
    check();
  });
});
