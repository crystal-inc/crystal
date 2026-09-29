/**
 * The Tokens panel's registry-driven VALUE EDITORS, and the two Set commands
 * whose effects reach past the list.
 *
 * These cases were written against the advanced manager, which no longer
 * exists. What they covered was never that surface's chrome — it was the
 * registry catalog, the canonical Store commands and the composite value
 * editors, all of which the panel already drove through the same shared units.
 * They are re-hosted here unchanged in substance; the cases that asserted the
 * manager's own chrome, or that duplicate `TokensPanel.dom.test.tsx` /
 * `TokensPanelCrud.dom.test.tsx`, are gone rather than re-pointed.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { TOKEN_DOMAIN, type TokenCompositeField } from '@repo/engine/tokens';
import { createNode, setPlainTextOnYFragment } from '@repo/engine/nodes';
import { yXmlFragmentToProsemirrorJSON } from 'y-prosemirror';
import type { SceneGraph } from '@repo/engine/scene';
import { createTestNode } from '@repo/engine/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { TokensView } from '@/features/tokens/panel';
import { chooseSetStatus } from './_setStatus';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { useActiveTokenSetStore } from '@/features/editor/core/stores/activeTokenSet';
import { useTokensPanelViewStore } from '@/features/editor/core/stores/tokensPanelView';
import { renderWithDoc } from '../../_test-utils';
import { setTestToken } from '../../_tokenTestUtils';

afterEach(() => {
  cleanup();
  useActiveTokenSetStore.setState(useActiveTokenSetStore.getInitialState());
  useSelectionStore.setState(useSelectionStore.getInitialState());
  useTokensPanelViewStore.setState(useTokensPanelViewStore.getInitialState());
});

/** The composite fields the registry declares for one composite Token type. */
function registryFields(type: 'typography' | 'shadow' | 'stroke') {
  const summary = TOKEN_DOMAIN.types.find((entry) => entry.type === type);
  if (summary?.value.kind !== 'composite') {
    throw new Error(`${type} must be a composite registry type`);
  }
  return summary.value.fields;
}

/** The Value group of the open Token editor. */
async function valueGroup() {
  const dialog = await screen.findByRole('dialog', { name: /Token$/ });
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
    (text) =>
      text.replace(/\s+/g, '').toLowerCase() === field.key.toLowerCase(),
  );
}

/**
 * Address the OPEN dialog's composite fields by registry key.
 *
 * Resolves the Value group once, so a test that touches several fields does not
 * re-query it per field — and fails loudly if the registry no longer declares
 * the key a test names, rather than quietly finding nothing.
 */
async function compositeFields(type: 'typography' | 'shadow' | 'stroke') {
  const fields = registryFields(type);
  const group = await valueGroup();
  return (key: string) => {
    const field = fields.find((candidate) => candidate.key === key);
    if (!field) throw new Error(`registry lost the ${key} ${type} field`);
    return fieldControl(group, field);
  };
}

/**
 * The typed-into parts a NEW composite opens empty, filled with the registry's
 * own former defaults.
 *
 * A create form no longer arrives holding values nobody chose, so the parts
 * these cases used to inherit have to be authored. They are authored to the
 * SAME sources the registry used to seed, so every expectation below still
 * reads as "what the author typed".
 */
const TYPOGRAPHY_REQUIRED: readonly (readonly [string, string])[] = [
  ['fontFamily', 'Inter'],
  ['fontSize', '16'],
  ['fontWeight', '400'],
  ['lineHeight', '24'],
  ['letterSpacing', '0'],
];

const SHADOW_REQUIRED_NUMBERS: readonly (readonly [string, string])[] = [
  ['x', '0'],
  ['y', '4'],
  ['blur', '8'],
  ['spread', '0'],
];

async function fillFields(
  user: Awaited<ReturnType<typeof renderPanel>>['user'],
  field: (key: string) => HTMLElement,
  entries: readonly (readonly [string, string])[],
) {
  // No `clear` first: these are the parts a NEW Token opens blank, and this
  // file's cost is per keystroke — see `renderPanel`.
  for (const [key, source] of entries) {
    await user.type(field(key), source);
  }
}

