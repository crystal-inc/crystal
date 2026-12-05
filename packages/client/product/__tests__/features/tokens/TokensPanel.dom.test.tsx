/**
 * The basic Tokens left panel: Theme rows over the effective list of Tokens
 * grouped by concrete registry type. Token Sets and Theme groups are managed in
 * the Table.
 *
 * Trophy-style — a real `WorkspaceDoc` plus a ready workspace catalog, driven
 * the way a designer drives it, asserting the resulting document state rather
 * than callback spies.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import type { TokenSetStatus } from '@repo/engine/tokens';
import type { WorkspaceDoc } from '@repo/workspace';
import { useActiveTokenSetStore } from '@/features/editor/core/stores/activeTokenSet';
import { useTokensPanelViewStore } from '@/features/editor/core/stores/tokensPanelView';
import { renderTokensPanel } from './_tokensPanelHarness';
import { chooseSetStatus } from './_setStatus';
import { setTestToken } from '../../_tokenTestUtils';

function resetPanelStores() {
  cleanup();
  useActiveTokenSetStore.setState(useActiveTokenSetStore.getInitialState());
  useTokensPanelViewStore.setState(useTokensPanelViewStore.getInitialState());
}

function seedTwoSets(doc: WorkspaceDoc) {
  doc.tokenStore.addSet({ id: 'core', name: 'core/primitives', tokens: {} });
  doc.tokenStore.addSet({ id: 'brand', name: 'brand', tokens: {} });
  setTestToken(doc.tokenStore, 'core', 'color.brand', {
    name: 'color.brand',
    type: 'color',
    value: { type: 'color', source: '#ff0000ff' },
  });
  setTestToken(doc.tokenStore, 'brand', 'space.gap', {
    name: 'space.gap',
    type: 'spacing',
    value: { type: 'spacing', source: '8' },
  });
  // A composite and an enumerated type: under the removed create funnel these
  // two land in the "Combination" and "Option" buckets, so a panel that still
  // groups by that vocabulary renders those headings.
  setTestToken(doc.tokenStore, 'core', 'type.body', {
    name: 'type.body',
    type: 'typography',
    value: {
      type: 'typography',
      parts: {
        fontFamily: 'Inter',
        fontSize: '16',
        fontWeight: '400',
        lineHeight: '24',
        letterSpacing: '0',
      },
    },
  });
  setTestToken(doc.tokenStore, 'core', 'text.case', {
    name: 'text.case',
    type: 'textCase',
    value: { type: 'textCase', source: 'upper' },
  });
}

function seedTokenThemes(doc: WorkspaceDoc) {
  seedTwoSets(doc);
  doc.tokenStore.addTokenThemeGroup({
    id: 'group-appearance',
    name: 'Appearance',
    themeIds: ['theme-light', 'theme-dark'],
  });
  doc.tokenStore.addTokenTheme({
    id: 'theme-light',
    name: 'Light',
    groupId: 'group-appearance',
    sets: [{ setId: 'core', status: 'enabled' }],
  });
  doc.tokenStore.addTokenTheme({
    id: 'theme-dark',
    name: 'Dark',
    groupId: 'group-appearance',
    sets: [{ setId: 'brand', status: 'enabled' }],
  });
  doc.tokenStore.addTokenThemeGroup({
    id: 'group-density',
    name: 'Density',
    themeIds: ['theme-compact'],
  });
  doc.tokenStore.addTokenTheme({
    id: 'theme-compact',
    name: 'Compact',
    groupId: 'group-density',
    sets: [{ setId: 'brand', status: 'enabled' }],
  });
}

/** The panel on its Table, where Sets and Themes are managed. */
async function renderTable(setup?: (doc: WorkspaceDoc) => void) {
  useTokensPanelViewStore.getState().openManagement();
  return renderTokensPanel(setup ? { setup } : {});
}

