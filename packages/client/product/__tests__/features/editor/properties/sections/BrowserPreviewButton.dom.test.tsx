import { SPACES_ENABLED } from '@/features/editor/core/editor-tabs/spacesEnabled';
import { afterEach, expect, it } from 'vitest';
import { nodeSceneTarget, nodeSceneTargets } from '@repo/engine/scene';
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

it.skipIf(!SPACES_ENABLED)(
  'opens the frame directly in the browser without exporting or saving',
  async () => {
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
    expect(screen.queryByRole('button', { name: 'Focus' })).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Preview options' }),
    ).toBeNull();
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
      (screen.getByLabelText('Search or enter a URL') as HTMLInputElement)
        .value,
    ).toBe('Any frame');
    expect(screen.queryByText('Search or enter a URL.')).toBeNull();
    expect(screen.getByLabelText('Browser pane').textContent).toBe('Any frame');
    expect(browser.openExternal).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    expect(graph.getVersion()).toBe(version);
    await user.click(screen.getByRole('button', { name: 'Close preview' }));
    expect(browser.close).toHaveBeenCalledOnce();
    browser.restore();
  },
);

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
        // The panel shows the canvas selection; keep the two in step.
        useSelectionStore.getState().select(nodeSceneTarget('node'));
      },
    },
  );
}

it('shows the selected layer type in a compact tooltip beside its name', async () => {
  const { user } = await renderHeader('frame');
  const typeIcon = screen.getByRole('img', { name: 'Frame' });
  await user.hover(typeIcon);
  const tooltip = await screen.findByRole('tooltip', { hidden: true });
  expect(tooltip.textContent).toBe('Frame');
  expect(tooltip.classList.contains('text-caption')).toBe(true);
});

it('shows a standard tooltip for Create component', async () => {
  const { user } = await renderHeader('frame');
  await user.hover(screen.getByRole('button', { name: 'Create component' }));
  const tooltip = await screen.findByRole('tooltip', { hidden: true });
  expect(tooltip.textContent).toBe('Create component');
  expect(tooltip.classList.contains('text-label')).toBe(true);
});

it('offers no preview control when the host has no embedded browser', async () => {
  await renderHeader('frame');
  expect(screen.queryByRole('button', { name: 'Focus' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Open in browser' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Preview options' })).toBeNull();
});

it('hides the control for a slice', async () => {
  const browser = installEmbeddedBrowserFixture();
  await renderHeader('slice');
  expect(
    screen.getByRole('button', { name: 'Rename selected layer' }),
  ).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Focus' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Preview options' })).toBeNull();
  browser.restore();
});

it.skipIf(!SPACES_ENABLED)(
  'offers the browser control once in the alignment header for a multi-selection',
  async () => {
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
      screen.queryByRole('button', { name: 'Preview options' }),
    ).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Rename selected layer' }),
    ).toBeNull();
    browser.restore();
  },
);
