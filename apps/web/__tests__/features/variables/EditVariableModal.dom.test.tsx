/**
 * Integration test — drives the full Edit Variable modal exactly the way a
 * user does: types into Name + Value fields, picks the type, clicks Save,
 * then asserts that the variable landed in the WorkspaceDoc's variable
 * store. Reproduces the user-reported "typing 10 saves 0" flow at the
 * level the bug would actually manifest.
 */
import { describe, expect, it, afterEach } from 'vitest';
import React from 'react';
import { screen, cleanup } from '@testing-library/react';
import { EditVariableModal } from '@/features/variables/manager/components/EditVariableModal';
import { renderWithDoc } from '../../_test-utils';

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

async function fillAndSave(
  user: ReturnType<typeof import('@testing-library/user-event').default.setup>,
  name: string,
  value: string,
) {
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
