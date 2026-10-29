import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { commands, page, userEvent } from '@vitest/browser/context';
import { expect, it, vi } from 'vitest';
import { FileViewer } from '@/shared/file-preview/FileViewer';
import { pdfFixture } from './documentFixtures';
import { compile } from 'tailwindcss';
import appCss from '@/styles/index.css?raw';
import tailwindCss from 'tailwindcss/index.css?raw';
import themeCss from 'tailwindcss/theme.css?raw';
import preflightCss from 'tailwindcss/preflight.css?raw';
import utilitiesCss from 'tailwindcss/utilities.css?raw';

declare module '@vitest/browser/context' {
  interface BrowserCommands {
    blockPreviewExternalRequests(): Promise<void>;
    restorePreviewNetwork(): Promise<string[]>;
    previewWorkerCount(): Promise<number>;
  }
}

it('renders local PDFs offline with selection, zoom, navigation, retry and cleanup', async () => {
  await page.viewport(1000, 850);
  await commands.blockPreviewExternalRequests();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const workersBefore = await commands.previewWorkerCount();
  const invalid = URL.createObjectURL(
    new Blob(['Invalid PDF'], { type: 'application/pdf' }),
  );
  const src = URL.createObjectURL(pdfFixture(['Preview PDF', 'Second page']));
  const failed = vi.fn();
  const closed = vi.fn();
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
  const updateStyles = () => {
    style.textContent = compiler.build(
      [...document.querySelectorAll('[class]')].flatMap((element) => [
        ...element.classList,
      ]),
    );
  };
  const canvasCopy = vi.fn((event: ClipboardEvent) => {
    event.preventDefault();
    event.clipboardData?.setData('text/plain', 'Canvas selection');
  });
  window.addEventListener('copy', canvasCopy);
  const pasteTarget = document.createElement('textarea');
  pasteTarget.setAttribute('aria-label', 'Copy verification');
  document.body.append(pasteTarget);
  try {
    const show = (source: string) =>
      flushSync(() =>
        root.render(
          createElement(
            QueryClientProvider,
            { client },
            createElement(FileViewer, {
              key: source,
              kind: 'pdf',
              src: source,
              alt: 'local.pdf',
              onClose: closed,
              onError: failed,
            }),
          ),
        ),
      );
    show(src);
    const pdfPage = page.getByRole('group', { name: 'Document viewport' });
    updateStyles();
    await expect.element(pdfPage).toBeVisible();
    await expect
      .poll(
        () => {
          updateStyles();
          const rendered = pdfPage
            .element()
            .querySelector<HTMLCanvasElement | HTMLImageElement>('canvas, img');
          return rendered && rendered.getBoundingClientRect().height > 0;
        },
        { timeout: 8000 },
      )
      .toBeTruthy();
    const image = pdfPage.element().querySelector('canvas, img')!;
    const bounds = image.getBoundingClientRect();
    const viewport = pdfPage.element().getBoundingClientRect();
    await pdfPage.dblClick({
      position: {
        x: bounds.left - viewport.left + (bounds.width * 55) / 300,
        y: bounds.top - viewport.top + (bounds.height * 75) / 180,
      },
    });
    page
      .getByRole('region', { name: 'PDF preview', exact: true })
      .element()
      .append(pasteTarget);
    const mod = /Mac/.test(navigator.platform) ? 'Meta' : 'Control';
    await userEvent.keyboard(`{${mod}>}c{/${mod}}`);
    pasteTarget.focus();
    await userEvent.keyboard(`{${mod}>}v{/${mod}}`);
    await expect.poll(() => pasteTarget.value).toContain('Preview');
    expect(canvasCopy).not.toHaveBeenCalled();
    const firstPage = page.getByRole('region', {
      name: 'PDF page 1',
      exact: true,
    });
    const fittedWidth = firstPage.element().getBoundingClientRect().width;
    await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
    await expect
      .poll(() => firstPage.element().getBoundingClientRect().width)
      .toBeGreaterThan(fittedWidth);
    const fit = page.getByRole('button', { name: 'Fit document', exact: true });
    await expect.element(fit).toBeEnabled();
    await fit.click();
    await expect
      .poll(() => firstPage.element().getBoundingClientRect().width)
      .toBeCloseTo(fittedWidth, 0);
    await expect.element(fit).toBeDisabled();
    await page.getByRole('button', { name: 'Next page', exact: true }).click();
    await expect
      .element(page.getByRole('button', { name: 'Next page', exact: true }))
      .toBeDisabled();
    await expect
      .element(page.getByRole('button', { name: 'Previous page', exact: true }))
      .toBeEnabled();
    expect(failed).not.toHaveBeenCalled();
    await expect
      .poll(() => commands.previewWorkerCount())
      .toBeGreaterThan(workersBefore);
    show(invalid);
    await expect.poll(() => failed.mock.calls.length).toBe(1);
    expect(closed).toHaveBeenCalledTimes(1);
    show(src);
    await expect
      .poll(
        () => {
          updateStyles();
          const image = page
            .getByRole('region', { name: 'PDF page 1', exact: true })
            .element()
            .querySelector('img');
          return image?.complete && image.naturalWidth > 0;
        },
        { timeout: 8000 },
      )
      .toBeTruthy();
    flushSync(() => root.unmount());
    await expect
      .poll(() => commands.previewWorkerCount(), { timeout: 8000 })
      .toBe(workersBefore);
  } finally {
    window.removeEventListener('copy', canvasCopy);
    pasteTarget.remove();
    flushSync(() => root.unmount());
    client.clear();
    URL.revokeObjectURL(src);
    URL.revokeObjectURL(invalid);
    host.remove();
    style.remove();
    expect(await commands.restorePreviewNetwork()).toEqual([]);
  }
}, 30000);
