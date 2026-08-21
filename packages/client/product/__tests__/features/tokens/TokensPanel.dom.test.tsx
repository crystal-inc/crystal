/**
 * The basic Tokens left panel: Token Themes → Token Sets → Tokens grouped by
 * concrete registry type.
 *
 * Trophy-style — a real `WorkspaceDoc` plus a ready workspace catalog, driven
 * the way a designer drives it, asserting the resulting document state rather
 * than callback spies.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import type userEvent from '@testing-library/user-event';
import { TOKEN_DOMAIN, type TokenSetStatus } from '@repo/engine/tokens';
import type { WorkspaceDoc } from '@repo/workspace';
import { renderTokensPanel } from './_tokensPanelHarness';
import { setTestToken } from '../../_tokenTestUtils';

const REGISTRY_LABELS = TOKEN_DOMAIN.types.map((summary) => summary.label);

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

/** The one Token Themes control — a grouped multi-select over every Token Theme Group. */
function tokenThemesControl(): HTMLElement {
  return screen.getByRole('combobox', { name: 'Active themes' });
}

/**
 * Toggle the Token Theme named `tokenTheme`. The control stays OPEN across
 * picks (that is the multi-select's whole point), so this opens it only when
 * it is closed.
 */
async function toggleTokenTheme(
  user: ReturnType<typeof userEvent.setup>,
  tokenTheme: string,
) {
  const control = tokenThemesControl();
  if (control.getAttribute('aria-expanded') !== 'true') await user.click(control);
  await user.click(await screen.findByRole('option', { name: tokenTheme }));
}

/** Dismiss the Token Themes menu so the rest of the panel is reachable again. */
async function closeTokenThemes(user: ReturnType<typeof userEvent.setup>) {
  await user.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
}

/**
 * The panel's upper region, where Token Themes and Token Sets live.
 *
 * Set queries are scoped to it because a Set's name and a Token's leaf name are
 * drawn from different vocabularies that can coincide — a Set called `brand`
 * and the Token `color.brand` both read as "brand" — and every assertion here
 * is about the SET.
 */
function setsRegion() {
  return within(screen.getByRole('region', { name: 'Themes and Token Sets' }));
}

/**
 * True when the button matching `first` precedes the one matching `second` in
 * the document, i.e. the reader meets `first` higher up the panel.
 *
 * Deliberately a PAIRWISE check rather than a sort:
 * `compareDocumentPosition` gives a relation, and feeding a relation to
 * `Array.sort` is only sound for two elements. Ordering three rows means
 * chaining two of these, not extending this helper.
 */
function precedes(first: RegExp | string, second: RegExp | string): boolean {
  const earlier = setsRegion().getByRole('button', { name: first });
  const later = setsRegion().getByRole('button', { name: second });
  return Boolean(
    earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING,
  );
}

/**
 * §10.1 item 1 was a spec error: it named "Team", but every other level of this
 * panel is a Token concept and the user corrected it to Token Theme Group. The
 * panel therefore has no Team affordance at all — its top level is Token Theme
 * Groups, which `TokenThemesSection` renders.
 */
describe('Tokens panel — no Team affordance', () => {
  afterEach(() => cleanup());

  it('renders no Team control', async () => {
    await renderTokensPanel({ setup: seedTwoSets });

    expect(screen.queryByRole('combobox', { name: 'Team' })).toBeNull();
    expect(screen.queryByText('Team')).toBeNull();
  });

  it('opens on Theme Groups as its top level', async () => {
    const { user } = await renderTokensPanel({ setup: seedTokenThemes });

    // The first control of the panel body belongs to the Token Themes section,
    // and Token Theme Groups are how it organises what is inside.
    await user.click(tokenThemesControl());

    expect(screen.getByText('Appearance')).toBeTruthy();
    expect(screen.getByText('Density')).toBeTruthy();
    expect(screen.getByRole('option', { name: 'Light' })).toBeTruthy();
    expect(screen.getByRole('option', { name: 'Compact' })).toBeTruthy();
  });
});

