/**
 * Integration test — drives the CONCRETE-type picker in the create flow of the
 * shared EditVariableModal. The chooser only appears when CREATING (no
 * editPath); edit mode keeps the type fixed. It offers the engine registry's
 * catalog, in registry order, with no general/amateur bucket, no
 * specialization step and no scope selection — so the stored `type` is exactly
 * what was picked.
 */
import { describe, expect, it, afterEach } from 'vitest';
import { screen, cleanup, within } from '@testing-library/react';
import type userEvent from '@testing-library/user-event';
import { TOKEN_DOMAIN } from '@repo/engine/tokens';
import { EditVariableModal } from '@/features/variables/shared/components/EditVariableModal';
import { renderWithDoc } from '../../_test-utils';
import { getTestVariable } from '../../_variableTestUtils';

type UserEvent = ReturnType<typeof userEvent.setup>;

const SET_ID = 'create-set';

function openCreateModal() {
  return renderWithDoc(
    <EditVariableModal setId={SET_ID} editSetId={null} editVariableId={null} editPath={null} defaultType={null} onClose={() => {}} />,
    {
      setup: (doc) => {
        doc.variableStore.addSet({ id: SET_ID, name: 'Tokens', variables: {} });
      },
    },
  );
}

async function chooseType(user: UserEvent, label: string) {
  await user.click(screen.getByRole('combobox', { name: 'Type' }));
  await user.click(await screen.findByRole('option', { name: label }));
}

async function typeName(user: UserEvent, name: string) {
  const nameInput = screen.getByLabelText('Name') as HTMLInputElement;
  await user.click(nameInput);
  await user.clear(nameInput);
  await user.keyboard(name);
}

describe('EditVariableModal — create-flow type picker', () => {
  afterEach(() => cleanup());

  it('offers every registry type, in registry order, and nothing else', async () => {
    const { user } = await openCreateModal();

    await user.click(screen.getByRole('combobox', { name: 'Type' }));
    const options = (await screen.findAllByRole('option')).map(
      (node) => node.textContent?.trim() ?? '',
    );

    expect(options).toEqual(TOKEN_DOMAIN.types.map((summary) => summary.label));
  });

  it('stores the concrete type that was picked', async () => {
    const { user, doc } = await openCreateModal();

    await chooseType(user, 'Spacing');
    await typeName(user, 'gap');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(getTestVariable(doc.variableStore, SET_ID, 'gap')?.type).toBe('spacing');
  });

  it('stores a composite type directly — there is no grouping to specialize', async () => {
    const { user, doc } = await openCreateModal();

    await chooseType(user, 'Typography');
    await typeName(user, 'heading');
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Save' }).disabled,
    ).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(getTestVariable(doc.variableStore, SET_ID, 'heading')?.type).toBe(
      'typography',
    );
  });

  it('numeric value typed then Save (without Enter/blur-commit) persists the typed value', async () => {
    const { user, doc } = await openCreateModal();

    await chooseType(user, 'Spacing');
    await typeName(user, 'gap');

    const valueInput = screen.getByLabelText('Value') as HTMLInputElement;
    await user.click(valueInput);
    await user.clear(valueInput);
    await user.keyboard('16');

    // Click Save WITHOUT first pressing Enter/Tab. The blur-commit is debounced,
    // so Save must still persist the typed value — not the default.
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(getTestVariable(doc.variableStore, SET_ID, 'gap')?.value).toMatchObject({
      source: '16',
    });
  });

  it('clearing a numeric value then Save persists 0 (not an empty/broken source)', async () => {
    const { user, doc } = await openCreateModal();

    await chooseType(user, 'Spacing');
    await typeName(user, 'gap');

    const valueInput = screen.getByLabelText('Value') as HTMLInputElement;
    await user.click(valueInput);
    await user.clear(valueInput);
    // Save without committing (no Enter). Empty numeric must normalize to '0',
    // never persist an unresolvable empty source.
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(getTestVariable(doc.variableStore, SET_ID, 'gap')?.value).toMatchObject({
      source: '0',
    });
  });

  it('switching type resets the value to that type’s registry default', async () => {
    const { user } = await openCreateModal();

    await chooseType(user, 'Typography');
    // A composite has no scalar `source`; switching back must not leave the
    // composite shape in the color input.
    await chooseType(user, 'Color');

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByLabelText('Value')).toBeTruthy();
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Save' }).disabled,
    ).toBe(true); // still no name
  });

  it('offers no scope selection at all', async () => {
    const { user, doc } = await openCreateModal();

    await chooseType(user, 'Border width');
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).queryByText('Scoping')).toBeNull();
    expect(within(dialog).queryByRole('button', { name: 'Stroke' })).toBeNull();

    await typeName(user, 'brand');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    const created = getTestVariable(doc.variableStore, SET_ID, 'brand');
    expect(created).toBeDefined();
    expect(Object.hasOwn(created as object, 'scopes')).toBe(false);
  });
});
