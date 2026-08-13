import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { createTestNode } from '@repo/engine/testing';
import {
  getInstancePropertyOverride,
  LocalScene,
  listInstanceOverrideGroups,
} from '@repo/engine/scene';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import { createComponent } from '@/features/editor/core/operations/component-nodes/createComponent';
import { createInstance } from '@/features/editor/core/operations/component-nodes/createInstance';
import { TransformInputs } from '@/features/editor/ui/properties/sections/TransformInputs';
import { PropertyPanelSelectionHarness } from '@test/_sceneTargetTestUtils';
import { renderWithDoc } from '../../../../_test-utils';

afterEach(() => {
  setCurrentLocalScene(null);
  cleanup();
});

async function renderInstanceTransformInputs() {
  const rendered = await renderWithDoc(<div />);
  const graph = rendered.doc.getPages()[0]!.sceneGraph;
  attachSceneGraph(graph);
  setCurrentLocalScene(new LocalScene(graph));

  const source = { ...createTestNode('frame'), id: 'source-frame' };
  graph.addNode(source);
  const component = await createComponent({ nodeIds: [source.id] });
  expect(component.ok).toBe(true);
  const instance = await createInstance({
    componentSetId: component.data!.setId,
    position: { x: 300, y: 100 },
  });
  expect(instance.ok).toBe(true);
  const instanceId = instance.data!.instanceId;

  rendered.rerender(
    <PropertyPanelSelectionHarness
      ids={[instanceId]}
      component={TransformInputs}
    />,
  );
  return { rendered, graph, instanceId };
}

async function typeWidth(
  rendered: Awaited<ReturnType<typeof renderWithDoc>>,
  text: string,
): Promise<void> {
  const width = screen.getByLabelText('Width') as HTMLInputElement;
  await rendered.user.click(width);
  await act(
    () =>
      new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
  );
  await rendered.user.clear(width);
  await rendered.user.type(width, text);
  await rendered.user.keyboard('{Enter}');
}

describe('TransformInputs — instance root size', () => {
  it('typing Width stores a canonical Size override on the instance', async () => {
    const { rendered, graph, instanceId } =
      await renderInstanceTransformInputs();
    await typeWidth(rendered, '200');

    await waitFor(() => {
      const node = graph.getNode(instanceId)!;
      expect(node.components.transform.width).toBe(100);
      expect(
        listInstanceOverrideGroups(
          node.components.instanceOverrides?.properties ?? [],
          [],
        ),
      ).toEqual([{ kind: 'size' }]);
    });
  });

  it('typing an advanced Width source keeps its binding in the Size override', async () => {
    const { rendered, graph, instanceId } =
      await renderInstanceTransformInputs();
    await typeWidth(rendered, '12.5rem');

    await waitFor(() => {
      const node = graph.getNode(instanceId)!;
      expect(node.components.transform.width).toBe(100);
      expect(
        getInstancePropertyOverride(
          node.components.instanceOverrides?.properties ?? [],
          [],
          {
            kind: 'component-field',
            component: 'transform',
            path: ['width'],
          },
        )?.value,
      ).toEqual({
        kind: 'value',
        value: 200,
        valueSource: { source: '12.5rem' },
      });
    });
  });
});