/**
 * The Table's Set column, where Token Sets live.
 *
 * Set queries are scoped to it because a Set's name and a Token's leaf name are
 * drawn from different vocabularies that can coincide — a Set called `brand`
 * and the Token `color.brand` both read as "brand" — and every assertion here
 * is about the SET.
 */
function setsRegion() {
  return within(screen.getByRole('region', { name: 'Token sets' }));
}

/**
 * True when the button matching `first` precedes the one matching `second` in
 * the document, i.e. the reader meets `first` higher up the list.
 *
 * Deliberately a PAIRWISE check rather than a sort:
 * `compareDocumentPosition` gives a relation, and feeding a relation to
 * `Array.sort` is only sound for two elements. Ordering three rows means
 * chaining two of these, not extending this helper.
 */
function precedes(first: RegExp | string, second: RegExp | string): boolean {
  const earlier = setsRegion().getByRole('button', { name: first });
  const later = setsRegion().getByRole('button', { name: second });
  return isBefore(earlier, later);
}

function isBefore(earlier: Element, later: Element): boolean {
  return Boolean(
    earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING,
  );
}

/**
 * §10.1 item 1 was a spec error: it named "Team", but every other level of this
 * panel is a Token concept and the user corrected it to Token Theme Group. The
 * panel therefore has no Team affordance at all — its top level is Token Theme
 * Groups, one row each (`ThemeGroupControls`).
 */
describe('Tokens panel — no Team affordance', () => {
  afterEach(resetPanelStores);

  it('renders no Team control', async () => {
    await renderTokensPanel({ setup: seedTwoSets });

    expect(screen.queryByRole('combobox', { name: 'Team' })).toBeNull();
    expect(screen.queryByText('Team')).toBeNull();
  });

  it('opens on Theme Groups as its top level', async () => {
    await renderTokensPanel({ setup: seedTokenThemes });

    // The first Theme row is the first Theme Group, and the Theme rows sit
    // above the search that narrows what they resolve.
    const appearance = screen.getByRole('group', {
      name: 'Appearance',
    });
    const density = screen.getByRole('group', { name: 'Density' });
    const search = screen.getByRole('searchbox', { name: 'Search tokens' });
    expect(isBefore(appearance, density)).toBe(true);
    expect(isBefore(appearance, search)).toBe(true);
  });
});

/**
 * Switching Themes is `ThemeGroupControls` (its own suite). What stays here is
 * Theme and Theme Group management, which lives in the Table.
 */
