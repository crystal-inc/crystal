import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { page } from '@vitest/browser/context';
import { EditorModeSwitch } from '@/features/editor/templates/primary/EditorModeSwitch';

it('uses the canvas header width and keeps a way back to Design on narrow headers', async () => {
  await page.viewport(1400, 800);
  const header = document.createElement('div');
  header.setAttribute('data-editor-canvas-titlebar', '');
  header.style.width = '1000px';
  document.body.append(header);
  const root = createRoot(header);
  const onChange = vi.fn();
  const render = (mode: 'design' | 'code') => {
    flushSync(() =>
      root.render(createElement(EditorModeSwitch, { mode, onChange })),
    );
  };
  const visible = (element: Element) => element.getBoundingClientRect().width > 0;
  try {
    render('design');
    const group = header.querySelector('[role=group]')!;
    const design = header.querySelector<HTMLButtonElement>('button')!;
    const code = header.querySelector<HTMLButtonElement>('button:last-child')!;
    expect(visible(group)).toBe(true);
    expect(visible(design)).toBe(true);
    expect(visible(code)).toBe(true);

    header.style.width = '899px';
    await expect.poll(() => visible(group)).toBe(false);
    render('code');
    await expect.poll(() => visible(group)).toBe(true);
    expect(visible(design)).toBe(true);
    expect(visible(code)).toBe(false);
    design.click();
    expect(onChange).toHaveBeenCalledExactlyOnceWith('design');

    header.style.width = '900px';
    await expect.poll(() => visible(code)).toBe(true);
  } finally {
    flushSync(() => root.unmount());
    header.remove();
  }
});
