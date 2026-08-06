import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import { FRAME_PRESET_GROUPS } from '@repo/engine/nodes';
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

/** Preset rows are the buttons that are not group headers. */
function rowButtons(): HTMLElement[] {
  return screen
    .getAllByRole('button')
    .filter((button) => !button.hasAttribute('aria-expanded'));
}

function presetsInGroup(id: string) {
  const group = FRAME_PRESET_GROUPS.find((candidate) => candidate.id === id);
  if (!group) throw new Error(`No such preset group: ${id}`);
  return group.presets;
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

  it('titles the panel', async () => {
    await renderPanel();

    expect(screen.getByText('Create Frame')).toBeTruthy();
  });

  it('renders every preset of the expanded group', async () => {
    await renderPanel();

    // Derived from the catalog, not a literal: the engine's own snapshot test
    // guards what Phone contains, so a deliberate catalog change must not
    // surface here as a mystery failure. What this pins is that the panel
    // renders a group WHOLE — a truncated group would otherwise pass every
    // name-based assertion in this file.
    expect(rowButtons()).toHaveLength(presetsInGroup('phone').length);
  });

  it('gives each row a proportion thumbnail', async () => {
    await renderPanel();

    const row = screen.getByRole('button', { name: /^iPhone 16 393 × 852$/ });

    // The thumbnail is `aria-hidden` by design — the row already states the
    // name and the size — so it is located structurally rather than by an
    // accessible name it must not have.
    const thumbnail = row.querySelector('[aria-hidden="true"]');
    expect(thumbnail).not.toBeNull();

    // 393 × 852 inscribed in the default 20px box, as pinned by AspectPreview.
    const shape = thumbnail!.firstElementChild as HTMLElement | null;
    expect(shape?.style.width).toBe('7px');
    expect(shape?.style.height).toBe('16px');
  });

  it('renders the groups in catalog order', async () => {
    await renderPanel();

    expect(groupHeaderLabels()).toEqual(GROUP_LABELS);
  });

  it('expands exactly one group at a time', async () => {
    const { user } = await renderPanel();

    const expandedLabels = () =>
      screen
        .getAllByRole('button', { expanded: true })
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
