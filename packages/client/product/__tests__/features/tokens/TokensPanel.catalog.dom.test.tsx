/**
 * The Tokens panel's registry-driven VALUE EDITORS, and the two Set commands
 * whose effects reach past the list.
 *
 * These cases were written against the advanced manager, which no longer
 * exists. What they covered was never that surface's chrome. It was the
 * registry catalog, the canonical Store commands and the composite value
 * editors, all of which the panel already drove through the same shared units.
 * They are re-hosted here unchanged in substance; the cases that asserted the
 * manager's own chrome, or that duplicate `TokensPanel.dom.test.tsx` /
 * `TokensPanelCrud.dom.test.tsx`, are gone rather than re-pointed.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { applyTokenToSelection } from './_tokensPanelHarness';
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
import { chooseOption } from '../../_helpers/chooseOption';

afterEach(() => {
  cleanup();
  useActiveTokenSetStore.setState(useActiveTokenSetStore.getInitialState());
  useSelectionStore.setState(useSelectionStore.getInitialState());
  useTokensPanelViewStore.setState(useTokensPanelViewStore.getInitialState());
});

/** The composite fields the registry declares for one composite Token type. */
function registryFields(type: 'typography' | 'effect' | 'stroke') {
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
 * copy the editor happens to render: the contract is "every declared field is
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
 * re-query it per field, and fails loudly if the registry no longer declares
 * the key a test names, rather than quietly finding nothing.
 */
async function compositeFields(
  type: 'typography' | 'effect' | 'stroke',
  user: Awaited<ReturnType<typeof renderPanel>>['user'],
) {
  const fields = registryFields(type);
  const group = await valueGroup();
  if (type === 'typography') {
    const advanced = within(group).queryByRole('button', {
      name: 'Show advanced typography options',
    });
    if (advanced) {
      await user.click(advanced);
    }
  }
  return (key: string) => {
    const field = fields.find((candidate) => candidate.key === key);
    if (type === 'effect') {
      if (key === 'type')
        return within(group).getByRole('combobox', { name: 'Effect type' });
      if (key === 'color')
        return within(group).getByRole('textbox', { name: 'Color value' });
      if (key === 'radius')
        return within(group).getByRole('textbox', { name: 'Blur' });
    }
    if (!field) throw new Error(`registry lost the ${key} ${type} field`);
    return fieldControl(group, field);
  };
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
    await user.click(
      within(dialog).getByRole('combobox', { name: 'More token types' }),
    );
    await user.click(await screen.findByRole('option', { name: type }));
  } else await user.click(within(dialog).getByRole('radio', { name: type }));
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
  // keystroke re-renders the draft, so the per-key wait, not the assertions,
  // is what makes this file the slowest in the suite.
  return renderWithDoc(<TokensView />, {
    setup,
    userEventOptions: { delay: null },
  });
}

describe('Tokens panel: Token Set commands that reach past the list', () => {
  /**
   * The panel operates through the canonical Store commands. Set
   * duplicate had no command, so this surface cloned the record inline and
   * kept every Token's LIVE identity, which the Store rejects, so duplicating
   * any non-empty Set produced a toast and nothing else.
   */
  it('duplicates a non-empty Token Set through the canonical command', async () => {
    useTokensPanelViewStore.getState().openManagement();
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
    expect(
      screen.getByRole('table', { name: 'Tokens in core copy' }),
    ).toBeTruthy();
    expect(useActiveTokenSetStore.getState().pickedSetId).toBe(copy?.id);
    expect(useActiveTokenSetStore.getState().filterSetId).toBeNull();
  });
});

