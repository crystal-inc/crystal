/**
 * The node's Token Theme override, driven through the properties panel.
 *
 * Every case here renders `PrimaryPropertiesPanel` rather than the field on its
 * own, and seeds Token Theme Groups / Token Themes into a real `WorkspaceDoc`
 * rather than mocking the feature's hook. Both are deliberate.
 *
 * The panel, because the control's own semantics are worthless if the panel
 * stops offering it: an earlier suite rendered the field in isolation, and
 * deleting the render site inside `AppearanceInputs` left every test green.
 * Reaching it the way a reader does — select a node, open Appearance — is what
 * makes that a failure.
 *
 * The document, because a mocked hook can only prove the component calls it.
 * What the control PROMISES is about the document: that a pick lands on the
 * right Group, that a second Group is left standing, that picking within a
 * Group replaces rather than accumulates. Those are assertions about the node's
 * `themeOverrides`, and nothing short of a real store can carry them.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createNode, type NodeType } from '@repo/engine/nodes';
import { nodeSceneTarget } from '@repo/engine/scene';
import type { WorkspaceDoc } from '@repo/workspace';
import { renderWithDoc } from '../../../../_test-utils';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { PrimaryPropertiesPanel } from '@/features/editor/templates/primary/PropertiesPanel';

const NODE_ID = 'node';

type User = ReturnType<typeof userEvent.setup>;

/**
 * Two Token Theme Groups, two Token Themes each.
 *
 * Two Groups because the multi-select promise — a node overrides Groups
 * INDEPENDENTLY — cannot be stated with one, and two Themes per Group because
 * "replaces within a Group" needs a second one to replace with.
 *
 * `Scheme` rather than `Appearance`, which is the name of the section the
 * control lives in: a Group name that collides with its own container makes
 * every "is the Group printed as a row?" assertion unreadable.
 */
function seedTokenThemes(doc: WorkspaceDoc): void {
  doc.tokenStore.addTokenThemeGroup({
    id: 'group-scheme',
    name: 'Scheme',
    themeIds: ['theme-light', 'theme-dark'],
  });
  doc.tokenStore.addTokenTheme({
    id: 'theme-light',
    name: 'Light',
    groupId: 'group-scheme',
    sets: [],
  });
  doc.tokenStore.addTokenTheme({
    id: 'theme-dark',
    name: 'Dark',
    groupId: 'group-scheme',
    sets: [],
  });
  doc.tokenStore.addTokenThemeGroup({
    id: 'group-density',
    name: 'Density',
    themeIds: ['theme-compact', 'theme-cozy'],
  });
  doc.tokenStore.addTokenTheme({
    id: 'theme-compact',
    name: 'Compact',
    groupId: 'group-density',
    sets: [],
  });
  doc.tokenStore.addTokenTheme({
    id: 'theme-cozy',
    name: 'Cozy',
    groupId: 'group-density',
    sets: [],
  });
}

/** No Token Theme Groups at all — the document a fresh workspace is. */
function seedNothing(): void {}

interface PanelOptions {
  /** The selected node's type. Only a container is offered the control. */
  readonly type?: Extract<NodeType, 'frame' | 'rect' | 'section'>;
  /** Token Theme Groups / Themes to put in the document. */
  readonly seed?: (doc: WorkspaceDoc) => void;
  /** The node's own overrides, as a document that already carries them would. */
  readonly overrides?: Readonly<Record<string, string>>;
  /** The document's active Token Themes — what an un-overridden node inherits. */
  readonly activeThemes?: Readonly<Record<string, string>>;
  /** Extra sibling frames to create and select alongside the first node. */
  readonly extraContainers?: number;
}

/**
 * The panel over a selected node, with the document seeded.
 *
 * `overrides` is written straight onto the node rather than through the
 * workspace operation on purpose: several cases need a state the operation
 * refuses to produce (an override naming a Token Theme that no longer exists),
 * and a document that arrived by sync or import can hold exactly that.
 */
async function renderPanel(options: PanelOptions = {}) {
  const {
    type = 'frame',
    seed = seedTokenThemes,
    overrides,
    activeThemes,
    extraContainers = 0,
  } = options;

  return renderWithDoc(<PrimaryPropertiesPanel />, {
    setup: (doc) => {
      seed(doc);
      for (const [groupId, themeId] of Object.entries(activeThemes ?? {})) {
        doc.tokenStore.setActiveTokenTheme(groupId, themeId);
      }

      const page = doc.getPages()[0]!;
      const ids: string[] = [];
      for (let index = 0; index <= extraContainers; index += 1) {
        const node = createNode(index === 0 ? type : 'frame', {
          transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
        });
        node.id = index === 0 ? NODE_ID : `sibling-${index}`;
        page.sceneGraph.addNode(node);
        ids.push(node.id);
      }
      if (overrides) {
        page.sceneGraph.updateComponent(NODE_ID, 'themeOverrides', {
          overrides: { ...overrides },
        });
      }

      attachSceneGraph(page.sceneGraph);
      useSelectionStore.getState().setSelection(ids.map(nodeSceneTarget));
    },
  });
}