describe('Tokens panel — Themes', () => {
  afterEach(resetPanelStores);

  const themesRegion = () =>
    within(screen.getByRole('region', { name: 'Token themes' }));

  it('creates a Theme in a new Theme Group from the Table', async () => {
    const { user, doc } = await renderTable(seedTwoSets);

    await user.click(
      themesRegion().getByRole('button', { name: 'Add theme group' }),
    );
    await user.type(screen.getByLabelText('New theme group name'), 'Mode');
    await user.keyboard('{Enter}');
    await user.click(
      await themesRegion().findByRole('button', { name: 'Add theme to Mode' }),
    );
    await user.type(screen.getByLabelText('New theme name'), 'Light');
    await user.keyboard('{Enter}');

    await waitFor(() =>
      expect(
        [...doc.tokenThemeStore.getGroups().values()].map(
          (group) => group.name,
        ),
      ).toEqual(['Mode']),
    );
    const pane = within(screen.getByRole('region', { name: 'Sets in Light' }));
    const brand = within(pane.getByRole('group', { name: 'brand' }));
    const membership = () =>
      [...doc.tokenThemeStore.getTokenThemes().values()]
        .find((theme) => theme.name === 'Light')
        ?.sets.find((entry) => entry.setId === 'brand')?.status;

    expect(membership()).toBe('enabled');
    await user.click(
      brand.getByRole('button', {
        name: 'Off — this Theme leaves the Set off',
        pressed: false,
      }),
    );
    await waitFor(() => expect(membership()).toBe('disabled'));
    await user.click(
      brand.getByRole('button', {
        name: 'Included — this Theme turns the Set on',
        pressed: false,
      }),
    );
    await waitFor(() => expect(membership()).toBe('enabled'));
  });

  it('renames a Theme Group from its menu', async () => {
    const { user, doc } = await renderTable(seedTokenThemes);

    await user.pointer({
      keys: '[MouseRight]',
      target: themesRegion().getByRole('button', { name: 'Appearance' }),
    });
    await user.click(await screen.findByRole('menuitem', { name: 'Rename' }));
    const field = screen.getByLabelText('Theme group name');
    await user.clear(field);
    await user.type(field, 'Mode');
    await user.keyboard('{Enter}');

    await waitFor(() =>
      expect(doc.tokenThemeStore.getGroup('group-appearance')?.name).toBe(
        'Mode',
      ),
    );
  });

  it('deletes a Theme and a Theme group from their menus, confirming each', async () => {
    const { user, doc } = await renderTable(seedTokenThemes);

    await user.pointer({
      keys: '[MouseRight]',
      target: themesRegion().getByRole('button', { name: 'Dark' }),
    });
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    await user.click(
      within(
        await screen.findByRole('dialog', { name: 'Delete theme' }),
      ).getByRole('button', { name: 'Delete' }),
    );
    await waitFor(() =>
      expect(doc.tokenThemeStore.getTokenTheme('theme-dark')).toBeUndefined(),
    );

    await user.pointer({
      keys: '[MouseRight]',
      target: themesRegion().getByRole('button', { name: 'Density' }),
    });
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    const dialog = await screen.findByRole('dialog', {
      name: 'Delete theme group',
    });
    expect(dialog.textContent).toContain('and its 1 theme?');
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() =>
      expect(doc.tokenThemeStore.getGroup('group-density')).toBeUndefined(),
    );
  });
});

