/**
 * The modal takes `editPath` / `defaultType` as PROPS, but `useVariableDraft`
 * seeds its state from `init` at MOUNT only. So the modal must reflect a later
 * prop change (host re-points it at another variable WITHOUT unmounting — edit A
 * → edit B) by re-targeting the draft via `reset`. This test locks that
 * contract: without the wiring, the form would keep showing the first target.
 */
import { describe, expect, it, afterEach, vi } from 'vitest';
import React from 'react';
import { screen, cleanup } from '@testing-library/react';
import type { Variable } from '@repo/engine/variables';
import type { WorkspaceDoc } from '@repo/workspace';
import { EditVariableModal } from '@/features/variables/shared/components/EditVariableModal';
import { renderWithDoc } from '../../_test-utils';

const SET_ID = 'retarget-set';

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

describe('EditVariableModal — re-targets on editPath prop change (no unmount)', () => {
  afterEach(() => cleanup());

  it('editPath alpha → beta updates the Name field (reset wired to props)', async () => {
    const onClose = vi.fn();
    const { rerender } = await renderWithDoc(
      <EditVariableModal setId={SET_ID} editPath="alpha" defaultType={null} onClose={onClose} />,
      { setup: seed },
    );

    const nameValue = () => (screen.getByLabelText('Name') as HTMLInputElement).value;
    expect(nameValue()).toBe('alpha');

    rerender(
      <EditVariableModal setId={SET_ID} editPath="beta" defaultType={null} onClose={onClose} />,
    );

    expect(nameValue()).toBe('beta');
  });
});
