/**
 * The basic Tokens left panel: Team → Themes → Token Sets → Tokens grouped by
 * concrete registry type.
 *
 * Trophy-style — a real `WorkspaceDoc` plus a ready workspace catalog, driven
 * the way a designer drives it, asserting the resulting document state rather
 * than callback spies.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import type userEvent from '@testing-library/user-event';
import { TOKEN_DOMAIN } from '@repo/engine/tokens';
import type { WorkspaceDoc } from '@repo/workspace';
import { renderTokensPanel } from './_tokensPanelHarness';
import { fakeTeamId } from '../workspace-catalog/_fakeCatalog';
import { setTestVariable } from '../../_variableTestUtils';

const REGISTRY_LABELS = TOKEN_DOMAIN.types.map((summary) => summary.label);

function seedTwoSets(doc: WorkspaceDoc) {
  doc.variableStore.addSet({ id: 'core', name: 'core/primitives', variables: {} });
  doc.variableStore.addSet({ id: 'brand', name: 'brand', variables: {} });
  setTestVariable(doc.variableStore, 'core', 'color.brand', {
    name: 'color.brand',
    type: 'color',
    value: { type: 'color', source: '#ff0000ff' },
  });
  setTestVariable(doc.variableStore, 'brand', 'space.gap', {
    name: 'space.gap',
    type: 'spacing',
    value: { type: 'spacing', source: '8' },
  });
  // A composite and an enumerated type: under the removed create funnel these
  // two land in the "Combination" and "Option" buckets, so a panel that still
  // groups by that vocabulary renders those headings.
  setTestVariable(doc.variableStore, 'core', 'type.body', {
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
  setTestVariable(doc.variableStore, 'core', 'text.case', {
    name: 'text.case',
    type: 'textCase',
    value: { type: 'textCase', source: 'upper' },
  });
}

function seedThemes(doc: WorkspaceDoc) {
  seedTwoSets(doc);
  doc.variableStore.addVariableCollection({
    id: 'group-appearance',
    name: 'Appearance',
    modeIds: ['theme-light', 'theme-dark'],
  });
  doc.variableStore.addVariableMode({
    id: 'theme-light',
    name: 'Light',
    group: 'Appearance',
    selectedSets: [{ setId: 'core', status: 'enabled' }],
  });
  doc.variableStore.addVariableMode({
    id: 'theme-dark',
    name: 'Dark',
    group: 'Appearance',
    selectedSets: [{ setId: 'brand', status: 'enabled' }],
  });
  doc.variableStore.addVariableCollection({
    id: 'group-density',
    name: 'Density',
    modeIds: ['theme-compact'],
  });
  doc.variableStore.addVariableMode({
    id: 'theme-compact',
    name: 'Compact',
    group: 'Density',
    selectedSets: [{ setId: 'brand', status: 'enabled' }],
  });
}

/** Pick `option` from the `Select` whose accessible name is `name`. */
async function chooseFromSelect(
  user: ReturnType<typeof userEvent.setup>,
  name: string,
  option: string,
) {
  await user.click(screen.getByRole('combobox', { name }));
  await user.click(await screen.findByRole('option', { name: option }));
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
  const earlier = screen.getByRole('button', { name: first });
  const later = screen.getByRole('button', { name: second });
  return Boolean(
    earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING,
  );
}

