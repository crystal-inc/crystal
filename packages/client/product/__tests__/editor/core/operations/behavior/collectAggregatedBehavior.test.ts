import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SceneGraph } from '@repo/engine/scene';
import { createTestNode } from '@repo/engine/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  behaviorLayerUnderInnerSource,
  seedBehaviorScene,
  seedNestedSourceScene,
} from '@test/_behaviorScene';
import {
  collectAggregatedBehavior,
  collectInstanceLayerBehavior,
} from '@/features/editor/core/operations/behavior/collectAggregatedBehavior';
import type { FocusDiagnostic } from '@/features/focus-mode/core/stores/focusTwinReport';
import { createBehaviorDependencies } from '@/features/editor/core/operations/behavior/behaviorScope';
import { resolveTestSceneTarget } from '@test/_sceneTargetTestUtils';

let doc: WorkspaceDoc;
let graph: SceneGraph;
let ids: ReturnType<typeof seedBehaviorScene>;

beforeEach(async () => {
  doc = await WorkspaceTesting.open({
    workspaceId: `behavior-aggregate-${crypto.randomUUID()}`,
  });
  graph = doc.getPages()[0]!.sceneGraph;
  ids = seedBehaviorScene(graph);
});

afterEach(async () => {
  await doc.destroy();
});

function collect(input: {
  rootIds: readonly string[];
  includeRoots: boolean;
  diagnostics?: readonly FocusDiagnostic[];
}) {
  return collectAggregatedBehavior({
    pageId: doc.getPages()[0]!.id,
    graph,
    components: doc.componentIndex,
    rootIds: input.rootIds,
    includeRoots: input.includeRoots,
    diagnostics: input.diagnostics ?? [],
  });
}

