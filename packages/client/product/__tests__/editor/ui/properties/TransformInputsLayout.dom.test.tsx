import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { PropertyPanelSelectionHarness } from '@test/_sceneTargetTestUtils';
import { renderWithDoc } from '../../../_test-utils';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { TransformInputs } from '@/features/editor/ui/properties/sections/TransformInputs';

afterEach(cleanup);

describe('TransformInputs layout', () => {
  it('combines position, size, rotation, and transform actions', async () => {
    await renderWithDoc(
      <PropertyPanelSelectionHarness
        ids={['node']}
        component={TransformInputs}
      />,
      {
        setup: (doc) => {
          const page = doc.getPages()[0]!;
          page.sceneGraph.addNode({
            ...createNode('frame', {
              transform: {
                x: 10,
                y: 20,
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

    for (const name of ['X', 'Y', 'Width', 'Height', 'Rotation']) {
      expect(screen.getByLabelText(name)).toBeTruthy();
    }
    for (const name of [
      'Rotate 90°',
      'Flip horizontal',
      'Flip vertical',
      'No layout',
      'Vertical layout',
      'Horizontal layout',
    ]) {
      expect(screen.getByRole('button', { name })).toBeTruthy();
    }
    expect(screen.getByRole('checkbox', { name: 'Clip content' })).toBeTruthy();
  });
});