describe('Tokens panel — Team', () => {
  afterEach(() => cleanup());

  it('selects the Team with the shared Select primitive, fed by the catalog', async () => {
    await renderTokensPanel({ setup: seedTwoSets });

    const teamSelect = await screen.findByRole('combobox', { name: 'Team' });
    await waitFor(() => expect(teamSelect.textContent).toContain('Default'));
  });

  it('lists every Team the catalog holds', async () => {
    const { user } = await renderTokensPanel({
      setup: seedTwoSets,
      extraTeams: [{ id: 'team-design', name: 'Design' }],
    });

    const teamSelect = await screen.findByRole('combobox', { name: 'Team' });
    await waitFor(() => expect(teamSelect.textContent).toContain('Default'));
    await user.click(teamSelect);

    expect(
      (await screen.findAllByRole('option')).map((node) => node.textContent?.trim()),
    ).toEqual(['Default', 'Design']);
  });

  it('switches the current Team through the catalog contract', async () => {
    const { user, catalog } = await renderTokensPanel({
      setup: seedTwoSets,
      extraTeams: [{ id: 'team-design', name: 'Design' }],
    });

    const teamSelect = await screen.findByRole('combobox', { name: 'Team' });
    await waitFor(() => expect(teamSelect.textContent).toContain('Default'));
    await user.click(teamSelect);
    await user.click(await screen.findByRole('option', { name: 'Design' }));

    // The port is what moved, and the control follows the new current Team.
    await waitFor(() =>
      expect(catalog.setCurrentTeam).toHaveBeenCalledWith('team-design'),
    );
    await waitFor(() =>
      expect(
        screen.getByRole('combobox', { name: 'Team' }).textContent,
      ).toContain('Design'),
    );
  });

  it('uses the real switching contract even with a single Team', async () => {
    const { user, catalog } = await renderTokensPanel({ setup: seedTwoSets });

    const teamSelect = await screen.findByRole('combobox', { name: 'Team' });
    await waitFor(() => expect(teamSelect.textContent).toContain('Default'));
    await user.click(teamSelect);
    await user.click(await screen.findByRole('option', { name: 'Default' }));

    await waitFor(() =>
      expect(catalog.setCurrentTeam).toHaveBeenCalledWith(fakeTeamId),
    );
  });

  it('leaves the document — and therefore its Tokens — alone when the Team changes', async () => {
    const { user, doc } = await renderTokensPanel({
      setup: seedTwoSets,
      extraTeams: [{ id: 'team-design', name: 'Design' }],
    });

    const before = doc.getRevision();
    await user.click(await screen.findByRole('combobox', { name: 'Team' }));
    await user.click(await screen.findByRole('option', { name: 'Design' }));
    await waitFor(() =>
      expect(
        screen.getByRole('combobox', { name: 'Team' }).textContent,
      ).toContain('Design'),
    );

    // The document did not move, so neither did its Token Sets or Tokens.
    expect(doc.getRevision()).toBe(before);
    expect([...doc.variableStore.getSetOrder()]).toEqual(['core', 'brand']);
    expect(doc.variableStore.getVariableAtPath('core', 'color.brand').kind).toBe(
      'Found',
    );
  });

  it('degrades without a catalog instead of taking the panel down', async () => {
    await renderTokensPanel({ setup: seedTwoSets, withCatalog: false });

    expect(screen.getByRole('combobox', { name: 'Team' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add token set' })).toBeTruthy();
  });
});

describe('Tokens panel — Themes', () => {
  afterEach(() => cleanup());

  it('presents Themes per Theme Group with the active selection', async () => {
    const { user, doc } = await renderTokensPanel({ setup: seedThemes });

    await chooseFromSelect(user, 'Appearance theme', 'Dark');

    await waitFor(() =>
      expect(doc.themeStore.getActiveThemes().get('group-appearance')).toBe(
        'theme-dark',
      ),
    );
  });

  it('unions selections across Theme Groups and leaves each group its own', async () => {
    const { user, doc } = await renderTokensPanel({ setup: seedThemes });

    await chooseFromSelect(user, 'Appearance theme', 'Light');
    await chooseFromSelect(user, 'Density theme', 'Compact');

    await waitFor(() => {
      const active = doc.themeStore.getActiveThemes();
      expect(active.get('group-appearance')).toBe('theme-light');
      expect(active.get('group-density')).toBe('theme-compact');
    });
  });

  it('leaves a Group without an active Theme when its selection is removed', async () => {
    const { user, doc } = await renderTokensPanel({ setup: seedThemes });

    await chooseFromSelect(user, 'Appearance theme', 'Light');
    await waitFor(() =>
      expect(doc.themeStore.getActiveThemes().has('group-appearance')).toBe(true),
    );

    await chooseFromSelect(user, 'Appearance theme', 'None');

    await waitFor(() =>
      expect(doc.themeStore.getActiveThemes().has('group-appearance')).toBe(false),
    );
  });

  it('creates a Theme in a new Theme Group from the section action', async () => {
    const { user, doc } = await renderTokensPanel({ setup: seedTwoSets });

    await user.click(screen.getByRole('button', { name: 'Manage themes' }));
    await user.click(await screen.findByRole('button', { name: /New Theme/i }));
    await user.click(await screen.findByLabelText('Theme Group'));
    await user.keyboard('Appearance');
    await user.click(screen.getByLabelText('Theme name'));
    await user.keyboard('Light');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      const themes = [...doc.themeStore.getThemes().values()];
      expect(themes.map((theme) => theme.name)).toContain('Light');
      const groups = [...doc.themeStore.getGroups().values()];
      expect(groups.map((group) => group.name)).toContain('Appearance');
    });
  });

  it('offers Theme Group CRUD from the group row', async () => {
    const { user, doc } = await renderTokensPanel({ setup: seedThemes });

    const groupRow = screen.getByRole('button', { name: 'Theme group: Density' });
    await user.pointer({ keys: '[MouseRight]', target: groupRow });
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));

    await waitFor(() =>
      expect(doc.themeStore.getGroup('group-density')).toBeUndefined(),
    );
  });
});

