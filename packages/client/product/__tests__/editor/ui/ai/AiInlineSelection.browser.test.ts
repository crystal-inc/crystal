import { createElement, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { commands, userEvent } from 'vitest/browser';
import { expect, it, vi } from 'vitest';
import { compile } from 'tailwindcss';
import appCss from '@/styles/index.css?raw';
import tailwindCss from 'tailwindcss/index.css?raw';
import themeCss from 'tailwindcss/theme.css?raw';
import preflightCss from 'tailwindcss/preflight.css?raw';
import utilitiesCss from 'tailwindcss/utilities.css?raw';
import { AiInlineAttachment } from '@/features/editor/ui/ai/AiInlineAttachment';
import type { chatSelectionCommands } from '@test/_setup/chatSelection';
import { AiChatInput } from '@/features/editor/ui/ai/AiChatInput';

declare module 'vitest/browser' {
  interface BrowserCommands {
    selectChatReference(side: 'left' | 'right'): Promise<void>;
    chatSelectionScreenshot(): Promise<string>;
    chatReferenceSnapshot(): ReturnType<
      typeof chatSelectionCommands.chatReferenceSnapshot
    >;
  }
}

async function fixtureStyles() {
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
  const style = document.createElement('style');
  document.head.append(style);
  return {
    style,
    build(root: HTMLElement, extra = '') {
      style.textContent =
        compiler.build(
          Array.from(root.querySelectorAll('[class]'))
            .flatMap((node) => Array.from(node.classList))
            .concat(Array.from(root.classList)),
        ) + extra;
    },
  };
}

it.each(
  ['light', 'dark'].flatMap(
    (theme) =>
      [
        { side: 'left', editable: true, theme },
        { side: 'right', editable: true, theme },
        { side: 'left', editable: false, theme },
        { side: 'right', editable: false, theme },
      ] as const,
  ),
)(
  'selects a whole reference from $side (editable: $editable, theme: $theme)',
  async ({ side, editable, theme }) => {
    const host = document.createElement('div');
    host.setAttribute('data-selection-test', '');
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
    host.className = `select-text ${theme === 'dark' ? 'dark' : ''}`;
    host.style.cssText =
      'width:600px;padding:16px;background:var(--app-surface-bg);color:var(--foreground)';
    document.head.append(style);
    document.body.append(host);
    const root = createRoot(host);
    const changed = vi.fn();
    function Composer() {
      const [value, setValue] = useState('Before [[attachment:photo]] after');
      return createElement(AiChatInput, {
        id: 'selection',
        value,
        onValueChange: (text) => {
          changed(text);
          setValue(text);
        },
        attachments: [{ id: 'photo', name: 'photo.png', kind: 'image' }],
        onSubmit: () => {},
        onAttachFiles: () => [],
      });
    }
    try {
      flushSync(() =>
        root.render(
          editable
            ? createElement(Composer)
            : createElement(
                'p',
                null,
                'Before ',
                createElement(AiInlineAttachment, {
                  attachment: { id: 'photo', name: 'photo.png', kind: 'image' },
                  number: 1,
                }),
                ' after',
              ),
        ),
      );
      style.textContent = compiler.build(
        Array.from(host.querySelectorAll('[class]'))
          .flatMap((element) => Array.from(element.classList))
          .concat(Array.from(host.classList)),
      );
      const before = await commands.chatReferenceSnapshot();
      await commands.selectChatReference(side);
      const button = host.querySelector(
        '.chat-inline-node button[aria-label="Preview photo.png"]',
      )!;
      const atom = button.closest('.chat-inline-node')!;
      await expect
        .poll(() => atom.hasAttribute('data-chat-inline-selected'))
        .toBe(true);
      expect(getComputedStyle(button).color).toBe('rgb(255, 255, 255)');
      const after = await commands.chatReferenceSnapshot();
      if (side === 'right') {
        const pixels = async (png: string) => {
          const image = new Image();
          image.src = `data:image/png;base64,${png}`;
          await image.decode();
          const canvas = document.createElement('canvas');
          canvas.width = image.width;
          canvas.height = image.height;
          const context = canvas.getContext('2d')!;
          context.drawImage(image, 0, 0);
          const { x, y, width, height } = before.prefix;
          const scale = image.width / before.width;
          return Array.from(
            context.getImageData(
              Math.ceil(x * scale),
              Math.ceil(y * scale),
              Math.floor(width * scale) - 1,
              Math.floor(height * scale) - 1,
            ).data,
          );
        };
        const a = await pixels(after.png),
          b = await pixels(before.png);
        expect(a.every((value, index) => value === b[index])).toBe(true);
      }
      // Compare the actual painted bands at the text and the adjacent attachment margin.
      const decode = async (png: string) => {
        const image = new Image();
        image.src = `data:image/png;base64,${png}`;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = image.width;
        canvas.height = image.height;
        const context = canvas.getContext('2d')!;
        context.drawImage(image, 0, 0);
        return { context, width: image.width, height: image.height };
      };
      const baseline = await decode(before.png);
      const selected = await decode(after.png);
      const scale = selected.width / after.width;
      const band = (x: number) => {
        const top = Math.max(0, Math.floor((after.prefix.y - 10) * scale));
        const height = Math.min(
          selected.height - top,
          Math.ceil((after.prefix.height + 20) * scale),
        );
        const previous = baseline.context.getImageData(
          Math.floor(x * scale),
          top,
          1,
          height,
        ).data;
        const pixels = selected.context.getImageData(
          Math.floor(x * scale),
          top,
          1,
          height,
        ).data;
        const background = theme === 'dark' ? [107, 107, 107] : [31, 31, 31];
        const rows = Array.from({ length: height }, (_, i) => i).filter(
          (i) =>
            background.every(
              (value, channel) =>
                Math.abs(pixels[i * 4 + channel]! - value) <= 1,
            ) &&
            [0, 1, 2].some(
              (channel) =>
                pixels[i * 4 + channel] !== previous[i * 4 + channel],
            ),
        );
        expect(rows.length).toBeGreaterThan(0);
        return {
          top: rows[0]!,
          bottom: rows.at(-1)!,
          color: Array.from(
            pixels.slice(
              rows[Math.floor(rows.length / 2)]! * 4,
              rows[Math.floor(rows.length / 2)]! * 4 + 4,
            ),
          ),
        };
      };
      const textBand = band(
        side === 'left'
          ? after.prefix.x + after.prefix.width - 2
          : after.suffix.x + 2,
      );
      for (const x of [
        side === 'left'
          ? after.reference.x + 1
          : after.reference.x + after.reference.width - 2,
      ]) {
        const referenceBand = band(x);

        expect(Math.abs(referenceBand.top - textBand.top)).toBeLessThanOrEqual(
          1,
        );
        expect(
          Math.abs(referenceBand.bottom - textBand.bottom),
        ).toBeLessThanOrEqual(1);
        referenceBand.color.forEach((channel, index) =>
          expect(
            Math.abs(channel - textBand.color[index]!),
          ).toBeLessThanOrEqual(1),
        );
        const expected = theme === 'dark' ? [107, 107, 107] : [31, 31, 31];
        expected.forEach((channel, index) =>
          expect(
            Math.abs(referenceBand.color[index]! - channel),
          ).toBeLessThanOrEqual(1),
        );
      }
      if (!editable) {
        const selection = document.getSelection()!;
        const range = selection.getRangeAt(0);
        expect(range.intersectsNode(button.querySelector('svg')!)).toBe(true);
        expect(range.intersectsNode(button.lastElementChild!)).toBe(true);
        selection.removeAllRanges();
        await expect
          .poll(() => atom.hasAttribute('data-chat-inline-selected'))
          .toBe(false);
        return;
      }
      await userEvent.keyboard(side === 'left' ? '{Backspace}' : '{Delete}');
      await expect
        .poll(() => changed.mock.lastCall?.[0])
        .not.toContain('[[attachment:');
      expect(
        host.querySelector(
          '.chat-inline-node button[aria-label="Preview photo.png"]',
        ),
      ).toBeNull();
      const mod = /Mac/.test(navigator.platform) ? 'Meta' : 'Control';
      await userEvent.keyboard(`{${mod}>}z{/${mod}}`);
      await expect
        .poll(() =>
          host.querySelector(
            '.chat-inline-node button[aria-label="Preview photo.png"]',
          ),
        )
        .not.toBeNull();
      await userEvent.keyboard('{ArrowRight}{ArrowRight}');
      await expect
        .poll(() =>
          host
            .querySelector('.chat-inline-node')
            ?.hasAttribute('data-chat-inline-selected'),
        )
        .toBe(false);
    } finally {
      flushSync(() => root.unmount());
      host.remove();
      style.remove();
    }
  },
);

it('measures a continuous selection around each attachment and typography fixture', async () => {
  const fixtures = [
    {
      font: 'Arial, sans-serif',
      size: 14,
      lineHeight: 24,
      scale: 1,
      kind: 'file',
    },
    {
      font: 'Georgia, serif',
      size: 20,
      lineHeight: 34,
      scale: 1.25,
      kind: 'file',
    },
    {
      font: 'Arial, sans-serif',
      size: 16,
      lineHeight: 24,
      scale: 1,
      kind: 'canvas',
    },
  ] as const;
  const styles = await fixtureStyles();
  const host = document.createElement('div');
  host.setAttribute('data-selection-test', '');
  document.body.append(host);
  const root = createRoot(host);
  try {
    for (const { font, size, lineHeight, scale, kind } of fixtures) {
      host.style.cssText = `width:600px;transform:scale(${scale});transform-origin:top left`;
      const changed = vi.fn();
      function Composer() {
        const [value, setValue] = useState(
          `Existing text\nAsd${kind === 'file' ? '[[attachment:photo]]' : '[Frame 1](crystal-node:frame-1)'}Dasd\nUntouched`,
        );
        return createElement(AiChatInput, {
          id: 'measured',
          value,
          onValueChange: (text) => {
            setValue(text);
            changed(text);
          },
          attachments: [{ id: 'photo', kind: 'image', name: 'photo.png' }],
          onAttachFiles: () => [],
          onSubmit: () => {},
        });
      }
      flushSync(() => root.render(createElement(Composer)));
      styles.build(
        host,
        `[data-selection-test] [role=textbox] {font:${size}px/${lineHeight}px ${font};} [data-selection-test] .ai-prompt-editor {height:${lineHeight * 3}px;flex:none;}`,
      );
      const editor = host.querySelector<HTMLElement>('[role=textbox]')!;
      editor.focus();
      const paragraph = editor.querySelectorAll('p')[1]!;
      const range = document.createRange();
      range.selectNodeContents(paragraph);
      document.getSelection()!.removeAllRanges();
      document.getSelection()!.addRange(range);
      document.dispatchEvent(new Event('selectionchange'));
      await expect
        .poll(
          () =>
            host.querySelectorAll('[data-chat-selection-layer] > span').length,
        )
        .toBe(1);
      const band = host.querySelector<HTMLElement>(
        '[data-chat-selection-layer] > span',
      )!;
      const reference = host.querySelector('.chat-inline-node')!;
      const widget = document.createRange();
      widget.selectNodeContents(reference);
      const expected = widget.getBoundingClientRect();
      const painted = band.getBoundingClientRect();
      expect(painted.top).toBeCloseTo(expected.top, 0);
      expect(painted.bottom).toBeCloseTo(expected.bottom, 0);
      expect(painted.left).toBeLessThan(expected.left);
      expect(painted.right).toBeGreaterThan(expected.right);
      expect(getComputedStyle(paragraph, '::selection').backgroundColor).toBe(
        'rgba(0, 0, 0, 0)',
      );
      await userEvent.keyboard('{Backspace}');
      await expect
        .poll(() => changed.mock.lastCall?.[0])
        .toBe('Existing text\n\nUntouched');
      await expect
        .poll(() => host.querySelectorAll('[data-chat-selection-layer]').length)
        .toBe(0);

      document.getSelection()?.removeAllRanges();
      flushSync(() => root.render(null));
      expect(editor.isConnected).toBe(false);
      styles.style.textContent = '';
    }
  } finally {
    document.getSelection()?.removeAllRanges();
    flushSync(() => root.unmount());
    host.remove();
    styles.style.remove();
  }
});

it('styles interface selection globally while preserving canvas text colours', async () => {
  const styles = await fixtureStyles();
  const host = document.createElement('div');
  const ui = document.createElement('span');
  ui.textContent = 'Interface';
  ui.style.color = 'rgb(20, 30, 40)';
  const canvas = document.createElement('div');
  canvas.setAttribute('data-canvas-text-editor', '');
  canvas.contentEditable = 'true';
  canvas.style.color = 'transparent';
  const run = document.createElement('span');
  run.textContent = 'Canvas text';
  run.style.color = 'rgb(200, 20, 30)';
  canvas.append(run);
  const chat = document.createElement('div');
  host.append(ui, canvas, chat);
  const root = createRoot(chat);
  document.body.append(host);
  try {
    flushSync(() =>
      root.render(
        createElement(
          'p',
          null,
          createElement(AiInlineAttachment, {
            attachment: { id: 'guard', name: 'photo.png', kind: 'image' },
            number: 1,
          }),
        ),
      ),
    );
    styles.build(host);
    expect(getComputedStyle(ui, '::selection').color).toBe(
      'rgb(255, 255, 255)',
    );
    expect(getComputedStyle(canvas, '::selection').color).toBe(
      'rgba(0, 0, 0, 0)',
    );
    expect(getComputedStyle(run, '::selection').color).toBe('rgb(200, 20, 30)');
    expect(getComputedStyle(run, '::selection').backgroundColor).toBe(
      'rgba(0, 0, 0, 0)',
    );
    const range = document.createRange();
    range.setStart(run.firstChild!, 1);
    range.setEnd(run.firstChild!, 4);
    document.getSelection()!.removeAllRanges();
    document.getSelection()!.addRange(range);
    canvas.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, buttons: 1 }),
    );
    chat
      .querySelector('button')!
      .dispatchEvent(
        new PointerEvent('pointermove', { bubbles: true, buttons: 1 }),
      );
    expect(document.getSelection()!.anchorNode).toBe(run.firstChild);
    expect(document.getSelection()!.focusNode).toBe(run.firstChild);
    expect(document.getSelection()!.toString()).toBe('anv');
    canvas.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
  } finally {
    flushSync(() => root.unmount());
    host.remove();
    styles.style.remove();
  }
});