describe('Tokens panel — Themes', () => {
  afterEach(() => cleanup());

  it('activates a Theme from the one grouped control', async () => {
    const { user, doc } = await renderTokensPanel({ setup: seedTokenThemes });

    await toggleTokenTheme(user, 'Dark');

    await waitFor(() =>
      expect(doc.tokenThemeStore.getActiveTokenThemes().get('group-appearance')).toBe(
        'theme-dark',
      ),
    );
  });

  it('unions selections across Theme Groups and leaves each group its own', async () => {
    const { user, doc } = await renderTokensPanel({ setup: seedTokenThemes });

    await toggleTokenTheme(user, 'Light');
    await toggleTokenTheme(user, 'Compact');

    await waitFor(() => {
      const active = doc.tokenThemeStore.getActiveTokenThemes();
      expect(active.get('group-appearance')).toBe('theme-light');
      expect(active.get('group-density')).toBe('theme-compact');
    });
  });

  /**
   * The rule most at risk from collapsing the per-Group rows into ONE control:
   * a Token Theme replaces only ITS OWN Group's active Token Theme. One control
   * must not become one shared selection — a Group is still the unit of
   * exclusivity, and the union across Groups is what §10.3 resolves Set
   * statuses from.
   */
  it('replaces only the acted-on Group when a second Theme is activated', async () => {
    const { user, doc } = await renderTokensPanel({ setup: seedTokenThemes });

    await toggleTokenTheme(user, 'Light');
    await toggleTokenTheme(user, 'Compact');
    await waitFor(() =>
      expect(doc.tokenThemeStore.getActiveTokenThemes().get('group-density')).toBe(
        'theme-compact',
      ),
    );

    await toggleTokenTheme(user, 'Dark');

    await waitFor(() => {
      const active = doc.tokenThemeStore.getActiveTokenThemes();
      // Its own Group swapped…
      expect(active.get('group-appearance')).toBe('theme-dark');
      // …and the neighbouring Group is untouched.
      expect(active.get('group-density')).toBe('theme-compact');
    });
    // Never two Token Themes from one Group.
    expect(doc.tokenThemeStore.getActiveTokenThemes().size).toBe(2);
  });

  it('leaves a Group without an active Theme when its Theme is toggled off', async () => {
    const { user, doc } = await renderTokensPanel({ setup: seedTokenThemes });

    await toggleTokenTheme(user, 'Light');
    await waitFor(() =>
      expect(doc.tokenThemeStore.getActiveTokenThemes().has('group-appearance')).toBe(true),
    );

    await toggleTokenTheme(user, 'Light');

    await waitFor(() =>
      expect(doc.tokenThemeStore.getActiveTokenThemes().has('group-appearance')).toBe(false),
    );
  });

  it('summarises what is active on the closed control', async () => {
    const { user } = await renderTokensPanel({ setup: seedTokenThemes });

    expect(tokenThemesControl().textContent).toContain('No active Themes');

    await toggleTokenTheme(user, 'Light');
    await closeTokenThemes(user);
    // One active Token Theme reads as itself — a count would say less than the
    // name.
    await waitFor(() => expect(tokenThemesControl().textContent).toContain('Light'));

    await toggleTokenTheme(user, 'Compact');
    await closeTokenThemes(user);
    await waitFor(() =>
      expect(tokenThemesControl().textContent).toContain('2 active Themes'),
    );
  });

  it('keeps the Themes control in place, inert, with no Theme Groups at all', async () => {
    const { user } = await renderTokensPanel({ setup: seedTwoSets });

    const control = screen.getByRole('combobox', { name: 'Active themes' });
    expect(control.textContent).toBe('No active Themes');

    // Inert rather than absent: an empty menu is a worse answer than no menu,
    // and moving the control in and out of the panel moves the thing a user is
    // looking for.
    expect(control.getAttribute('aria-disabled')).toBe('true');
    await user.click(control);
    expect(screen.queryByRole('listbox')).toBeNull();

    // The way in is still there, named for what it can do with nothing yet.
    expect(screen.getByRole('button', { name: 'Add theme' })).toBeTruthy();
  });

  it('creates a Theme in a new Theme Group from the Edit action', async () => {
    const { user, doc } = await renderTokensPanel({ setup: seedTwoSets });

    await user.click(screen.getByRole('button', { name: 'Add theme' }));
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

  /**
   * Token Theme Group rename/delete moved WITH the rows that used to carry it:
   * the panel now shows one summary control, so the Group-level verbs live in
   * the management modal the Edit action opens, next to the Token Themes they
   * contain.
   */
  it('offers Theme Group CRUD from the management modal', async () => {
    const { user, doc } = await renderTokensPanel({ setup: seedTokenThemes });

    await user.click(screen.getByRole('button', { name: 'Edit themes' }));
    const groupRow = await screen.findByRole('button', {
      name: 'Theme group: Density',
    });
    await user.pointer({ keys: '[MouseRight]', target: groupRow });
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));

    await waitFor(() =>
      expect(doc.tokenThemeStore.getGroup('group-density')).toBeUndefined(),
    );
  });

  it('renames a Theme Group from the management modal', async () => {
    const { user, doc } = await renderTokensPanel({ setup: seedTokenThemes });

    await user.click(screen.getByRole('button', { name: 'Edit themes' }));
    await user.pointer({
      keys: '[MouseRight]',
      target: await screen.findByRole('button', { name: 'Theme group: Density' }),
    });
    await user.click(await screen.findByRole('menuitem', { name: 'Rename' }));
    const field = await screen.findByLabelText('Theme group name');
    await user.clear(field);
    await user.type(field, 'Spacing{Enter}');

    await waitFor(() =>
      expect(doc.tokenThemeStore.getGroup('group-density')?.name).toBe('Spacing'),
    );
  });
});

