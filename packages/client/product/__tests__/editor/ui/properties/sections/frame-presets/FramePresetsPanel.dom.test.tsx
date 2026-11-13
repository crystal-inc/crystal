import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import { FRAME_PRESET_GROUPS } from '@repo/engine/nodes';
import { renderWithDoc } from '../../../../../_test-utils';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import {
  createSceneSelection,
  sceneSelectionNodeIds,
} from '@/features/editor/core/selection/sceneSelection';
import { useToolStore } from '@/features/editor/core/stores/tools';
import { useCustomFramePresetsStore } from '@/features/editor/core/stores/customFramePresets';
import { FramePresetsPanel } from '@/features/editor/ui/properties/sections/frame-presets/FramePresetsPanel';

afterEach(() => {
  cleanup();
  useSelectionStore.setState({
    selection: createSceneSelection(),
    editingPathId: null,
  });
  useToolStore.setState({ activeTool: 'move' });
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
  // The panel renders the Custom group, whose store is a module-level singleton.
  // No case here seeds a size today, so nothing observes this yet — but one that
  // did would leak the size into every later case, and any case that expands
  // Custom would then count a row the catalog does not contain.
  useCustomFramePresetsStore.setState({ presets: [] });
});

function renderPanel() {
  return renderWithDoc(<FramePresetsPanel />, {
    setup: (doc) => {
      attachSceneGraph(doc.getPages()[0].sceneGraph);
    },
  });
}

/** The seven built-in group headers, in inspector order. */
const GROUP_LABELS = [
  'Desktop',
  'Phone',
  'Tablet',
  'Presentation',
  'Watch',
  'Paper',
  'Social',
];

/** Every group header in render order: the built-ins, then the local Custom group. */
const ALL_GROUP_LABELS = [...GROUP_LABELS, 'Custom'];

/** Group headers are the only buttons in the panel carrying `aria-expanded`. */
function groupHeaderLabels(): string[] {
  return screen
    .getAllByRole('button')
    .filter((button) => button.hasAttribute('aria-expanded'))
    .map((button) => button.textContent?.trim() ?? '');
}

/**
 * Preset rows: the buttons that are neither group headers (which carry
 * `aria-expanded`) nor controls (which carry an `aria-label`). A row's
 * accessible name is its own content — "iPhone 16 393 × 852" — and it never has
 * a label attribute, while the Custom group's `+` and its per-row remove
 * buttons only have one. Without the second clause a saved custom size counts as
 * two rows and the Custom header's `+` counts as one.
 */
function rowButtons(): HTMLElement[] {
  return screen
    .getAllByRole('button')
    .filter(
      (button) =>
        !button.hasAttribute('aria-expanded') &&
        !button.hasAttribute('aria-label'),
    );
}

function presetsInGroup(id: string) {
  const group = FRAME_PRESET_GROUPS.find((candidate) => candidate.id === id);
  if (!group) throw new Error(`No such preset group: ${id}`);
  return group.presets;
}