/** The control is inside Appearance — opened only if it was closed. */
async function openAppearance(user: User): Promise<void> {
  const toggle = screen.getByRole('button', { name: 'Appearance' });
  if (toggle.getAttribute('aria-expanded') !== 'true') await user.click(toggle);
}

const themeControl = (): HTMLElement =>
  screen.getByRole('combobox', { name: 'Theme overrides' });

/** The trigger's own text — the summary the control reports its state with. */
const summary = (): string => themeControl().textContent ?? '';

/**
 * Pick `name` in the Theme-override menu.
 *
 * The menu STAYS OPEN across picks (that is what `multiple` means), so it is
 * opened only when closed — the same shape the Tokens panel's active-Themes
 * control is driven with, because it is the same control.
 */
async function pickTheme(user: User, name: string): Promise<void> {
  const control = themeControl();
  if (control.getAttribute('aria-expanded') !== 'true')
    await user.click(control);
  await user.click(await screen.findByRole('option', { name }));
}

/** What the node actually carries, which is what every write case asserts on. */
function overridesOf(doc: WorkspaceDoc): Record<string, string> | undefined {
  const node = doc.getPages()[0]!.sceneGraph.getNode(NODE_ID);
  return node?.components.themeOverrides?.overrides;
}

afterEach(() => {
  cleanup();
  useSelectionStore.getState().clearSelection();
});

describe('Token Theme override — reachable in the properties panel', () => {
  it('offers the control for a single node that can hold children', async () => {
    const { user } = await renderPanel({ type: 'frame' });

    await openAppearance(user);

    // THE regression guard: this is the assertion that goes red when the
    // render site inside `AppearanceInputs` stops rendering the field.
    expect(themeControl()).toBeTruthy();
  });

  it('offers it for a section too, not just a frame', async () => {
    const { user } = await renderPanel({ type: 'section' });

    await openAppearance(user);

    expect(themeControl()).toBeTruthy();
  });

  it('does not offer it for a node that cannot hold children', async () => {
    const { user } = await renderPanel({ type: 'rect' });

    await openAppearance(user);

    // Appearance itself is open — the opacity field proves it — so the absence
    // below is the gate refusing, not a section that failed to render.
    expect(screen.getByRole('textbox', { name: 'Opacity' })).toBeTruthy();
    expect(
      screen.queryByRole('combobox', { name: 'Theme overrides' }),
    ).toBeNull();
  });

  it('does not offer it for several containers at once', async () => {
    const { user } = await renderPanel({ type: 'frame', extraContainers: 1 });

    await openAppearance(user);

    // A Token Theme is resolved per container, and the panel asks the question
    // of ONE node — a multi-selection has no single node to answer for.
    expect(
      screen.queryByRole('combobox', { name: 'Theme overrides' }),
    ).toBeNull();
  });
});

describe('Token Theme override — what a pick writes', () => {
  it('writes the picked Token Theme as that Group’s override', async () => {
    const { user, doc } = await renderPanel();

    await openAppearance(user);
    await pickTheme(user, 'Light');

    await waitFor(() =>
      expect(overridesOf(doc)).toEqual({ 'group-scheme': 'theme-light' }),
    );
  });

  it('overrides Groups independently — a second Group leaves the first standing', async () => {
    const { user, doc } = await renderPanel();

    await openAppearance(user);
    await pickTheme(user, 'Light');
    await waitFor(() =>
      expect(overridesOf(doc)).toEqual({ 'group-scheme': 'theme-light' }),
    );

    await pickTheme(user, 'Compact');

    await waitFor(() =>
      expect(overridesOf(doc)).toEqual({
        'group-scheme': 'theme-light',
        'group-density': 'theme-compact',
      }),
    );
    // And the control says so: two ticks, not one replaced by the other.
    expect(
      screen
        .getByRole('option', { name: 'Light' })
        .getAttribute('aria-selected'),
    ).toBe('true');
    expect(
      screen
        .getByRole('option', { name: 'Compact' })
        .getAttribute('aria-selected'),
    ).toBe('true');
  });

  it('replaces within a Group rather than adding to it', async () => {
    const { user, doc } = await renderPanel({
      overrides: {
        'group-scheme': 'theme-light',
        'group-density': 'theme-compact',
      },
    });

    await openAppearance(user);
    await pickTheme(user, 'Dark');

    await waitFor(() =>
      expect(overridesOf(doc)).toEqual({
        // One Theme per Group: Dark took Light's place…
        'group-scheme': 'theme-dark',
        // …and the neighbouring Group was not touched.
        'group-density': 'theme-compact',
      }),
    );
    expect(
      screen
        .getByRole('option', { name: 'Light' })
        .getAttribute('aria-selected'),
    ).toBe('false');
  });

  it('clears the override back to inherited when the Theme already set is picked', async () => {
    const { user, doc } = await renderPanel({
      overrides: { 'group-scheme': 'theme-light' },
    });

    await openAppearance(user);
    await pickTheme(user, 'Light');

    // The last override going leaves no component at all, rather than an empty
    // record — "inherited" is the absence of an override, not a stored blank.
    await waitFor(() => expect(overridesOf(doc)).toBeUndefined());
    expect(
      screen
        .getByRole('option', { name: 'Light' })
        .getAttribute('aria-selected'),
    ).toBe('false');
  });

  it('leaves the other Group’s override behind when one of two is cleared', async () => {
    const { user, doc } = await renderPanel({
      overrides: {
        'group-scheme': 'theme-light',
        'group-density': 'theme-compact',
      },
    });

    await openAppearance(user);
    await pickTheme(user, 'Compact');

    await waitFor(() =>
      expect(overridesOf(doc)).toEqual({ 'group-scheme': 'theme-light' }),
    );
  });
});

