/**
 * Positioning — the Token editor positions itself via the Floating UI overlay
 * subsystem (offset/flip/shift/size), the same mechanism as the colour picker:
 * it portals to <body>, is Floating-UI-positioned, and the `size` middleware
 * keeps the whole card on-screen. Exact geometry is not measurable under jsdom
 * (no layout); here we lock that the editor mounts as a positioned floating
 * card both WITH a trigger anchor and with the no-anchor fallback.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import { createTarget, renderTokenEditor } from './_tokenEditorHarness';

const SET_ID = 'anchor-set';

function renderEditor(anchor: DOMRect | null) {
  return renderTokenEditor(createTarget({ anchor }), {
    setup: (doc) => {
      doc.tokenStore.addSet({ id: SET_ID, name: 'Tokens', tokens: {} });
    },
  });
}

/** The Floating-UI floating element — the dialog itself or a positioned ancestor. */
function getFloatingContainer(): HTMLElement {
  let el: HTMLElement | null = screen.getByRole('dialog', {
    name: 'New Token',
  });
  while (el) {
    if (el.style.position === 'absolute' || el.style.position === 'fixed')
      return el;
    el = el.parentElement;
  }
  throw new Error('No Floating-UI-positioned container found');
}

describe('Token editor — overlay positioning', () => {
  afterEach(() => cleanup());

  it('mounts as a Floating-UI-positioned card when given a trigger anchor', async () => {
    await renderEditor(new DOMRect(100, 100, 0, 0));

    const container = getFloatingContainer();
    expect(['absolute', 'fixed']).toContain(container.style.position);
    expect(container.className).not.toContain('items-center');
    expect(screen.getByRole('button', { name: 'Create' })).toBeTruthy();
    expect(screen.getByLabelText('Name')).toBeTruthy();
  });

  it('mounts via the no-anchor fallback (still a positioned floating card)', async () => {
    await renderEditor(null);

    const container = getFloatingContainer();
    expect(['absolute', 'fixed']).toContain(container.style.position);
    expect(screen.getByRole('button', { name: 'Create' })).toBeTruthy();
  });
});
