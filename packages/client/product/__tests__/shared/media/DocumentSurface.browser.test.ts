import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { page } from '@vitest/browser/context';
import { expect, it, vi } from 'vitest';
import { DocumentSurface } from '@/shared/file-preview/DocumentSurface';

it('closes from exposed document background, but not content or a selection ending outside it', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const close = vi.fn();
  const props = {
    onClose: close,
    children: createElement('button', {}, 'Document content'),
  };
  flushSync(() => root.render(createElement(DocumentSurface, props)));
  const viewport = page
    .getByRole('group', { name: 'Document viewport' })
    .element() as HTMLElement;
  viewport.style.cssText =
    'position:fixed;left:0;top:100px;width:400px;height:300px;overflow:auto';
  const extent = viewport.firstElementChild!;
  const click = (start: Element, end = start) => {
    start.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    end.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  };
  try {
    await page.getByRole('button', { name: 'Zoom out', exact: true }).click();
    await expect
      .poll(() => extent.firstElementChild?.getBoundingClientRect().width)
      .toBeLessThan(400);
    const button = page
      .getByRole('button', { name: 'Document content' })
      .element();
    click(button);
    expect(close).not.toHaveBeenCalled();
    click(button, extent);
    expect(close).not.toHaveBeenCalled();
    expect(document.elementFromPoint(5, 250)).toBe(extent);
    await page
      .getByRole('group', { name: 'Document viewport' })
      .click({ position: { x: 5, y: 150 } });
    expect(close).toHaveBeenCalledTimes(1);
  } finally {
    flushSync(() => root.unmount());
    host.remove();
  }
});
