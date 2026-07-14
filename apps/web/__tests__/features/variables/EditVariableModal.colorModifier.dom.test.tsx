/**
 * Integration test — drives the full Edit Variable modal for a color
 * variable that already has a modifier, types into the modifier's Amount
 * field, asserts the new source string lands in the WorkspaceDoc's variable
 * store. References go through verbatim so the engine resolves them at read
 * time; out-of-range numbers and garbage are rejected by the parser.
 */
import { describe, expect, it, afterEach } from 'vitest';
import React from 'react';
import { screen, cleanup } from '@testing-library/react';
import { parseVariableId, type ColorModifier } from '@repo/engine/variables';
import { EditVariableModal } from '@/features/variables/shared/components/EditVariableModal';
import { renderWithDoc } from '../../_test-utils';
import { addTestSet, getTestVariable } from '../../_variableTestUtils';
import type { WorkspaceDoc } from '@repo/workspace';

const SET_ID = 'colors';
const VAR_PATH = 'brand';
const VAR_ID = parseVariableId('var-brand-modifier');

const SEED_MODIFIER: ColorModifier = { type: 'alpha', value: '0.5', space: 'srgb' };

function openModalWithModifier() {
  return renderWithDoc(
    <EditVariableModal
      setId={SET_ID}
      editSetId={SET_ID}
      editVariableId={VAR_ID}
      editPath={VAR_PATH}
      defaultType="color"
      onClose={() => {}}
    />,
    {
      setup: (doc) => {
        addTestSet(doc.variableStore, {
          id: SET_ID,
          name: 'Colors',
          variables: {
            [VAR_PATH]: {
              id: VAR_ID,
              name: VAR_PATH,
              type: 'color',
              value: { type: 'color', source: '#ff0000ff', modifier: SEED_MODIFIER },
            },
          },
        });
      },
    },
  );
}

function readModifier(doc: WorkspaceDoc) {
  const variable = getTestVariable(doc.variableStore, SET_ID, VAR_PATH);
  return variable?.value.type === 'color' ? variable.value.modifier : undefined;
}

describe('EditVariableModal — color modifier Amount field', () => {
  afterEach(() => cleanup());

  it('typing a number in 0–1 persists it as the modifier source string', async () => {
    const { user, doc } = await openModalWithModifier();

    const amount = screen.getByLabelText('Amount') as HTMLInputElement;
    await user.click(amount);
    await user.clear(amount);
    await user.type(amount, '0.8');
    await user.keyboard('{Enter}');

    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(readModifier(doc)).toEqual({ ...SEED_MODIFIER, value: '0.8' });
  });

  it('typing a {variable} reference persists the source string verbatim', async () => {
    const { user, doc } = await openModalWithModifier();

    const amount = screen.getByLabelText('Amount') as HTMLInputElement;
    await user.click(amount);
    await user.clear(amount);
    // userEvent treats `{` as a special-key opener; `{{` types a literal `{`.
    await user.type(amount, '{{opacity.hover}');
    await user.keyboard('{Enter}');

    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(readModifier(doc)).toEqual({ ...SEED_MODIFIER, value: '{opacity.hover}' });
  });

  it('typing a $reference (DTCG-style) persists the source string verbatim', async () => {
    const { user, doc } = await openModalWithModifier();

    const amount = screen.getByLabelText('Amount') as HTMLInputElement;
    await user.click(amount);
    await user.clear(amount);
    await user.type(amount, '$opacity.hover');
    await user.keyboard('{Enter}');

    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(readModifier(doc)).toEqual({ ...SEED_MODIFIER, value: '$opacity.hover' });
  });

  it('out-of-range numbers do not commit — modifier in store is unchanged', async () => {
    const { user, doc } = await openModalWithModifier();

    const amount = screen.getByLabelText('Amount') as HTMLInputElement;
    await user.click(amount);
    await user.clear(amount);
    await user.type(amount, '2');
    await user.keyboard('{Enter}');

    expect(amount.getAttribute('aria-invalid')).toBe('true');
    expect(readModifier(doc)).toEqual(SEED_MODIFIER);
  });

  it('garbage text does not commit — modifier in store is unchanged', async () => {
    const { user, doc } = await openModalWithModifier();

    const amount = screen.getByLabelText('Amount') as HTMLInputElement;
    await user.click(amount);
    await user.clear(amount);
    await user.type(amount, 'abc');
    await user.keyboard('{Enter}');

    expect(amount.getAttribute('aria-invalid')).toBe('true');
    expect(readModifier(doc)).toEqual(SEED_MODIFIER);
  });
});
