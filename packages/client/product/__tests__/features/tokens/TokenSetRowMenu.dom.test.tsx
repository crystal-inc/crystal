/**
 * The commands a Token Set row offers.
 *
 * Two surfaces once handed `TokenSetList` their own row menu, and they had
 * drifted in BOTH directions: the panel offered Move up / Move down but no
 * Duplicate, the manager offered Duplicate but no reordering, and the two
 * disagreed about whether the last Set may be deleted. One surface is left, so
 * these cases now pin the single menu the shared list renders.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import type userEvent from '@testing-library/user-event';
import type { WorkspaceDoc } from '@repo/workspace';
import { createTestNode } from '@repo/engine/testing';
import { TokensView } from '@/features/tokens/panel';
import { useActiveTokenSetStore } from '@/features/editor/core/stores/activeTokenSet';
import { useTokensPanelViewStore } from '@/features/editor/core/stores/tokensPanelView';
import { renderWithDoc } from '../../_test-utils';
import { setTestToken } from '../../_tokenTestUtils';

beforeEach(() => {
  // Sets are managed in the Table.
  useTokensPanelViewStore.getState().openManagement();
});

afterEach(() => {
  cleanup();
  useActiveTokenSetStore.setState(useActiveTokenSetStore.getInitialState());
  useTokensPanelViewStore.setState(useTokensPanelViewStore.getInitialState());
});

/** Every command a Token Set row offers, in menu order. */
const SET_ROW_COMMANDS = [
  'Rename',
  'Duplicate',
  'Move up',
  'Move down',
  'Delete',
];

function seedTwoSets(doc: WorkspaceDoc) {
  doc.tokenStore.addSet({ id: 'core', name: 'core', tokens: {} });
  doc.tokenStore.addSet({ id: 'brand', name: 'brand', tokens: {} });
  setTestToken(doc.tokenStore, 'core', 'color.brand', {
    name: 'color.brand',
    type: 'color',
    value: { type: 'color', source: '#ff0000ff' },
  });
}

const SURFACES = [
  {
    name: 'Manage',
    ui: <TokensView />,
  },
] as const;

async function openSetRowMenu(
  user: ReturnType<typeof userEvent.setup>,
  name: string,
) {
  await user.pointer({
    keys: '[MouseRight]',
    target: within(
      screen.getByRole('region', { name: 'Token sets' }),
    ).getByRole('button', { name }),
  });
}

describe('the Token Set row menu', () => {
  it.each(SURFACES)('offers the same commands on the $name', async ({ ui }) => {
    const { user } = await renderWithDoc(ui, { setup: seedTwoSets });

    await openSetRowMenu(user, 'core');

    const items = (await screen.findAllByRole('menuitem')).map((node) =>
      node.textContent?.trim(),
    );
    expect(items).toEqual(SET_ROW_COMMANDS);
  });

  /**
   * The duplicate is the canonical command in both places — proven by the copy
   * carrying the source's Tokens under fresh identities, which the inline
   * `structuredClone` this replaced could never produce.
   */
  it.each(SURFACES)('duplicates a Set from the $name', async ({ ui }) => {
    const { user, doc } = await renderWithDoc(ui, { setup: seedTwoSets });

    await openSetRowMenu(user, 'core');
    await user.click(
      await screen.findByRole('menuitem', { name: 'Duplicate' }),
    );

    await waitFor(() =>
      expect(
        [...doc.tokenStore.getSets().values()].map((set) => set.name),
      ).toContain('core copy'),
    );
    const copy = [...doc.tokenStore.getSets().values()].find(
      (set) => set.name === 'core copy',
    );
    expect(
      [...(copy?.tokens.values() ?? [])].map((token) => token.path),
    ).toEqual(['color.brand']);
  });

  /**
   * A document may hold zero Token Sets — the next authored Token recreates
   * `Global` — so neither surface may refuse to delete the last one.
   */
  it.each(SURFACES)(
    'lets the last Set be deleted on the $name',
    async ({ ui }) => {
      const { user, doc } = await renderWithDoc(ui, {
        setup: (doc) => {
          doc.tokenStore.addSet({ id: 'only', name: 'only', tokens: {} });
        },
      });

      await openSetRowMenu(user, 'only');

      await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
      const confirmation = await screen.findByRole('dialog', {
        name: 'Delete set',
      });
      expect(within(confirmation).getByText('Delete set “only”?')).toBeTruthy();
      await user.click(
        within(confirmation).getByRole('button', { name: 'Delete' }),
      );

      await waitFor(() => expect(doc.tokenStore.getSetOrder()).toEqual([]));
    },
  );

  /**
   * Deleting a Set breaks every layer bound to a path it wins, so the
   * confirmation states how many — counted per LAYER: a layer bound to two
   * of the Set's Tokens is one layer.
   */
  it.each(SURFACES)(
    'states how many bound layers break on the $name',
    async ({ ui }) => {
      const { user } = await renderWithDoc(ui, {
        setup: (doc) => {
          seedTwoSets(doc);
          setTestToken(doc.tokenStore, 'core', 'color.accent', {
            name: 'color.accent',
            type: 'color',
            value: { type: 'color', source: '#00ff00ff' },
          });
          const graph = doc.getPages()[0]!.sceneGraph;
          graph.addNode({
            ...createTestNode('rect', {
              valueSources: {
                sources: {
                  'fill:a:paint': { source: '{color.brand}' },
                  'stroke:b:paint': { source: '{color.accent}' },
                },
              },
            }),
            id: 'twice',
          });
          graph.addNode({
            ...createTestNode('rect', {
              valueSources: {
                sources: { 'fill:c:paint': { source: '{color.brand}' } },
              },
            }),
            id: 'once',
          });
        },
      });
      await openSetRowMenu(user, 'core');
      await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
      const confirmation = await screen.findByRole('dialog', {
        name: 'Delete set',
      });
      expect(
        within(confirmation).getByText(
          'Delete set “core” and its 2 tokens? 2 bound layers will show broken references.',
        ),
      ).toBeTruthy();
    },
  );

  it.each(SURFACES)(
    'keeps the Set when the deletion is cancelled on the $name',
    async ({ ui }) => {
      const { user, doc } = await renderWithDoc(ui, { setup: seedTwoSets });
      await openSetRowMenu(user, 'core');
      await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
      const confirmation = await screen.findByRole('dialog', {
        name: 'Delete set',
      });
      expect(
        within(confirmation).getByText(
          /Delete set “core” and its \d+ tokens?\?/,
        ),
      ).toBeTruthy();
      await user.click(
        within(confirmation).getByRole('button', { name: 'Cancel' }),
      );
      expect(doc.tokenStore.getSetOrder()).toContain('core');
    },
  );
});
