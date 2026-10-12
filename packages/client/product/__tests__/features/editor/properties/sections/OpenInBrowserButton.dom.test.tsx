import { afterEach, expect, it } from 'vitest';
import { screen, waitFor, cleanup } from '@testing-library/react';
import { PropertyPanelSelectionHarness } from '@test/_sceneTargetTestUtils';
import { createNode } from '@repo/engine/nodes';
import { renderWithDoc } from '../../../../_test-utils';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { OpenInBrowserButton } from '@/features/editor/ui/properties/sections/OpenInBrowserButton';
import { save } from '../../../../_setup/clientHost';
import {
  installEmbeddedBrowserFixture,
  EmbeddedBrowserPaneProbe,
} from '../../../../_embeddedBrowserFixture';
import { EditorSpaceProvider } from '@/features/editor/core/workspace/EditorSpaceContext';

afterEach(() => cleanup());

it('opens an ordinary frame from the inspector without an export setting or file save', async () => {
  const browser = installEmbeddedBrowserFixture();
  save.mockClear();
  const { user, doc } = await renderWithDoc(
    <EditorSpaceProvider>
      <EmbeddedBrowserPaneProbe />
      <PropertyPanelSelectionHarness
        ids={['frame']}
        component={OpenInBrowserButton}
      />
    </EditorSpaceProvider>,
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
    expect(browser.create).toHaveBeenCalledWith(
      expect.objectContaining({
        initialHtml: expect.objectContaining({
          html: expect.stringContaining('<title>Any frame</title>'),
        }),
      }),
    ),
  );
  expect(
    (screen.getByLabelText('Search or enter a URL') as HTMLInputElement).value,
  ).toBe('Any frame');
  expect(screen.queryByText('Search or enter a URL.')).toBeNull();
  expect(screen.getByLabelText('Browser pane').textContent).toBe('Any frame');
  expect(browser.openExternal).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
  expect(graph.getVersion()).toBe(version);
  await user.click(screen.getByRole('button', { name: 'Close preview' }));
  expect(browser.close).toHaveBeenCalledOnce();
  browser.restore();
});
