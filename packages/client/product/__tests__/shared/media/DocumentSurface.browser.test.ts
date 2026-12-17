import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { page } from 'vitest/browser';
import { expect, it, vi } from 'vitest';
import { compile } from 'tailwindcss';
import appCss from '@/styles/index.css?raw';
import tailwindCss from 'tailwindcss/index.css?raw';
import themeCss from 'tailwindcss/theme.css?raw';
import preflightCss from 'tailwindcss/preflight.css?raw';
import utilitiesCss from 'tailwindcss/utilities.css?raw';
import {
  DocumentSurface,
  LoadingPreview,
} from '@/shared/file-preview/DocumentSurface';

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

it('centres the loading status in the document viewport', async () => {
  await page.viewport(800, 600);
  const style = document.createElement('style');
  const sources: Record<string, string> = {
    tailwindcss: tailwindCss,
    './theme.css': themeCss,
    './preflight.css': preflightCss,
    './utilities.css': utilitiesCss,
  };
  const compiler = await compile(appCss, {
    loadStylesheet: async (id) => ({
      path: id,
      base: '',
      content: sources[id],
    }),
  });
  document.head.append(style);
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;inset:0';
  document.body.append(host);
  const root = createRoot(host);
  flushSync(() =>
    root.render(createElement(LoadingPreview, { onClose: vi.fn() })),
  );
  style.textContent = compiler.build(
    [...document.querySelectorAll('[class]')].flatMap((element) => [
      ...element.classList,
    ]),
  );
  const viewport = page
    .getByRole('group', { name: 'Document viewport' })
    .element();
  const text = () => {
    const range = document.createRange();
    range.selectNodeContents(page.getByRole('status').element());
    const rect = range.getBoundingClientRect();
    return {
      x: Math.round(rect.left + rect.width / 2),
      y: Math.round(rect.top + rect.height / 2),
    };
  };
  try {
    const box = viewport.getBoundingClientRect();
    await expect.poll(text).toEqual({
      x: Math.round(box.left + box.width / 2),
      y: Math.round(box.top + box.height / 2),
    });
  } finally {
    flushSync(() => root.unmount());
    host.remove();
    style.remove();
  }
});