describe('collectAggregatedBehavior', () => {
  it('collapses identical kind+title across siblings into one row with every owner', () => {
    const rows = collect({ rootIds: ['page'], includeRoots: false });
    const lift = rows.find((r) => r.title === 'Lift')!;
    expect(lift.owners.map((o) => o.nodeId)).toEqual(['c1', 'c2', 'c3']);
    expect(lift.owners.map((o) => o.entryId)).toEqual(ids.liftEntryIds);
    expect(lift).toMatchObject({ kind: 'hover', inherited: false, warning: null });
  });

  it('reports a missing navigate target as its own warning row', () => {
    const rows = collect({ rootIds: ['page'], includeRoots: false });
    expect(
      rows.find((r) => r.warning?.kind === 'missing-navigate-target'),
    ).toMatchObject({
      owners: [{ nodeId: 'cta', name: 'cta', entryId: ids.ctaEntryId }],
      warning: { frameId: 'gone' },
    });
  });

  it('includes component-source entries through an instance, read-only', () => {
    const rows = collect({ rootIds: ['page'], includeRoots: false });
    expect(rows.find((r) => r.title === 'Bounce')).toMatchObject({
      kind: 'press',
      inherited: true,
      owners: [
        {
          target: { kind: 'instance-layer', instanceId: 'i' },
          entryId: ids.bounceEntryId,
        },
      ],
    });
  });

  it('turns a rejected navigate (reported by entryId) into a warning row on that entry', () => {
    // The target exists, so only the twin's rejection can flag the entry.
    graph.addNode({ ...createTestNode('frame'), id: 'gone', name: 'gone' });
    const rows = collect({
      rootIds: ['page'],
      includeRoots: false,
      diagnostics: [
        {
          entryId: ids.ctaEntryId,
          nodeId: 'elsewhere',
          message: 'Navigate target is not a top-level frame on this page',
        },
      ],
    });
    expect(
      rows.find((r) => r.owners[0]?.entryId === ids.ctaEntryId)!.warning,
    ).toMatchObject({ kind: 'diagnostic' });
  });

  it('turns a twin diagnostic into a warning row on that entry', () => {
    const rows = collect({
      rootIds: ['page'],
      includeRoots: false,
      diagnostics: [
        { entryId: ids.liftEntryIds[1]!, nodeId: 'c2', message: 'el is null' },
      ],
    });
    const lift = rows.filter((r) => r.title === 'Lift');
    expect(lift).toHaveLength(2);
    expect(lift[0]!.owners.map((o) => o.nodeId)).toEqual(['c1', 'c3']);
    expect(lift[1]).toMatchObject({
      owners: [{ nodeId: 'c2' }],
      warning: { kind: 'diagnostic', message: 'el is null' },
    });
  });

  it('ignores a runtime diagnostic reported for another node', () => {
    const rows = collect({
      rootIds: ['page'],
      includeRoots: false,
      diagnostics: [
        { entryId: ids.liftEntryIds[1]!, nodeId: 'c1', message: 'el is null' },
      ],
    });
    expect(rows.filter((r) => r.title === 'Lift')).toHaveLength(1);
  });

  it('with includeRoots lists the selected nodes own entries first', () => {
    const rows = collect({ rootIds: ['cta', 'c1'], includeRoots: true });
    expect(rows.map((r) => r.owners.map((o) => o.nodeId))).toEqual([
      ['cta'],
      ['c1'],
    ]);
    expect(collect({ rootIds: ['c1'], includeRoots: false })).toEqual([]);
  });

  it('lists disabled entries', () => {
    graph.updateComponent('c1', 'behavior', {
      entries: [{ ...graph.getNode('c1')!.components.behavior!.entries[0]!, enabled: false }],
    });
    const rows = collect({ rootIds: ['c1'], includeRoots: true });
    expect(rows).toMatchObject([{ title: 'Lift', enabled: false }]);
  });

  it('lists a selected instance layer and its own entries as inherited', () => {
    const layer = resolveTestSceneTarget(doc, {
      kind: 'instance-layer',
      instanceId: 'i',
      layerPath: [
        graph.getNode('bounce-layer')!.components.componentLayer!.id,
      ],
    });
    const rows = collectInstanceLayerBehavior({
      pageId: doc.getPages()[0]!.id,
      graph,
      components: doc.componentIndex,
      layer,
      diagnostics: [],
    });
    expect(rows).toMatchObject([{ title: 'Bounce', inherited: true }]);
  });

  it('counts a child once when a multi-selection holds it and its parent', () => {
    const rows = collect({ rootIds: ['page', 'c1'], includeRoots: true });
    expect(rows.find((r) => r.title === 'Lift')!.owners.map((o) => o.nodeId)).toEqual(
      ['c1', 'c2', 'c3'],
    );
    expect(collect({ rootIds: ['c1', 'c1'], includeRoots: true })).toHaveLength(1);
  });

  it('does not apply a twin diagnostic to a component-inherited entry, but marks it on the component', () => {
    const diagnostics = [
      { entryId: ids.bounceEntryId, nodeId: 'bounce-layer', message: 'el is null' },
    ];
    const inherited = collect({ rootIds: ['page'], includeRoots: false, diagnostics });
    expect(inherited.find((r) => r.title === 'Bounce')).toMatchObject({
      inherited: true,
      warning: null,
    });
    const source = collect({ rootIds: ['set'], includeRoots: false, diagnostics });
    expect(source.find((r) => r.title === 'Bounce')).toMatchObject({
      inherited: false,
      warning: { kind: 'diagnostic', message: 'el is null' },
    });
  });

  it('flags a missing target only on a navigate entry', () => {
    const cta = graph.getNode('cta')!.components.behavior!.entries[0]!;
    graph.updateComponent('cta', 'behavior', {
      entries: [{ ...cta, kind: 'hover' }],
    });
    const rows = collect({ rootIds: ['cta'], includeRoots: true });
    expect(rows).toMatchObject([{ kind: 'hover', warning: null }]);
  });

  it('records what it read: visited nodes, navigate targets and covered roots', () => {
    const dependencies = createBehaviorDependencies();
    collectAggregatedBehavior({
      pageId: doc.getPages()[0]!.id,
      graph,
      components: doc.componentIndex,
      rootIds: ['page'],
      includeRoots: false,
      diagnostics: [],
      dependencies,
    });
    expect([...dependencies.subtreeRoots].sort()).toEqual(['i', 'page', 'set']);
    expect(dependencies.instances).toEqual(new Set(['i']));
    expect(dependencies.componentSets).toEqual(new Set(['set']));
    expect(dependencies.nodes).toEqual(new Set(['c1', 'c2', 'c3', 'cta', 'gone', 'i', 'bounce-layer']));
  });

  it('records every component set the resolved tree renders, nested ones included', () => {
    seedNestedSourceScene(graph);
    graph.addNode(behaviorLayerUnderInnerSource('Pulse'), 'varB');
    const dependencies = createBehaviorDependencies();
    const rows = collectAggregatedBehavior({
      pageId: doc.getPages()[0]!.id,
      graph,
      components: doc.componentIndex,
      rootIds: ['nested-page'],
      includeRoots: false,
      diagnostics: [],
      dependencies,
    });
    expect(rows).toMatchObject([{ title: 'Pulse', inherited: true }]);
    expect(dependencies.componentSets).toEqual(new Set(['setA', 'setB']));
  });
});

