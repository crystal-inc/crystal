/**
 * Integration test — drives the general→specialize TYPE PICKER in the create
 * flow of the shared EditVariableModal. The chooser only appears when CREATING
 * (no editPath); edit mode keeps the type fixed. Asserts the STORED variable
 * `type` reflects the funnel choice: an unspecialized umbrella stores its
 * defaultType, a specialized one stores the child type, and a grouping gates
 * Save until a child is chosen.
 */
import { describe, expect, it, afterEach } from 'vitest';
import React from 'react';
import { screen, cleanup } from '@testing-library/react';
import type userEvent from '@testing-library/user-event';
import { EditVariableModal } from '@/features/variables/shared/components/EditVariableModal';
import { renderWithDoc } from '../../_test-utils';

type UserEvent = ReturnType<typeof userEvent.setup>;

const SET_ID = 'create-set';

function openCreateModal() {
  return renderWithDoc(
    <EditVariableModal setId={SET_ID} editPath={null} defaultType={null} onClose={() => {}} />,
    {
      setup: (doc) => {
        doc.variableStore.addSet({ id: SET_ID, name: 'Tokens', variables: {} });
      },
    },
  );
}

async function typeName(user: UserEvent, name: string) {
  const nameInput = screen.getByLabelText('Name') as HTMLInputElement;
  await user.click(nameInput);
  await user.clear(nameInput);
  await user.keyboard(name);
}

describe('EditVariableModal — create-flow type picker', () => {
  afterEach(() => cleanup());

  it('Number left unspecialized stores type=number', async () => {
    const { user, doc } = await openCreateModal();

    await user.click(screen.getByRole('button', { name: 'Number' }));
    await typeName(user, 'gap');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    const stored = doc.variableStore.getVariable(SET_ID, 'gap');
    expect(stored?.type).toBe('number');
  });

  it('Number specialized to Spacing stores type=spacing', async () => {
    const { user, doc } = await openCreateModal();

    await user.click(screen.getByRole('button', { name: 'Number' }));
    await user.click(screen.getByRole('button', { name: 'Spacing' }));
    await typeName(user, 'gap');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    const stored = doc.variableStore.getVariable(SET_ID, 'gap');
    expect(stored?.type).toBe('spacing');
  });

  it('Combination gates Save until a child is chosen; choosing Typography stores type=typography', async () => {
    const { user, doc } = await openCreateModal();

    await user.click(screen.getByRole('button', { name: 'Combination' }));
    await typeName(user, 'heading');

    // Save is disabled while no child is chosen — a grouping has no generic value.
    const saveBtn = screen.getByRole<HTMLButtonElement>('button', { name: 'Save' });
    expect(saveBtn.disabled).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Typography' }));
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save' }).disabled).toBe(false);

    await user.click(screen.getByRole('button', { name: 'Save' }));

    const stored = doc.variableStore.getVariable(SET_ID, 'heading');
    expect(stored?.type).toBe('typography');
  });

  it('numeric value typed then Save (without Enter/blur-commit) persists the typed value', async () => {
    const { user, doc } = await openCreateModal();

    await user.click(screen.getByRole('button', { name: 'Number' }));
    await user.click(screen.getByRole('button', { name: 'Spacing' }));
    await typeName(user, 'gap');

    const valueInput = screen.getByLabelText('Value') as HTMLInputElement;
    await user.click(valueInput);
    await user.clear(valueInput);
    await user.keyboard('16');

    // Click Save WITHOUT first pressing Enter/Tab. The blur-commit is debounced,
    // so Save must still persist the typed value — not the default.
    await user.click(screen.getByRole('button', { name: 'Save' }));

    const stored = doc.variableStore.getVariable(SET_ID, 'gap');
    expect(stored?.value).toMatchObject({ source: '16' });
  });

  it('Color shows no specialize control and stores type=color', async () => {
    const { user, doc } = await openCreateModal();

    await user.click(screen.getByRole('button', { name: 'Color' }));

    // Leaf types have no specialization — no child chips appear.
    expect(screen.queryByRole('button', { name: 'Spacing' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Typography' })).toBeNull();

    await typeName(user, 'brand');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    const stored = doc.variableStore.getVariable(SET_ID, 'brand');
    expect(stored?.type).toBe('color');
  });
});
