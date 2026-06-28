/**
 * Integration test for `VariablesExpandable` — the Assets-tab entry that is a
 * branded gradient rectangle when collapsed and EXPANDS IN PLACE into the
 * variables card when clicked.
 *
 * Trophy-style: a real `WorkspaceDoc` via `renderWithDoc`, driven the way a user
 * would. The deep drill-down (List → Edit → Type-picker) is already covered by
 * `VariablesView.dom.test.tsx`, so this stays focused on the collapse ↔ expand
 * toggle: collapsed shows only the "Variables" trigger; clicking it reveals the
 * list; ✕ collapses back to the trigger.
 *
 * The expanded card needs a manager-visibility provider (its ⤢ pop-out calls
 * `useVariableManagerVisibility().toggle`), so the render wraps the subject in
 * the provider with a default visibility value.
 */
import { describe, expect, it, afterEach, beforeAll, afterAll } from 'vitest';
import React from 'react';
import { screen, cleanup, waitFor } from '@testing-library/react';
import { MotionGlobalConfig } from 'framer-motion';
import type { Variable } from '@repo/engine/variables';
import type { WorkspaceDoc } from '@repo/workspace';
import { VariablesExpandable } from '@/features/variables/panel';
import {
  VariableManagerVisibilityProvider,
  useVariableManagerVisibilityValue,
} from '@/features/variables/manager/hooks/useVariableManagerVisibility';
import { renderWithDoc } from '../../_test-utils';

/**
 * The expand/collapse is a framer-motion `AnimatePresence` spring. In jsdom its
 * rAF-driven exit can stall indefinitely under parallel CPU load, leaving the
 * collapsed card's DOM mounted past any reasonable `waitFor`. We test the
 * collapse CONTRACT (trigger returns, list unmounts), not the tween — so skip
 * animations for this file only, keeping exits synchronous and deterministic.
 * Scoped here (not global) so the `ViewStackView` animation tests are untouched.
 */
beforeAll(() => {
  MotionGlobalConfig.skipAnimations = true;
});
afterAll(() => {
  MotionGlobalConfig.skipAnimations = false;
});

function seedSet(doc: WorkspaceDoc) {
  const setId = doc.variableStore.getSets().keys().next().value ?? '';
  doc.variableStore.setVariable(setId, 'color.brand', {
    name: 'color.brand',
    type: 'color',
    value: { type: 'color', source: '#ff0000ff' },
  } satisfies Variable);
}

/** Wraps the subject in the manager-visibility provider it depends on. */
function Subject() {
  const visibility = useVariableManagerVisibilityValue();
  return (
    <VariableManagerVisibilityProvider value={visibility}>
      <VariablesExpandable />
    </VariableManagerVisibilityProvider>
  );
}

function renderExpandable() {
  return renderWithDoc(<Subject />, { setup: seedSet });
}

describe('VariablesExpandable — collapse ↔ expand in place', () => {
  afterEach(() => cleanup());

  it('collapsed: shows a "Variables" trigger, NOT the list', async () => {
    await renderExpandable();

    expect(screen.getByRole('button', { name: 'Variables' })).toBeTruthy();
    // The list (and its "New variable" action / seeded row) is not mounted yet.
    expect(screen.queryByRole('button', { name: /New variable/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /^brand/ })).toBeNull();
  });

  it('clicking the trigger expands IN PLACE and reveals the list', async () => {
    const { user } = await renderExpandable();

    await user.click(screen.getByRole('button', { name: 'Variables' }));

    // The card's content appears (the list's "New variable" action + seeded row).
    expect(await screen.findByRole('button', { name: /New variable/i })).toBeTruthy();
    expect(await screen.findByRole('button', { name: /^brand/ })).toBeTruthy();
  });

  it('✕ collapses back to the gradient trigger (list hidden again)', async () => {
    const { user } = await renderExpandable();

    await user.click(screen.getByRole('button', { name: 'Variables' }));
    await screen.findByRole('button', { name: /New variable/i });

    await user.click(screen.getByRole('button', { name: 'Close' }));

    // The collapsed trigger returns synchronously (it has no exit animation).
    expect(screen.getByRole('button', { name: 'Variables' })).toBeTruthy();

    // The card's content unmounts after its `AnimatePresence` exit spring, which
    // can run >1s under parallel CPU load — wait for the steady state.
    await waitFor(
      () => expect(screen.queryByRole('button', { name: /New variable/i })).toBeNull(),
      { timeout: 3000 },
    );
  });
});
