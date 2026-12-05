import { Profiler } from 'react';
import { act } from '@testing-library/react';
import { expect, it } from 'vitest';
import { createInstanceNode, createNode } from '@repo/engine/nodes';
import { createTestNode } from '@repo/engine/testing';
import {
  componentLayerId,
  nodeSceneTarget,
  type SceneTarget,
} from '@repo/engine/scene';
import { useSelectedScene } from '@/features/editor/core/hooks/useSelectedScene';
import { useValueSource } from '@/features/editor/core/values/hooks/useValueSource';
import { useAppliedTokenPaths } from '@/features/tokens/shared/hooks/useAppliedTokenPaths';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { renderEditorFixture } from './_editorFixture';

const WIDTH = { kind: 'transform', field: 'width' } as const;
const FILL = { kind: 'fill', fillKey: 'fill-0', field: 'paint' } as const;

function ownerOf(target: SceneTarget) {
  return target.kind === 'node' ? target.nodeId : target.instanceId;
}

it('keeps the inspector still through agent writes outside the selected targets', async () => {
  const layerId = componentLayerId('label');
  const set = createTestNode('frame', {
    componentSet: { defaultVariantId: 'variant', variantAxes: [] },
  });
  const variant = {
    ...createTestNode('frame', { componentVariant: { coordinates: {} } }),
    id: 'variant',
    parentId: set.id,
  };
  const sourceLabel = {
    ...createTestNode('text', { componentLayer: { id: layerId } }),
    parentId: variant.id,
  };
  const instance = createInstanceNode({
    transform: { x: 400, y: 0, width: 100, height: 100, rotation: 0 },
    componentSetId: set.id,
    variantId: variant.id,
  });
  const frame = createNode('frame');
  const rect = createNode('rect');
  rect.parentId = frame.id;
  const text = { ...createTestNode('text'), parentId: frame.id };
  const selections: readonly SceneTarget[] = [
    nodeSceneTarget(rect.id),
    nodeSceneTarget(text.id),
    nodeSceneTarget(instance.id),
    { kind: 'instance-layer', instanceId: instance.id, layerPath: [layerId] },
  ];

  let commits = 0;
  let selected: SceneTarget = selections[0]!;
  function Inspector() {
    useSelectedScene('except-position');
    useSelectedScene('all');
    useValueSource(ownerOf(selected), WIDTH, selected);
    useValueSource(ownerOf(selected), FILL, selected);
    useAppliedTokenPaths();
    return null;
  }
  const mounted = await renderEditorFixture(
    <Profiler id='inspector' onRender={() => commits++}>
      <Inspector />
    </Profiler>,
    {
      nodes: [set, variant, sourceLabel, instance, frame, rect, text],
      ids: [rect.id],
    },
  );
  try {
    const { graph } = mounted;
    let written = 0;
    const agentWrites = () => {
      const root = createNode('frame');
      const child = createNode('rect');
      child.parentId = root.id;
      // A new root, content under it, a sibling inside the selection's parent,
      // and an edit to a node next to the selection.
      act(() =>
        graph.batchUpdate(() => {
          graph.addNode(root, null);
          graph.addNode(child, root.id);
        }),
      );
      act(() =>
        graph.updateComponent(child.id, 'transform', { width: 40 + written }),
      );
      const sibling = createNode('rect');
      sibling.parentId = frame.id;
      act(() => graph.addNode(sibling, frame.id));
      act(() =>
        graph.updateComponent(sibling.id, 'appearance', { opacity: 0.5 }),
      );
      act(() => graph.removeNode(root.id));
      written++;
    };

    for (const target of selections) {
      selected = target;
      act(() => useSelectionStore.getState().setSelection([target]));
      commits = 0;
      for (let i = 0; i < 4; i++) agentWrites();
      expect({ target: target.kind, commits }).toEqual({
        target: target.kind,
        commits: 0,
      });
      // The selected target itself still reaches the inspector.
      act(() =>
        graph.updateComponent(ownerOf(target), 'appearance', {
          opacity: 0.25 + selections.indexOf(target) / 10,
        }),
      );
      expect(commits).toBeGreaterThan(0);
    }

    // A component source edit reaches the instance through the registry.
    selected = selections[3]!;
    act(() => useSelectionStore.getState().setSelection([selected]));
    commits = 0;
    act(() =>
      graph.updateComponent(sourceLabel.id, 'appearance', { opacity: 0.3 }),
    );
    expect(commits).toBeGreaterThan(0);
  } finally {
    await mounted.close();
  }
});
