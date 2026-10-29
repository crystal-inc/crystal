import { createElement, type ComponentProps } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { page } from '@vitest/browser/context';
import { expect, it, vi } from 'vitest';
import { AiAttachmentTrigger } from '@/features/editor/ui/ai/AiAttachmentTrigger';
import { FileViewer } from '@/shared/file-preview/FileViewer';
import { documentFixture, pdfFixture } from './documentFixtures';
import { compile } from 'tailwindcss';
import appCss from '@/styles/index.css?raw';
import tailwindCss from 'tailwindcss/index.css?raw';
import themeCss from 'tailwindcss/theme.css?raw';
import preflightCss from 'tailwindcss/preflight.css?raw';
import utilitiesCss from 'tailwindcss/utilities.css?raw';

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
    const root = createRoot(host);
    const src = URL.createObjectURL(
      kind === 'pdf'
        ? pdfFixture()
        : kind === 'text'
          ? new Blob(['Name,Value\nŁódź,123'], { type: 'text/csv' })
          : kind === 'markdown'
            ? new Blob(['# Preview Markdown\n\n**Read only**'], {
                type: 'text/markdown',
              })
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
      mode: 'inline',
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
              return document.querySelector('pre')?.textContent ===
                'Name,Value\nŁódź,123'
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
      expect(failed.mock.calls).toEqual([]);
      expect(closed).not.toHaveBeenCalled();
      updateStyles();
      await new Promise<void>((done) =>
        requestAnimationFrame(() => requestAnimationFrame(() => done())),
      );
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
      if (kind === 'text') {
        for (const { width, height, expectedWidth, expectedHeight } of [
          { width: 1000, height: 850, expectedWidth: 936, expectedHeight: 746 },
          {
            width: 1440,
            height: 900,
            expectedWidth: 1152,
            expectedHeight: 648,
          },
          {
            width: 3840,
            height: 2160,
            expectedWidth: 3072,
            expectedHeight: 1728,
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
    } catch (error) {
      console.log(
        'DOCUMENT PREVIEW DIAGNOSTIC',
        kind,
        document.body.textContent?.slice(-1800),
      );
      await page.screenshot({
        path: `/private/tmp/crystal-preview-${kind}-failure.png`,
      });
      throw error;
    } finally {
      flushSync(() => root.unmount());
      client.clear();
      painted.mockRestore();
      fetchSpy?.mockRestore();
      document.documentElement.classList.remove('dark');
      URL.revokeObjectURL(src);
      host.remove();
      style.remove();
    }
  }, 35000);
}
