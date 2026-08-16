/**
 * `VariablesSpace` — the docked workbench that IS the advanced Token manager,
 * and the product's one advanced Tokens surface.
 *
 * Its contract is not "a second panel": it is the SAME registry catalog, the
 * SAME Store commands and the SAME value editors as the basic panel, wearing
 * the advanced chrome (JSON view, import/export, bulk remap, search, unused
 * filter). These cases pin the shared half; `VariablesSpace.dom.test.tsx` pins
 * the chrome only this surface has.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { TOKEN_DOMAIN, type TokenCompositeField } from '@repo/engine/tokens';
import { createNode, setPlainTextOnYFragment } from '@repo/engine/nodes';
import { yXmlFragmentToProsemirrorJSON } from 'y-prosemirror';
import type { SceneGraph } from '@repo/engine/scene';
import { createTestNode } from '@repo/engine/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { VariablesSpace } from '@/features/variables/space';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { renderWithDoc } from '../../_test-utils';
import { setTestVariable } from '../../_variableTestUtils';

afterEach(cleanup);

const REGISTRY_LABELS = TOKEN_DOMAIN.types.map((summary) => summary.label);

/** The composite fields the registry declares for one composite Token type. */
function registryFields(type: 'typography' | 'boxShadow' | 'border') {
  const summary = TOKEN_DOMAIN.types.find((entry) => entry.type === type);
  if (summary?.value.kind !== 'composite') {
    throw new Error(`${type} must be a composite registry type`);
  }
  return summary.value.fields;
}

/** The Value group of an open create/edit dialog. */
async function valueGroup() {
  const dialog = await screen.findByRole('dialog');
  return within(dialog).getByRole('group', { name: 'Value' });
}

/**
 * A composite field's control, found by its REGISTRY KEY rather than by the
 * copy the editor happens to render — the contract is "every declared field is
 * authorable", not "the label reads exactly this". Spacing and capitalization
 * are normalized away so a humanized label still matches its key.
 */
function fieldControl(scope: HTMLElement, field: TokenCompositeField) {
  return within(scope).getByLabelText(
    (text) => text.replace(/\s+/g, '').toLowerCase() === field.key.toLowerCase(),
  );
}

/**
 * Address the OPEN dialog's composite fields by registry key.
 *
 * Resolves the Value group once, so a test that touches several fields does not
 * re-query it per field — and fails loudly if the registry no longer declares
 * the key a test names, rather than quietly finding nothing.
 */
async function compositeFields(type: 'typography' | 'boxShadow' | 'border') {
  const fields = registryFields(type);
  const group = await valueGroup();
  return (key: string) => {
    const field = fields.find((candidate) => candidate.key === key);
    if (!field) throw new Error(`registry lost the ${key} ${type} field`);
    return fieldControl(group, field);
  };
}

