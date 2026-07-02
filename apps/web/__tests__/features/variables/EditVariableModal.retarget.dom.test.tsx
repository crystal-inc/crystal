/**
 * The modal takes `editPath` / `defaultType` as PROPS, but `useVariableDraft`
 * seeds its state from `init` at MOUNT only. Re-targeting (host re-points it at
 * another variable — edit A → edit B) is therefore a REMOUNT: the call sites
 * (`VariablesView` / `VariableManager`) key the modal on its target
 * (`edit:<path>` / `new:<type>`), so a new target mounts a fresh draft — React's
 * reset-with-key, no effect choreography. This test mirrors that keying and
 * locks the contract: a keyed re-render reflects the new target.
 */
import { describe, expect, it, afterEach, vi } from 'vitest';
import React from 'react';
import { screen, cleanup } from '@testing-library/react';
import type { Variable } from '@repo/engine/variables';
import type { WorkspaceDoc } from '@repo/workspace';
import { EditVariableModal } from '@/features/variables/shared/components/EditVariableModal';
import { renderWithDoc } from '../../_test-utils';

const SET_ID = 'retarget-set';

/** The target key the call sites compute (VariablesView / VariableManager). */
const targetKey = (editPath: string | null, defaultType: string | null) =>
  editPath !== null ? `edit:${editPath}` : `new:${defaultType}`;

function seed(doc: WorkspaceDoc) {
  doc.variableStore.addSet({
    id: SET_ID,
    name: 'Tokens',
    variables: {
      alpha: { name: 'alpha', type: 'color', value: { type: 'color', source: '#ff0000ff' } },
      beta: { name: 'beta', type: 'color', value: { type: 'color', source: '#00ff00ff' } },
    } satisfies Record<string, Variable>,
  });
}

describe('EditVariableModal — re-targets via key remount', () => {
  afterEach(() => cleanup());

  it('editPath alpha → beta updates the Name field (reset-with-key)', async () => {
    const onClose = vi.fn();
    const { rerender } = await renderWithDoc(
      <EditVariableModal
        key={targetKey('alpha', null)}
        setId={SET_ID}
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
        key={targetKey('beta', null)}
        setId={SET_ID}
        editPath="beta"
        defaultType={null}
        onClose={onClose}
      />,
    );

    expect(nameValue()).toBe('beta');
  });
});
