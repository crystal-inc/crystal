/**
 * Positioning test — the shared EditVariableModal opens CENTERED when no
 * `anchor` is given (a blocking modal) and ANCHORED near its trigger when an
 * `anchor` is provided (a draggable panel positioned via inline left/top).
 * The anchor is clamped to the viewport, but a small in-bounds point lands
 * unchanged — so the inline style is a robust, non-brittle signal of mode.
 */
import { describe, expect, it, afterEach } from 'vitest';
import React from 'react';
import { screen, cleanup } from '@testing-library/react';
import { EditVariableModal } from '@/features/variables/shared/components/EditVariableModal';
import { renderWithDoc } from '../../_test-utils';

const SET_ID = 'anchor-set';

function renderModal(anchor?: { x: number; y: number }) {
  return renderWithDoc(
    <EditVariableModal setId={SET_ID} editPath={null} defaultType={null} onClose={() => {}} anchor={anchor} />,
    {
      setup: (doc) => {
        doc.variableStore.addSet({ id: SET_ID, name: 'Tokens', variables: {} });
      },
    },
  );
}

/**
 * The dialog's positioned `fixed` container. jsdom doesn't apply Tailwind, so
 * `position: fixed` lives in the className (`fixed …`), not in computed style —
 * detect it by the `fixed` class token rather than `getComputedStyle`.
 */
function getPositionedContainer(): HTMLElement {
  const heading = screen.getByText('New Variable');
  let el: HTMLElement | null = heading;
  while (el) {
    if (el.classList.contains('fixed')) return el;
    el = el.parentElement;
  }
  throw new Error('No fixed-positioned dialog container found');
}

describe('EditVariableModal — anchoring', () => {
  afterEach(() => cleanup());

  it('with no anchor renders the centered wrapper (no inline left/top)', async () => {
    await renderModal(undefined);

    const container = getPositionedContainer();
    // Centered mode: the fixed wrapper is the flex centering layer — it has
    // inset-0 and the centering classes, and no inline left/top.
    expect(container.style.left).toBe('');
    expect(container.style.top).toBe('');
    expect(container.className).toContain('items-center');
    expect(container.className).toContain('justify-center');
  });

  it('with an in-bounds anchor renders anchored (inline left/top, no centering wrapper)', async () => {
    await renderModal({ x: 100, y: 100 });

    const container = getPositionedContainer();
    // Anchored mode: the fixed container carries inline left/top from the
    // (clamped) anchor and is NOT the centered flex wrapper.
    expect(container.style.left).toBe('100px');
    expect(container.style.top).toBe('100px');
    expect(container.className).not.toContain('items-center');
    expect(container.className).not.toContain('justify-center');
  });
});