describe('Tokens panel — Token Sets', () => {
  afterEach(() => cleanup());

  it('lists Sets in canonical cascade order, preserving the slash tree', async () => {
    await renderTokensPanel({ setup: seedTwoSets });

    // `core/primitives` renders as a `core` folder with a `primitives` leaf,
    // and cascade order puts it above `brand`.
    expect(screen.getByRole('button', { name: 'core' })).toBeTruthy();
    expect(precedes(/^primitives$/, /^brand$/)).toBe(true);
  });

  it('selects a Set from its row without changing its status', async () => {
    const { user, doc } = await renderTokensPanel({ setup: seedTwoSets });

    await user.click(screen.getByRole('button', { name: /^brand$/ }));

    expect(await screen.findByRole('button', { name: /^gap/ })).toBeTruthy();
    expect(doc.variableStore.getTokenSetStatus('brand')).toBe('enabled');
  });

  it('toggles enabled/disabled from the status control and offers Reference only', async () => {
    const { user, doc } = await renderTokensPanel({ setup: seedTwoSets });

    const statusControls = screen.getAllByRole('button', {
      name: /^Set status:/,
    });
    await user.click(statusControls[0]!);
    await waitFor(() =>
      expect(doc.variableStore.getTokenSetStatus('core')).toBe('disabled'),
    );

    await user.pointer({
      keys: '[MouseRight]',
      target: screen.getAllByRole('button', { name: /^Set status:/ })[0]!,
    });
    await user.click(
      await screen.findByRole('menuitem', { name: 'Reference only' }),
    );
    await waitFor(() =>
      expect(doc.variableStore.getTokenSetStatus('core')).toBe('reference-only'),
    );
  });

  it('clears active Themes when a status is changed by hand', async () => {
    const { user, doc } = await renderTokensPanel({ setup: seedThemes });

    await chooseFromSelect(user, 'Appearance theme', 'Light');
    await waitFor(() =>
      expect(doc.themeStore.getActiveThemes().size).toBeGreaterThan(0),
    );

    await user.click(screen.getAllByRole('button', { name: /^Set status:/ })[0]!);

    await waitFor(() => expect(doc.themeStore.getActiveThemes().size).toBe(0));
  });

  it('reorders Sets, changing cascade priority immediately', async () => {
    const { user, doc } = await renderTokensPanel({ setup: seedTwoSets });

    const brandRow = screen.getByRole('button', { name: /^brand$/ });
    await user.pointer({ keys: '[MouseRight]', target: brandRow });
    await user.click(await screen.findByRole('menuitem', { name: 'Move up' }));

    await waitFor(() =>
      expect([...doc.variableStore.getSetOrder()]).toEqual(['brand', 'core']),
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
        workspace.variableStore.addSet({
          id: 'semantic',
          name: 'semantic',
          variables: {},
        });
        setTestVariable(workspace.variableStore, 'semantic', 'ui.accent', {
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

    await waitFor(() => expect(doc.variableStore.getSet('core')).toBeUndefined());
    // Still on `semantic`, so its Token is still the one listed.
    expect(screen.getByRole('button', { name: /^accent/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^gap/ })).toBeNull();
  });

  it('creates a Token Set from the section action', async () => {
    const { user, doc } = await renderTokensPanel({ setup: seedTwoSets });

    await user.click(screen.getByRole('button', { name: 'Add token set' }));
    const nameField = await screen.findByLabelText(/name/i);
    await user.click(nameField);
    await user.keyboard('semantic');
    await user.click(screen.getByRole('button', { name: /^Create/ }));

    await waitFor(() =>
      expect(
        [...doc.variableStore.getSets().values()].map((set) => set.name),
      ).toContain('semantic'),
    );
  });
});

/**
 * §10.2/§10.3: with Themes from several Groups active, a Set's displayed status
 * is the UNION of what those Themes grant — `enabled` beats `reference-only`
 * beats `disabled`, whatever order the Groups happen to iterate in. The panel
 * must read that from the canonical resolution, never from per-row state.
 */
describe('Tokens panel — effective Set status union', () => {
  afterEach(() => cleanup());

  /** Seed one Set plus two Theme Groups that grant it `a` and `b`. */
  function seedUnion(a: 'enabled' | 'source' | 'disabled', b: 'enabled' | 'source' | 'disabled') {
    return (doc: WorkspaceDoc) => {
      doc.variableStore.addSet({ id: 'core', name: 'core', variables: {} });
      doc.variableStore.addVariableCollection({
        id: 'group-a',
        name: 'Appearance',
        modeIds: ['theme-a'],
      });
      doc.variableStore.addVariableMode({
        id: 'theme-a',
        name: 'Light',
        group: 'Appearance',
        selectedSets: [{ setId: 'core', status: a }],
      });
      doc.variableStore.addVariableCollection({
        id: 'group-b',
        name: 'Density',
        modeIds: ['theme-b'],
      });
      doc.variableStore.addVariableMode({
        id: 'theme-b',
        name: 'Compact',
        group: 'Density',
        selectedSets: [{ setId: 'core', status: b }],
      });
    };
  }

  async function activateBoth(user: ReturnType<typeof userEvent.setup>) {
    await chooseFromSelect(user, 'Appearance theme', 'Light');
    await chooseFromSelect(user, 'Density theme', 'Compact');
  }

  it('shows enabled when any active Theme enables the Set', async () => {
    const { user } = await renderTokensPanel({ setup: seedUnion('disabled', 'enabled') });

    await activateBoth(user);

    expect(
      await screen.findByRole('button', { name: 'Set status: Enabled' }),
    ).toBeTruthy();
  });

  it('prefers Reference only over disabled', async () => {
    const { user } = await renderTokensPanel({ setup: seedUnion('source', 'disabled') });

    await activateBoth(user);

    expect(
      await screen.findByRole('button', { name: 'Set status: Reference only' }),
    ).toBeTruthy();
  });

  it('is independent of which Group granted the stronger status', async () => {
    const { user } = await renderTokensPanel({ setup: seedUnion('enabled', 'source') });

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
    // Exact match: "Border" and "Border radius" are two distinct registry
    // types, so a prefix match would collapse them.
    const seen = REGISTRY_LABELS.map((label) => headings.indexOf(label));

    expect(seen.every((index) => index >= 0)).toBe(true);
    expect([...seen].sort((a, b) => a - b)).toEqual(seen);
    expect(REGISTRY_LABELS).toHaveLength(24);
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

  it('creates the first Token from a type group, lazily creating Global', async () => {
    const { user, doc } = await renderTokensPanel();

    await user.click(screen.getByRole('button', { name: 'Add Spacing token' }));
    await screen.findByRole('dialog');
    const nameInput = screen.getByLabelText('Name');
    await user.click(nameInput);
    await user.keyboard('space.gap');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      const sets = [...doc.variableStore.getSets().values()];
      expect(sets.map((set) => set.name)).toEqual(['Global']);
      const found = doc.variableStore.getVariableAtPath(sets[0]!.id, 'space.gap');
      expect(found.kind).toBe('Found');
      if (found.kind !== 'Found') return;
      expect(doc.variableStore.getVariable(found.variableId)?.type).toBe('spacing');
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
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      const found = doc.variableStore.getVariableAtPath('core', 'radius.md');
      expect(found.kind).toBe('Found');
      if (found.kind !== 'Found') return;
      expect(doc.variableStore.getVariable(found.variableId)?.type).toBe(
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
    // The type chooser is the registry catalog, not a general funnel.
    expect(within(dialog).getByRole('combobox', { name: 'Type' })).toBeTruthy();
  });
});
