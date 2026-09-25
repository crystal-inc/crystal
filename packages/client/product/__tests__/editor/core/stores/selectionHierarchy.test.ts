import { afterEach, describe, expect, it } from 'vitest';
import { createTestComponentIndex, createTestNode } from '@repo/engine/testing';
import {
  componentLayerId,
  nodeSceneTarget,
  nodeSceneTargets,
  sceneTargetKey,
  type SceneTarget,
} from '@repo/engine/scene';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { attachSelectionPruning } from '@/features/editor/core/workspace/selectionPruning';
import { sceneSelectionTargets } from '@/features/editor/core/selection/sceneSelection';

afterEach(() => {
  useSelectionStore.getState().clearSelection();
  useSceneStore.setState({ graph: null });
});

function hierarchy() {
  const graph = WorkspaceTesting.createStandaloneSceneGraph();
  for (const [id, parentId] of [
    ['outer', null],
    ['inner', 'outer'],
    ['child', 'inner'],
    ['sibling', null],
  ] as const) {
    graph.addNode({ ...createTestNode('frame'), id }, parentId ?? undefined);
  }
  useSceneStore.setState({ graph });
  return graph;
}

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

const selected = () =>
  sceneSelectionTargets(useSelectionStore.getState().selection);

describe('highest selected ancestors', () => {
  it('retains a selected grandparent and independent sibling without a separate child target', () => {
    hierarchy();

    useSelectionStore
      .getState()
      .setSelection(nodeSceneTargets(['outer', 'child', 'sibling']));

    expect(selected()).toEqual(nodeSceneTargets(['outer', 'sibling']));
    useSelectionStore.getState().select(nodeSceneTarget('child'));
    expect(selected()).toEqual([nodeSceneTarget('child')]);
  });
  it.each([
    ['child', 'inner', 'outer'],
    ['outer', 'inner', 'child'],
    ['inner', 'child', 'outer'],
  ])('normalizes marquee order %j to its highest ancestor', (...ids) => {
    hierarchy();
    useSelectionStore.getState().setSelection(nodeSceneTargets(ids));
    expect(selected()).toEqual([nodeSceneTarget('outer')]);
    expect(useSelectionStore.getState().selection.primaryKey).toBe(
      sceneTargetKey(nodeSceneTarget('outer')),
    );
  });

  it('shift-selecting an ancestor replaces descendants and toggling it off does not resurrect them', () => {
    hierarchy();
    const selection = useSelectionStore.getState();
    selection.select(nodeSceneTarget('child'));
    selection.toggleSelect(nodeSceneTarget('outer'));
    expect(selected()).toEqual([nodeSceneTarget('outer')]);
    selection.toggleSelect(nodeSceneTarget('child'));
    expect(selected()).toEqual([nodeSceneTarget('outer')]);
    selection.toggleSelect(nodeSceneTarget('outer'));
    expect(selected()).toEqual([]);
  });

  it('keeps siblings and preserves a surviving history primary', () => {
    const graph = hierarchy();
    graph.addNode({ ...createTestNode('rect'), id: 'other-child' }, 'inner');
    const targets = nodeSceneTargets(['child', 'other-child']);
    useSelectionStore
      .getState()
      .restoreSelection({ targets, primaryKey: sceneTargetKey(targets[0]!) });
    expect(selected()).toEqual(targets);
    expect(useSelectionStore.getState().selection.primaryKey).toBe(
      sceneTargetKey(targets[0]!),
    );
    useSelectionStore
      .getState()
      .restoreSelection({
        targets: nodeSceneTargets(['child', 'outer']),
        primaryKey: sceneTargetKey(targets[0]!),
      });
    expect(selected()).toEqual([nodeSceneTarget('outer')]);
    expect(useSelectionStore.getState().selection.primaryKey).toBe(
      sceneTargetKey(nodeSceneTarget('outer')),
    );
  });

  it('uses exact instance path prefixes without conflating other instances or source nodes', () => {
    hierarchy();
    const layer = (instanceId: string, ...path: string[]): SceneTarget => ({
      kind: 'instance-layer',
      instanceId,
      layerPath: path.map(componentLayerId),
    });
    const parent = layer('instance-a', 'group');
    const child = layer('instance-a', 'group', 'nested', 'label');
    const sibling = layer('instance-a', 'other');
    const otherInstance = layer('instance-b', 'group', 'nested', 'label');
    const source = nodeSceneTarget('source-label');
    const selection = useSelectionStore.getState();
    selection.setSelection([child, sibling, parent, otherInstance, source]);
    expect(selected()).toEqual([sibling, parent, otherInstance, source]);
    selection.select(child);
    expect(selected()).toEqual([child]);
    selection.toggleSelect(nodeSceneTarget('instance-a'));
    expect(selected()).toEqual([nodeSceneTarget('instance-a')]);
  });

  it('covers instance layers through a selected concrete ancestor above their root', () => {
    const graph = hierarchy();
    graph.addNode({ ...createTestNode('frame'), id: 'instance-a' }, 'inner');
    useSelectionStore
      .getState()
      .setSelection([
        {
          kind: 'instance-layer',
          instanceId: 'instance-a',
          layerPath: [componentLayerId('label')],
        },
        nodeSceneTarget('outer'),
      ]);
    expect(selected()).toEqual([nodeSceneTarget('outer')]);
  });

  it('reconciles selected siblings when a graph edit moves one below the other', () => {
    const graph = hierarchy();
    cleanups.push(
      attachSelectionPruning({
        pageId: 'page',
        sceneGraph: graph,
        components: createTestComponentIndex(graph),
      }),
    );
    useSelectionStore
      .getState()
      .setSelection(nodeSceneTargets(['outer', 'sibling']));

    graph.moveNode('sibling', 'inner');

    expect(selected()).toEqual([nodeSceneTarget('outer')]);
  });

  it('keeps unknown targets while the graph is unavailable and clears normally', () => {
    useSceneStore.setState({ graph: null });
    useSelectionStore
      .getState()
      .setSelection(nodeSceneTargets(['unknown-a', 'unknown-b']));
    expect(selected()).toEqual(nodeSceneTargets(['unknown-a', 'unknown-b']));
    useSelectionStore.getState().clearSelection();
    expect(selected()).toEqual([]);
  });

  it('reparent reconciliation preserves an independent surviving primary', () => {
    const graph = hierarchy();
    graph.addNode({ ...createTestNode('rect'), id: 'independent' });
    cleanups.push(
      attachSelectionPruning({
        pageId: 'page',
        sceneGraph: graph,
        components: createTestComponentIndex(graph),
      }),
    );
    const primaryKey = sceneTargetKey(nodeSceneTarget('outer'));
    useSelectionStore.getState().restoreSelection({
      targets: nodeSceneTargets(['outer', 'sibling', 'independent']),
      primaryKey,
    });
    graph.moveNode('sibling', 'inner');
    expect(selected()).toEqual(nodeSceneTargets(['outer', 'independent']));
    expect(useSelectionStore.getState().selection.primaryKey).toBe(primaryKey);
  });
});
