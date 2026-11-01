import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { page } from '@vitest/browser/context';
import { Panel, type PanelContextValue } from '@/shared/panel';
import { PanelContext } from '@/shared/panel/context/PanelContext';

it('keeps the page clickable after the browser releases a resize handle capture', async () => {
  const container = document.createElement('div');
  const style = document.createElement('style');
  // Browser tests do not compile the app's Tailwind utilities.
  style.textContent =
    '[role="separator"] { position:fixed; left:20px; top:20px; width:20px; height:50px; }';
  document.head.append(style);
  document.body.append(container);
  const root = createRoot(container);
  const ended = vi.fn();
  const clicked = vi.fn();
  const lost = vi.fn();
  const value: PanelContextValue = {
    state: {
      collapsed: false,
      size: 240,
      side: 'left',
      offset: 0,
      topOffset: 0,
    },
    actions: { toggle: vi.fn(), resize: vi.fn(), endResize: ended },
    meta: { minSize: 100, maxSize: 600 },
  };
  flushSync(() =>
    root.render(
      createElement(
        PanelContext,
        { value },
        createElement(
          'div',
          {
            onGotPointerCapture: (event) => {
              if (event.target instanceof HTMLElement)
                event.target.releasePointerCapture(event.pointerId);
            },
            onLostPointerCapture: lost,
          },
          createElement(Panel.ResizeHandle),
          createElement(
            'button',
            {
              style: { position: 'fixed', left: 100, top: 100 },
              onClick: clicked,
            },
            'Outside control',
          ),
        ),
      ),
    ),
  );
  try {
    await page.getByRole('separator', { name: 'Resize panel' }).click();
    expect(lost).toHaveBeenCalledTimes(1);
    expect(ended).toHaveBeenCalledTimes(1);
    await page.getByRole('button', { name: 'Outside control' }).click();
    expect(clicked).toHaveBeenCalledTimes(1);
    expect(document.body.style.userSelect).not.toBe('none');
  } finally {
    flushSync(() => root.unmount());
    container.remove();
    style.remove();
  }
});
