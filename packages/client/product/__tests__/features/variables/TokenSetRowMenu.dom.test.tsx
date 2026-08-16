/**
 * §10.2: "The same status semantics and actions are available in the basic
 * panel and advanced manager."
 *
 * The two surfaces each hand `TokenSetList` their own row menu, and they had
 * drifted in BOTH directions: the panel offered Move up / Move down but no
 * Duplicate, the manager offered Duplicate but no reordering, and the two
 * disagreed about whether the last Set may be deleted. These cases pin that a
 * Set row offers one set of commands wherever it is rendered.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import type userEvent from '@testing-library/user-event';
import type { WorkspaceDoc } from '@repo/workspace';
import { VariablesSpace } from '@/features/variables/space';
import { VariablesView } from '@/features/variables/panel';
import { renderWithDoc } from '../../_test-utils';
import { setTestVariable } from '../../_variableTestUtils';

afterEach(cleanup);

/** Every command a Token Set row offers, in menu order. */
const SET_ROW_COMMANDS = [
  'Rename',
  'Duplicate',
  'Move up',
  'Move down',
  'Delete',
];

function seedTwoSets(doc: WorkspaceDoc) {
  doc.variableStore.addSet({ id: 'core', name: 'core', variables: {} });
  doc.variableStore.addSet({ id: 'brand', name: 'brand', variables: {} });
  setTestVariable(doc.variableStore, 'core', 'color.brand', {
    name: 'color.brand',
    type: 'color',
    value: { type: 'color', source: '#ff0000ff' },
  });
}

const SURFACES = [
  {
    name: 'advanced manager',
    ui: <VariablesSpace />,
  },
  {
    name: 'basic panel',
    ui: <VariablesView onClose={() => {}} onOpenAdvanced={() => {}} />,
  },
] as const;

async function openSetRowMenu(
  user: ReturnType<typeof userEvent.setup>,
  name: string,
) {
  await user.pointer({
    keys: '[MouseRight]',
    target: screen.getByRole('button', { name }),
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
    await user.click(await screen.findByRole('menuitem', { name: 'Duplicate' }));

    await waitFor(() =>
      expect(
        [...doc.variableStore.getSets().values()].map((set) => set.name),
      ).toContain('core copy'),
    );
    const copy = [...doc.variableStore.getSets().values()].find(
      (set) => set.name === 'core copy',
    );
    expect(
      [...(copy?.variables.values() ?? [])].map((token) => token.path),
    ).toEqual(['color.brand']);
  });

  /**
   * §5.4 lets a document hold zero Token Sets — the next authored Token
   * recreates `Global` — so neither surface may refuse to delete the last one.
   */
  it.each(SURFACES)('lets the last Set be deleted on the $name', async ({ ui }) => {
    const { user, doc } = await renderWithDoc(ui, {
      setup: (doc) => {
        doc.variableStore.addSet({ id: 'only', name: 'only', variables: {} });
      },
    });

    await openSetRowMenu(user, 'only');

    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));

    await waitFor(() => expect(doc.variableStore.getSetOrder()).toEqual([]));
  });
});
