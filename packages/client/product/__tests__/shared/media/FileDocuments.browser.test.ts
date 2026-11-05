import { createElement, type ComponentProps } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { commands, page } from '@vitest/browser/context';
import { expect, it, vi } from 'vitest';
import { AiAttachmentTrigger } from '@/features/editor/ui/ai/AiAttachmentTrigger';
import { FileViewer } from '@/shared/file-preview/FileViewer';
import { attachFilePreviewCachePolicy } from '@/shared/file-preview/filePreviewCache';
import embeddedFontUrl from '@/assets/fonts/InterVariable.ttf?url';
import { docxWithEmbeddedFont } from './docxCacheFixtures';
import {
  documentFixture,
  pdfFixture,
  paginatedDocxFixture,
} from './documentFixtures';
import { compile } from 'tailwindcss';
import appCss from '@/styles/index.css?raw';
import tailwindCss from 'tailwindcss/index.css?raw';
import themeCss from 'tailwindcss/theme.css?raw';
import preflightCss from 'tailwindcss/preflight.css?raw';
import utilitiesCss from 'tailwindcss/utilities.css?raw';

declare module '@vitest/browser/context' {
  interface BrowserCommands {
    scrollPreview(): Promise<void>;
    selectPreviewSpreadsheetCell(): Promise<void>;
  }
}