describe('Tokens panel — Token Sets', () => {
  afterEach(resetPanelStores);

  it('selects a Set from its row without changing its status', async () => {
    const { user, doc } = await renderTable(seedTwoSets);

    // `core/primitives` renders as a `core` folder with a `primitives` leaf,
    // and cascade order puts it above `brand`.
    expect(setsRegion().getByRole('button', { name: 'core' })).toBeTruthy();
    expect(precedes(/^primitives$/, /^brand$/)).toBe(true);

    await user.click(setsRegion().getByRole('button', { name: /^brand$/ }));

    expect(
      await screen.findByRole('table', { name: 'Tokens in brand' }),
    ).toBeTruthy();
    expect(useActiveTokenSetStore.getState().filterSetId).toBeNull();
    expect(useActiveTokenSetStore.getState().pickedSetId).toBe('brand');
    expect(doc.tokenStore.getTokenSetStatus('brand')).toBe('enabled');
  });

  it('changes, selects and opens the actual Set name and status controls independently', async () => {
    const { user, doc } = await renderTable(seedTwoSets);

    const backToSets = async () => {
      await user.click(screen.getByRole('button', { name: 'Back to Manage' }));
      return within(await screen.findByRole('region', { name: 'Token sets' }));
    };
    await user.click(setsRegion().getByRole('button', { name: /^brand$/ }));
    expect(
      await screen.findByRole('table', { name: 'Tokens in brand' }),
    ).toBeTruthy();
    const brandSets = await backToSets();
    expect(
      brandSets.getByRole('button', { name: /^brand$/, pressed: true }),
    ).toBeTruthy();
    const status = (name: string) =>
      setsRegion().getByRole('button', { name: `Status of primitives: ${name}` });

    await user.click(status('Enabled'));
    expect(
      screen.getByRole('menuitem', { name: 'Enabled' }).hasAttribute('disabled'),
    ).toBe(true);
    await user.click(await screen.findByRole('menuitem', { name: 'Disabled' }));
    await waitFor(() =>
      expect(doc.tokenStore.getTokenSetStatus('core')).toBe('disabled'),
    );
    expect(setsRegion().queryByRole('textbox', { name: 'Set name' })).toBeNull();
    expect(useActiveTokenSetStore.getState().pickedSetId).toBe('brand');

    await chooseSetStatus(user, 'primitives', 'Reference only');
    await waitFor(() =>
      expect(doc.tokenStore.getTokenSetStatus('core')).toBe('reference-only'),
    );
    await waitFor(() =>
      expect(status('Reference only').textContent).toBe('Ref'),
    );
    expect(setsRegion().queryByRole('textbox', { name: 'Set name' })).toBeNull();
    expect(useActiveTokenSetStore.getState().pickedSetId).toBe('brand');

    await chooseSetStatus(user, 'primitives', 'Disabled');
    await waitFor(() =>
      expect(doc.tokenStore.getTokenSetStatus('core')).toBe('disabled'),
    );
    expect(setsRegion().queryByRole('textbox', { name: 'Set name' })).toBeNull();
    expect(useActiveTokenSetStore.getState().pickedSetId).toBe('brand');

    await user.click(setsRegion().getByRole('button', { name: /^primitives$/ }));
    expect(
      await screen.findByRole('table', { name: 'Tokens in core/primitives' }),
    ).toBeTruthy();
    expect(doc.tokenStore.getTokenSetStatus('core')).toBe('disabled');

    const sets = await backToSets();
    await user.pointer({
      keys: '[MouseRight]',
      target: sets.getByRole('button', { name: /^primitives$/, pressed: true }),
    });
    await user.click(await screen.findByRole('menuitem', { name: 'Rename' }));
    const name = await setsRegion().findByRole('textbox', { name: 'Set name' });
    await waitFor(() => expect(document.activeElement).toBe(name));
    await user.keyboard('{Escape}');
    expect(
      setsRegion().getByRole('button', { name: /^primitives$/, pressed: true }),
    ).toBeTruthy();
    expect(useActiveTokenSetStore.getState().pickedSetId).toBe('core');
  });

  it('clears active Themes when a status is changed by hand', async () => {
    const { user, doc } = await renderTable((workspace) => {
      seedTokenThemes(workspace);
      workspace.tokenStore.setActiveTokenTheme(
        'group-appearance',
        'theme-light',
      );
    });
    expect(doc.tokenThemeStore.getActiveTokenThemes().size).toBeGreaterThan(0);

    await chooseSetStatus(user, 'primitives', 'Disabled');
    await user.click(
      within(
        await screen.findByRole('dialog', { name: 'Change set status' }),
      ).getByRole('button', { name: 'Change status' }),
    );

    await waitFor(() =>
      expect(doc.tokenThemeStore.getActiveTokenThemes().size).toBe(0),
    );
  });

  it('reorders Sets, changing cascade priority immediately', async () => {
    const { user, doc } = await renderTable(seedTwoSets);

    const brandRow = setsRegion().getByRole('button', { name: /^brand$/ });
    await user.pointer({ keys: '[MouseRight]', target: brandRow });
    await user.click(await screen.findByRole('menuitem', { name: 'Move up' }));

    await waitFor(() =>
      expect([...doc.tokenStore.getSetOrder()]).toEqual(['brand', 'core']),
    );
  });

  /**
   * Deleting a Set the user is not looking at must not move them: only the
   * narrowed Set's removal widens the list again.
   */
  it('keeps the selected Set when a different Set is deleted', async () => {
    // Three Sets, with the LAST one selected: deleting the first must not
    // re-point the list at the new first Set.
    const { user, doc } = await renderTable((workspace) => {
      seedTwoSets(workspace);
      workspace.tokenStore.addSet({
        id: 'semantic',
        name: 'semantic',
        tokens: {},
      });
      setTestToken(workspace.tokenStore, 'semantic', 'ui.accent', {
        name: 'ui.accent',
        type: 'color',
        value: { type: 'color', source: '#00ff00ff' },
      });
    });

    await user.click(setsRegion().getByRole('button', { name: /^semantic$/ }));
    expect(
      await screen.findByRole('table', { name: 'Tokens in semantic' }),
    ).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Back to Manage' }));
    await user.pointer({
      keys: '[MouseRight]',
      target: setsRegion().getByRole('button', { name: /^primitives$/ }),
    });
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    const confirmation = await screen.findByRole('dialog', {
      name: 'Delete set',
    });
    await user.click(
      within(confirmation).getByRole('button', { name: 'Delete' }),
    );

    await waitFor(() => expect(doc.tokenStore.getSet('core')).toBeUndefined());
    expect(useActiveTokenSetStore.getState().pickedSetId).toBe('semantic');
    await user.click(setsRegion().getByRole('button', { name: /^semantic$/ }));
    expect(
      screen.getByRole('table', { name: 'Tokens in semantic' }),
    ).toBeTruthy();
  });

  it('names a new Token Set in the list, with no dialog in the way', async () => {
    const { user, doc } = await renderTable(seedTwoSets);

    await user.click(screen.getByRole('button', { name: 'Add token set' }));

    // The row IS the form: it appears where the Set will live, already focused,
    // and says what to type.
    const nameField = await screen.findByLabelText('New Token Set name');
    expect(document.activeElement).toBe(nameField);
    expect(nameField.getAttribute('placeholder')).toBe(
      'Enter name (use "/" to group)',
    );
    // No dialog in the way.
    expect(screen.queryByRole('dialog')).toBeNull();

    await user.keyboard('semantic');
    await user.keyboard('{Enter}');

    await waitFor(() =>
      expect(
        [...doc.tokenStore.getSets().values()].map((set) => set.name),
      ).toContain('semantic'),
    );
    // The row gives way to the Set it made.
    await waitFor(() =>
      expect(screen.queryByLabelText('New Token Set name')).toBeNull(),
    );
  });

  it('abandons the new Token Set row on Escape, creating nothing', async () => {
    const { user, doc } = await renderTable(seedTwoSets);
    const before = doc.tokenStore.getSets().size;

    await user.click(screen.getByRole('button', { name: 'Add token set' }));
    await user.keyboard('semantic');
    await user.keyboard('{Escape}');

    await waitFor(() =>
      expect(screen.queryByLabelText('New Token Set name')).toBeNull(),
    );
    expect(doc.tokenStore.getSets().size).toBe(before);
  });
});

