import { afterEach, expect } from 'vitest';
import { fc, it } from '@fast-check/vitest';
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
import { buildLayerTreeProjection, rowShape } from '../_layerRows';

const docs: WorkspaceDoc[] = [];
afterEach(async () => {
  for (const doc of docs.splice(0)) await doc.destroy();
});

const op = fc.tuple(
  fc.constantFrom(
    'add-frame',
    'add-rect',
    'add-instance',
    'rename',
    'rename-source',
    'move',
    'remove',
    'xy',
    'toggle',
  ),
  fc.nat(),
  fc.nat(),
);

it.prop([fc.array(op, { maxLength: 40 })], { numRuns: 60 })(
  'incremental projection equals a full rebuild after any edit sequence',
  async (ops) => {
    const doc = await WorkspaceTesting.open({
      workspaceId: crypto.randomUUID(),
    });
    docs.push(doc);
    const page = doc.getPages()[0]!;
    const graph = page.sceneGraph;
    graph.batchUpdate(() => {
      graph.addNode({
        ...createTestNode('frame', {
          componentSet: { defaultVariantId: 'variant', variantAxes: [] },
        }),
        id: 'set',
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
    });
    const projector = new LayerTreeProjector(
      page.id,
      graph,
      doc.componentRegistry,
    );
    const stop = projector.connect(doc.componentRegistry, () => {});
    let collapsed: ReadonlySet<SceneTargetKey> = new Set();
    let next = 0;
    const authored = () =>
      [...graph.getAllNodes().keys()].filter(
        (id) => id !== 'set' && id !== 'variant' && id !== 'leaf',
      );
    const pick = <T>(items: readonly T[], i: number) =>
      items.length ? items[i % items.length] : undefined;
    const containers = () =>
      authored().filter(
        (id) =>
          graph.getNode(id)?.components.children &&
          !graph.getNode(id)?.components.instance,
      );
    const isWithin = (id: string, ancestor: string) => {
      for (
        let n = graph.getNode(id);
        n;
        n = n.parentId ? graph.getNode(n.parentId) : undefined
      )
        if (n.id === ancestor) return true;
      return false;
    };
    try {
      projector.project(graph.getRootIds(), collapsed);
      for (const [kind, a, b] of ops) {
        const parent = b % 3 === 0 ? null : (pick(containers(), b) ?? null);
        const target = pick(authored(), a);
        const id = 'n' + next++;
        switch (kind) {
          case 'add-frame':
            graph.addNode({ ...createTestNode('frame'), id, name: id }, parent);
            break;
          case 'add-rect':
            graph.addNode({ ...createTestNode('rect'), id, name: id }, parent);
            break;
          case 'add-instance':
            graph.addNode(
              {
                ...createTestNode('frame', {
                  instance: { componentSetId: 'set', variantId: 'variant' },
                }),
                id,
              },
              parent,
            );
            break;
          case 'rename':
            if (target) graph.updateNode(target, { name: 'r' + a });
            break;
          case 'rename-source':
            graph.updateNode('leaf', { name: 'leaf ' + a });
            break;
          case 'move':
            if (target && (parent === null || !isWithin(parent, target)))
              graph.moveNode(target, parent, b % 4);
            break;
          case 'remove':
            if (target) graph.removeNode(target);
            break;
          case 'xy':
            if (target)
              graph.updateComponent(target, 'transform', { x: a, y: b });
            break;
          case 'toggle': {
            const key = target
              ? sceneTargetKey(nodeSceneTarget(target))
              : undefined;
            if (key) {
              const toggled = new Set(collapsed);
              if (!toggled.delete(key)) toggled.add(key);
              collapsed = toggled;
            }
            break;
          }
        }
        const rows = projector.project(graph.getRootIds(), collapsed);
        const full = buildLayerTreeProjection({
          pageId: page.id,
          graph,
          components: doc.componentRegistry,
          rootIds: graph.getRootIds(),
          collapsedKeys: collapsed,
        });
        expect(rowShape(rows)).toEqual(rowShape(full));
      }
    } finally {
      stop();
    }
  },
);
