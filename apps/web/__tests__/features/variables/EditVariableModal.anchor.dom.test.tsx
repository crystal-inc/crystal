/**
 * Positioning test — the shared EditVariableModal positions itself via the
 * Floating UI overlay subsystem (offset/flip/shift/size), the SAME mechanism as
 * the colour picker: it portals to <body>, is Floating-UI-positioned, and the
 * `size` middleware caps its height + keeps the whole sheet on-screen. Exact
 * on-screen geometry isn't measurable under jsdom (no layout) — that's verified
 * visually via Playwright. Here we lock that the modal mounts as a positioned
 * floating sheet (never a blocking centered modal) both WITH a trigger anchor
 * and with the no-anchor fallback.
 */
import { describe, expect, it, afterEach } from 'vitest';
import React from 'react';
import { screen, cleanup } from '@testing-library/react';
import { EditVariableModal } from '@/features/variables/shared/components/EditVariableModal';
import { renderWithDoc } from '../../_test-utils';

const SET_ID = 'anchor-set';

function renderModal(anchor?: { x: number; y: number }) {
  return renderWithDoc(
    <EditVariableModal setId={SET_ID} editSetId={null} editVariableId={null} editPath={null} defaultType={null} onClose={() => {}} anchor={anchor} />,
    {
      setup: (doc) => {
        doc.variableStore.addSet({ id: SET_ID, name: 'Tokens', variables: {} });
      },
    },
  );
}

/** The Floating-UI floating element — the positioned ancestor of the heading. */
function getFloatingContainer(): HTMLElement {
  let el: HTMLElement | null = screen.getByText('New Variable');
  while (el) {
    if (el.style.position === 'absolute' || el.style.position === 'fixed') return el;
    el = el.parentElement;
  }
  throw new Error('No Floating-UI-positioned container found');
}

describe('EditVariableModal — overlay positioning', () => {
  afterEach(() => cleanup());

  it('mounts as a Floating-UI-positioned sheet when given a trigger anchor', async () => {
    await renderModal({ x: 100, y: 100 });

    const container = getFloatingContainer();
    // Positioned by Floating UI (absolute/fixed) — NOT a centered flex wrapper.
    expect(['absolute', 'fixed']).toContain(container.style.position);
    expect(container.className).not.toContain('items-center');
    // The create flow is fully present and functional.
    expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Number' })).toBeTruthy();
  });

  it('mounts via the no-anchor fallback (still a positioned floating sheet)', async () => {
    await renderModal(undefined);

    const container = getFloatingContainer();
    expect(['absolute', 'fixed']).toContain(container.style.position);
    expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy();
  });
});