describe('Tokens panel — Token Sets', () => {
  afterEach(() => cleanup());

  it('lists Sets in canonical cascade order, preserving the slash tree', async () => {
    await renderTokensPanel({ setup: seedTwoSets });

    // `core/primitives` renders as a `core` folder with a `primitives` leaf,
    // and cascade order puts it above `brand`.
    expect(setsRegion().getByRole('button', { name: 'core' })).toBeTruthy();
    expect(precedes(/^primitives$/, /^brand$/)).toBe(true);
  });

  it('selects a Set from its row without changing its status', async () => {
    const { user, doc } = await renderTokensPanel({ setup: seedTwoSets });

    await user.click(setsRegion().getByRole('button', { name: /^brand$/ }));

    expect(await screen.findByRole('button', { name: /^gap/ })).toBeTruthy();
    expect(doc.tokenStore.getTokenSetStatus('brand')).toBe('enabled');
  });

  it('toggles enabled/disabled from the status control and offers Reference only', async () => {
    const { user, doc } = await renderTokensPanel({ setup: seedTwoSets });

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
    const { user, doc } = await renderTokensPanel({ setup: seedTokenThemes });

    await toggleTokenTheme(user, 'Light');
    await waitFor(() =>
      expect(doc.tokenThemeStore.getActiveTokenThemes().size).toBeGreaterThan(0),
    );
    await closeTokenThemes(user);

    await user.click(screen.getAllByRole('button', { name: /^Set status:/ })[0]!);

    await waitFor(() => expect(doc.tokenThemeStore.getActiveTokenThemes().size).toBe(0));
  });

  it('reorders Sets, changing cascade priority immediately', async () => {
    const { user, doc } = await renderTokensPanel({ setup: seedTwoSets });

    const brandRow = setsRegion().getByRole('button', { name: /^brand$/ });
    await user.pointer({ keys: '[MouseRight]', target: brandRow });
    await user.click(await screen.findByRole('menuitem', { name: 'Move up' }));

    await waitFor(() =>
      expect([...doc.tokenStore.getSetOrder()]).toEqual(['brand', 'core']),
    );
  });

  /**
   * Deleting a Set the user is not looking at must not move them: only the
   * ACTIVE Set's removal re-points the selection.
   */
  it('keeps the selected Set when a different Set is deleted', async () => {
    // Three Sets, with the LAST one selected: deleting the first must not
    // re-point the selection at the new first Set.
    const { user, doc } = await renderTokensPanel({
      setup: (workspace) => {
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
      },
    });

    await user.click(screen.getByRole('button', { name: /^semantic$/ }));
    expect(await screen.findByRole('button', { name: /^accent/ })).toBeTruthy();

    await user.pointer({
      keys: '[MouseRight]',
      target: screen.getByRole('button', { name: /^primitives$/ }),
    });
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));

    await waitFor(() => expect(doc.tokenStore.getSet('core')).toBeUndefined());
    // Still on `semantic`, so its Token is still the one listed.
    expect(screen.getByRole('button', { name: /^accent/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^gap/ })).toBeNull();
  });

  it('names a new Token Set in the list, with no dialog in the way', async () => {
    const { user, doc } = await renderTokensPanel({ setup: seedTwoSets });

    await user.click(screen.getByRole('button', { name: 'Add token set' }));

    // The row IS the form: it appears where the Set will live, already focused,
    // and says what to type.
    const nameField = await screen.findByLabelText('New Token Set name');
    expect(document.activeElement).toBe(nameField);
    expect(nameField.getAttribute('placeholder')).toBe(
      'Enter name (use "/" to group)',
    );
    expect(screen.queryByRole('dialog')).toBeNull();

    await user.keyboard('semantic{Enter}');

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
    const { user, doc } = await renderTokensPanel({ setup: seedTwoSets });
    const before = doc.tokenStore.getSets().size;

    await user.click(screen.getByRole('button', { name: 'Add token set' }));
    await user.keyboard('semantic{Escape}');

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
 * iterate in. The panel must read that from the canonical resolution, never
 * from per-row state.
 */
describe('Tokens panel — effective Set status union', () => {
  afterEach(() => cleanup());

  /** Seed one Set plus two Token Theme Groups that grant it `a` and `b`. */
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
    };
  }

  async function activateBoth(user: ReturnType<typeof userEvent.setup>) {
    await toggleTokenTheme(user, 'Light');
    await toggleTokenTheme(user, 'Compact');
    await closeTokenThemes(user);
  }

  it('shows enabled when any active Theme enables the Set', async () => {
    const { user } = await renderTokensPanel({ setup: seedUnion('disabled', 'enabled') });

    await activateBoth(user);

    expect(
      await screen.findByRole('button', { name: 'Set status: Enabled' }),
    ).toBeTruthy();
  });

  it('prefers Reference only over disabled', async () => {
    const { user } = await renderTokensPanel({ setup: seedUnion('reference-only', 'disabled') });

    await activateBoth(user);

    expect(
      await screen.findByRole('button', { name: 'Set status: Reference only' }),
    ).toBeTruthy();
  });

  it('is independent of which Group granted the stronger status', async () => {
    const { user } = await renderTokensPanel({ setup: seedUnion('enabled', 'reference-only') });

    await activateBoth(user);

    expect(
      await screen.findByRole('button', { name: 'Set status: Enabled' }),
    ).toBeTruthy();
  });

  it('shows disabled only when no active Theme grants the Set anything', async () => {
    const { user } = await renderTokensPanel({ setup: seedUnion('disabled', 'disabled') });

    await activateBoth(user);

    expect(
      await screen.findByRole('button', { name: 'Set status: Disabled' }),
    ).toBeTruthy();
  });
});