function seedOneSet(doc: WorkspaceDoc) {
  doc.variableStore.addSet({ id: 'core', name: 'core', variables: {} });
  setTestVariable(doc.variableStore, 'core', 'color.brand', {
    name: 'color.brand',
    type: 'color',
    value: { type: 'color', source: '#ff0000ff' },
  });
  // A composite and an enumerated type. Under the removed general/amateur
  // funnel these two land in the "Combination" and "Option" buckets, so a
  // surface still grouping by that vocabulary renders those headings.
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

/** Two Sets and one Theme Group whose two Themes grant them oppositely. */
function seedThemedSets(doc: WorkspaceDoc) {
  seedOneSet(doc);
  doc.variableStore.addSet({ id: 'brand', name: 'brand', variables: {} });
  doc.themeStore.createGroup({ id: 'scheme', name: 'Scheme' });
  doc.themeStore.createTheme({
    id: 'light',
    name: 'Light',
    groupId: 'scheme',
    sets: [{ setId: 'core', status: 'enabled' }],
  });
  doc.themeStore.createTheme({
    id: 'dark',
    name: 'Dark',
    groupId: 'scheme',
    sets: [{ setId: 'brand', status: 'enabled' }],
  });
}

function renderManager(setup: (doc: WorkspaceDoc) => void = seedOneSet) {
  // The composite cases fill a dozen registry fields between them, and every
  // keystroke re-renders the draft — so the per-key wait, not the assertions,
  // is what makes this file the slowest in the suite.
  return renderWithDoc(<VariablesSpace />, {
    setup,
    userEventOptions: { delay: null },
  });
}

describe('advanced Token manager — the shared registry catalog', () => {
  /**
   * The advanced manager consumes the same REGISTRY as the basic panel. Both surfaces derive their groups from `TOKEN_DOMAIN.types`, so
   * neither can hand-maintain a second list or a second order without this
   * failing — and an exact equality also proves no general/amateur bucket
   * ("Combination", "Option", …) survives on this surface.
   */
  it('offers a create action for every concrete registry type, in registry order', async () => {
    await renderManager();

    const labels = screen
      .getAllByRole('button', { name: /^Add .+ token$/ })
      .map((node) => node.getAttribute('aria-label') ?? '')
      .map((name) => name.replace(/^Add /, '').replace(/ token$/, ''));

    expect(labels).toEqual(REGISTRY_LABELS);
    expect(REGISTRY_LABELS).toHaveLength(24);
  });

  it('offers no scope selection in the create form', async () => {
    const { user } = await renderManager();

    await user.click(screen.getByRole('button', { name: 'Add Color token' }));
    const dialog = await screen.findByRole('dialog');

    expect(within(dialog).queryByText(/scop/i)).toBeNull();
    // The type chooser is one flat registry Select — no general→specialize step.
    expect(within(dialog).getByLabelText('Type')).toBeTruthy();
  });

  /**
   * The route a designer takes to Tokens speaks one vocabulary end to end: the
   * editor shell's nav entry, the workspace region it opens, the basic panel
   * and this manager all say Token.
   *
   * Not yet every string in the product — the binding controls on the
   * properties panel and the picker's own search box still say "variable", and
   * they belong to the Properties surface rather than to either Tokens
   * surface. This case asserts what it can see: within the rendered manager.
   */
  it('speaks the Token vocabulary, like the basic panel', async () => {
    await renderManager();

    expect(screen.getByText('Tokens')).toBeTruthy();
    expect(screen.queryByText('Variables')).toBeNull();
    expect(
      screen.getByRole('searchbox', { name: 'Search Tokens' }),
    ).toBeTruthy();
  });
});

describe('advanced Token manager — Token Set commands', () => {
  /**
   * Both surfaces operate on the same Store commands. Set
   * duplicate had no command, so this surface cloned the record inline and
   * kept every Token's LIVE identity — which the Store rejects, so duplicating
   * any non-empty Set produced a toast and nothing else.
   */
  it('duplicates a non-empty Token Set through the canonical command', async () => {
    const { user, doc } = await renderManager();

    await user.pointer({
      keys: '[MouseRight]',
      target: screen.getByRole('button', { name: 'core' }),
    });
    await user.click(await screen.findByRole('menuitem', { name: 'Duplicate' }));

    await waitFor(() =>
      expect(
        [...doc.variableStore.getSets().values()].map((set) => set.name),
      ).toEqual(['core', 'core copy']),
    );

    const copy = [...doc.variableStore.getSets().values()].find(
      (set) => set.name === 'core copy',
    );
    // Every Token came along, under a fresh identity in the new Set.
    expect(
      [...(copy?.variables.values() ?? [])].map((token) => token.path).sort(),
    ).toEqual(['color.brand', 'text.case', 'type.body']);
    for (const token of copy?.variables.values() ?? []) {
      expect(token.setId).toBe(copy?.id);
    }
    // And the copy becomes the Set the workbench is showing.
    expect(screen.getByRole('button', { name: 'core copy' })).toBeTruthy();
  });
});

describe('advanced Token manager — Set status, Themes and apply', () => {
  /**
   * The same status semantics and actions are available on both surfaces, and
   * manually changing any Set status clears the active Themes. The status control here reads and writes canonical Theme
   * resolution — no local status state, no second precedence rule.
   */
  it('clears the active Theme when a Set status is changed by hand', async () => {
    const { user, doc } = await renderManager(seedThemedSets);

    doc.themeStore.selectTheme('scheme', 'light');
    await waitFor(() =>
      expect(doc.themeStore.getActiveThemes().size).toBe(1),
    );

    await user.click(
      screen.getAllByRole('button', { name: /^Set status:/ })[0]!,
    );

    await waitFor(() => expect(doc.themeStore.getActiveThemes().size).toBe(0));
  });

  /**
   * A status change also PROPAGATES affected bindings — which is the half
   * only the canonical Workspace command performs. Two Sets define the same
   * path; disabling the later one has to hand the path back to the earlier one
   * AND re-materialize every layer bound to it, in the same action.
   */
  it('re-resolves bound layers when a Set status is changed by hand', async () => {
    const { user, doc } = await renderManager((workspace) => {
      workspace.variableStore.addSet({
        id: 'core',
        name: 'core',
        variables: {},
      });
      workspace.variableStore.addSet({
        id: 'brand',
        name: 'brand',
        variables: {},
      });
      setTestVariable(workspace.variableStore, 'core', 'size.card', {
        name: 'size.card',
        type: 'sizing',
        value: { type: 'sizing', source: '102' },
      });
      setTestVariable(workspace.variableStore, 'brand', 'size.card', {
        name: 'size.card',
        type: 'sizing',
        value: { type: 'sizing', source: '200' },
      });
    });

    const page = doc.getPages()[0]!;
    attachSceneGraph(page.sceneGraph);
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    });
    page.sceneGraph.addNode(rect);
    act(() => {
      useSelectionStore.getState().select({ kind: 'node', nodeId: rect.id });
    });

    // `brand` is later in the cascade, so its Token is the one that binds.
    await user.click(
      screen.getByRole('button', { name: 'brand' }),
    );
    await user.click(await screen.findByRole('button', { name: /^card/ }));
    await waitFor(() =>
      expect(page.sceneGraph.getNode(rect.id)?.components.transform.width).toBe(
        200,
      ),
    );

    // Disabling `brand` hands `size.card` back to `core` — and the bound layer
    // has to follow in the same action.
    const brandStatus = screen
      .getAllByRole('button', { name: /^Set status:/ })
      .at(-1)!;
    await user.click(brandStatus);

    await waitFor(() =>
      expect(page.sceneGraph.getNode(rect.id)?.components.transform.width).toBe(
        102,
      ),
    );
  });

  /**
   * Selecting a Theme replaces only the active Theme in its group and
   * updates the effective Set statuses. The manager's own header drives it.
   */
  it('selects a Theme from its header, through the canonical command', async () => {
    const { user, doc } = await renderManager(seedThemedSets);

    await user.click(screen.getByRole('button', { name: /No theme/ }));
    await user.click(await screen.findByRole('button', { name: /^✓?\s*Dark$/ }));

    await waitFor(() =>
      expect(doc.themeStore.getActiveThemes()).toEqual(
        new Map([['scheme', 'dark']]),
      ),
    );
    // The Theme's own Set selection is what the document now reads.
    expect(doc.variableStore.getTokenSetStatus('core')).toBe('disabled');
    expect(doc.variableStore.getTokenSetStatus('brand')).toBe('enabled');
  });

  /**
   * Applying a Token from a row writes a canonical Property source
   * and the materialized value — the same command the basic panel drives.
   */
  it('applies a Token to the canvas selection from a Token row', async () => {
    const { user, doc } = await renderManager((workspace) => {
      workspace.variableStore.addSet({
        id: 'core',
        name: 'core',
        variables: {},
      });
      setTestVariable(workspace.variableStore, 'core', 'size.card', {
        name: 'size.card',
        type: 'sizing',
        value: { type: 'sizing', source: '102' },
      });
    });

    const page = doc.getPages()[0]!;
    attachSceneGraph(page.sceneGraph);
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    });
    page.sceneGraph.addNode(rect);
    act(() => {
      useSelectionStore.getState().select({ kind: 'node', nodeId: rect.id });
    });

    await user.click(await screen.findByRole('button', { name: /^card/ }));

    await waitFor(() => {
      const stored = page.sceneGraph.getNode(rect.id);
      expect(stored?.components.valueSources?.sources).toMatchObject({
        'transform:width': { source: '{size.card}' },
      });
      expect(stored?.components.transform.width).toBe(102);
    });
  });
});