describe('Token Theme override — what the summary says', () => {
  it('names a lone override', async () => {
    const { user } = await renderPanel({
      overrides: { 'group-scheme': 'theme-light' },
    });

    await openAppearance(user);

    // One override reads as ITSELF — a count would say less than the name.
    expect(summary()).toContain('Light');
  });

  it('counts several overrides', async () => {
    const { user } = await renderPanel({
      overrides: {
        'group-scheme': 'theme-light',
        'group-density': 'theme-compact',
      },
    });

    await openAppearance(user);

    expect(summary()).toContain('2 overrides');
  });

  it('names the inherited Token Theme when the node overrides nothing', async () => {
    const { user } = await renderPanel({
      activeThemes: { 'group-scheme': 'theme-dark' },
    });

    await openAppearance(user);

    // The point of the row: it is read to find out what the node is DOING, and
    // the document's own choice is the node's answer until something overrides
    // it. "No override" would answer a question nobody asked.
    expect(summary()).toContain('Dark');
  });

  it('counts several inherited Token Themes', async () => {
    const { user } = await renderPanel({
      activeThemes: {
        'group-scheme': 'theme-dark',
        'group-density': 'theme-cozy',
      },
    });

    await openAppearance(user);

    expect(summary()).toContain('2 inherited');
  });

  it('prefers the override over what would otherwise be inherited', async () => {
    const { user } = await renderPanel({
      overrides: { 'group-scheme': 'theme-light' },
      activeThemes: { 'group-scheme': 'theme-dark' },
    });

    await openAppearance(user);

    expect(summary()).toContain('Light');
    expect(summary()).not.toContain('Dark');
  });

  it('says what the control is for when there is nothing to report', async () => {
    const { user } = await renderPanel();

    await openAppearance(user);

    // Nothing overridden and no active Token Theme to inherit: no state to
    // report, so the control names its own job instead.
    expect(summary()).toContain('Select theme override');
  });
});

describe('Token Theme override — one control, Groups inside its menu', () => {
  it('spends no category on itself, and no row per Group', async () => {
    const { user } = await renderPanel();

    await openAppearance(user);

    // It is a FIELD carried inside Appearance — a heading and a disclosure over
    // one control spend a whole category saying the control's name twice.
    expect(
      screen.queryByRole('button', { name: 'Theme Overrides' }),
    ).toBeNull();

    // And ONE control rather than a row per Group: two seeded Groups still draw
    // one line, and neither Group's name is printed beside it.
    expect(
      screen.getAllByRole('combobox', { name: 'Theme overrides' }),
    ).toHaveLength(1);
    expect(screen.queryByText('Scheme')).toBeNull();
    expect(screen.queryByText('Density')).toBeNull();
  });

  it('prints the Groups as headers once the menu is open', async () => {
    const { user } = await renderPanel();

    await openAppearance(user);
    await user.click(themeControl());

    // The same shape the Tokens panel's active-Themes control has, because it
    // is the same question asked of one node instead of the document.
    expect(await screen.findByText('Scheme')).toBeTruthy();
    expect(screen.getByText('Density')).toBeTruthy();
    expect(screen.getByRole('option', { name: 'Light' })).toBeTruthy();
    expect(screen.getByRole('option', { name: 'Cozy' })).toBeTruthy();
  });

  it('renders nothing at all when the document has no Token Theme Groups', async () => {
    const { user } = await renderPanel({ seed: seedNothing });

    await openAppearance(user);

    expect(screen.getByRole('textbox', { name: 'Opacity' })).toBeTruthy();
    expect(
      screen.queryByRole('combobox', { name: 'Theme overrides' }),
    ).toBeNull();
  });
});

