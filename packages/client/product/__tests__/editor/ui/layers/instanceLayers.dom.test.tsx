import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { createTestNode } from '@repo/engine/testing';
import { nodeSceneTargets } from '@repo/engine/scene';
import { createComponent } from '@/features/editor/core/operations/component-nodes/createComponent';
import { createInstance } from '@/features/editor/core/operations/component-nodes/createInstance';
import { duplicateNodes } from '@/features/editor/core/operations/duplicateNodes';
import { createSceneSelection } from '@/features/editor/core/selection/sceneSelection';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { Layers } from '@/features/editor/ui/layers';
import { renderWithDoc } from '../../../_test-utils';

function LayersHarness() {
  return (
    <Layers.Provider>
      <Layers.Tree />
    </Layers.Provider>
  );
}

afterEach(() => {
  cleanup();
  useSelectionStore.setState({
    selection: createSceneSelection(),
    hoveredTarget: null,
    dropTargetFrameId: null,
    editingPathId: null,
  });
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
});

describe('instance layers hierarchy', () => {
  it('projects both instances without materializing children and selects a logical child after collapse', async () => {
    const { user, graph, firstInstanceId, physicalNodeCount } =
      await renderInstanceLayers();

    expect(
      screen
        .getByRole('treeitem', { name: 'Instance Alpha' })
        .getAttribute('aria-expanded'),
    ).toBe('true');
    expect(
      screen
        .getByRole('treeitem', { name: 'Instance Beta' })
        .getAttribute('aria-expanded'),
    ).toBe('true');
    expect(screen.getAllByRole('treeitem', { name: 'Card body' })).toHaveLength(
      2,
    );
    expect(graph.getAllNodes().size).toBe(physicalNodeCount);

    const beta = screen.getByRole('treeitem', { name: 'Instance Beta' });
    await user.click(beta);
    await user.keyboard('{ArrowLeft}');
    expect(
      screen
        .getByRole('treeitem', { name: 'Instance Beta' })
        .getAttribute('aria-expanded'),
    ).toBe('false');

    const visibleChild = screen.getByRole('treeitem', { name: 'Card body' });
    await user.click(visibleChild);

    const selection = useSelectionStore.getState().selection;
    expect([...selection.targets.values()]).toEqual([
      {
        kind: 'instance-layer',
        instanceId: firstInstanceId,
        layerPath: [expect.any(String)],
      },
    ]);
    expect(graph.getAllNodes().size).toBe(physicalNodeCount);
  });

  it('offers no padlock to press on an instance layer, and shows the lock its main component sets', async () => {
    const { graph } = await renderInstanceLayers();

    // An instance's layers take the lock from their main component.
    expect(
      screen.queryAllByRole('button', { name: 'Lock layer Card body' }),
    ).toEqual([]);
    expect(screen.queryAllByRole('img', { name: 'Card body is locked' })).toEqual(
      [],
    );

    act(() => {
      graph.updateComponent('source-child', 'appearance', { locked: true });
    });
    await waitFor(() =>
      expect(
        screen.getAllByRole('img', { name: 'Card body is locked' }),
      ).toHaveLength(2),
    );
    expect(
      screen.queryAllByRole('button', { name: 'Unlock layer Card body' }),
    ).toEqual([]);
  });

  it('renames an instance root through its semantic empty-path name override', async () => {
    const { user, graph, firstInstanceId } = await renderInstanceLayers();
    const rawName = graph.getNode(firstInstanceId)!.name;

    await user.dblClick(
      screen.getByRole('treeitem', { name: 'Instance Alpha' }),
    );
    const input = await screen.findByRole('textbox', { name: 'Layer name' });
    await user.clear(input);
    await user.type(input, 'Renamed instance{Enter}');

    await waitFor(() => {
      expect(
        screen.getByRole('treeitem', { name: 'Renamed instance' }),
      ).toBeTruthy();
    });
    expect(graph.getNode(firstInstanceId)!.name).toBe(rawName);
    expect(
      graph
        .getNode(firstInstanceId)!
        .components.instanceOverrides?.properties.find(
          (override) =>
            override.layerPath.length === 0 &&
            override.property.kind === 'node-field' &&
            override.property.field === 'name',
        )?.value,
    ).toEqual({ kind: 'value', value: 'Renamed instance' });
  });

  it('renames a newly duplicated component variant through F2', async () => {
    const { user, graph, variantId } = await renderInstanceLayers();
    act(() => {
      useSelectionStore.getState().setSelection(nodeSceneTargets([variantId]));
    });
    const duplicate = await duplicateNodes({ nodeIds: [variantId] });
    expect(duplicate.ok).toBe(true);
    const instanceId = duplicate.data!.rootIds[0]!;

    await user.keyboard('{F2}');
    const input = await screen.findByRole('textbox', { name: 'Layer name' });
    await user.clear(input);
    await user.type(input, 'Instance D{Enter}');

    await waitFor(() => {
      expect(screen.getByRole('treeitem', { name: 'Instance D' })).toBeTruthy();
    });
    expect(
      graph
        .getNode(instanceId)!
        .components.instanceOverrides?.properties.find(
          (override) =>
            override.layerPath.length === 0 &&
            override.property.kind === 'node-field' &&
            override.property.field === 'name',
        )?.value,
    ).toEqual({ kind: 'value', value: 'Instance D' });
  });
});

async function renderInstanceLayers() {
  const rendered = await renderWithDoc(<div />);
  const page = rendered.doc.getPages()[0]!;
  const graph = page.sceneGraph;
  attachSceneGraph(graph);

  const frame = { ...createTestNode('frame'), id: 'source-frame' };
  const child = {
    ...createTestNode('rect'),
    id: 'source-child',
    name: 'Card body',
  };
  graph.addNode(frame);
  graph.addNode(child, frame.id);

  const component = await createComponent({ nodeIds: [frame.id] });
  expect(component.ok).toBe(true);
  const setId = component.data!.setId;

  const first = await createInstance({
    componentSetId: setId,
    position: { x: 300, y: 100 },
  });
  const second = await createInstance({
    componentSetId: setId,
    position: { x: 500, y: 100 },
  });
  expect(first.ok).toBe(true);
  expect(second.ok).toBe(true);

  const firstInstanceId = first.data!.instanceId;
  const secondInstanceId = second.data!.instanceId;
  const variantId = graph
    .getChildIds(setId)
    .find((id) => graph.getNode(id)?.components.componentVariant !== undefined);
  expect(variantId).toBeDefined();
  graph.updateComponent(firstInstanceId, 'instanceOverrides', {
    properties: [
      {
        layerPath: [],
        property: { kind: 'node-field', field: 'name' },
        value: { kind: 'value', value: 'Instance Alpha' },
      },
    ],
  });
  graph.updateComponent(secondInstanceId, 'instanceOverrides', {
    properties: [
      {
        layerPath: [],
        property: { kind: 'node-field', field: 'name' },
        value: { kind: 'value', value: 'Instance Beta' },
      },
    ],
  });
  const physicalNodeCount = graph.getAllNodes().size;
  rendered.rerender(<LayersHarness />);

  return {
    ...rendered,
    graph,
    physicalNodeCount,
    firstInstanceId,
    secondInstanceId,
    variantId: variantId!,
  };
}
