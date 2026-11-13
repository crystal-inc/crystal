import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import { renderWithDoc } from '../../../../../_test-utils';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { createSceneSelection } from '@/features/editor/core/selection/sceneSelection';
import { useToolStore } from '@/features/editor/core/stores/tools';
import {
  useCustomFramePresetsStore,
  type CustomFramePresetInput,
} from '@/features/editor/core/stores/customFramePresets';
import { FramePresetsPanel } from '@/features/editor/ui/properties/sections/frame-presets/FramePresetsPanel';

afterEach(() => {
  cleanup();
  useSelectionStore.setState({
    selection: createSceneSelection(),
    editingPathId: null,
  });
  useToolStore.setState({ activeTool: 'move' });
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
  // The presets store is a module-level singleton and the DOM project shares one
  // in-memory `localStorage` across the whole file, so both have to be cleared —
  // otherwise a size saved by one case is still listed in the next one.
  useCustomFramePresetsStore.setState({ presets: [] });
  window.localStorage.clear();
});

function renderPanel() {
  return renderWithDoc(<FramePresetsPanel />, {
    setup: (doc) => {
      attachSceneGraph(doc.getPages()[0].sceneGraph);
    },
  });
}

type PanelUser = Awaited<ReturnType<typeof renderPanel>>['user'];

/** Opens the Custom group and its draft row via the header's `+`. */
async function openDraft(user: PanelUser) {
  await user.click(screen.getByRole('button', { name: 'Add custom size' }));
}

/**
 * Seeds saved sizes through the store. Entry through the form has its own cases
 * below; the listing / search / removal cases start from data instead so they
 * do not re-test the form on the way to their subject.
 */
function seed(...inputs: readonly CustomFramePresetInput[]) {
  for (const input of inputs) {
    useCustomFramePresetsStore.getState().addPreset(input);
  }
}

function frameSizes(doc: Awaited<ReturnType<typeof renderPanel>>['doc']) {
  return [...doc.getPages()[0].sceneGraph.getAllNodes().values()]
    .filter((node) => node.type === 'frame')
    .map((node) => [
      node.components.transform.width,
      node.components.transform.height,
    ]);
}