describe('Token Theme override — stale references', () => {
  /** A Group still listing a Token Theme the document no longer holds. */
  function seedWithDeletedTheme(doc: WorkspaceDoc): void {
    seedTokenThemes(doc);
    doc.tokenStore.removeTokenTheme('theme-dark');
  }

  it('does not offer a Token Theme that no longer exists', async () => {
    const { user } = await renderPanel({ seed: seedWithDeletedTheme });

    await openAppearance(user);
    await user.click(themeControl());

    expect(await screen.findByRole('option', { name: 'Light' })).toBeTruthy();
    expect(screen.queryByRole('option', { name: 'Dark' })).toBeNull();
  });

  it('lights up no option for an override pointing at a deleted Token Theme', async () => {
    const { user } = await renderPanel({
      seed: seedWithDeletedTheme,
      overrides: { 'group-scheme': 'theme-dark' },
    });

    await openAppearance(user);

    // The stale override is not reported as an override — there is nothing to
    // name — so the summary falls through to the nothing-to-report branch.
    expect(summary()).toContain('Select theme override');

    await user.click(themeControl());
    for (const option of await screen.findAllByRole('option')) {
      expect(option.getAttribute('aria-selected')).toBe('false');
    }
  });

  /**
   * One Group whose whole membership dangles, beside one that resolves.
   *
   * Two Groups, because a document whose ONLY Group has lost its Themes leaves
   * the control `disabled` (see the case after next) and the menu never opens
   * — a populated neighbour is what makes the empty one reachable at all.
   */
  function seedOneEmptyGroup(doc: WorkspaceDoc): void {
    doc.tokenStore.addTokenThemeGroup({
      id: 'group-scheme',
      name: 'Scheme',
      themeIds: ['theme-light'],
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
      sets: [],
    });
  }

  it('still opens onto the Group that does resolve', async () => {
    const { user } = await renderPanel({ seed: seedOneEmptyGroup });

    await openAppearance(user);
    await user.click(themeControl());

    // Everything the case below depends on, asserted where a failure is
    // reported as one: the menu opens, the surviving Group prints its header,
    // and the dangling id contributes no option.
    expect(await screen.findByText('Density')).toBeTruthy();
    expect(screen.getByRole('option', { name: 'Compact' })).toBeTruthy();
    expect(screen.getAllByRole('option')).toHaveLength(1);
  });

  /**
   * KNOWN DEFECT — `it.fails` states the CORRECT behaviour and records that the
   * product does not have it, so this goes red the moment it is fixed and can
   * be flipped to a plain `it`. Reported rather than repaired: the fix is a
   * change to `TokenThemeOverrideField`'s behaviour, which is not this suite's
   * to make.
   *
   * The component says, in a comment over the very expression: "A Group
   * contributes a header only for Themes that still exist, so a stale id can
   * never print a header over an empty list." It does not. The `flatMap` there
   * filters the OPTIONS; the surrounding `groupList.map` still emits a
   * `{ label, options: [] }` node for every Group, and `flattenSelect`
   * (ui-kit `Select/types.ts`) pushes a group header unconditionally. A Group
   * that has lost all its Themes prints its uppercase header over nothing.
   *
   * The body is one assertion on purpose. `it.fails` passes on ANY throw, so
   * everything this case needs to be standing first is asserted by the green
   * test above rather than in here, where a regression would masquerade as the
   * known defect.
   */
  it.fails(
    'prints no header for a Group whose Token Themes are all gone',
    async () => {
      const { user } = await renderPanel({ seed: seedOneEmptyGroup });

      await openAppearance(user);
      await user.click(themeControl());
      await screen.findByText('Density');

      expect(screen.queryByText('Scheme')).toBeNull();
    },
  );

  it('will not open onto an empty menu', async () => {
    const { user } = await renderPanel({
      seed: (doc) => {
        doc.tokenStore.addTokenThemeGroup({
          id: 'group-scheme',
          name: 'Scheme',
          themeIds: ['theme-light'],
        });
      },
    });

    await openAppearance(user);
    const control = themeControl();

    // The summary is still worth reading, so the control stays; only the
    // OPENING is withheld, because an empty menu is a worse answer than none.
    expect(control.getAttribute('aria-disabled')).toBe('true');
    await user.click(control);
    expect(screen.queryByRole('listbox')).toBeNull();
  });
});