describe('FramePresetsPanel', () => {
  it('lists every group header and expands Desktop by default', async () => {
    await renderPanel();

    for (const label of GROUP_LABELS) {
      expect(
        screen.getByRole('button', {
          name: label,
          expanded: label === 'Desktop',
        }),
      ).toBeTruthy();
    }

    expect(
      screen.getByRole('button', { name: /^Desktop 1440 × 900$/ }),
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
    // guards what Desktop contains, so a deliberate catalog change must not
    // surface here as a mystery failure. What this pins is that the panel
    // renders a group WHOLE — a truncated group would otherwise pass every
    // name-based assertion in this file.
    expect(rowButtons()).toHaveLength(presetsInGroup('desktop').length);
  });

  it('gives each row a proportion thumbnail', async () => {
    const { user } = await renderPanel();
    await user.click(screen.getByRole('button', { name: 'Phone' }));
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

  it('renders Desktop first and Custom last', async () => {
    await renderPanel();

    expect(groupHeaderLabels()).toEqual(ALL_GROUP_LABELS);
  });

  it('expands exactly one group at a time', async () => {
    const { user } = await renderPanel();

    const expandedLabels = () =>
      screen
        .getAllByRole('button', { expanded: true })
        .map((button) => button.textContent?.trim() ?? '');

    expect(expandedLabels()).toEqual(['Desktop']);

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
      screen.queryByRole('button', { name: /^Desktop 1440 × 900$/ }),
    ).toBeNull();
  });

  it('collapses the open group when its own header is clicked', async () => {
    const { user } = await renderPanel();

    await user.click(screen.getByRole('button', { name: 'Desktop' }));

    expect(
      screen.queryByRole('button', { name: /^Desktop 1440 × 900$/ }),
    ).toBeNull();
  });

  it('creates a frame at the clicked size, selects it, and leaves the move tool active', async () => {
    const { user, doc } = await renderPanel();
    useToolStore.setState({ activeTool: 'frame' });

    await user.click(
      screen.getByRole('button', { name: /^Desktop 1440 × 900$/ }),
    );

    const frames = [
      ...doc.getPages()[0].sceneGraph.getAllNodes().values(),
    ].filter((node) => node.type === 'frame');

    expect(frames).toHaveLength(1);
    expect(frames[0].components.transform.width).toBe(1440);
    expect(frames[0].components.transform.height).toBe(900);
    expect([
      ...sceneSelectionNodeIds(useSelectionStore.getState().selection),
    ]).toEqual([frames[0].id]);
    expect(useToolStore.getState().activeTool).toBe('move');
  });

  it('creates the clicked size, not another row in the same group', async () => {
    const { user, doc } = await renderPanel();
    await user.click(screen.getByRole('button', { name: 'Phone' }));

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

  it('expands every matching group while searching and hides the rest', async () => {
    const { user } = await renderPanel();

    await user.type(screen.getByLabelText('Search sizes'), 'ipad');

    expect(screen.getByRole('button', { name: 'Tablet' })).toBeTruthy();
    expect(
      screen.getByRole('button', { name: /^iPad Pro 11" 834 × 1194$/ }),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Social' })).toBeNull();
    expect(
      screen.queryByRole('button', { name: /^iPhone 16 393 × 852$/ }),
    ).toBeNull();
  });

  it('opens every matching group at once, not only the first', async () => {
    const { user } = await renderPanel();

    // 1080 is a height in Desktop and Presentation and a dimension of several
    // Social sizes — three groups have to be open simultaneously, which the
    // one-group-at-a-time accordion would otherwise prevent.
    await user.type(screen.getByLabelText('Search sizes'), '1080');

    expect(groupHeaderLabels()).toEqual(['Desktop', 'Presentation', 'Social']);
    expect(
      screen.getByRole('button', { name: /^Slide 16:9 1920 × 1080$/ }),
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: /^Instagram post 1080 × 1080$/ }),
    ).toBeTruthy();
  });

  it('matches on dimensions as well as names', async () => {
    const { user } = await renderPanel();

    await user.type(screen.getByLabelText('Search sizes'), '2560');

    expect(
      screen.getByRole('button', { name: /^YouTube banner 2560 × 1440$/ }),
    ).toBeTruthy();
  });

  it('matches regardless of query case', async () => {
    const { user } = await renderPanel();

    await user.type(screen.getByLabelText('Search sizes'), 'IPAD');

    expect(
      screen.getByRole('button', { name: /^iPad Pro 11" 834 × 1194$/ }),
    ).toBeTruthy();
  });

  it('treats a whitespace-only query as no query', async () => {
    const { user } = await renderPanel();

    await user.type(screen.getByLabelText('Search sizes'), '   ');

    expect(groupHeaderLabels()).toEqual(ALL_GROUP_LABELS);
    expect(screen.getAllByRole('button', { expanded: true })).toHaveLength(1);
    expect(
      screen.getByRole('button', { name: /^Desktop 1440 × 900$/ }),
    ).toBeTruthy();
    expect(screen.queryByText('No sizes match')).toBeNull();
  });

  it('restores the previous accordion state when the query is cleared', async () => {
    const { user } = await renderPanel();

    await user.click(screen.getByRole('button', { name: 'Watch' }));
    const search = screen.getByLabelText('Search sizes');
    await user.type(search, 'ipad');

    // Mid-flow: without this the case would also pass against an inert input
    // whose value never reached the filter, since the post-clear state is the
    // same as the state before typing.
    expect(
      screen.getByRole('button', { name: /^iPad Pro 11" 834 × 1194$/ }),
    ).toBeTruthy();

    await user.clear(search);

    expect(
      screen.getByRole('button', { name: /^Apple Watch 45mm 198 × 242$/ }),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^iPad Pro 11" / })).toBeNull();
  });

  it('returns to the group whose header was clicked while searching', async () => {
    const { user } = await renderPanel();

    await user.click(screen.getByRole('button', { name: 'Watch' }));
    const search = screen.getByLabelText('Search sizes');
    await user.type(search, 'ipad');
    await user.click(screen.getByRole('button', { name: 'Tablet' }));
    await user.clear(search);

    // A header click while filtered must MEAN something. Forcing every matching
    // group open makes the `Section`'s reported next state a constant `false`,
    // so a naive controlled toggle would null the accordion and leave the user
    // with seven collapsed headers and no rows.
    expect(
      screen
        .getAllByRole('button', { expanded: true })
        .map((button) => button.textContent?.trim()),
    ).toEqual(['Tablet']);
    expect(
      screen.getByRole('button', { name: /^iPad Pro 11" 834 × 1194$/ }),
    ).toBeTruthy();
  });

  it('does not match every size for a query with no digits in it', async () => {
    const { user } = await renderPanel();

    // `x` is a substring of the `WxH` dimension spelling of all 55 presets, so
    // an unguarded predicate turns this query into "show everything".
    await user.type(screen.getByLabelText('Search sizes'), 'x');

    // Only the two groups holding a NAME with an `x`: the X sizes in Social,
    // and the "… Pro Max" phones. Five rows, not fifty-five.
    const nameHits = FRAME_PRESET_GROUPS.flatMap(
      (group) => group.presets,
    ).filter((preset) => preset.name.toLowerCase().includes('x'));
    expect(groupHeaderLabels()).toEqual(['Phone', 'Social']);
    expect(rowButtons()).toHaveLength(nameHits.length);
    expect(
      screen.getByRole('button', { name: /^X post 1600 × 900$/ }),
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: /^X header 1500 × 500$/ }),
    ).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: /^iPhone 16 393 × 852$/ }),
    ).toBeNull();
  });

  it('reports when nothing matches', async () => {
    const { user } = await renderPanel();

    await user.type(screen.getByLabelText('Search sizes'), 'zzzz');

    expect(screen.getByText('No sizes match')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Phone' })).toBeNull();
  });
});
