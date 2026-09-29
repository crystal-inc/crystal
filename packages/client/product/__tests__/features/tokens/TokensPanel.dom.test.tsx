/**
 * The basic Tokens left panel: Theme rows over the effective list of Tokens
 * grouped by concrete registry type, with Token Sets managed in "Manage sets"
 * and Theme Groups in "Manage themes" (both reached from the titlebar `⋯`).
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
import { TokensView } from '@/features/tokens/panel';
import { ManageSetsDialog } from '@/features/tokens/panel/manage/ManageSetsDialog';
import { ManageTokenThemesModal } from '@/features/tokens/themes/components/ManageTokenThemesModal';
import { renderTokensPanel } from './_tokensPanelHarness';
import { renderWithDoc } from '../../_test-utils';
import { setTestToken } from '../../_tokenTestUtils';

function resetPanelStores() {
  cleanup();
  useActiveTokenSetStore.setState(useActiveTokenSetStore.getInitialState());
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

/**
 * Wait for the Set manager to take focus the way it does on open, so a later
 * click is never raced by the dialog's deferred initial focus.
 */
async function settleSetManagerFocus() {
  const dialog = screen.getByRole('dialog', { name: 'Manage sets' });
  await waitFor(() =>
    expect(dialog.contains(document.activeElement)).toBe(true),
  );
}

/** Render the Set manager on its own, the way the `⋯` menu opens it. */
async function renderSetManager(setup?: (doc: WorkspaceDoc) => void) {
  const handle = await renderWithDoc(
    <ManageSetsDialog open anchor={{ x: 0, y: 0 }} onClose={() => {}} />,
    setup ? { setup } : {},
  );
  await settleSetManagerFocus();
  return handle;
}

/** The panel with the Set manager open beside it. */
async function renderPanelWithSetManager(setup?: (doc: WorkspaceDoc) => void) {
  const handle = await renderWithDoc(
    <>
      <TokensView />
      <ManageSetsDialog open anchor={{ x: 0, y: 0 }} onClose={() => {}} />
    </>,
    setup ? { setup } : {},
  );
  await settleSetManagerFocus();
  return handle;
}

/**
 * The Set manager, where Token Sets live.
 *
 * Set queries are scoped to it because a Set's name and a Token's leaf name are
 * drawn from different vocabularies that can coincide — a Set called `brand`
 * and the Token `color.brand` both read as "brand" — and every assertion here
 * is about the SET.
 */
function setsRegion() {
  return within(screen.getByRole('dialog', { name: 'Manage sets' }));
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
    const appearance = screen.getByRole('group', { name: 'Appearance' });
    const density = screen.getByRole('group', { name: 'Density' });
    const search = screen.getByRole('searchbox', { name: 'Search tokens' });
    expect(isBefore(appearance, density)).toBe(true);
    expect(isBefore(appearance, search)).toBe(true);
  });
});

/**
 * Switching Themes is `ThemeGroupControls` (its own suite). What stays here is
 * Theme Group management, which lives in "Manage themes".
 */
describe('Tokens panel — Themes', () => {
  afterEach(resetPanelStores);

  function renderThemeManager(setup: (doc: WorkspaceDoc) => void) {
    return renderWithDoc(<ManageTokenThemesModal open onClose={() => {}} />, {
      setup,
    });
  }

  it('creates a Theme in a new Theme Group from Manage themes', async () => {
    const { user, doc } = await renderThemeManager(seedTwoSets);

    await user.click(await screen.findByRole('button', { name: /New Theme/i }));
    await user.click(await screen.findByLabelText('Theme Group'));
    await user.keyboard('Appearance');
    await user.click(screen.getByLabelText('Theme name'));
    await user.keyboard('Light');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      const themes = [...doc.tokenThemeStore.getTokenThemes().values()];
      expect(themes.map((tokenTheme) => tokenTheme.name)).toContain('Light');
      const groups = [...doc.tokenThemeStore.getGroups().values()];
      expect(groups.map((group) => group.name)).toContain('Appearance');
    });
  });

  it('offers Theme Group CRUD from the management modal', async () => {
    const { user, doc } = await renderThemeManager(seedTokenThemes);

    const groupRow = await screen.findByRole('button', {
      name: 'Theme group: Density',
    });
    await user.pointer({ keys: '[MouseRight]', target: groupRow });
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    const confirmation = await screen.findByRole('dialog', {
      name: 'Delete theme group',
    });
    await user.click(
      within(confirmation).getByRole('button', { name: 'Delete' }),
    );

    await waitFor(() =>
      expect(doc.tokenThemeStore.getGroup('group-density')).toBeUndefined(),
    );
  });

  it('renames a Theme Group from the management modal', async () => {
    const { user, doc } = await renderThemeManager(seedTokenThemes);

    await user.pointer({
      keys: '[MouseRight]',
      target: await screen.findByRole('button', {
        name: 'Theme group: Density',
      }),
    });
    await user.click(await screen.findByRole('menuitem', { name: 'Rename' }));
    const field = await screen.findByLabelText('Theme group name');
    await user.clear(field);
    await user.type(field, 'Spacing');
    await user.keyboard('{Enter}');

    await waitFor(() =>
      expect(doc.tokenThemeStore.getGroup('group-density')?.name).toBe(
        'Spacing',
      ),
    );
  });
});