describe('Tokens panel — Token type catalog', () => {
  afterEach(() => cleanup());

  it('renders every concrete registry type, in registry order, including empty groups', async () => {
    await renderTokensPanel({ setup: seedTwoSets });

    const headings = screen
      .getAllByRole('button', { expanded: true })
      .map((node) => node.textContent?.trim() ?? '');
    // Exact match: "Stroke" and "Stroke width" are two distinct registry
    // types, so a prefix match would collapse them.
    const seen = REGISTRY_LABELS.map((label) => headings.indexOf(label));

    expect(seen.every((index) => index >= 0)).toBe(true);
    expect([...seen].sort((a, b) => a - b)).toEqual(seen);
    expect(REGISTRY_LABELS).toHaveLength(17);
  });

  it('gives every type group — empty ones included — a create action', async () => {
    await renderTokensPanel({ setup: seedTwoSets });

    for (const label of REGISTRY_LABELS) {
      expect(
        screen.getByRole('button', { name: `Add ${label} token` }),
      ).toBeTruthy();
    }
  });

  /**
   * §10.1: "Empty groups remain visible so a new user can discover the
   * available Token types." A day-zero document has ZERO Token Sets (§5.4), so
   * that new user is looking at exactly this state.
   */
  it('shows the whole catalog on a day-zero document with no Token Sets', async () => {
    await renderTokensPanel();

    for (const label of REGISTRY_LABELS) {
      expect(
        screen.getByRole('button', { name: `Add ${label} token` }),
      ).toBeTruthy();
    }
  });

  /**
   * The other state with nothing to list: a Set that exists but holds no
   * Tokens. The group actions are the panel's ONLY create route, so this and
   * the day-zero case above are where a missing one would strand the user.
   */
  it('shows the whole catalog on a Set that holds no Tokens', async () => {
    await renderTokensPanel({
      setup: (doc) => {
        doc.tokenStore.addSet({ id: 'empty', name: 'empty', tokens: {} });
      },
    });

    for (const label of REGISTRY_LABELS) {
      expect(
        screen.getByRole('button', { name: `Add ${label} token` }),
      ).toBeTruthy();
    }
  });

  it('creates the first Token from a type group, lazily creating Global', async () => {
    const { user, doc } = await renderTokensPanel();

    await user.click(screen.getByRole('button', { name: 'Add Spacing token' }));
    await screen.findByRole('dialog');
    const nameInput = screen.getByLabelText('Name');
    await user.click(nameInput);
    await user.keyboard('space.gap');
    // The Value field opens empty, so the Token has to be given one before it
    // can be saved.
    await user.click(screen.getByLabelText('Value'));
    await user.keyboard('8');
    await user.click(screen.getByRole('button', { name: 'Save' }));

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
    const { user, doc } = await renderTokensPanel({ setup: seedTwoSets });

    await user.click(screen.getByRole('button', { name: 'Add Border radius token' }));
    await screen.findByRole('dialog');
    const nameInput = screen.getByLabelText('Name');
    await user.click(nameInput);
    await user.keyboard('radius.md');
    await user.click(screen.getByLabelText('Value'));
    await user.keyboard('4');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      const found = doc.tokenStore.getTokenAtPath('core', 'radius.md');
      expect(found.kind).toBe('Found');
      if (found.kind !== 'Found') return;
      expect(doc.tokenStore.getToken(found.tokenId)?.type).toBe(
        'borderRadius',
      );
    });
  });
});

describe('Tokens panel — removed vocabulary', () => {
  afterEach(() => cleanup());

  it('shows no general/amateur bucket groups', async () => {
    await renderTokensPanel({ setup: seedTwoSets });

    // "Combination" and "Option" are the removed create-funnel buckets; the
    // registry has no such concrete Token type.
    expect(screen.queryByRole('button', { name: /^Combination/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Option/ })).toBeNull();
  });

  it('shows no scope affordances in the create form', async () => {
    const { user } = await renderTokensPanel({ setup: seedTwoSets });

    await user.click(screen.getByRole('button', { name: 'Add Color token' }));
    const dialog = await screen.findByRole('dialog');

    expect(within(dialog).queryByText('Scoping')).toBeNull();
    expect(
      within(dialog).queryByText('Show in all supported properties'),
    ).toBeNull();
    // Nor is there a type chooser: the group whose `+` was used decided the
    // type, and the form cannot second-guess it.
    expect(
      within(dialog).queryByRole('combobox', { name: 'Type' }),
    ).toBeNull();
  });
});
