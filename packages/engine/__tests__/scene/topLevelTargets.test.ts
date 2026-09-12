import { describe, expect, it, vi } from 'vitest';
import { fc } from '@fast-check/vitest';
import { createStandaloneSceneGraph, createTestNode } from '../../src/testing';
import {
  componentLayerId,
  collectTopLevelSceneTargets,
  filterMappedSceneTargetsToTopLevel,
  sceneTargetKey,
  filterSceneTargetsToTopLevel,
  filterToTopLevel,
  nodeSceneTargets,
  type SceneTarget,
} from '../../src/scene';

function graphWithAncestors() {
  const graph = createStandaloneSceneGraph();
  for (const [id, parentId] of [
    ['outer', null],
    ['middle', 'outer'],
    ['leaf', 'middle'],
    ['sibling', null],
  ] as const) {
    graph.addNode({ ...createTestNode('frame'), id }, parentId ?? undefined);
  }
  return graph;
}

describe('highest selected targets', () => {
  it('shares full ancestor filtering with node-only operations', () => {
    const graph = graphWithAncestors();
    expect(
      filterToTopLevel(graph, ['leaf', 'outer', 'sibling', 'outer']),
    ).toEqual(['outer', 'sibling']);
    expect(filterToTopLevel(graph, ['leaf', 'sibling'])).toEqual([
      'leaf',
      'sibling',
    ]);
  });

  it('preserves empty and unknown input without treating a missing node as an ancestor', () => {
    const graph = graphWithAncestors();
    expect(filterToTopLevel(graph, [])).toEqual([]);
    expect(filterToTopLevel(graph, ['unknown', 'leaf'])).toEqual([
      'unknown',
      'leaf',
    ]);
  });

  it('compares entire logical path segments within the same owning instance', () => {
    const graph = graphWithAncestors();
    const layer = (instanceId: string, ...segments: string[]): SceneTarget => ({
      kind: 'instance-layer',
      instanceId,
      layerPath: segments.map(componentLayerId),
    });
    const selected = [
      layer('a', 'group', 'label'),
      layer('a', 'group'),
      layer('a', 'group-other', 'label'),
      layer('b', 'group', 'label'),
    ];
    expect(filterSceneTargetsToTopLevel(graph, selected)).toEqual(
      selected.slice(1),
    );
    expect(filterSceneTargetsToTopLevel(graph, [selected[0]!])).toEqual([
      selected[0],
    ]);
  });

  it('does not confuse a component source descendant with an instance occurrence', () => {
    const graph = graphWithAncestors();
    const target: SceneTarget = {
      kind: 'instance-layer',
      instanceId: 'sibling',
      layerPath: [componentLayerId('leaf')],
    };
    expect(
      filterSceneTargetsToTopLevel(graph, [
        ...nodeSceneTargets(['outer']),
        target,
      ]),
    ).toEqual([...nodeSceneTargets(['outer']), target]);
  });
});

describe('ancestor-first candidate acceptance', () => {
  it('evaluates a candidate ancestor before its child without changing result order', () => {
    const graph = graphWithAncestors();
    const accepts = vi.fn(() => true);
    const targets = nodeSceneTargets(['leaf', 'sibling', 'outer']);
    expect(collectTopLevelSceneTargets(graph, targets, accepts)).toEqual(
      targets.slice(1),
    );
    expect(accepts.mock.calls.flat()).toEqual(
      nodeSceneTargets(['outer', 'sibling']),
    );
  });

  it('continues to a child after precise rejection of its candidate parent', () => {
    const graph = graphWithAncestors();
    const targets = nodeSceneTargets(['leaf', 'outer']);
    expect(
      collectTopLevelSceneTargets(
        graph,
        targets,
        (target) => target.kind === 'node' && target.nodeId === 'leaf',
      ),
    ).toEqual([targets[0]]);
  });

  it('matches eager precise acceptance and canonical normalization across generated forests and exact paths', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            parent: fc.nat(),
            accepted: fc.boolean(),
            order: fc.integer(),
            virtual: fc.boolean(),
          }),
          { minLength: 1, maxLength: 70 },
        ),
        (rows) => {
          const graph = createStandaloneSceneGraph();
          for (let i = 0; i < rows.length; i++) {
            const parent = rows[i]!.parent % (i + 1);
            graph.addNode(
              { ...createTestNode('frame'), id: `n${i}` },
              parent === i ? undefined : `n${parent}`,
            );
          }
          const candidates: SceneTarget[] = rows.map((row, i) =>
            row.virtual
              ? {
                  kind: 'instance-layer',
                  instanceId: `n${i % 3}`,
                  layerPath: [
                    componentLayerId(`g${i % 2}`),
                    ...(i % 2 ? [componentLayerId(`l${i}`)] : []),
                  ],
                }
              : { kind: 'node', nodeId: `n${i}` },
          );
          const accepted = new Set(
            candidates.filter((_, i) => rows[i]!.accepted).map(sceneTargetKey),
          );
          const ordered = candidates
            .map((target, i) => ({ target, order: rows[i]!.order }))
            .sort((a, b) => a.order - b.order)
            .map((x) => x.target);
          const eager = ordered.filter((target) =>
            accepted.has(sceneTargetKey(target)),
          );
          const reference = filterSceneTargetsToTopLevel(graph, eager);
          expect(
            collectTopLevelSceneTargets(graph, ordered, (target) =>
              accepted.has(sceneTargetKey(target)),
            ),
          ).toEqual(reference);
          expect(
            filterMappedSceneTargetsToTopLevel(
              graph,
              new Map(eager.map((target) => [sceneTargetKey(target), target])),
            ),
          ).toEqual(reference);
        },
      ),
      { seed: 6182026, numRuns: 1000 },
    );
  });
});