/**
 * §10.2/§10.3: with Token Themes from several Groups active, a Set's displayed
 * status is the UNION of what those Token Themes grant — `enabled` beats
 * `reference-only` beats `disabled`, whatever order the Groups happen to
 * iterate in. The Table's Set column must read that from the canonical resolution,
 * never from per-row state.
 */
describe('Tokens panel — effective Set status union', () => {
  afterEach(resetPanelStores);

  /** One Set plus two active Token Theme Groups that grant it `a` and `b`. */
  function seedUnion(a: TokenSetStatus, b: TokenSetStatus) {
    return (doc: WorkspaceDoc) => {
      doc.tokenStore.addSet({ id: 'core', name: 'core', tokens: {} });
      doc.tokenStore.addTokenThemeGroup({
        id: 'group-a',
        name: 'Appearance',
        themeIds: ['theme-a'],
      });
      doc.tokenStore.addTokenTheme({
        id: 'theme-a',
        name: 'Light',
        groupId: 'group-a',
        sets: [{ setId: 'core', status: a }],
      });
      doc.tokenStore.addTokenThemeGroup({
        id: 'group-b',
        name: 'Density',
        themeIds: ['theme-b'],
      });
      doc.tokenStore.addTokenTheme({
        id: 'theme-b',
        name: 'Compact',
        groupId: 'group-b',
        sets: [{ setId: 'core', status: b }],
      });
      doc.tokenStore.setActiveTokenTheme('group-a', 'theme-a');
      doc.tokenStore.setActiveTokenTheme('group-b', 'theme-b');
    };
  }

  it('shows enabled when any active Theme enables the Set', async () => {
    await renderTable(seedUnion('disabled', 'enabled'));

    expect(
      await screen.findByRole('button', { name: 'Status of core: Enabled' }),
    ).toBeTruthy();
  });

  it('prefers Reference only over disabled', async () => {
    await renderTable(seedUnion('reference-only', 'disabled'));

    expect(
      await screen.findByRole('button', {
        name: 'Status of core: Reference only',
      }),
    ).toBeTruthy();
  });

  it('is independent of which Group granted the stronger status', async () => {
    await renderTable(seedUnion('enabled', 'reference-only'));

    expect(
      await screen.findByRole('button', { name: 'Status of core: Enabled' }),
    ).toBeTruthy();
  });

  it('shows disabled only when no active Theme grants the Set anything', async () => {
    await renderTable(seedUnion('disabled', 'disabled'));

    expect(
      await screen.findByRole('button', { name: 'Status of core: Disabled' }),
    ).toBeTruthy();
  });
});

