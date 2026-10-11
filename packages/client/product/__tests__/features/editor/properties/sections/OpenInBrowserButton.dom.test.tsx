import { afterEach, expect, it } from 'vitest';
import { screen, waitFor, cleanup } from '@testing-library/react';
import { PropertyPanelSelectionHarness } from '@test/_sceneTargetTestUtils';
import { createNode } from '@repo/engine/nodes';
import { renderWithDoc } from '../../../../_test-utils';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { OpenInBrowserButton } from '@/features/editor/ui/properties/sections/OpenInBrowserButton';
import { openHtmlPreview, save } from '../../../../_setup/clientHost';

afterEach(() => cleanup());

it('opens an ordinary frame from the inspector without an export setting or file save', async () => {
  openHtmlPreview.mockClear();
  save.mockClear();
  const { user, doc } = await renderWithDoc(
    <PropertyPanelSelectionHarness
      ids={['frame']}
      component={OpenInBrowserButton}
    />,
    {
      setup: (doc) => {
        const graph = doc.getPages()[0]!.sceneGraph;
        attachSceneGraph(graph);
        graph.addNode({
          ...createNode('frame'),
          id: 'frame',
          name: 'Any frame',
        });
        graph.addNode({ ...createNode('text'), id: 'text' }, 'frame');
      },
    },
  );
  const graph = doc.getPages()[0]!.sceneGraph;
  const version = graph.getVersion();
  await user.click(screen.getByRole('button', { name: 'Open in browser' }));
  await waitFor(() =>
    expect(openHtmlPreview).toHaveBeenCalledWith(
      expect.stringContaining('<title>Any frame</title>'),
    ),
  );
  expect(save).not.toHaveBeenCalled();
  expect(graph.getVersion()).toBe(version);
});
