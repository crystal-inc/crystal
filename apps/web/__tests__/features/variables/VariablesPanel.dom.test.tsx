/**
 * Integration test for the simple inline `VariablesPanel` (Variables 2.0 — the
 * placement-agnostic view that reuses the shared variables core).
 *
 * Trophy-style: a real `WorkspaceDoc` via `renderWithDoc`, driven the way a
 * user would, asserting on the variable store / rendered list rather than
 * callback spies. The panel calls `useVariableManagerVisibility`, so the
 * harness supplies a real visibility provider and a tiny consumer that exposes
 * `open` so the pop-out toggle can be asserted without mounting the advanced
 * modal.
 */
import { describe, expect, it, afterEach } from 'vitest';
import React from 'react';
import { screen, cleanup } from '@testing-library/react';
import type { Variable } from '@repo/engine/variables';
import type { WorkspaceDoc } from '@repo/workspace';
import {
  VariableManagerVisibilityProvider,
  useVariableManagerVisibility,
  useVariableManagerVisibilityValue,
} from '@/features/variables/manager/hooks/useVariableManagerVisibility';
import { VariablesPanel } from '@/features/variables/panel';
import { renderWithDoc } from '../../_test-utils';

/**
 * The active set the panel picks is the FIRST set in the store — the seeded
 * `global` set a fresh doc cold-boots with (its id is a random `set-<uuid>`).
 * We capture that real id during setup so assertions read the same set the
 * panel renders, then seed a token into it.
 */
let activeSetId = '';

function seedSet(doc: WorkspaceDoc) {
  activeSetId = doc.variableStore.getSets().keys().next().value ?? '';
  doc.variableStore.setVariable(activeSetId, 'color.brand', {
    name: 'color.brand',
    type: 'color',
    value: { type: 'color', source: '#ff0000ff' },
  } satisfies Variable);
}

/** Exposes the visibility `open` flag so the pop-out toggle is observable. */
function VisibilityProbe() {
  const { open } = useVariableManagerVisibility();
  return <div>manager open: {open ? 'yes' : 'no'}</div>;
}

function Harness() {
  const visibility = useVariableManagerVisibilityValue();
  return (
    <VariableManagerVisibilityProvider value={visibility}>
      <VisibilityProbe />
      <VariablesPanel />
    </VariableManagerVisibilityProvider>
  );
}

function renderPanel() {
  return renderWithDoc(<Harness />, { setup: seedSet });
}

describe('VariablesPanel — simple inline shell', () => {
  afterEach(() => cleanup());

  it('lists a seeded token from the active set', async () => {
    await renderPanel();
    // The row's accessible name is "<leafName><valuePreview>" — match the leaf
    // prefix so the assertion stays robust to the value-preview suffix.
    expect(screen.getByRole('button', { name: /^brand/ })).toBeTruthy();
  });

  it('"New token" opens the create modal with the general-type chooser', async () => {
    const { user } = await renderPanel();

    await user.click(screen.getByRole('button', { name: /New token/i }));

    // The modal header + the general chooser (every top-level bucket) appear.
    expect(await screen.findByText('New Variable')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Number' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Color' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Combination' })).toBeTruthy();
  });

  it('creating a Number→Spacing token stores type=spacing and shows a Spacing group', async () => {
    const { user, doc } = await renderPanel();

    await user.click(screen.getByRole('button', { name: /New token/i }));

    await user.click(screen.getByRole('button', { name: 'Number' }));
    await user.click(screen.getByRole('button', { name: 'Spacing' }));

    const nameInput = screen.getByLabelText('Name') as HTMLInputElement;
    await user.click(nameInput);
    await user.clear(nameInput);
    await user.keyboard('space.gap');

    await user.click(screen.getByRole('button', { name: 'Save' }));

    const stored = doc.variableStore.getVariable(activeSetId, 'space.gap');
    expect(stored?.type).toBe('spacing');

    // A "Spacing" type group now appears in the list with the new token (the
    // row name is "<leafName><valuePreview>" — match the leaf prefix).
    expect(await screen.findByText('Spacing')).toBeTruthy();
    expect(screen.getByRole('button', { name: /^gap/ })).toBeTruthy();
  });

  it('per-group "+" seeds that group\'s specific type (Color)', async () => {
    const { user } = await renderPanel();

    // The seeded color token gives us a "Color" group with a per-group add.
    await user.click(screen.getByRole('button', { name: 'Add Color variable' }));

    // Create modal opens in create mode (general chooser visible) with Color
    // preselected — no specialize chips for a leaf type.
    expect(await screen.findByText('New Variable')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Spacing' })).toBeNull();
  });

  it('pop-out toggles the advanced manager visibility', async () => {
    const { user } = await renderPanel();

    expect(screen.getByText('manager open: no')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: /open in manager|pop.?out|expand/i }));

    expect(await screen.findByText('manager open: yes')).toBeTruthy();
  });
});
