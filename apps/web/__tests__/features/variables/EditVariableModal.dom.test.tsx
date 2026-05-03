/**
 * Integration test — drives the full Edit Variable modal: types into Name +
 * Value fields, clicks Save, asserts the variable landed in the
 * WorkspaceDoc's variable store. The type comes from `defaultType` (set by
 * the category plus-button); the modal does not expose a type picker.
 */
import { describe, expect, it, afterEach } from 'vitest';
import React from 'react';
import { screen, cleanup } from '@testing-library/react';
import type userEvent from '@testing-library/user-event';
import type { Variable } from '@repo/engine/variables';
import type { WorkspaceDoc } from '@repo/workspace';
import { EditVariableModal } from '@/features/variables/manager/components/EditVariableModal';
import { renderWithDoc } from '../../_test-utils';

type UserEvent = ReturnType<typeof userEvent.setup>;

const SET_ID = 'test-set';

function openModal() {
  return renderWithDoc(
    <EditVariableModal
      setId={SET_ID}
      editPath={null}
      defaultType="sizing"
      onClose={() => {}}
    />,
    {
      setup: (doc) => {
        doc.variableStore.addSet({ id: SET_ID, name: 'Sizes', variables: {} });
      },
    },
  );
}

async function fillAndSave(user: UserEvent, name: string, value: string) {
  const nameInput = screen.getByLabelText('Name') as HTMLInputElement;
  await user.click(nameInput);
  await user.clear(nameInput);
  await user.keyboard(name);

  const valueInput = screen.getByLabelText('Value') as HTMLInputElement;
  await user.click(valueInput);
  await user.clear(valueInput);
  await user.keyboard(value);
  // Commit the autocomplete-debounced value before clicking Save —
  // otherwise the click races the 150ms blur debounce.
  await user.keyboard('{Enter}');

  await user.click(screen.getByRole('button', { name: 'Save' }));
}

describe('EditVariableModal — sizing creation flow', () => {
  afterEach(() => cleanup());

  it.each([
    ['10', '10'],
    ['10px', '10px'],
    ['1rem', '1rem'],
    ['50%', '50%'],
    ['-5px', '-5px'],
  ])('typing %j into the Value field persists source=%j', async (input, expectedSource) => {
    const { user, doc } = await openModal();

    await fillAndSave(user, 'spacingMd', input);

    const stored = doc.variableStore.getSet(SET_ID)?.variables.spacingMd;
    expect(stored?.value).toEqual({ type: 'sizing', source: expectedSource });
  });
});

const COLORS_SET = 'palette';

function seedRenamableColor(doc: WorkspaceDoc) {
  doc.variableStore.addSet({
    id: COLORS_SET,
    name: 'Palette',
    variables: {
      brand: { name: 'brand', type: 'color', value: { type: 'color', source: '#ff0000ff' } } satisfies Variable,
      cta: { name: 'cta', type: 'color', value: { type: 'color', source: '{brand}' } } satisfies Variable,
      hero: { name: 'hero', type: 'color', value: { type: 'color', source: '$brand' } } satisfies Variable,
    },
  });
}

describe('EditVariableModal — rename consumer consent', () => {
  afterEach(() => cleanup());

  it('with checkbox checked, renames consumer references too', async () => {
    const { user, doc } = await renderWithDoc(
      <EditVariableModal setId={COLORS_SET} editPath="brand" defaultType={null} onClose={() => {}} />,
      { setup: seedRenamableColor },
    );

    const nameInput = screen.getByLabelText('Name') as HTMLInputElement;
    await user.click(nameInput);
    await user.clear(nameInput);
    await user.type(nameInput, 'primary');

    const checkbox = screen.getByRole<HTMLInputElement>('checkbox', { name: /Update 2 usages/i });
    expect(checkbox.checked).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Save' }));

    const set = doc.variableStore.getSet(COLORS_SET);
    expect(set?.variables.cta?.value).toMatchObject({ source: '{primary}' });
    expect(set?.variables.hero?.value).toMatchObject({ source: '$primary' });
    // brand should have moved to primary
    expect(set?.variables.brand).toBeUndefined();
    expect(set?.variables.primary).toBeDefined();
  });

  it('with checkbox unchecked, leaves consumer references pointing at the old path', async () => {
    const { user, doc } = await renderWithDoc(
      <EditVariableModal setId={COLORS_SET} editPath="brand" defaultType={null} onClose={() => {}} />,
      { setup: seedRenamableColor },
    );

    const nameInput = screen.getByLabelText('Name') as HTMLInputElement;
    await user.click(nameInput);
    await user.clear(nameInput);
    await user.type(nameInput, 'primary');

    const checkbox = screen.getByRole<HTMLInputElement>('checkbox', { name: /Update 2 usages/i });
    await user.click(checkbox);
    await user.click(screen.getByRole('button', { name: 'Save' }));

    const set = doc.variableStore.getSet(COLORS_SET);
    expect(set?.variables.cta?.value).toMatchObject({ source: '{brand}' });
    expect(set?.variables.hero?.value).toMatchObject({ source: '$brand' });
  });

  it('hides the consent row when the name has not changed', async () => {
    await renderWithDoc(
      <EditVariableModal setId={COLORS_SET} editPath="brand" defaultType={null} onClose={() => {}} />,
      { setup: seedRenamableColor },
    );

    expect(screen.queryByLabelText(/Update .* usages/i)).toBeNull();
  });

  it('hides the consent row when the variable has zero usages', async () => {
    const { user } = await renderWithDoc(
      <EditVariableModal setId={COLORS_SET} editPath="cta" defaultType={null} onClose={() => {}} />,
      {
        setup: (doc) => {
          // Seed cta as a literal color with NO consumers (the seedRenamableColor
          // setup has cta referencing brand, which would make brand have 2 usages
          // but cta itself has 0 inbound usages). Just need a clean isolated var.
          doc.variableStore.addSet({
            id: COLORS_SET,
            name: 'Palette',
            variables: {
              cta: { name: 'cta', type: 'color', value: { type: 'color', source: '#ffaa00ff' } } satisfies Variable,
            },
          });
        },
      },
    );

    const nameInput = screen.getByLabelText('Name') as HTMLInputElement;
    await user.click(nameInput);
    await user.clear(nameInput);
    await user.type(nameInput, 'highlight');

    expect(screen.queryByLabelText(/Update .* usages/i)).toBeNull();
  });
});