it.each(
  ['light', 'dark'].flatMap((theme) =>
    [true, false].map((editable) => ({ theme, editable })),
  ),
)(
  'keeps unselected text and reference numbers visible when only the last attachment is selected ($theme, editable: $editable)',
  async ({ theme, editable }) => {
    const styles = await fixtureStyles();
    const host = document.createElement('div');
    host.setAttribute('data-selection-test', '');
    host.className = theme === 'dark' ? 'dark' : '';
    host.style.cssText =
      'width:600px;padding:16px;background:var(--app-surface-bg);color:var(--foreground)';
    document.body.append(host);
    const root = createRoot(host);
    const attachments = Array.from({ length: 8 }, (_, i) => ({
      id: `file-${i}`,
      name: `photo-${i}.png`,
      kind: 'image' as const,
    }));
    function Composer() {
      const [value, setValue] = useState(
        'Untouched ' +
          attachments.map((file) => `[[attachment:${file.id}]]`).join(''),
      );
      return createElement(AiChatInput, {
        id: 'many-references',
        value,
        onValueChange: setValue,
        attachments,
        onSubmit: () => {},
        onAttachFiles: () => [],
      });
    }
    const pixels = async (png: string, rect: DOMRect) => {
      const image = new Image();
      image.src = `data:image/png;base64,${png}`;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0);
      const hostBounds = host.getBoundingClientRect();
      const scale = image.width / hostBounds.width;
      return Array.from(
        context.getImageData(
          Math.ceil((rect.left - hostBounds.left) * scale),
          Math.ceil((rect.top - hostBounds.top) * scale),
          Math.floor(rect.width * scale) - 1,
          Math.floor(rect.height * scale) - 1,
        ).data,
      );
    };
    try {
      flushSync(() =>
        root.render(
          editable
            ? createElement(Composer)
            : createElement(
                'p',
                null,
                'Untouched ',
                ...attachments.map((attachment, i) =>
                  createElement(AiInlineAttachment, {
                    key: attachment.id,
                    attachment,
                    number: i + 1,
                  }),
                ),
              ),
        ),
      );
      styles.build(host);
      const editor = host.querySelector<HTMLElement>('[role=textbox]');
      editor?.focus();
      // Place a real caret after all references, then select just the last atom.
      const range = document.createRange();
      range.selectNodeContents(host.querySelector('p')!);
      range.collapse(false);
      document.getSelection()!.removeAllRanges();
      document.getSelection()!.addRange(range);
      document.dispatchEvent(new Event('selectionchange'));
      const first = host.querySelector<HTMLElement>(
        '[aria-label="Preview photo-0.png"]',
      )!;
      const beforeColor = getComputedStyle(first).color;
      const untouched = document.createRange();
      untouched.selectNodeContents(host.querySelector('p')!.firstChild!);
      const before = await commands.chatSelectionScreenshot();
      const last = host
        .querySelector('[aria-label="Preview photo-7.png"]')!
        .closest('.chat-inline-node')!;
      if (editable) await userEvent.keyboard('{Shift>}{ArrowLeft}{/Shift}');
      else {
        range.selectNodeContents(last);
        document.getSelection()!.removeAllRanges();
        document.getSelection()!.addRange(range);
        document.dispatchEvent(new Event('selectionchange'));
      }
      await expect
        .poll(() => last.hasAttribute('data-chat-inline-selected'))
        .toBe(true);
      expect(host.querySelectorAll('[data-chat-inline-selected]').length).toBe(
        1,
      );
      expect(getComputedStyle(first).color).toBe(beforeColor);
      const after = await commands.chatSelectionScreenshot();
      for (const rect of [
        first.getBoundingClientRect(),
        untouched.getBoundingClientRect(),
      ]) {
        const original = await pixels(before, rect);
        const selected = await pixels(after, rect);
        expect(selected.every((pixel, i) => pixel === original[i])).toBe(true);
      }
    } finally {
      document.getSelection()?.removeAllRanges();
      flushSync(() => root.unmount());
      host.remove();
      styles.style.remove();
    }
  },
);