describe('Tokens panel: Set status propagation', () => {
  /**
   * A status change also PROPAGATES affected bindings, which is the half
   * only the canonical Workspace command performs. Two Sets define the same
   * path; disabling the later one has to hand the path back to the earlier one
   * AND re-materialize every layer bound to it, in the same action.
   */
  it('re-resolves bound layers when a Set status is changed by hand', async () => {
    useTokensPanelViewStore.getState().setView('list');
    const { user, doc } = await renderWithDoc(<TokensView />, {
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
    const list = within(screen.getByRole('region', { name: 'Tokens' }));
    await applyTokenToSelection(
      user,
      await list.findByRole('button', { name: /^card/ }),
    );
    await waitFor(() =>
      expect(page.sceneGraph.getNode(rect.id)?.components.transform.width).toBe(
        200,
      ),
    );

    // Disabling `brand` hands `size.card` back to `core`, and the bound layer
    // has to follow in the same action. Set status lives in the Table.
    await user.click(screen.getByRole('button', { name: 'Manage' }));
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

describe('Tokens panel: line height Tokens', () => {
  it('creates and applies percent, pixel, and unitless line heights to independent text nodes', async () => {
    const { user, doc } = await renderPanel();
    const page = doc.getPages()[0]!;
    attachSceneGraph(page.sceneGraph);
    const variants = [
      {
        leaf: 'roomy',
        source: '150%',
        preview: '1.5',
        expected: { unit: 'percent', value: 150 },
      },
      {
        leaf: 'pixels',
        source: '24px',
        preview: '24',
        expected: { unit: 'px', value: 24 },
      },
      {
        leaf: 'unitless',
        source: '24',
        preview: '24',
        expected: { unit: 'px', value: 24 },
      },
    ];
    for (const { leaf, source, preview, expected } of variants) {
      act(() => useSelectionStore.getState().clearSelection());
      const text = createTestNode('text');
      setPlainTextOnYFragment(text.components.text!.doc, 'Headline');
      page.sceneGraph.addNode(text);
      const path = `leading.${leaf}`;
      expect(doc.tokenStore.getTokenAtPath('core', path).kind).toBe('Missing');

      const dialog = await openCreate(user, 'Line height');
      await user.type(within(dialog).getByLabelText('Name'), path);
      await user.type(within(dialog).getByLabelText('Value'), source);
      await user.click(within(dialog).getByRole('button', { name: 'Create' }));
      await waitFor(() =>
        expect(screen.queryByRole('dialog', { name: 'New Token' })).toBeNull(),
      );
      const located = doc.tokenStore.getTokenAtPath('core', path);
      if (located.kind !== 'Found')
        throw new Error('Line height Token was not created');
      expect(doc.tokenStore.getToken(located.tokenId)).toMatchObject({
        type: 'lineHeight',
        value: { type: 'lineHeight', source },
      });

      act(() =>
        useSelectionStore.getState().select({ kind: 'node', nodeId: text.id }),
      );
      const list = within(screen.getByRole('region', { name: 'Tokens' }));
      const pill = await list.findByRole('button', {
        name: new RegExp(`^${leaf}`),
      });
      expect(pill.textContent).toContain(preview);
      await applyTokenToSelection(user, pill);
      await waitFor(() =>
        expect(readTextMark(page.sceneGraph, text.id, 'lineHeight')).toEqual(
          expected,
        ),
      );
      const sources =
        page.sceneGraph.getNode(text.id)?.components.valueSources?.sources ??
        {};
      expect(Object.keys(sources)).toEqual(['text:lineHeight']);
      expect(sources['text:lineHeight']).toMatchObject({ source: `{${path}}` });
    }
  });
});

describe('Tokens panel: composite value editors', () => {
  it('shows the supported shadow fields and round-trips the authored color alpha', async () => {
    const { user, doc } = await renderPanel();
    const dialog = await openCreate(user, 'Effect');
    const group = await valueGroup();
    expect(
      within(group).getByRole('combobox', { name: 'Effect type' }),
    ).toBeTruthy();
    for (const name of ['X', 'Y', 'Blur', 'Spread']) {
      expect(within(group).getByRole('textbox', { name })).toBeTruthy();
    }
    expect(
      within(group).getByRole('textbox', { name: 'Color value' }),
    ).toBeTruthy();
    expect(within(group).queryByText('Blend mode')).toBeNull();
    expect(
      within(group).queryByRole('button', { name: /Add entry/ }),
    ).toBeNull();
    const field = await compositeFields('effect', user);

    // RGB is shown separately from alpha; the persisted source retains both.
    expect((field('color') as HTMLInputElement).value).toBe('#000000');

    await user.click(within(dialog).getByLabelText('Name'));
    await user.keyboard('shadow.card');
    await user.clear(field('color'));
    await user.type(field('color'), '#ff000080');
    await user.click(within(dialog).getByRole('button', { name: 'Create' }));

    await waitFor(() => expect(readParts(doc, 'shadow.card')).toBeTruthy());
    expect(readParts(doc, 'shadow.card')).toMatchObject({
      color: '#ff000080',
    });
  });

  it('offers each typography field, preserves unfilled and authored parts, and updates all bound Property legs', async () => {
    const { user, doc } = await renderPanel();
    const plainDialog = await openCreate(user, 'Typography');
    await user.click(within(plainDialog).getByLabelText('Name'));
    await user.keyboard('type.plain');
    await user.click(
      within(plainDialog).getByRole('button', { name: 'Create' }),
    );
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'New Token' })).toBeNull(),
    );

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

    const completeDialog = await openCreate(user, 'Typography');
    await user.click(within(completeDialog).getByLabelText('Name'));
    await user.keyboard('type.heading');

    const fields = registryFields('typography');
    const byKey = await compositeFields('typography', user);
    expect(fields.map(({ key }) => key)).toContain('paragraphIndent');
    for (const { key } of fields) expect(byKey(key)).toBeTruthy();

    // Units have to survive: line height authored in rem, letter spacing in %.
    await user.clear(byKey('lineHeight'));
    await user.type(byKey('lineHeight'), '1.5rem');
    await user.clear(byKey('letterSpacing'));
    await user.type(byKey('letterSpacing'), '2%');
    await user.clear(byKey('paragraphSpacing'));
    await user.type(byKey('paragraphSpacing'), '8');
    await user.clear(byKey('paragraphIndent'));
    await user.type(byKey('paragraphIndent'), '12');
    await chooseOption(user, byKey('textCase'), 'upper');
    await chooseOption(user, byKey('textDecoration'), 'underline');
    await user.click(
      within(completeDialog).getByRole('button', { name: 'Create' }),
    );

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

    // UPDATE: reopen the Token and change one required part. Every other
    // part, optional ones and units included, has to survive that write.
    // The pill's accessible name is the leaf segment followed by its preview,
    // so anchor on the leaf, don't bound it.
    const editCompleteDialog = await openEdit(user, /^heading/);
    const editCompleteField = await compositeFields('typography', user);
    await user.clear(editCompleteField('fontSize'));
    await user.type(editCompleteField('fontSize'), '32');
    await closeEditor(user, editCompleteDialog);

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
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Edit Token' })).toBeNull(),
    );

    const page = doc.getPages()[0]!;
    attachSceneGraph(page.sceneGraph);
    const text = createTestNode('text');
    setPlainTextOnYFragment(text.components.text!.doc, 'Headline');
    page.sceneGraph.addNode(text);

    // Author every optional part the registry declares.
    const dialog = await openCreate(user, 'Typography');
    await user.click(within(dialog).getByLabelText('Name'));
    await user.keyboard('type.display');
    const displayField = await compositeFields('typography', user);
    await user.clear(displayField('lineHeight'));
    await user.type(displayField('lineHeight'), '120%');
    await user.clear(displayField('paragraphSpacing'));
    await user.type(displayField('paragraphSpacing'), '8');
    await user.clear(displayField('paragraphIndent'));
    await user.type(displayField('paragraphIndent'), '12');
    await chooseOption(user, displayField('textCase'), 'upper');
    await chooseOption(user, displayField('textDecoration'), 'underline');
    await user.click(within(dialog).getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(readParts(doc, 'type.display')).toBeTruthy());

    // Apply it to the selected text layer.
    act(() => {
      useSelectionStore.getState().select({ kind: 'node', nodeId: text.id });
    });
    await applyTokenToSelection(
      user,
      await screen.findByRole('button', { name: /^display/ }),
    );

    const expectedSources = Object.fromEntries(
      fields.map(({ key }) => [
        `text:${key}`,
        { source: '{type.display}', subField: key },
      ]),
    );
    const expectTypographySources = () => {
      const sources =
        page.sceneGraph.getNode(text.id)?.components.valueSources?.sources ??
        {};
      expect(Object.keys(sources).sort()).toEqual(
        Object.keys(expectedSources).sort(),
      );
      expect(Object.keys(sources)).toHaveLength(9);
      expect(sources).toMatchObject(expectedSources);
    };
    const readParagraphIndent = () => {
      const textDoc = page.sceneGraph.getNode(text.id)?.components.text?.doc;
      if (!textDoc) throw new Error('node carries no text');
      return yXmlFragmentToProsemirrorJSON(textDoc).content?.[0]?.attrs
        ?.paragraphIndent;
    };
    await waitFor(() => {
      expectTypographySources();
      expect(readParagraphIndent()).toBe(12);
    });
    // Typography preserves line-height and letter-spacing UNITS: the
    // percent survives materialization as a tagged unit rather than collapsing
    // to a bare number the painter would read as pixels.
    expect(readTextMark(page.sceneGraph, text.id, 'lineHeight')).toEqual({
      unit: 'percent',
      value: 120,
    });

    // UPDATE the Token; the bound layer follows, still complete.
    const editDialog = await openEdit(user, /^display/);
    const editField = await compositeFields('typography', user);
    await user.clear(editField('paragraphIndent'));
    await user.type(editField('paragraphIndent'), '24');
    await closeEditor(user, editDialog);

    await waitFor(() => {
      expect(readParts(doc, 'type.display')).toMatchObject({
        paragraphIndent: '24',
      });
      expectTypographySources();
      expect(readParagraphIndent()).toBe(24);
    });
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
