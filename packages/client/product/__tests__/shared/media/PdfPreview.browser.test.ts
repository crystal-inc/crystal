import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { commands, page, userEvent } from 'vitest/browser';
import { expect, it, vi } from 'vitest';
import { FileViewer } from '@/shared/file-preview/FileViewer';
import { pdfFixture } from './documentFixtures';
import { compile } from 'tailwindcss';
import appCss from '@/styles/index.css?raw';
import tailwindCss from 'tailwindcss/index.css?raw';
import themeCss from 'tailwindcss/theme.css?raw';
import preflightCss from 'tailwindcss/preflight.css?raw';
import utilitiesCss from 'tailwindcss/utilities.css?raw';

declare module 'vitest/browser' {
  interface BrowserCommands {
    blockPreviewExternalRequests(): Promise<void>;
    selectPreviewPdfText(): Promise<void>;
    restorePreviewNetwork(): Promise<string[]>;
    previewWorkerCount(): Promise<number>;
    scrollPreview(): Promise<void>;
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
  const themeClasses = document.documentElement.classList;
  const wasDark = themeClasses.contains('dark');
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
    themeClasses.add('dark');
    show(src);
    const pdfPage = page.getByRole('group', { name: 'Document viewport' });
    updateStyles();
    await expect.element(pdfPage).toBeVisible();
    // The preview opens on its content: programmatic focus on its first toolbar control is
    // focus-visible and would show that control's tooltip ("Zoom out") while it loads.
    await new Promise((done) => setTimeout(done, 100));
    expect(document.activeElement?.closest('[role="toolbar"]')).toBeNull();
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
    await expect
      .poll(
        () => {
          updateStyles();
          const rendered = pdfPage
            .element()
            .querySelector<HTMLImageElement>('[aria-label="PDF page 1"] img');
          return rendered && rendered.getBoundingClientRect().height > 0;
        },
        // The first preview boots the engine: a dev server busy with other
        // test files serves its modules and bundled fonts slowly.
        { timeout: 20000 },
      )
      .toBeTruthy();
    const firstPage = page.getByRole('region', {
      name: 'PDF page 1',
      exact: true,
    });
    expect(failed).not.toHaveBeenCalled();
    expect(closed).not.toHaveBeenCalled();
    await new Promise<void>((done) =>
      requestAnimationFrame(() => requestAnimationFrame(() => done())),
    );
    expect(getComputedStyle(pdfPage.element()).backgroundColor).toBe(
      'rgba(0, 0, 0, 0)',
    );
    // No backdrop across the viewport paints over the dimmed editor behind the pages.
    const viewportArea = pdfPage.element().getBoundingClientRect();
    for (const element of pdfPage.element().querySelectorAll('*')) {
      const box = element.getBoundingClientRect();
      if (
        box.width >= viewportArea.width - 1 &&
        box.height >= viewportArea.height - 1
      )
        expect(getComputedStyle(element).backgroundColor).toBe(
          'rgba(0, 0, 0, 0)',
        );
    }
    const controls = page
      .getByRole('toolbar', { name: 'Document preview controls' })
      .element()
      .getBoundingClientRect();
    expect(controls.top).toBeCloseTo(24, 0);
    expect(controls.right).toBeCloseTo(window.innerWidth - 24, 0);
    expect(document.querySelector('[contenteditable="true"]')).toBeNull();
    expect(document.querySelector('input[type="file"]')).toBeNull();
    expect(document.querySelector('iframe')).toBeNull();
    expect(document.querySelector('.rdv-common-toolbar')).toBeNull();
    expect(
      document.querySelector('[role="toolbar"]')?.textContent,
    ).not.toContain('Download');
    themeClasses.toggle('dark', wasDark);