describe('Custom frame presets', () => {
  it('reports an empty Custom group', async () => {
    const { user } = await renderPanel();

    await user.click(screen.getByRole('button', { name: 'Custom' }));

    expect(screen.getByText('No custom sizes')).toBeTruthy();
  });

  it('expands the collapsed Custom group when its + is clicked', async () => {
    const { user } = await renderPanel();

    // The panel opens on Desktop, so Custom is collapsed and `Section` renders no
    // body. One click has to do both jobs — expand the group AND start the
    // entry — or the form is mounted somewhere the user cannot see it.
    expect(
      screen.getByRole('button', { name: 'Custom', expanded: false }),
    ).toBeTruthy();

    await openDraft(user);

    expect(
      screen.getByRole('button', { name: 'Custom', expanded: true }),
    ).toBeTruthy();
    expect(screen.getByLabelText('Name')).toBeTruthy();
  });

  it('focuses the name field so the draft can be typed straight away', async () => {
    const { user } = await renderPanel();

    await openDraft(user);
    // No click on a field first: the `+` has to hand focus to the form, or the
    // keystrokes go to the button the user just pressed.
    await user.keyboard('Hero');

    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe(
      'Hero',
    );
  });

  it('adds a named size and makes it usable', async () => {
    const { user, doc } = await renderPanel();

    await openDraft(user);
    await user.type(screen.getByLabelText('Name'), 'Hero');
    await user.type(screen.getByLabelText('Width'), '1200');
    await user.type(screen.getByLabelText('Height'), '400');
    await user.keyboard('{Enter}');

    const row = await screen.findByRole('button', {
      name: /^Hero 1200 × 400$/,
    });
    // A committed draft closes: leaving it open would stack a second empty form
    // under the row the user just created.
    expect(screen.queryByLabelText('Name')).toBeNull();

    await user.click(row);

    expect(frameSizes(doc)).toEqual([[1200, 400]]);
  });

  it('names an unnamed size after its dimensions', async () => {
    const { user } = await renderPanel();

    await openDraft(user);
    await user.type(screen.getByLabelText('Width'), '640');
    await user.type(screen.getByLabelText('Height'), '480');
    await user.keyboard('{Enter}');

    // Name, then dimensions — the fallback has to be the real `W × H` string.
    // Committing a blank name instead is silently rejected by the store, so the
    // row would never appear at all.
    expect(
      await screen.findByRole('button', { name: /^640 × 480 640 × 480$/ }),
    ).toBeTruthy();
    expect(useCustomFramePresetsStore.getState().presets[0]?.name).toBe(
      '640 × 480',
    );
  });

  it('keeps the draft and flags the field when a dimension is unusable', async () => {
    const { user } = await renderPanel();

    await openDraft(user);
    await user.type(screen.getByLabelText('Width'), 'wide');
    await user.type(screen.getByLabelText('Height'), '400');
    await user.keyboard('{Enter}');

    expect(screen.getByLabelText('Width').getAttribute('aria-invalid')).toBe(
      'true',
    );
    expect(screen.getByLabelText('Width')).toBeTruthy();
    expect(useCustomFramePresetsStore.getState().presets).toHaveLength(0);
  });

  it('clears the invalid marker when the flagged field is fixed', async () => {
    const { user } = await renderPanel();

    await openDraft(user);
    await user.type(screen.getByLabelText('Width'), 'wide');
    await user.type(screen.getByLabelText('Height'), '400');
    await user.keyboard('{Enter}');
    expect(screen.getByLabelText('Width').getAttribute('aria-invalid')).toBe(
      'true',
    );

    // Editing the OTHER dimension must leave the marker alone — the width is
    // still unusable, so unflagging it here would drop the only feedback the
    // user has while their next Enter goes on being rejected.
    await user.type(screen.getByLabelText('Height'), '0');
    expect(screen.getByLabelText('Width').getAttribute('aria-invalid')).toBe(
      'true',
    );

    await user.clear(screen.getByLabelText('Width'));
    await user.type(screen.getByLabelText('Width'), '1200');

    expect(
      screen.getByLabelText('Width').getAttribute('aria-invalid'),
    ).toBeNull();

    // And the fixed draft commits, without the height having been retyped.
    await user.keyboard('{Enter}');
    expect(
      await screen.findByRole('button', { name: /^1200 × 4000 1200 × 4000$/ }),
    ).toBeTruthy();
  });

  it('discards the draft on Escape', async () => {
    const { user } = await renderPanel();

    await openDraft(user);
    await user.type(screen.getByLabelText('Width'), '640');
    await user.keyboard('{Escape}');

    expect(screen.queryByLabelText('Width')).toBeNull();
    expect(useCustomFramePresetsStore.getState().presets).toHaveLength(0);
  });

  it('does not reopen a draft the collapsed group threw away', async () => {
    const { user } = await renderPanel();

    await openDraft(user);
    await user.type(screen.getByLabelText('Name'), 'Hero');

    // Collapsing the group unmounts the form, so the typed name is already gone.
    // Coming back must not present an empty form nobody asked for — and that
    // invisible form must not be what suppresses the empty-state line either.
    await user.click(screen.getByRole('button', { name: 'Phone' }));
    await user.click(screen.getByRole('button', { name: 'Custom' }));

    expect(screen.queryByLabelText('Name')).toBeNull();
    expect(screen.getByText('No custom sizes')).toBeTruthy();
  });

  it('does not reopen a draft a query filtered the group away from', async () => {
    const { user } = await renderPanel();

    await openDraft(user);
    await user.type(screen.getByLabelText('Name'), 'Hero');

    // Same unmount, reached the other way: with no saved size to match, the
    // whole group disappears while the query stands.
    const search = screen.getByLabelText('Search sizes');
    await user.type(search, 'zzzz');
    expect(screen.queryByRole('button', { name: 'Custom' })).toBeNull();

    await user.clear(search);

    expect(screen.queryByLabelText('Name')).toBeNull();
    expect(screen.getByText('No custom sizes')).toBeTruthy();
  });

  it('removes a size without creating a frame', async () => {
    const { user, doc } = await renderPanel();

    await openDraft(user);
    await user.type(screen.getByLabelText('Name'), 'Hero');
    await user.type(screen.getByLabelText('Width'), '1200');
    await user.type(screen.getByLabelText('Height'), '400');
    await user.keyboard('{Enter}');
    await screen.findByRole('button', { name: /^Hero 1200 × 400$/ });

    await user.click(screen.getByRole('button', { name: 'Remove Hero' }));

    expect(
      screen.queryByRole('button', { name: /^Hero 1200 × 400$/ }),
    ).toBeNull();
    // The remove control sits BESIDE the row button, never inside it — a click
    // that also reached the row would leave a frame behind.
    expect(frameSizes(doc)).toEqual([]);
  });

  it('removes only the size whose control was clicked', async () => {
    seed(
      { name: 'Hero', width: 1200, height: 400 },
      { name: 'Wide', width: 1600, height: 1000 },
      { name: 'Tall', width: 500, height: 1600 },
    );
    const { user } = await renderPanel();
    await user.click(screen.getByRole('button', { name: 'Custom' }));

    // The MIDDLE size, so a control wired to the first entry, the last entry, or
    // the whole list is caught — removing the first would leave this case green.
    await user.click(screen.getByRole('button', { name: 'Remove Wide' }));

    expect(
      screen.queryByRole('button', { name: /^Wide 1600 × 1000$/ }),
    ).toBeNull();
    expect(
      screen.getByRole('button', { name: /^Hero 1200 × 400$/ }),
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: /^Tall 500 × 1600$/ }),
    ).toBeTruthy();
    expect(
      useCustomFramePresetsStore.getState().presets.map(({ name }) => name),
    ).toEqual(['Hero', 'Tall']);
  });

  it('includes custom sizes in search results', async () => {
    const { user } = await renderPanel();

    await openDraft(user);
    await user.type(screen.getByLabelText('Name'), 'Hero');
    await user.type(screen.getByLabelText('Width'), '1200');
    await user.type(screen.getByLabelText('Height'), '400');
    await user.keyboard('{Enter}');
    await screen.findByRole('button', { name: /^Hero 1200 × 400$/ });

    await user.type(screen.getByLabelText('Search sizes'), 'hero');

    expect(
      screen.getByRole('button', { name: /^Hero 1200 × 400$/ }),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Phone' })).toBeNull();
  });

  it('hides the custom sizes a query misses', async () => {
    seed(
      { name: 'Hero', width: 1200, height: 400 },
      { name: 'Wide', width: 1600, height: 1000 },
    );
    const { user } = await renderPanel();

    await user.type(screen.getByLabelText('Search sizes'), 'hero');

    expect(
      screen.getByRole('button', { name: /^Hero 1200 × 400$/ }),
    ).toBeTruthy();
    // A group that renders its rows unfiltered would still show this one.
    expect(
      screen.queryByRole('button', { name: /^Wide 1600 × 1000$/ }),
    ).toBeNull();
  });

  it('does not report a miss when only a custom size matches', async () => {
    seed({ name: 'Hero', width: 1200, height: 400 });
    const { user } = await renderPanel();

    await user.type(screen.getByLabelText('Search sizes'), 'hero');

    // No built-in size is named "hero", so a panel that judges emptiness by the
    // built-in groups alone prints "nothing found" directly above a found row.
    expect(screen.queryByText('No sizes match')).toBeNull();
    expect(
      screen.getByRole('button', { name: /^Hero 1200 × 400$/ }),
    ).toBeTruthy();
  });

  it('does not match every custom size for a query with no digits', async () => {
    seed(
      { name: 'Hero', width: 1200, height: 400 },
      { name: 'Wide', width: 1600, height: 1000 },
    );
    const { user } = await renderPanel();

    // `x` is a substring of the `WxH` spelling of every size, so a hand-rolled
    // `includes` filter over the custom list turns this query into
    // "show everything" for user-defined sizes only.
    await user.type(screen.getByLabelText('Search sizes'), 'x');

    expect(screen.queryByRole('button', { name: 'Custom' })).toBeNull();
    expect(
      screen.queryByRole('button', { name: /^Hero 1200 × 400$/ }),
    ).toBeNull();
    expect(
      screen.queryByRole('button', { name: /^Wide 1600 × 1000$/ }),
    ).toBeNull();
    // The query did reach the filter: the built-in name hits are still listed.
    expect(
      screen.getByRole('button', { name: /^X post 1600 × 900$/ }),
    ).toBeTruthy();
  });

  it('returns to the Custom group when its header was clicked while searching', async () => {
    seed({ name: 'Hero', width: 1200, height: 400 });
    const { user } = await renderPanel();

    const search = screen.getByLabelText('Search sizes');
    await user.type(search, 'hero');
    await user.click(screen.getByRole('button', { name: 'Custom' }));
    await user.clear(search);

    // Same rule the built-in headers follow: while filtered, `Section` reports a
    // constant `false`, so a naive controlled toggle nulls the accordion and the
    // user is left with eight collapsed headers.
    expect(
      screen.getByRole('button', { name: 'Custom', expanded: true }),
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: /^Hero 1200 × 400$/ }),
    ).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: /^iPhone 16 393 × 852$/ }),
    ).toBeNull();
  });
});
