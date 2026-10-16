import { afterEach, expect, it } from 'vitest';
import { nodeSceneTargets } from '@repo/engine/scene';
import { screen, waitFor, cleanup } from '@testing-library/react';
import { PropertyPanelSelectionHarness } from '@test/_sceneTargetTestUtils';
import { createNode } from '@repo/engine/nodes';
import { renderWithDoc } from '../../../../_test-utils';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { createSceneSelection } from '@/features/editor/core/selection/sceneSelection';
import { PrimaryPropertiesPanel } from '@/features/editor/templates/primary/PropertiesPanel';
import { NodeNameInput } from '@/features/editor/ui/properties/sections/NodeNameInput';
import { save } from '../../../../_setup/clientHost';
import {
  installEmbeddedBrowserFixture,
  EmbeddedBrowserPaneProbe,
} from '../../../../_embeddedBrowserFixture';
import { EditorSpaceProvider } from '@/features/editor/core/workspace/EditorSpaceContext';

afterEach(() => {
  cleanup();
  useSelectionStore.setState({ selection: createSceneSelection() });
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
});

it('opens an ordinary frame from the header icon beside Create component, without an export setting or file save', async () => {
  const browser = installEmbeddedBrowserFixture();
  save.mockClear();
  const { user, doc } = await renderWithDoc(
    <EditorSpaceProvider>
      <EmbeddedBrowserPaneProbe />
      <PropertyPanelSelectionHarness
        ids={['frame']}
        component={NodeNameInput}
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
  const open = screen.getByRole('button', { name: 'Open in browser' });
  expect(open.textContent).toBe('');
  expect(open.nextElementSibling).toBe(
    screen.getByRole('button', { name: 'Create component' }),
  );
  await user.click(open);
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

async function renderHeader(type: 'frame' | 'slice') {
  return renderWithDoc(
    <EditorSpaceProvider>
      <PropertyPanelSelectionHarness ids={['node']} component={NodeNameInput} />
    </EditorSpaceProvider>,
    {
      setup: (doc) => {
        const graph = doc.getPages()[0]!.sceneGraph;
        attachSceneGraph(graph);
        graph.addNode({ ...createNode(type), id: 'node', name: 'Node' });
      },
    },
  );
}

it('hides the header icon when the host has no embedded browser', async () => {
  await renderHeader('frame');
  expect(screen.getByRole('button', { name: 'Create component' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Open in browser' })).toBeNull();
});

it('hides the header icon for a slice', async () => {
  const browser = installEmbeddedBrowserFixture();
  await renderHeader('slice');
  expect(
    screen.getByRole('button', { name: 'Rename selected layer' }),
  ).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Open in browser' })).toBeNull();
  browser.restore();
});

it('offers the icon once, in the alignment header, for a multi-selection', async () => {
  const browser = installEmbeddedBrowserFixture();
  await renderWithDoc(
    <EditorSpaceProvider>
      <PrimaryPropertiesPanel />
    </EditorSpaceProvider>,
    {
      setup: (doc) => {
        const graph = doc.getPages()[0]!.sceneGraph;
        attachSceneGraph(graph);
        graph.addNode({ ...createNode('frame'), id: 'a' });
        graph.addNode({ ...createNode('frame'), id: 'b' });
        useSelectionStore.setState({
          selection: createSceneSelection(nodeSceneTargets(['a', 'b'])),
        });
      },
    },
  );
  const [open, ...rest] = screen.getAllByRole('button', {
    name: 'Open in browser',
  });
  expect(rest).toHaveLength(0);
  // The alignment strip's trailing action slot holds it, on the same row as
  // the distribute buttons.
  const strip = screen.getByRole('button', {
    name: 'Distribute vertical',
  }).parentElement!;
  expect(strip.contains(open!)).toBe(true);
  expect(
    screen.queryByRole('button', { name: 'Rename selected layer' }),
  ).toBeNull();
  browser.restore();
});
