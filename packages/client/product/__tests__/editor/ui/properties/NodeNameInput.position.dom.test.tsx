import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { PropertyPanelSelectionHarness } from '@test/_sceneTargetTestUtils';
import { renderWithDoc } from '../../../_test-utils';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { NodeNameInput } from '@/features/editor/ui/properties/sections/NodeNameInput';

afterEach(cleanup);

describe('selected node position in the inspector header', () => {
  it('keeps X and Y independently editable beside the node location', async () => {
    const { doc, user } = await renderWithDoc(
      <PropertyPanelSelectionHarness
        ids={['node']}
        component={NodeNameInput}
      />,
      {
        setup: (doc) => {
          const page = doc.getPages()[0]!;
          page.sceneGraph.addNode({
            ...createNode('frame', {
              transform: {
                x: 272,
                y: 151,
                width: 100,
                height: 80,
                rotation: 0,
              },
            }),
            id: 'node',
          });
          attachSceneGraph(page.sceneGraph);
        },
      },
    );

    expect((screen.getByLabelText('X') as HTMLInputElement).value).toBe('272');
    expect((screen.getByLabelText('Y') as HTMLInputElement).value).toBe('151');

    const x = screen.getByLabelText('X') as HTMLInputElement;
    await user.click(x);
    await act(
      () =>
        new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
    );
    await user.clear(x);
    await user.type(x, '300');
    await user.keyboard('{Enter}');

    await waitFor(() =>
      expect(
        doc.getPages()[0]!.sceneGraph.getNode('node')?.components.transform.x,
      ).toBe(300),
    );
    expect(
      doc.getPages()[0]!.sceneGraph.getNode('node')?.components.transform.y,
    ).toBe(151);
  });
});
