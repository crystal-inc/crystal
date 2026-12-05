import { createElement, createRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { page, userEvent } from '@vitest/browser/context';
import { expect, it, vi } from 'vitest';
import { compile } from 'tailwindcss';
import appCss from '@/styles/index.css?raw';
import tailwindCss from 'tailwindcss/index.css?raw';
import themeCss from 'tailwindcss/theme.css?raw';
import preflightCss from 'tailwindcss/preflight.css?raw';
import utilitiesCss from 'tailwindcss/utilities.css?raw';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { documentFixture } from '@test/shared/media/documentFixtures';
import { AiChatInput } from '@/features/editor/ui/ai/AiChatInput';
import { previewBytesQueryOptions } from '@/shared/file-preview/queries/filePreviewCache';
import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';
import type { AiPromptEditorHandle } from '@/features/editor/ui/ai/composer/AiPromptEditor';

it('keeps paste references at the caret, supports undo, and floats previews without shifting the composer', async () => {
  await page.viewport(760, 650);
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
  host.style.cssText = 'width:420px;position:absolute;bottom:40px;left:170px';
  document.body.style.background = '#111';
  document.documentElement.classList.add('dark');
  document.body.append(host);
  const root = createRoot(host);
  const inputRef = createRef<AiPromptEditorHandle>();
  const submitted = vi.fn();
  const mod = /Mac/.test(navigator.platform) ? 'Meta' : 'Control';
  const previewUrl = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400"><rect width="600" height="400" fill="#c2d2b6"/><circle cx="300" cy="200" r="90" fill="#4a6042"/></svg>')}`;
  function Harness() {
    const [value, setValue] = useState('Use  here');
    const [attachments, setAttachments] = useState<readonly AiAttachmentRef[]>(
      [],
    );
    return createElement(AiChatInput, {
      id: 'input',
      surface: 'work-surface',
      value,
      onValueChange: setValue,
      editorRef: inputRef,
      attachments,
      onRemoveAttachment: (id) =>
        setAttachments((current) => current.filter((file) => file.id !== id)),
      onAddAttachments: () => {
        const file: AiAttachmentRef = {
          id: 'picker',
          name: 'brief.pdf',
          kind: 'file',
        };
        setAttachments((current) => [...current, file]);
        inputRef.current?.insertAttachments([file]);
      },
      onDraftAttachmentsChange: setAttachments,
      onAttachFiles: (files) => {
        const selected = files.map(
          (file, index): AiAttachmentRef => ({
            id: `paste-${index}`,
            kind: 'image',
            name: file.name,
            previewUrl,
            file,
          }),
        );
        setAttachments((current) => [...current, ...selected]);
        return selected;
      },
      onSubmit: (text) => {
        submitted(text);
        setValue('');
        setAttachments([]);
      },
    });
  }
  const rebuildStyles = () => {
    style.textContent = compiler.build(
      [...document.body.querySelectorAll('[class]')].flatMap((el) => [
        ...el.classList,
      ]),
    );
  };
  try {
    flushSync(() => root.render(createElement(Harness)));
    rebuildStyles();
    const input = page.getByRole('textbox', { name: 'Ask AI' });
    await input.click();
    const text = host.querySelector('.ProseMirror p')!.firstChild!;
    const range = document.createRange();
    range.setStart(text, 4);
    range.collapse(true);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
    await new Promise(requestAnimationFrame);
    const transfer = new DataTransfer();
    transfer.items.add(
      new File(['fixture'], 'reference.png', { type: 'image/png' }),
    );
    host.querySelector('.ProseMirror')!.dispatchEvent(
      new ClipboardEvent('paste', {
        clipboardData: transfer,
        bubbles: true,
        cancelable: true,
      }),
    );
    await expect
      .poll(() => host.querySelector('.ProseMirror')?.textContent)
      .toBe('Use #1 here');
    await userEvent.keyboard(`{${mod}>}z{/${mod}}`);
    await expect
      .poll(() => host.querySelector('[aria-label="Attached files"]'))
      .toBeNull();
    await expect
      .poll(() => host.querySelector('.ProseMirror')?.textContent)
      .toBe('Use  here');
    await userEvent.keyboard(`{${mod}>}{Shift>}z{/Shift}{/${mod}}`);
    await expect
      .poll(() => host.querySelector('.ProseMirror')?.textContent)
      .toBe('Use #1 here');
    const outside = document.createElement('button');
    document.body.append(outside);
    outside.focus();
    // A drop lands at the caret the user left, not where it was released.
    flushSync(() =>
      inputRef.current?.insertAttachments([
        { id: 'paste-0', kind: 'image', name: 'reference.png', previewUrl },
      ]),
    );
    await expect
      .poll(() => host.querySelector('.ProseMirror')?.textContent)
      .toBe('Use #1#1 here');
    await userEvent.keyboard('{Backspace}');
    await expect
      .poll(() => host.querySelector('.ProseMirror')?.textContent)
      .toBe('Use #1 here');
    outside.remove();
    await page.getByRole('button', { name: 'Add images or files' }).click();
    expect(host.querySelector('.ProseMirror')?.textContent).toContain('#2');
    const trigger = host.querySelector<HTMLButtonElement>(
      '.ProseMirror button',
    )!;
    const tray = host.querySelector('[aria-label="Attached files"]')!;
    // The tray shows the picture itself, as a decorative thumbnail: the
    // tile's button carries the name.
    expect(tray.querySelector('img')?.getAttribute('src')).toBe(previewUrl);
    expect(tray.querySelector('img')?.getAttribute('alt')).toBe('');
    rebuildStyles();
    const before = host.getBoundingClientRect().toJSON();
    trigger.click();
    await expect
      .poll(() =>
        document.querySelector('img[alt="reference.png"]')?.getAttribute('src'),
      )
      .toBe(previewUrl);
    rebuildStyles();
    await expect
      .poll(
        () =>
          document
            .querySelector('img[alt="reference.png"]')
            ?.getBoundingClientRect().width,
      )
      .toBeCloseTo(173, 0);
    expect(host.getBoundingClientRect().toJSON()).toEqual(before);
    const trayButton = tray.querySelector('button')!;
    expect(getComputedStyle(trigger).color).toBe(
      getComputedStyle(trayButton).color,
    );
    expect(getComputedStyle(trigger).color).toBe('rgb(107, 107, 107)');
    expect(
      host.contains(document.querySelector('img[alt="reference.png"]')),
    ).toBe(false);
    await page.screenshot({
      path: '/private/tmp/crystal-attachments-c-hover.png',
    });
    await page
      .getByRole('button', { name: 'Open image: reference.png' })
      .click();
    await expect
      .element(page.getByRole('dialog', { name: 'reference.png', exact: true }))
      .toBeVisible();
    rebuildStyles();
    await page.getByRole('button', { name: 'Close image preview' }).click();
    await expect
      .poll(() => document.querySelector('img[alt="reference.png"]'))
      .toBeNull();
    await userEvent.hover(trayButton);
    expect(document.querySelector('img[alt="reference.png"]')).toBeNull();
    await userEvent.click(trayButton);
    await expect
      .poll(
        () =>
          document
            .querySelector('img[alt="reference.png"]')
            ?.getBoundingClientRect().width,
      )
      .toBeCloseTo(173, 0);
    expect(host.getBoundingClientRect().toJSON()).toEqual(before);
    await page.screenshot({
      path: '/private/tmp/crystal-attachments-c-tray-click.png',
    });
    const imagePreview = page.getByRole('button', {
      name: 'Open image: reference.png',
    });
    await imagePreview.hover();
    await imagePreview.click();
    await expect
      .element(page.getByRole('dialog', { name: 'reference.png', exact: true }))
      .toBeVisible();
    rebuildStyles();
    await page.getByRole('button', { name: 'Close image preview' }).click();
    await userEvent.unhover(trayButton);
    await page.getByRole('button', { name: 'Remove reference.png' }).click();
    await expect
      .poll(
        () =>
          host.querySelectorAll('[aria-label="Attached files"] > li').length,
      )
      .toBe(1);
    await userEvent.keyboard(`{${mod}>}z{/${mod}}`);
    await expect
      .poll(
        () =>
          host.querySelectorAll('[aria-label="Attached files"] > li').length,
      )
      .toBe(2);
    await expect
      .poll(() => host.querySelector('.ProseMirror button')?.textContent)
      .toBe('#1');
    await expect
      .poll(() => host.querySelector('.ProseMirror')?.textContent)
      .toBe('Use #1#2 here');
    // Undo restores the caret just after the picker reference. Keep it there
    // so the real Backspace removes the reference rather than the suffix.
    expect(document.activeElement).toBe(host.querySelector('.ProseMirror'));
    await userEvent.keyboard('{Backspace}');
    await expect
      .poll(
        () =>
          host.querySelectorAll('[aria-label="Attached files"] > li').length,
      )
      .toBe(1);
    await expect
      .poll(() => host.querySelector('.ProseMirror')?.textContent)
      .toBe('Use #1 here');
    expect(
      host.querySelector(
        '[aria-label="Attached files"] button[aria-label="Preview reference.png"]',
      ),
    ).not.toBeNull();
    await userEvent.keyboard(`{${mod}>}z{/${mod}}`);
    await expect
      .poll(
        () =>
          host.querySelectorAll('[aria-label="Attached files"] > li').length,
      )
      .toBe(2);
    await expect
      .poll(() => host.querySelector('.ProseMirror')?.textContent)
      .toBe('Use #1#2 here');
    await userEvent.keyboard('{End}{Enter}');
    await expect.poll(() => submitted.mock.calls.length).toBe(1);
    expect(submitted).toHaveBeenCalledWith(
      'Use [[attachment:paste-0]][[attachment:picker]] here',
    );
    await expect
      .poll(() => host.querySelector('.ProseMirror')?.textContent)
      .toBe('');
    await userEvent.keyboard(`{${mod}>}z{/${mod}}`);
    expect(host.querySelector('.ProseMirror')?.textContent).toBe('');
    await userEvent.type(input, 'First line');
    await userEvent.keyboard('{Shift>}{Enter}{/Shift}');
    await userEvent.type(input, 'Second line');
    await userEvent.keyboard('{Enter}');
    await expect.poll(() => submitted.mock.calls.length).toBe(2);
    expect(submitted).toHaveBeenLastCalledWith('First line\nSecond line');
  } finally {
    flushSync(() => root.unmount());
    host.remove();
    style.remove();
    document.body.style.background = '';
    document.documentElement.classList.remove('dark');
  }
});

it.each([
  { width: 20, height: 10000 },
  { width: 10000, height: 20 },
  { width: 12, height: 12 },
])(
  'keeps a $width × $height image discernible within the small preview',
  async ({ width, height }) => {
    const { AiAttachmentTrigger } =
      await import('@/features/editor/ui/ai/AiAttachmentTrigger');
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const src = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="green"/></svg>`)}`;
    try {
      const props: Parameters<typeof AiAttachmentTrigger>[0] = {
        attachment: {
          id: 'extreme',
          name: 'extreme.png',
          kind: 'image',
          previewUrl: src,
        },
        children: 'Image',
      };
      flushSync(() => root.render(createElement(AiAttachmentTrigger, props)));
      await page.getByRole('button', { name: 'Preview extreme.png' }).click();
      await expect
        .poll(() => {
          const image = document.querySelector<HTMLImageElement>(
            'img[alt="extreme.png"]',
          );
          return image?.complete && image.naturalWidth > 0;
        })
        .toBe(true);
      const image = document.querySelector<HTMLImageElement>(
        'img[alt="extreme.png"]',
      )!;
      const box = image.getBoundingClientRect();
      expect(Math.round(box.width)).toBeGreaterThanOrEqual(40);
      expect(Math.round(box.height)).toBeGreaterThanOrEqual(40);
      expect(box.width).toBeLessThanOrEqual(173);
      expect(box.height).toBeLessThanOrEqual(130);
    } finally {
      flushSync(() => root.unmount());
      host.remove();
    }
  },
);

it.each(['text', 'xlsx'] as const)(
  'opens the same %s document from the editor reference and the attachment tray using the app providers',
  async (kind) => {
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const src = URL.createObjectURL(
      kind === 'xlsx'
        ? await documentFixture('xlsx')
        : new Blob(['Document preview from either entry'], {
            type: 'text/plain',
          }),
    );
    const name = kind === 'xlsx' ? 'workbook.xlsx' : 'notes.txt';
    const previewBytesKey = previewBytesQueryOptions(src).queryKey;
    const painted = vi.spyOn(CanvasRenderingContext2D.prototype, 'fillText');
    const contentVisible = () =>
      kind === 'xlsx'
        ? painted.mock.calls.some(([text]) => String(text).includes('Revenue'))
        : document.querySelector('pre')?.textContent ===
          'Document preview from either entry';
    const attachment: AiAttachmentRef = {
      id: 'document',
      kind: 'file',
      name,
      previewUrl: src,
    };
    try {
      flushSync(() =>
        root.render(
          createElement(
            QueryClientProvider,
            { client },
            createElement(AiChatInput, {
              id: 'document-composer',
              surface: 'work-surface',
              value: 'Read [[attachment:document]]',
              onValueChange: () => undefined,
              onSubmit: () => undefined,
              attachments: [attachment],
              onAttachFiles: () => [],
            }),
          ),
        ),
      );
      await page
        .getByRole('textbox', { name: 'Ask AI' })
        .getByRole('button', { name: `Preview ${name}` })
        .click();
      await page
        .getByRole('button', { name: `Open document: ${name}` })
        .click();
      await expect.poll(contentVisible, { timeout: 10000 }).toBe(true);
      const inlinePreview = client.getQueryData(previewBytesKey);
      expect(inlinePreview?.bytes).toBeInstanceOf(ArrayBuffer);
      await page
        .getByRole('button', { name: 'Close document preview' })
        .click();
      painted.mockClear();
      await page
        .getByRole('list', { name: 'Attached files' })
        .getByRole('button', { name: `Preview ${name}` })
        .click();
      await page
        .getByRole('button', { name: `Open document: ${name}` })
        .click();
      await expect.poll(contentVisible, { timeout: 10000 }).toBe(true);
      const trayPreview = client.getQueryData(previewBytesKey);
      expect(trayPreview?.bytes).toBeInstanceOf(ArrayBuffer);
      expect(trayPreview?.contentKey).toBe(inlinePreview?.contentKey);
    } finally {
      flushSync(() => root.unmount());
      client.clear();
      painted.mockRestore();
      URL.revokeObjectURL(src);
      host.remove();
    }
  },
);