describe('Tokens panel — Token Sets', () => {
  afterEach(resetPanelStores);

  it('lists Sets in canonical cascade order, preserving the slash tree', async () => {
    await renderSetManager(seedTwoSets);

    // `core/primitives` renders as a `core` folder with a `primitives` leaf,
    // and cascade order puts it above `brand`.
    expect(setsRegion().getByRole('button', { name: 'core' })).toBeTruthy();
    expect(precedes(/^primitives$/, /^brand$/)).toBe(true);
  });

  it('selects a Set from its row without changing its status', async () => {
    const { user, doc } = await renderPanelWithSetManager(seedTwoSets);

    await user.click(setsRegion().getByRole('button', { name: /^brand$/ }));

    expect(await screen.findByRole('button', { name: /^gap/ })).toBeTruthy();
    expect(useActiveTokenSetStore.getState().filterSetId).toBe('brand');
    expect(doc.tokenStore.getTokenSetStatus('brand')).toBe('enabled');
  });

  it('toggles enabled/disabled from the status control and offers Reference only', async () => {
    const { user, doc } = await renderSetManager(seedTwoSets);

    const statusControls = screen.getAllByRole('button', {
      name: /^Set status:/,
    });
    await user.click(statusControls[0]!);
    await waitFor(() =>
      expect(doc.tokenStore.getTokenSetStatus('core')).toBe('disabled'),
    );

    await user.pointer({
      keys: '[MouseRight]',
      target: screen.getAllByRole('button', { name: /^Set status:/ })[0]!,
    });
    await user.click(
      await screen.findByRole('menuitem', { name: 'Reference only' }),
    );
    await waitFor(() =>
      expect(doc.tokenStore.getTokenSetStatus('core')).toBe('reference-only'),
    );
  });

  it('clears active Themes when a status is changed by hand', async () => {
    const { user, doc } = await renderSetManager((workspace) => {
      seedTokenThemes(workspace);
      workspace.tokenStore.setActiveTokenTheme(
        'group-appearance',
        'theme-light',
      );
    });
    expect(doc.tokenThemeStore.getActiveTokenThemes().size).toBeGreaterThan(0);

    await user.click(
      screen.getAllByRole('button', { name: /^Set status:/ })[0]!,
    );

    await waitFor(() =>
      expect(doc.tokenThemeStore.getActiveTokenThemes().size).toBe(0),
    );
  });

  it('reorders Sets, changing cascade priority immediately', async () => {
    const { user, doc } = await renderSetManager(seedTwoSets);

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
    const { user, doc } = await renderPanelWithSetManager((workspace) => {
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
    expect(await screen.findByRole('button', { name: /^accent/ })).toBeTruthy();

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
    // Still on `semantic`, so its Token is still the one listed.
    expect(screen.getByRole('button', { name: /^accent/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^gap/ })).toBeNull();
  });

  it('names a new Token Set in the list, with no dialog in the way', async () => {
    const { user, doc } = await renderSetManager(seedTwoSets);

    await user.click(screen.getByRole('button', { name: 'Add token set' }));

    // The row IS the form: it appears where the Set will live, already focused,
    // and says what to type.
    const nameField = await screen.findByLabelText('New Token Set name');
    expect(document.activeElement).toBe(nameField);
    expect(nameField.getAttribute('placeholder')).toBe(
      'Enter name (use "/" to group)',
    );
    // No dialog beyond the Set manager itself.
    expect(screen.getAllByRole('dialog')).toHaveLength(1);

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
    const { user, doc } = await renderSetManager(seedTwoSets);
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
 * iterate in. The Set manager must read that from the canonical resolution,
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
    await renderSetManager(seedUnion('disabled', 'enabled'));

    expect(
      await screen.findByRole('button', { name: 'Set status: Enabled' }),
    ).toBeTruthy();
  });

  it('prefers Reference only over disabled', async () => {
    await renderSetManager(seedUnion('reference-only', 'disabled'));

    expect(
      await screen.findByRole('button', { name: 'Set status: Reference only' }),
    ).toBeTruthy();
  });

  it('is independent of which Group granted the stronger status', async () => {
    await renderSetManager(seedUnion('enabled', 'reference-only'));

    expect(
      await screen.findByRole('button', { name: 'Set status: Enabled' }),
    ).toBeTruthy();
  });

  it('shows disabled only when no active Theme grants the Set anything', async () => {
    await renderSetManager(seedUnion('disabled', 'disabled'));

    expect(
      await screen.findByRole('button', { name: 'Set status: Disabled' }),
    ).toBeTruthy();
  });
});

describe('Tokens panel — Token type catalog', () => {
  afterEach(resetPanelStores);

  it('creates the first Token from "Create first token", lazily creating Global', async () => {
    const { user, doc } = await renderTokensPanel();

    await user.click(screen.getByRole('button', { name: 'Create first token' }));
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
