import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import { OverflowFadeText } from '@repo/ui-kit/layout/OverflowFadeText';

it('fades clipped text at the correct edge and leaves text color and fitting labels intact', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const label = 'A long property or token name';

  try {
    flushSync(() =>
      root.render([
        createElement(
          OverflowFadeText,
          { key: 'panel', style: { width: 80 } },
          label,
        ),
        createElement(
          OverflowFadeText,
          {
            key: 'token',
            align: 'end',
            style: { width: 80, color: '#ff8899', background: '#38303c' },
          },
          label,
        ),
      ]),
    );

    const panel = container.children[0] as HTMLElement;
    const token = container.children[1] as HTMLElement;
    expect(panel.textContent).toBe(label);
    expect(token.textContent).toBe(label);
    expect(getComputedStyle(panel).textOverflow).toBe('clip');
    expect(getComputedStyle(panel).maskImage).toContain('to right');
    expect(getComputedStyle(token).maskImage).toContain('to left');
    expect(getComputedStyle(token).color).toBe('rgb(255, 136, 153)');
    expect(token.firstElementChild?.getBoundingClientRect().right).toBeCloseTo(
      token.getBoundingClientRect().right,
    );

    token.style.width = '500px';
    await expect.poll(() => getComputedStyle(token).maskImage).toBe('none');
  } finally {
    root.unmount();
    container.remove();
  }
});
