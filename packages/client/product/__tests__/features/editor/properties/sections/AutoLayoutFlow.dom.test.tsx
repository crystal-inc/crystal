import { cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import { LocalScene } from '@repo/engine/scene';
import { createTestNode } from '@repo/engine/testing';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { TransformInputs } from '@/features/editor/ui/properties/sections/TransformInputs';
import { PropertyPanelSelectionHarness } from '@test/_sceneTargetTestUtils';
import { renderWithDoc } from '../../../../_test-utils';

afterEach(() => {
  setCurrentLocalScene(null);
  cleanup();
});

describe('AutoLayout flow controls', () => {
  it('keeps Wrap beside horizontal Flow instead of rendering a property row', async () => {
    const { doc, user } = await renderWithDoc(
      <PropertyPanelSelectionHarness
        ids={['frame']}
        component={TransformInputs}
      />,
      {
        setup: (workspace) => {
          const page = workspace.getPages()[0]!;
          attachSceneGraph(page.sceneGraph);
          setCurrentLocalScene(new LocalScene(page.sceneGraph));
          page.sceneGraph.addNode({
            ...createTestNode('frame', {
              children: {
                flexLayout: {
                  ...DEFAULT_FLEX_LAYOUT,
                  direction: 'horizontal',
                },
              },
            }),
            id: 'frame',
          });
        },
      },
    );

    expect(screen.queryByRole('checkbox', { name: 'Wrap' })).toBeNull();
    const wrap = screen.getByRole('button', { name: 'Wrap' });
    expect(wrap.getAttribute('aria-pressed')).toBe('false');

    await user.click(wrap);

    await waitFor(() => {
      expect(
        doc.getPages()[0]!.sceneGraph.getNode('frame')?.components.children
          ?.flexLayout?.wrap,
      ).toBe(true);
    });
    expect(wrap.getAttribute('aria-pressed')).toBe('true');
  });
});