    // Fit-width fills the viewport between its 16px margins.
    const viewportBox = () => pdfPage.element().getBoundingClientRect();
    await expect
      .poll(() => firstPage.element().getBoundingClientRect().width)
      .toBeCloseTo(viewportBox().width - 32, 0);
    expect(
      firstPage.element().getBoundingClientRect().left - viewportBox().left,
    ).toBeCloseTo(16, 0);
    const fittedWidth = firstPage.element().getBoundingClientRect().width;
    // The gap between pages zooms with them, 16 px per PDF point of page scale (pages are 300 pt).
    const secondPage = page.getByRole('region', {
      name: 'PDF page 2',
      exact: true,
    });
    const pageGap = () =>
      secondPage.element().getBoundingClientRect().top -
      firstPage.element().getBoundingClientRect().bottom;
    // The viewer places pages on whole pixels, so the gap is within 1 px.
    expect(Math.abs(pageGap() - (16 * fittedWidth) / 300)).toBeLessThan(1);
    // A zoom step keeps the part of the document at the viewport's centre there.
    const centreOnPage = () => {
      const pageBox = firstPage.element().getBoundingClientRect();
      const box = viewportBox();
      return (box.top + box.height / 2 - pageBox.top) / pageBox.height;
    };
    const topBeforeWheel = firstPage.element().getBoundingClientRect().top;
    await commands.scrollPreview();
    await expect
      .poll(() => firstPage.element().getBoundingClientRect().top)
      .toBeLessThan(topBeforeWheel);
    const centreBeforeZoom = centreOnPage();
    await page.getByRole('button', { name: 'Zoom out', exact: true }).click();
    await expect
      .poll(() => firstPage.element().getBoundingClientRect().width)
      .toBeCloseTo(fittedWidth / 1.25, 0);
    expect(centreOnPage()).toBeCloseTo(centreBeforeZoom, 1);
    expect(Math.abs(pageGap() - (16 * fittedWidth) / 1.25 / 300)).toBeLessThan(
      1,
    );
    await page
      .getByRole('button', { name: 'Fit document', exact: true })
      .click();
    await expect
      .poll(() => firstPage.element().getBoundingClientRect().width)
      .toBeCloseTo(fittedWidth, 0);
    expect(centreOnPage()).toBeCloseTo(centreBeforeZoom, 1);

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
    // Trackpad pinch is Ctrl-wheel in Chromium; WebKit uses GestureEvent.
    const center = () => {
      const rect = firstPage.element().getBoundingClientRect();
      return { clientX: rect.left + rect.width / 2, clientY: rect.top + 80 };
    };
    firstPage.element().dispatchEvent(
      new WheelEvent('wheel', {
        bubbles: true,
        cancelable: true,
        ctrlKey: true,
        deltaY: -120,
        ...center(),
      }),
    );
    await expect
      .poll(() => firstPage.element().getBoundingClientRect().width)
      .toBeGreaterThan(fittedWidth);
    await expect.element(fit).toBeEnabled();
    firstPage.element().dispatchEvent(
      new WheelEvent('wheel', {
        bubbles: true,
        cancelable: true,
        ctrlKey: true,
        deltaY: 120,
        ...center(),
      }),
    );
    await expect
      .poll(() => firstPage.element().getBoundingClientRect().width)
      .toBeCloseTo(fittedWidth, 0);
    await expect.element(fit).toBeDisabled();
    for (const [type, scale] of [
      ['gesturestart', 1],
      ['gesturechange', 1.4],
      ['gestureend', 1.4],
    ] as const) {
      firstPage.element().dispatchEvent(
        Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
          scale,
          ...center(),
        }),
      );
    }
    await expect
      .poll(() => firstPage.element().getBoundingClientRect().width)
      .toBeGreaterThan(fittedWidth);
    await expect.element(fit).toBeEnabled();
    await fit.click();
    await expect
      .poll(() => firstPage.element().getBoundingClientRect().width)
      .toBeCloseTo(fittedWidth, 0);
    const topBeforeScroll = firstPage.element().getBoundingClientRect().top;
    await commands.scrollPreview();
    await expect
      .poll(() => firstPage.element().getBoundingClientRect().top)
      .toBeLessThan(topBeforeScroll);
    expect(firstPage.element().getBoundingClientRect().width).toBeCloseTo(
      fittedWidth,
      0,
    );
    expect(getComputedStyle(pdfPage.element()).backgroundColor).toBe(
      'rgba(0, 0, 0, 0)',
    );
    await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
    await expect
      .poll(() => firstPage.element().getBoundingClientRect().width)
      .toBeGreaterThan(fittedWidth);
    // Playwright's page bounds account for the test iframe's scale in WebKit.
    await commands.selectPreviewPdfText();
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
    await page.getByRole('button', { name: 'Next page', exact: true }).click();
    await expect
      .element(page.getByRole('button', { name: 'Next page', exact: true }))
      .toBeDisabled();
    await expect
      .element(page.getByRole('button', { name: 'Previous page', exact: true }))
      .toBeEnabled();
    await expect.element(page.getByText('2 / 2')).toBeVisible();
    await page
      .getByRole('button', { name: 'Previous page', exact: true })
      .click();
    await expect.element(page.getByText('1 / 2')).toBeVisible();
    await expect
      .element(page.getByRole('button', { name: 'Previous page', exact: true }))
      .toBeDisabled();
    // Zooming out stops at a quarter of the fitted size, as in every preview.
    await fit.click();
    for (let step = 0; step < 8; step++)
      await page.getByRole('button', { name: 'Zoom out', exact: true }).click();
    await expect
      .poll(() => firstPage.element().getBoundingClientRect().width)
      .toBeCloseTo(fittedWidth / 4, 0);
    await fit.click();
    expect(failed).not.toHaveBeenCalled();
    await expect
      .poll(() => commands.previewWorkerCount())
      .toBeGreaterThan(workersBefore);
    show(invalid);
    await expect
      .poll(() => failed.mock.calls.length, { timeout: 20000 })
      .toBe(1);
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
    await page.getByRole('button', { name: 'Zoom out', exact: true }).click();
    await expect
      .poll(
        () =>
          page
            .getByRole('region', { name: 'PDF page 1', exact: true })
            .element()
            .getBoundingClientRect().width,
      )
      .toBeLessThan(fittedWidth);
    const closesBeforeBackground = closed.mock.calls.length;
    await page.getByRole('region', { name: 'PDF page 1', exact: true }).click();
    expect(closed).toHaveBeenCalledTimes(closesBeforeBackground);
    await expect
      .poll(() => document.querySelector('[role="tooltip"]'))
      .toBeNull();
    expect(document.activeElement?.closest('[role="toolbar"]')).toBeNull();
    await page
      .getByRole('group', { name: 'Document viewport' })
      .click({ position: { x: 2, y: 150 } });
    expect(closed).toHaveBeenCalledTimes(closesBeforeBackground + 1);
    flushSync(() => root.unmount());
    await expect
      .poll(() => commands.previewWorkerCount(), { timeout: 8000 })
      .toBe(workersBefore);
  } finally {
    themeClasses.toggle('dark', wasDark);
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
}, 60000);
