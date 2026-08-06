import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import { renderWithDoc } from '../../../../../_test-utils';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { useToolStore } from '@/features/editor/core/stores/tools';
import { FramePresetsPanel } from '@/features/editor/ui/properties/sections/frame-presets/FramePresetsPanel';

afterEach(() => {
  cleanup();
  useSelectionStore.setState({ selectedIds: new Set(), editingPathId: null });
  useToolStore.setState({ activeTool: 'move' });
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
});

function renderPanel() {
  return renderWithDoc(<FramePresetsPanel />, {
    setup: (doc) => attachSceneGraph(doc.getPages()[0].sceneGraph),
  });
}

/** The seven built-in group headers, in catalog order. */
const GROUP_LABELS = [
  'Phone',
  'Tablet',
  'Desktop',
  'Presentation',
  'Watch',
  'Paper',
  'Social',
];

/** Group headers are the only buttons in the panel carrying `aria-expanded`. */
function groupHeaderLabels(): string[] {
  return screen
    .getAllByRole('button')
    .filter((button) => button.hasAttribute('aria-expanded'))
    .map((button) => button.textContent?.trim() ?? '');
}

describe('FramePresetsPanel', () => {
  it('lists every group header and expands Phone by default', async () => {
    await renderPanel();

    for (const label of GROUP_LABELS) {
      expect(screen.getByRole('button', { name: label })).toBeTruthy();
    }

    expect(
      screen.getByRole('button', { name: /^iPhone 16 393 × 852$/ }),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^iPad Pro 11" / })).toBeNull();
  });

  it('renders the groups in catalog order', async () => {
    await renderPanel();

    expect(groupHeaderLabels()).toEqual(GROUP_LABELS);
  });

  it('expands exactly one group at a time', async () => {
    const { user } = await renderPanel();

    const expandedLabels = () =>
      screen
        .getAllByRole('button')
        .filter((button) => button.getAttribute('aria-expanded') === 'true')
        .map((button) => button.textContent?.trim() ?? '');

    expect(expandedLabels()).toEqual(['Phone']);

    await user.click(screen.getByRole('button', { name: 'Social' }));

    expect(expandedLabels()).toEqual(['Social']);
  });

  it('collapses the open group when another one is expanded', async () => {
    const { user } = await renderPanel();

    await user.click(screen.getByRole('button', { name: 'Tablet' }));

    expect(
      screen.getByRole('button', { name: /^iPad Pro 11" 834 × 1194$/ }),
    ).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: /^iPhone 16 393 × 852$/ }),
    ).toBeNull();
  });

  it('collapses the open group when its own header is clicked', async () => {
    const { user } = await renderPanel();

    await user.click(screen.getByRole('button', { name: 'Phone' }));

    expect(
      screen.queryByRole('button', { name: /^iPhone 16 393 × 852$/ }),
    ).toBeNull();
  });

  it('creates a frame at the clicked size, selects it, and leaves the move tool active', async () => {
    const { user, doc } = await renderPanel();
    useToolStore.setState({ activeTool: 'frame' });

    await user.click(
      screen.getByRole('button', { name: /^iPhone 16 393 × 852$/ }),
    );

    const frames = [
      ...doc.getPages()[0].sceneGraph.getAllNodes().values(),
    ].filter((node) => node.type === 'frame');

    expect(frames).toHaveLength(1);
    expect(frames[0].components.transform.width).toBe(393);
    expect(frames[0].components.transform.height).toBe(852);
    expect([...useSelectionStore.getState().selectedIds]).toEqual([
      frames[0].id,
    ]);
    expect(useToolStore.getState().activeTool).toBe('move');
  });

  it('creates the clicked size, not another row in the same group', async () => {
    const { user, doc } = await renderPanel();

    await user.click(
      screen.getByRole('button', { name: /^iPhone SE 320 × 568$/ }),
    );

    const frames = [
      ...doc.getPages()[0].sceneGraph.getAllNodes().values(),
    ].filter((node) => node.type === 'frame');

    expect(frames).toHaveLength(1);
    expect(frames[0].components.transform.width).toBe(320);
    expect(frames[0].components.transform.height).toBe(568);
  });
});