for (const kind of [
  'pdf',
  'docx',
  'xlsx',
  'pptx',
  'text',
  'markdown',
] as const) {
  it(`renders a real local ${kind} without edit controls or an Office service`, async () => {
    await page.viewport(1000, 850);
    const webdriver =
      kind === 'docx'
        ? vi.spyOn(navigator, 'webdriver', 'get').mockReturnValue(false)
        : undefined;
    const host = document.createElement('div');
    document.body.append(host);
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
    const updateStyles = () => {
      style.textContent = compiler.build(
        [...document.querySelectorAll('[class]')].flatMap((element) => [
          ...element.classList,
        ]),
      );
    };
    document.documentElement.classList.add('dark');
    const painted = vi.spyOn(CanvasRenderingContext2D.prototype, 'fillText');
    document.head.append(style);
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const retirePreviewCache = attachFilePreviewCachePolicy(client);
    const root = createRoot(host);
    const src = URL.createObjectURL(
      kind === 'pdf'
        ? pdfFixture()
        : kind === 'text'
          ? new Blob(['Name,Value\nŁódź,123' + '\nMore content'.repeat(100)], {
              type: 'text/csv',
            })
          : kind === 'markdown'
            ? new Blob(
                [
                  '# Preview Markdown\n\n**Read only**' +
                    '\n\nMore content'.repeat(100),
                ],
                {
                  type: 'text/markdown',
                },
              )
            : kind === 'docx'
              ? new Blob([
                  await docxWithEmbeddedFont(
                    new Uint8Array(
                      await (await fetch(embeddedFontUrl)).arrayBuffer(),
                    ),
                    await (await paginatedDocxFixture()).arrayBuffer(),
                  ),
                ])
              : await documentFixture(kind),
    );
    const closed = vi.fn();
    const failed = vi.fn();
    const originalFetch = globalThis.fetch;
    let fetchAttempts = 0;
    const fetchSpy =
      kind === 'xlsx'
        ? vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
            if (input === src && ++fetchAttempts === 1)
              return Promise.reject(
                new TypeError('Temporary connection failure'),
              );
            return originalFetch(input, init);
          })
        : undefined;
    const inlinePreviewProps: ComponentProps<typeof AiAttachmentTrigger> = {
      attachment: { id: 'sheet', name: 'test.xlsx', kind: 'file' },
      resolvePreview: async () => ({ kind: 'xlsx', src }),
      children: '1',
    };
    try {
      flushSync(() =>
        root.render(
          createElement(
            QueryClientProvider,
            { client },
            kind === 'xlsx'
              ? createElement(AiAttachmentTrigger, inlinePreviewProps)
              : createElement(FileViewer, {
                  kind,
                  src,
                  alt: `test.${kind}`,
                  onClose: closed,
                  onError: failed,
                }),
          ),
        ),
      );
      if (kind === 'xlsx') {
        await page
          .getByRole('button', { name: 'Preview test.xlsx', exact: true })
          .click();
        await page
          .getByRole('button', {
            name: 'Open document: test.xlsx',
            exact: true,
          })
          .click();
        await expect.poll(() => fetchAttempts, { timeout: 25000 }).toBe(1);
        await expect
          .poll(() =>
            document.querySelector('[role="dialog"][aria-label="test.xlsx"]'),
          )
          .toBeNull();
        await page
          .getByRole('button', { name: 'Preview test.xlsx', exact: true })
          .click();
        await page
          .getByRole('button', {
            name: 'Open document: test.xlsx',
            exact: true,
          })
          .click();
      }
      await expect
        .poll(
          () => {
            updateStyles();
            if (failed.mock.calls.length) return 'OK';
            if (kind === 'xlsx')
              return painted.mock.calls.some(([text]) =>
                String(text).includes('Revenue'),
              )
                ? 'OK'
                : '';
            if (kind === 'text')
              return document
                .querySelector('pre')
                ?.textContent?.startsWith('Name,Value\nŁódź,123')
                ? 'OK'
                : '';
            if (kind === 'markdown')
              return document.querySelector('h1')?.textContent ===
                'Preview Markdown'
                ? 'OK'
                : '';
            if (kind === 'pdf')
              return document.querySelector('[aria-label="PDF page 1"] img')
                ? 'OK'
                : '';
            return document.body.textContent?.includes(
              kind === 'docx' ? 'Preview document' : 'Preview presentation',
            )
              ? 'OK'
              : '';
          },
          { timeout: 25000 },
        )
        .toBe('OK');
      if (kind === 'docx') {
        await expect
          .poll(() =>
            [...document.fonts].some(
              (face) =>
                face.family === 'PreviewEmbedded' && face.status === 'loaded',
            ),
          )
          .toBe(true);
        await expect
          .poll(
            () => document.querySelector('[data-docx-initial-layout-overlay]'),
            { timeout: 25000 },
          )
          .toBeNull();
      }
      expect(failed.mock.calls).toEqual([]);
      expect(closed).not.toHaveBeenCalled();
      updateStyles();
      await new Promise<void>((done) =>
        requestAnimationFrame(() => requestAnimationFrame(() => done())),
      );
      const documentViewport = page
        .getByRole('group', { name: 'Document viewport' })
        .element();
      expect(getComputedStyle(documentViewport).backgroundColor).toBe(
        'rgba(0, 0, 0, 0)',
      );
      const controls = page
        .getByRole('toolbar', { name: 'Document preview controls' })
        .element()
        .getBoundingClientRect();
      expect(controls.top).toBeCloseTo(24, 0);
      expect(controls.right).toBeCloseTo(window.innerWidth - 24, 0);
      if (kind === 'xlsx') {
        expect(fetchAttempts).toBe(2);
        const canvas = document.querySelector('canvas')!;
        const padded = canvas.closest('.p-4');
        expect(padded).not.toBeNull();
        expect(getComputedStyle(padded!).paddingLeft).toBe('16px');
        const fit = page.getByRole('button', {
          name: 'Fit document',
          exact: true,
        });
        await expect.element(fit).toBeDisabled();
        await page
          .getByRole('button', { name: 'Zoom in', exact: true })
          .click();
        await expect.element(fit).toBeEnabled();
        await fit.click();
        await expect.element(fit).toBeDisabled();
      }
      if (kind !== 'pdf') {
        const fitGestures = page.getByRole('button', {
          name: 'Fit document',
          exact: true,
        });
        const renderer = documentViewport.querySelector<HTMLElement>(
          kind === 'docx'
            ? '[data-docx-editor-root]'
            : kind === 'pptx'
              ? '[data-rpv-slide-index]'
              : kind === 'xlsx'
                ? 'canvas'
                : kind === 'markdown'
                  ? 'h1'
                  : 'pre',
        )!;
        const layout = () => ({
          width: renderer.offsetWidth,
          height: renderer.offsetHeight,
          font: getComputedStyle(renderer).fontSize,
        });
        const originalLayout = layout();
        const contentScale = () => renderer.getBoundingClientRect().width;
        const initialScale = contentScale();
        documentViewport.dispatchEvent(
          new WheelEvent('wheel', {
            deltaY: -346.5735903,
            ctrlKey: true,
            bubbles: true,
            cancelable: true,
          }),
        );
        await expect.element(fitGestures).toBeEnabled();
        await expect.poll(contentScale).toBeGreaterThan(initialScale);
        expect(layout()).toEqual(originalLayout);
        if (kind === 'docx') {
          documentViewport.scrollTop = documentViewport.scrollHeight * 0.6;
          await expect
            .poll(() => {
              const viewportBounds = documentViewport.getBoundingClientRect();
              return [
                ...documentViewport.querySelectorAll(
                  '[data-docx-page-wrapper]',
                ),
              ].some((element) => {
                const bounds = element.getBoundingClientRect();
                return (
                  bounds.bottom > viewportBounds.top &&
                  bounds.top < viewportBounds.bottom
                );
              });
            })
            .toBe(true);
          documentViewport.scrollTop = 0;
        }
        if (kind === 'xlsx') {
          await commands.selectPreviewSpreadsheetCell();
          await expect
            .poll(() => {
              const overlay = [
                ...documentViewport.querySelectorAll<HTMLElement>(
                  '[data-xlsx-selection-overlay]',
                ),
              ].find((element) => element.style.opacity === '1');
              return overlay
                ? {
                    left: overlay.style.left,
                    top: overlay.style.top,
                    width: overlay.style.width,
                    height: overlay.style.height,
                  }
                : null;
            })
            .toEqual({
              left: '100px',
              top: '45px',
              width: '60px',
              height: '21px',
            });
        }
        const scrollOffset = () =>
          [documentViewport, ...documentViewport.querySelectorAll('*')].reduce(
            (sum, element) => sum + element.scrollTop,
            0,
          );
        const beforeScroll = scrollOffset();
        await commands.scrollPreview();
        await expect.poll(scrollOffset).toBeGreaterThan(beforeScroll);
        await fitGestures.click();
        await expect.element(fitGestures).toBeDisabled();
        for (const [type, scale] of [
          ['gesturestart', 1],
          ['gesturechange', 1.4],
        ] as const) {
          const event = new Event(type, { bubbles: true, cancelable: true });
          Object.defineProperty(event, 'scale', { value: scale });
          documentViewport.dispatchEvent(event);
        }
        await expect.element(fitGestures).toBeEnabled();
        await expect.poll(contentScale).toBeGreaterThan(initialScale);
        expect(layout()).toEqual(originalLayout);
        const firstPinchScale = contentScale();
        // Continue the same gesture after React commits the first zoom change.
        const change = new Event('gesturechange', {
          bubbles: true,
          cancelable: true,
        });
        Object.defineProperty(change, 'scale', { value: 2 });
        documentViewport.dispatchEvent(change);
        await expect.poll(contentScale).toBeGreaterThan(firstPinchScale);
        expect(layout()).toEqual(originalLayout);
        documentViewport.dispatchEvent(
          new Event('gestureend', { bubbles: true, cancelable: true }),
        );
        await fitGestures.click();
        await expect.element(fitGestures).toBeDisabled();
      }
      if (kind === 'text') {
        for (const { width, height, expectedWidth, expectedHeight } of [
          { width: 1000, height: 850, expectedWidth: 936, expectedHeight: 746 },
          {
            width: 1440,
            height: 900,
            expectedWidth: 1376,
            expectedHeight: 796,
          },
          {
            width: 3840,
            height: 2160,
            expectedWidth: 3776,
            expectedHeight: 2056,
          },
          {
            width: 1440,
            height: 600,
            expectedWidth: 1376,
            expectedHeight: 496,
          },
        ]) {
          await page.viewport(width, height);
          const bounds = () =>
            document
              .querySelector('[aria-label="Document viewport"]')
              ?.getBoundingClientRect();
          await expect
            .poll(() => bounds()?.width)
            .toBeCloseTo(expectedWidth, 0);
          await expect
            .poll(() => bounds()?.height)
            .toBeCloseTo(expectedHeight, 0);
          const toolbar = document
            .querySelector('[aria-label="Document preview controls"]')!
            .getBoundingClientRect();
          expect(toolbar.right).toBeCloseTo(bounds()!.right + 8, 0);
          expect(toolbar.bottom).toBeLessThan(bounds()!.top);
        }
      }
      await page.screenshot({
        path: `/private/tmp/crystal-preview-${kind}.png`,
      });
      expect(document.querySelector('[contenteditable="true"]')).toBeNull();
      expect(document.querySelector('input[type="file"]')).toBeNull();
      expect(document.querySelector('iframe')).toBeNull();
      expect(document.querySelector('.rdv-common-toolbar')).toBeNull();
      expect(
        document.querySelector('[role="toolbar"]')?.textContent,
      ).not.toContain('Download');
      if (kind === 'docx' || kind === 'pptx' || kind === 'xlsx') {
        documentViewport.scrollTop = 0;
        await new Promise<void>((done) =>
          requestAnimationFrame(() => requestAnimationFrame(() => done())),
        );
        const surface = documentViewport.querySelector<HTMLElement>(
          kind === 'docx'
            ? '[data-docx-page-surface]'
            : kind === 'pptx'
              ? '[data-rpv-slide-index]'
              : '.p-4 > div',
        )!;
        const box = surface.getBoundingClientRect();
        const viewportBox = documentViewport.getBoundingClientRect();
        const padded =
          kind === 'xlsx'
            ? documentViewport.querySelector<HTMLElement>('.size-full.p-4')!
            : null;
        const padBox = padded?.getBoundingClientRect();
        const point =
          padded && padBox
            ? {
                x:
                  padBox.left +
                  Number.parseFloat(getComputedStyle(padded).paddingLeft) -
                  1,
                y: padBox.top + 36,
              }
            : { x: box.left - 1, y: Math.max(box.top, viewportBox.top) + 20 };
        // White page margins and workbook controls still belong to the preview.
        await page.getByRole('group', { name: 'Document viewport' }).click({
          position: {
            x: point.x + 2 - viewportBox.left,
            y: point.y - viewportBox.top,
          },
        });
        expect(closed).not.toHaveBeenCalled();
        expect(document.querySelector('[role="dialog"]')).not.toBeNull();
        const target = document.elementFromPoint(point.x, point.y)!;
        expect(documentViewport.contains(target)).toBe(true);
        expect(surface.contains(target)).toBe(false);
        await page.getByRole('group', { name: 'Document viewport' }).click({
          position: {
            x: point.x - viewportBox.left,
            y: point.y - viewportBox.top,
          },
        });
        if (kind === 'xlsx') {
          await expect
            .poll(() =>
              document.querySelector('[role="dialog"][aria-label="test.xlsx"]'),
            )
            .toBeNull();
        } else {
          expect(closed).toHaveBeenCalledTimes(1);
        }
      }
      if (kind === 'docx') {
        flushSync(() => root.render(null));
        expect(
          client
            .getQueryCache()
            .findAll({
              queryKey: ['file-preview-docx'],
              predicate: (query) => query.state.data !== undefined,
            }),
        ).toHaveLength(1);
        expect(
          [...document.fonts].some((face) => face.family === 'PreviewEmbedded'),
        ).toBe(false);
      }
    } finally {
      flushSync(() => root.unmount());
      retirePreviewCache();
      client.clear();
      painted.mockRestore();
      webdriver?.mockRestore();
      fetchSpy?.mockRestore();
      document.documentElement.classList.remove('dark');
      URL.revokeObjectURL(src);
      host.remove();
      style.remove();
    }
  }, 35000);
}