describe('Tokens panel — Token type catalog', () => {
  afterEach(resetPanelStores);

  it('creates the first Token from "Create first token", lazily creating Global', async () => {
    const { user, doc } = await renderTokensPanel();

    await user.click(
      screen.getByRole('button', { name: 'Create first token' }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'New Token' });
    await user.click(within(dialog).getByRole('radio', { name: 'Spacing' }));
    await user.click(within(dialog).getByLabelText('Name'));
    await user.keyboard('space.gap');
    // The Value field opens empty, so the Token has to be given one before it
    // can be created.
    await user.click(within(dialog).getByLabelText('Value'));
    await user.keyboard('8');
    await user.click(within(dialog).getByRole('button', { name: 'Create' }));

    await waitFor(() => {
      const sets = [...doc.tokenStore.getSets().values()];
      expect(sets.map((set) => set.name)).toEqual(['Global']);
      const found = doc.tokenStore.getTokenAtPath(sets[0]!.id, 'space.gap');
      expect(found.kind).toBe('Found');
      if (found.kind !== 'Found') return;
      expect(doc.tokenStore.getToken(found.tokenId)?.type).toBe('spacing');
    });
    expect(doc.undo.undoStackLength).toBe(1);
  });

  it('seeds the create form with the group whose action was used', async () => {
    const { user } = await renderTokensPanel({ setup: seedTwoSets });

    await user.click(
      screen.getByRole('button', { name: 'Add token in color' }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'New Token' });

    expect(
      (within(dialog).getByLabelText('Name') as HTMLInputElement).value,
    ).toMatch(/^color\./);
  });
});

describe('Tokens panel — removed vocabulary', () => {
  afterEach(resetPanelStores);

  it('shows no general/amateur bucket groups', async () => {
    await renderTokensPanel({ setup: seedTwoSets });

    // "Combination" and "Option" are the removed create-funnel buckets; the
    // registry has no such concrete Token type.
    expect(screen.queryByRole('button', { name: /^Combination/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Option/ })).toBeNull();
  });

  it('shows no scope affordances in the create form', async () => {
    const { user } = await renderTokensPanel({ setup: seedTwoSets });

    await user.click(screen.getByRole('button', { name: 'Add token' }));
    const dialog = await screen.findByRole('dialog', { name: 'New Token' });

    expect(within(dialog).queryByText('Scoping')).toBeNull();
    expect(
      within(dialog).queryByText('Show in all supported properties'),
    ).toBeNull();
  });
});