describe('advanced Token manager — composite value editors', () => {
  /**
   * A composite Token keeps every part it declares: Typography preserves its
   * line-height and letter-spacing units and includes every supported optional
   * part, PARAGRAPH INDENT among them.
   *
   * The registry declares nine typography fields; the editor is composed from
   * that schema, so all nine are authorable. A hand-maintained field list drops
   * the four optional ones silently.
   */
  it('offers every typography field the registry declares', async () => {
    const { user } = await renderManager();

    await user.click(
      screen.getByRole('button', { name: 'Add Typography token' }),
    );
    const field = await compositeFields('typography');

    const fields = registryFields('typography');
    expect(fields.map((entry) => entry.key)).toContain('paragraphIndent');
    for (const entry of fields) {
      expect(field(entry.key)).toBeTruthy();
    }
  });

  /**
   * Box Shadow applies shadow type, colour, x, y, blur, spread, its OPTIONAL
   * BLEND MODE, and all entries of a multi-shadow value.
   */
  it('offers every box shadow field the registry declares', async () => {
    const { user } = await renderManager();

    await user.click(
      screen.getByRole('button', { name: 'Add Box shadow token' }),
    );
    const field = await compositeFields('boxShadow');

    const fields = registryFields('boxShadow');
    expect(fields.map((entry) => entry.key)).toContain('blendMode');
    for (const entry of fields) {
      expect(field(entry.key)).toBeTruthy();
    }
  });

  /**
   * Missing optional parts must create no phantom bindings. An untouched
   * optional field — including an enumerated one whose control necessarily
   * shows some option — must not be persisted.
   */
  it('does not persist optional typography parts the author never filled in', async () => {
    const { user, doc } = await renderManager();

    await user.click(
      screen.getByRole('button', { name: 'Add Typography token' }),
    );
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByLabelText('Name'));
    await user.keyboard('type.plain');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(readParts(doc, 'type.plain')).toBeTruthy());
    const parts = readParts(doc, 'type.plain') ?? {};
    for (const key of [
      'paragraphSpacing',
      'paragraphIndent',
      'textCase',
      'textDecoration',
    ]) {
      expect(Object.hasOwn(parts, key)).toBe(false);
    }
  });

  /**
   * A composite colour part carries ALPHA — the registry's own Box Shadow
   * default is `#00000040`. The field has to round-trip it: showing and writing
   * back six-digit hex silently flattens every shadow to fully opaque the first
   * time anyone touches its colour.
   */
  it('round-trips a composite colour part’s alpha', async () => {
    const { user, doc } = await renderManager();

    await user.click(
      screen.getByRole('button', { name: 'Add Box shadow token' }),
    );
    const dialog = await screen.findByRole('dialog');
    const field = await compositeFields('boxShadow');

    // The registry default is already translucent, so the control must SHOW the
    // alpha rather than present an opaque value the user cannot get back.
    expect((field('color') as HTMLInputElement).value).toBe('#00000040');

    await user.click(within(dialog).getByLabelText('Name'));
    await user.keyboard('shadow.card');
    await user.clear(field('color'));
    await user.type(field('color'), '#ff000080');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(readParts(doc, 'shadow.card')).toBeTruthy());
    expect(readParts(doc, 'shadow.card')).toMatchObject({
      color: '#ff000080',
    });
  });

  /**
   * Box Shadow applies all entries of a MULTI-SHADOW value. The registry
   * declares its cardinality as `one-or-many`, so the editor grows and shrinks
   * the list rather than the type name deciding it.
   */
  it('adds and removes multi-shadow entries', async () => {
    const { user, doc } = await renderManager();

    await user.click(
      screen.getByRole('button', { name: 'Add Box shadow token' }),
    );
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByLabelText('Name'));
    await user.keyboard('shadow.stack');

    await user.click(within(dialog).getByRole('button', { name: /Add entry/ }));
    await user.click(within(dialog).getByRole('button', { name: /Add entry/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(readParts(doc, 'shadow.stack')).toBeTruthy());
    const stacked = readParts(doc, 'shadow.stack');
    expect(Array.isArray(stacked)).toBe(true);
    expect(stacked).toHaveLength(3);

    // Removing one leaves the rest — and dropping to a single entry stores the
    // object form the value model uses for `one`.
    await user.pointer({
      keys: '[MouseRight]',
      target: await screen.findByRole('button', { name: /^stack/ }),
    });
    await user.click(await screen.findByRole('menuitem', { name: /^Edit/ }));
    const editDialog = await screen.findByRole('dialog');
    await user.click(
      within(editDialog).getByRole('button', { name: 'Remove entry 3' }),
    );
    await user.click(within(editDialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(readParts(doc, 'shadow.stack')).toHaveLength(2));
  });

  /**
   * The composite smoke this ticket asks for: author a COMPLETE Typography Token
   * on the advanced surface, then UPDATE it, and prove neither write loses a
   * part — optional parts and units included.
   */
  it('creates and then updates a complete Typography Token without losing parts', async () => {
    const { user, doc } = await renderManager();

    await user.click(
      screen.getByRole('button', { name: 'Add Typography token' }),
    );
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByLabelText('Name'));
    await user.keyboard('type.heading');

    const byKey = await compositeFields('typography');

    // Units have to survive: line height authored in rem, letter spacing in %.
    await user.clear(byKey('lineHeight'));
    await user.type(byKey('lineHeight'), '1.5rem');
    await user.clear(byKey('letterSpacing'));
    await user.type(byKey('letterSpacing'), '2%');
    await user.clear(byKey('paragraphSpacing'));
    await user.type(byKey('paragraphSpacing'), '8');
    await user.clear(byKey('paragraphIndent'));
    await user.type(byKey('paragraphIndent'), '12');
    await user.selectOptions(byKey('textCase'), 'upper');
    await user.selectOptions(byKey('textDecoration'), 'underline');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(readParts(doc, 'type.heading')).toBeTruthy());
    expect(readParts(doc, 'type.heading')).toEqual({
      fontFamily: 'Inter',
      fontSize: '16',
      fontWeight: '400',
      lineHeight: '1.5rem',
      letterSpacing: '2%',
      paragraphSpacing: '8',
      paragraphIndent: '12',
      textCase: 'upper',
      textDecoration: 'underline',
    });

    // UPDATE — reopen the Token and change one required part. Every other
    // part, optional ones and units included, has to survive that write.
    // The row's accessible name is the leaf segment concatenated with its
    // value preview, with no separator — so anchor on the leaf, don't bound it.
    const row = await screen.findByRole('button', { name: /^heading/ });
    await user.pointer({ keys: '[MouseRight]', target: row });
    await user.click(await screen.findByRole('menuitem', { name: /^Edit/ }));
    const editDialog = await screen.findByRole('dialog');
    const editField = await compositeFields('typography');
    await user.clear(editField('fontSize'));
    await user.type(editField('fontSize'), '32');
    await user.click(within(editDialog).getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(readParts(doc, 'type.heading')).toMatchObject({ fontSize: '32' }),
    );
    expect(readParts(doc, 'type.heading')).toEqual({
      fontFamily: 'Inter',
      fontSize: '32',
      fontWeight: '400',
      lineHeight: '1.5rem',
      letterSpacing: '2%',
      paragraphSpacing: '8',
      paragraphIndent: '12',
      textCase: 'upper',
      textDecoration: 'underline',
    });
  });
  /**
   * The composite smoke, on the surface the ticket names: APPLY a
   * complete Typography Token to a layer, then UPDATE the Token, and prove
   * every declared part survives both writes.
   *
   * Typography fans out to nine Property legs. Before the value editor was
   * composed from the registry only five of them were authorable, so a
   * "complete" apply was not expressible from this surface at all.
   */
  it('applies a complete Typography Token to a layer, then follows an update', async () => {
    const { user, doc } = await renderManager();

    const page = doc.getPages()[0]!;
    attachSceneGraph(page.sceneGraph);
    const text = createTestNode('text');
    setPlainTextOnYFragment(text.components.text!.doc, 'Headline');
    page.sceneGraph.addNode(text);

    // Author every optional part the registry declares.
    await user.click(
      screen.getByRole('button', { name: 'Add Typography token' }),
    );
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByLabelText('Name'));
    await user.keyboard('type.display');
    const fields = registryFields('typography');
    const field = await compositeFields('typography');
    await user.clear(field('lineHeight'));
    await user.type(field('lineHeight'), '120%');
    await user.clear(field('paragraphSpacing'));
    await user.type(field('paragraphSpacing'), '8');
    await user.clear(field('paragraphIndent'));
    await user.type(field('paragraphIndent'), '12');
    await user.selectOptions(field('textCase'), 'upper');
    await user.selectOptions(field('textDecoration'), 'underline');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(readParts(doc, 'type.display')).toBeTruthy());

    // Apply it to the selected text layer.
    act(() => {
      useSelectionStore.getState().select({ kind: 'node', nodeId: text.id });
    });
    await user.click(await screen.findByRole('button', { name: /^display/ }));

    const sources = () =>
      Object.keys(
        page.sceneGraph.getNode(text.id)?.components.valueSources?.sources ?? {},
      ).sort();
    await waitFor(() => expect(sources().length).toBeGreaterThan(0));
    // Every declared field became its own Property leg — all nine.
    expect(sources()).toEqual(
      fields.map((entry) => `text:${entry.key}`).sort(),
    );
    expect(sources()).toHaveLength(9);
    // Typography preserves line-height and letter-spacing UNITS: the
    // percent survives materialization as a tagged unit rather than collapsing
    // to a bare number the painter would read as pixels.
    expect(readTextMark(page.sceneGraph, text.id, 'lineHeight')).toEqual({
      unit: 'percent',
      value: 120,
    });

    // UPDATE the Token; the bound layer follows, still complete.
    const row = await screen.findByRole('button', { name: /^display/ });
    await user.pointer({ keys: '[MouseRight]', target: row });
    await user.click(await screen.findByRole('menuitem', { name: /^Edit/ }));
    const editDialog = await screen.findByRole('dialog');
    const editField = await compositeFields('typography');
    await user.clear(editField('paragraphIndent'));
    await user.type(editField('paragraphIndent'), '24');
    await user.click(within(editDialog).getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(readParts(doc, 'type.display')).toMatchObject({
        paragraphIndent: '24',
      }),
    );
    // The update kept every leg — no part silently dropped by the second write.
    expect(sources()).toEqual(
      fields.map((entry) => `text:${entry.key}`).sort(),
    );
  });
});

/** One materialized text mark on a node's first run. */
function readTextMark(
  graph: SceneGraph,
  nodeId: string,
  markType: string,
): unknown {
  const node = graph.getNode(nodeId);
  if (!node?.components.text) throw new Error('node carries no text');
  const json = yXmlFragmentToProsemirrorJSON(node.components.text.doc);
  const run = json.content?.[0]?.content?.[0];
  return run?.marks?.find(
    (mark: { type: string; attrs?: Record<string, unknown> }) =>
      mark.type === markType,
  )?.attrs?.value;
}

/** The persisted composite parts of `path` in the seeded Set. */
function readParts(
  doc: WorkspaceDoc,
  path: string,
): Record<string, unknown> | undefined {
  const located = doc.variableStore.getVariableAtPath('core', path);
  if (located.kind !== 'Found') return undefined;
  const value = doc.variableStore.getVariable(located.variableId)?.value;
  if (!value || !('parts' in value) || !value.parts) return undefined;
  return value.parts as Record<string, unknown>;
}
