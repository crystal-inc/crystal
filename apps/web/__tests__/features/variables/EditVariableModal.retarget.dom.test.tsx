/**
 * The modal takes `editPath` / `defaultType` as PROPS, but `useVariableDraft`
 * seeds its state from `init` at MOUNT only. Re-targeting (host re-points it at
 * another variable — edit A → edit B) is therefore a REMOUNT: the call sites
 * (`VariablesView` / `VariableManager`) key the modal on its target
 * (the serialized launch set / ID / path tuple), so a new target mounts a fresh draft — React's
 * reset-with-key, no effect choreography. This test mirrors that keying and
 * locks the contract: a keyed re-render reflects the new target.
 */
import { describe, expect, it, afterEach, vi } from 'vitest';
import React from 'react';
import { screen, cleanup } from '@testing-library/react';
import { parseVariableId, type Variable, type VariableId } from '@repo/engine/variables';
import type { WorkspaceDoc } from '@repo/workspace';
import { EditVariableModal } from '@/features/variables/shared/components/EditVariableModal';
import { renderWithDoc } from '../../_test-utils';
import { addTestSet } from '../../_variableTestUtils';

const SET_ID = 'retarget-set';
const ALPHA_ID = parseVariableId('var-alpha');
const BETA_ID = parseVariableId('var-beta');

/** The target key the call sites compute (VariablesView / VariableManager). */
const targetKey = (
  editSetId: string | null,
  editVariableId: VariableId | null,
  editPath: string | null,
  defaultType: string | null,
) => JSON.stringify(editVariableId !== null
  ? ['edit', editSetId, editVariableId, editPath]
  : ['new', defaultType]);

function seed(doc: WorkspaceDoc) {
  addTestSet(doc.variableStore, {
    id: SET_ID,
    name: 'Tokens',
    variables: {
      alpha: { id: ALPHA_ID, name: 'alpha', type: 'color', value: { type: 'color', source: '#ff0000ff' } },
      beta: { id: BETA_ID, name: 'beta', type: 'color', value: { type: 'color', source: '#00ff00ff' } },
    } satisfies Record<string, Variable>,
  });
}

describe('EditVariableModal — re-targets via key remount', () => {
  afterEach(() => cleanup());

  it('editPath alpha → beta updates the Name field (reset-with-key)', async () => {
    const onClose = vi.fn();
    const { rerender } = await renderWithDoc(
      <EditVariableModal
        key={targetKey(SET_ID, ALPHA_ID, 'alpha', null)}
        setId={SET_ID}
        editSetId={SET_ID}
        editVariableId={ALPHA_ID}
        editPath="alpha"
        defaultType={null}
        onClose={onClose}
      />,
      { setup: seed },
    );

    const nameValue = () => (screen.getByLabelText('Name') as HTMLInputElement).value;
    expect(nameValue()).toBe('alpha');

    // Same modal, new target key → React remounts it and useVariableDraft
    // re-seeds from the new `editPath`.
    rerender(
      <EditVariableModal
        key={targetKey(SET_ID, BETA_ID, 'beta', null)}
        setId={SET_ID}
        editSetId={SET_ID}
        editVariableId={BETA_ID}
        editPath="beta"
        defaultType={null}
        onClose={onClose}
      />,
    );

    expect(nameValue()).toBe('beta');
  });
});