function seedOneSet(doc: WorkspaceDoc) {
  doc.tokenStore.addSet({ id: 'core', name: 'core', tokens: {} });
  setTestToken(doc.tokenStore, 'core', 'color.brand', {
    name: 'color.brand',
    type: 'color',
    value: { type: 'color', source: '#ff0000ff' },
  });
  // A composite and an enumerated type. Under the removed general/amateur
  // funnel these two land in the "Combination" and "Option" buckets, so a
  // surface still grouping by that vocabulary renders those headings.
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

/**
 * Open the create editor from "Add token" and pick `type` in its grid, opening
 * "More" when the type is not one of the common few.
 */
async function openCreate(
  user: Awaited<ReturnType<typeof renderPanel>>['user'],
  type: string,
) {
  await user.click(screen.getByRole('button', { name: 'Add token' }));
  const dialog = await screen.findByRole('dialog', { name: 'New Token' });
  if (within(dialog).queryByRole('radio', { name: type }) === null) {
    await user.click(within(dialog).getByRole('button', { name: 'More' }));
  }
  await user.click(within(dialog).getByRole('radio', { name: type }));
  return dialog;
}

/** Open the edit editor on the pill whose leaf matches `leaf`. */
async function openEdit(
  user: Awaited<ReturnType<typeof renderPanel>>['user'],
  leaf: RegExp,
) {
  await user.pointer({
    keys: '[MouseRight]',
    target: await screen.findByRole('button', { name: leaf }),
  });
  await user.click(await screen.findByRole('menuitem', { name: 'Edit' }));
  return screen.findByRole('dialog', { name: 'Edit Token' });
}

/** Close an open edit editor; closing commits its live draft. */
async function closeEditor(
  user: Awaited<ReturnType<typeof renderPanel>>['user'],
  dialog: HTMLElement,
) {
  await user.click(
    within(dialog).getByRole('button', { name: 'Close token editor' }),
  );
}

function renderPanel(setup: (doc: WorkspaceDoc) => void = seedOneSet) {
  // The composite cases fill a dozen registry fields between them, and every
  // keystroke re-renders the draft — so the per-key wait, not the assertions,
  // is what makes this file the slowest in the suite.
  return renderWithDoc(<TokensView />, {
    setup,
    userEventOptions: { delay: null },
  });
}

describe('Tokens panel — Token Set commands that reach past the list', () => {
  /**
   * The panel operates through the canonical Store commands. Set
   * duplicate had no command, so this surface cloned the record inline and
   * kept every Token's LIVE identity — which the Store rejects, so duplicating
   * any non-empty Set produced a toast and nothing else.
   */
  it('duplicates a non-empty Token Set through the canonical command', async () => {
    useTokensPanelViewStore.getState().setView('table');
    const { user, doc } = await renderWithDoc(<TokensView />, {
      setup: seedOneSet,
    });
    const sets = () =>
      within(screen.getByRole('region', { name: 'Token sets' }));

    await user.pointer({
      keys: '[MouseRight]',
      target: sets().getByRole('button', { name: 'core' }),
    });
    await user.click(
      await screen.findByRole('menuitem', { name: 'Duplicate' }),
    );

    await waitFor(() =>
      expect(
        [...doc.tokenStore.getSets().values()].map((set) => set.name),
      ).toEqual(['core', 'core copy']),
    );

    const copy = [...doc.tokenStore.getSets().values()].find(
      (set) => set.name === 'core copy',
    );
    // Every Token came along, under a fresh identity in the new Set.
    expect(
      [...(copy?.tokens.values() ?? [])].map((token) => token.path).sort(),
    ).toEqual(['color.brand', 'text.case', 'type.body']);
    for (const token of copy?.tokens.values() ?? []) {
      expect(token.setId).toBe(copy?.id);
    }
    // And the copy becomes the Set the list is narrowed to.
    expect(sets().getByRole('button', { name: 'core copy' })).toBeTruthy();
    expect(useActiveTokenSetStore.getState().filterSetId).toBe(copy?.id);
  });
});

describe('Tokens panel — Set status propagation', () => {
  /**
   * A status change also PROPAGATES affected bindings — which is the half
   * only the canonical Workspace command performs. Two Sets define the same
   * path; disabling the later one has to hand the path back to the earlier one
   * AND re-materialize every layer bound to it, in the same action.
   */
  it('re-resolves bound layers when a Set status is changed by hand', async () => {
    useTokensPanelViewStore.getState().setView('list');
    const { user, doc } = await renderWithDoc(
      <TokensView />,
      {
        setup: (workspace) => {
          workspace.tokenStore.addSet({
            id: 'core',
            name: 'core',
            tokens: {},
          });
          workspace.tokenStore.addSet({
            id: 'brand',
            name: 'brand',
            tokens: {},
          });
          setTestToken(workspace.tokenStore, 'core', 'size.card', {
            name: 'size.card',
            type: 'sizing',
            value: { type: 'sizing', source: '102' },
          });
          setTestToken(workspace.tokenStore, 'brand', 'size.card', {
            name: 'size.card',
            type: 'sizing',
            value: { type: 'sizing', source: '200' },
          });
        },
      },
    );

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
    await user.click(screen.getByRole('combobox', { name: 'Set filter' }));
    await user.click(await screen.findByRole('option', { name: 'brand' }));
    const list = within(screen.getByRole('region', { name: 'Tokens' }));
    await user.click(await list.findByRole('button', { name: /^card/ }));
    await waitFor(() =>
      expect(page.sceneGraph.getNode(rect.id)?.components.transform.width).toBe(
        200,
      ),
    );

    // Disabling `brand` hands `size.card` back to `core` — and the bound layer
    // has to follow in the same action. Set status lives in the Table.
    await user.click(
      within(screen.getByRole('group', { name: 'View' })).getByRole('button', {
        name: 'Table',
      }),
    );
    await chooseSetStatus(
      user,
      'brand',
      'Disabled',
      screen.getByRole('region', { name: 'Token sets' }),
    );

    await waitFor(() =>
      expect(page.sceneGraph.getNode(rect.id)?.components.transform.width).toBe(
        102,
      ),
    );
  });
});

describe('Tokens panel — composite value editors', () => {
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
    const { user } = await renderPanel();

    await openCreate(user, 'Typography');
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
    const { user } = await renderPanel();

    await openCreate(user, 'Shadow');
    const field = await compositeFields('shadow');

    const fields = registryFields('shadow');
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
    const { user, doc } = await renderPanel();

    const dialog = await openCreate(user, 'Typography');
    await user.click(within(dialog).getByLabelText('Name'));
    await user.keyboard('type.plain');
    await fillFields(
      user,
      await compositeFields('typography'),
      TYPOGRAPHY_REQUIRED,
    );
    await user.click(within(dialog).getByRole('button', { name: 'Create' }));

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
    const { user, doc } = await renderPanel();

    const dialog = await openCreate(user, 'Shadow');
    const field = await compositeFields('shadow');

    // The registry default is already translucent, so the control must SHOW the
    // alpha rather than present an opaque value the user cannot get back. A
    // COLOUR part still opens on its default — a swatch has to paint something
    // — where the numbers beside it now open blank.
    expect((field('color') as HTMLInputElement).value).toBe('#00000040');

    await user.click(within(dialog).getByLabelText('Name'));
    await user.keyboard('shadow.card');
    await user.clear(field('color'));
    await user.type(field('color'), '#ff000080');
    await fillFields(user, field, SHADOW_REQUIRED_NUMBERS);
    await user.click(within(dialog).getByRole('button', { name: 'Create' }));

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
    const { user, doc } = await renderPanel();

    const dialog = await openCreate(user, 'Shadow');
    await user.click(within(dialog).getByLabelText('Name'));
    await user.keyboard('shadow.stack');

    // The FIRST entry is the create seed, so its numbers are blank; the entries
    // added below start from the registry defaults, because adding one is a
    // deliberate act on a form already being filled in. Fill the seed before
    // adding any, while its controls are still the only ones on screen.
    await fillFields(
      user,
      await compositeFields('shadow'),
      SHADOW_REQUIRED_NUMBERS,
    );

    await user.click(within(dialog).getByRole('button', { name: /Add entry/ }));
    await user.click(within(dialog).getByRole('button', { name: /Add entry/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Create' }));

    await waitFor(() => expect(readParts(doc, 'shadow.stack')).toBeTruthy());
    const stacked = readParts(doc, 'shadow.stack');
    expect(Array.isArray(stacked)).toBe(true);
    expect(stacked).toHaveLength(3);

    // Removing one leaves the rest — and dropping to a single entry stores the
    // object form the value model uses for `one`.
    const editDialog = await openEdit(user, /^stack/);
    await user.click(
      within(editDialog).getByRole('button', { name: 'Remove entry 3' }),
    );
    await closeEditor(user, editDialog);

    await waitFor(() => expect(readParts(doc, 'shadow.stack')).toHaveLength(2));
  });

  /**
   * The composite smoke: author a COMPLETE Typography Token, then UPDATE it, and prove neither write loses a
   * part — optional parts and units included.
   */
  it('creates and then updates a complete Typography Token without losing parts', async () => {
    const { user, doc } = await renderPanel();

    const dialog = await openCreate(user, 'Typography');
    await user.click(within(dialog).getByLabelText('Name'));
    await user.keyboard('type.heading');

    const byKey = await compositeFields('typography');

    // The three parts this case does not otherwise touch are still required,
    // and a new Token opens with them blank.
    await fillFields(user, byKey, [
      ['fontFamily', 'Inter'],
      ['fontSize', '16'],
      ['fontWeight', '400'],
    ]);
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
    await user.click(within(dialog).getByRole('button', { name: 'Create' }));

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
    // The pill's accessible name is the leaf segment followed by its preview,
    // so anchor on the leaf, don't bound it.
    const editDialog = await openEdit(user, /^heading/);
    const editField = await compositeFields('typography');
    await user.clear(editField('fontSize'));
    await user.type(editField('fontSize'), '32');
    await closeEditor(user, editDialog);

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
   * The composite smoke: APPLY a
   * complete Typography Token to a layer, then UPDATE the Token, and prove
   * every declared part survives both writes.
   *
   * Typography fans out to nine Property legs. Before the value editor was
   * composed from the registry only five of them were authorable, so a
   * "complete" apply was not expressible from this surface at all.
   */
  it('applies a complete Typography Token to a layer, then follows an update', async () => {
    const { user, doc } = await renderPanel();

    const page = doc.getPages()[0]!;
    attachSceneGraph(page.sceneGraph);
    const text = createTestNode('text');
    setPlainTextOnYFragment(text.components.text!.doc, 'Headline');
    page.sceneGraph.addNode(text);

    // Author every optional part the registry declares.
    const dialog = await openCreate(user, 'Typography');
    await user.click(within(dialog).getByLabelText('Name'));
    await user.keyboard('type.display');
    const fields = registryFields('typography');
    const field = await compositeFields('typography');
    await fillFields(user, field, [
      ['fontFamily', 'Inter'],
      ['fontSize', '16'],
      ['fontWeight', '400'],
      ['letterSpacing', '0'],
    ]);
    await user.clear(field('lineHeight'));
    await user.type(field('lineHeight'), '120%');
    await user.clear(field('paragraphSpacing'));
    await user.type(field('paragraphSpacing'), '8');
    await user.clear(field('paragraphIndent'));
    await user.type(field('paragraphIndent'), '12');
    await user.selectOptions(field('textCase'), 'upper');
    await user.selectOptions(field('textDecoration'), 'underline');
    await user.click(within(dialog).getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(readParts(doc, 'type.display')).toBeTruthy());

    // Apply it to the selected text layer.
    act(() => {
      useSelectionStore.getState().select({ kind: 'node', nodeId: text.id });
    });
    await user.click(await screen.findByRole('button', { name: /^display/ }));

    const sources = () =>
      Object.keys(
        page.sceneGraph.getNode(text.id)?.components.valueSources?.sources ??
          {},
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
    const editDialog = await openEdit(user, /^display/);
    const editField = await compositeFields('typography');
    await user.clear(editField('paragraphIndent'));
    await user.type(editField('paragraphIndent'), '24');
    await closeEditor(user, editDialog);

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
  const located = doc.tokenStore.getTokenAtPath('core', path);
  if (located.kind !== 'Found') return undefined;
  const value = doc.tokenStore.getToken(located.tokenId)?.value;
  if (!value || !('parts' in value) || !value.parts) return undefined;
  return value.parts as Record<string, unknown>;
}
