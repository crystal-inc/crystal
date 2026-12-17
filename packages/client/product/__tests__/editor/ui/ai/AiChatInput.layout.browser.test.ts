import { createElement, createRef, useImperativeHandle, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { isInputDismissalClickBlocked } from '@repo/shared';
import { compile } from 'tailwindcss';
import appCss from '@/styles/index.css?raw';
import tailwindCss from 'tailwindcss/index.css?raw';
import themeCss from 'tailwindcss/theme.css?raw';
import preflightCss from 'tailwindcss/preflight.css?raw';
import utilitiesCss from 'tailwindcss/utilities.css?raw';
import {
  AiChatInput,
  type AiChatInputSurface,
} from '@/features/editor/ui/ai/AiChatInput';

async function fixture(
  rich: boolean,
  surface: AiChatInputSurface,
  focusHint?: string,
) {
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
  const host = document.createElement('div');
  host.style.width = '420px';
  document.body.append(host);
  const root = createRoot(host);
  const draft = createRef<{ change(value: string): void }>();
  const errors: string[] = [];
  const onError = (event: ErrorEvent) => errors.push(event.message);
  window.addEventListener('error', onError);
  function Composer() {
    const [value, setValue] = useState(focusHint ? '' : 'Short message');
    useImperativeHandle(draft, () => ({ change: setValue }), []);
    return createElement(AiChatInput, {
      id: 'layout',
      surface,
      value,
      onValueChange: setValue,
      focusHint,
      ...(rich ? { onAttachFiles: () => [] } : {}),
    });
  }
  flushSync(() => root.render(createElement(Composer)));
  style.textContent = compiler.build(
    [...document.querySelectorAll('[class]')].flatMap((node) => [
      ...node.classList,
    ]),
  );
  const input = host.querySelector<HTMLElement>('[role=textbox],textarea')!;
  const scrolling = input.closest<HTMLElement>('.ai-prompt-editor') ?? input;
  return {
    host,
    input,
    scrolling,
    errors,
    change: (value: string) => flushSync(() => draft.current!.change(value)),
    dispose() {
      flushSync(() => root.unmount());
      host.remove();
      style.remove();
      window.removeEventListener('error', onError);
    },
  };
}

async function expectTranscriptSelectionToStayOutsideComposer() {
  const text = document.createElement('p');
  text.textContent = 'Selected transcript text';
  text.style.userSelect = 'text';
  text.style.setProperty('-webkit-user-select', 'text');
  const panel = document.createElement('div');
  panel.setAttribute('role', 'button');
  panel.setAttribute('aria-label', 'Panel');
  panel.style.cssText = 'width:100px;height:30px';
  panel.addEventListener('pointerdown', (event) => event.preventDefault());
  document.body.append(text, panel);
  try {
    const range = document.createRange();
    range.selectNodeContents(text);
    document.getSelection()!.removeAllRanges();
    document.getSelection()!.addRange(range);
    expect(document.getSelection()!.toString()).toBe(
      'Selected transcript text',
    );
    await page.getByRole('button', { name: 'Panel', exact: true }).click();
    expect(document.getSelection()!.toString()).toBe(
      'Selected transcript text',
    );
  } finally {
    document.getSelection()?.removeAllRanges();
    text.remove();
    panel.remove();
  }
}

it.each([true, false])(
  'blurs the composer before outside controls consume pointerdown (rich: %s)',
  async (rich) => {
    const f = await fixture(rich, 'work-surface');
    const outside = document.createElement('div');
    const sawFocus = vi.fn();
    const sawDismissal = vi.fn();
    try {
      // Preserve the original cold transcript selection before the first
      // composer focus. Then exercise the original rich dismissal sequence.
      if (rich) await expectTranscriptSelectionToStayOutsideComposer();
      document.body.append(outside);
      for (const label of ['Canvas', 'Layers', 'Properties']) {
        const target = document.createElement(
          label === 'Canvas' ? 'canvas' : 'div',
        );
        target.setAttribute('role', 'button');
        target.setAttribute('aria-label', label);
        target.style.cssText = 'display:block;width:100px;height:30px';
        target.addEventListener('pointerdown', (event) => {
          sawFocus(document.activeElement === f.input);
          sawDismissal(isInputDismissalClickBlocked(event, 'create-element'));
          event.preventDefault();
          event.stopPropagation();
        });
        outside.append(target);
        if (label === 'Canvas') {
          await page.getByRole('textbox', { name: 'Ask AI' }).click();
        } else {
          // Set up the focused caret directly. The outside click is still a real browser gesture.
          f.input.focus();
          if (f.input.isContentEditable) {
            const selection = document.getSelection();
            selection?.collapse(f.input, 0);
            expect(f.input.contains(selection?.anchorNode ?? null)).toBe(true);
          }
        }
        expect(document.activeElement).toBe(f.input);
        sawFocus.mockClear();
        sawDismissal.mockClear();
        await page.getByRole('button', { name: label, exact: true }).click();
        expect(document.activeElement).not.toBe(f.input);
        expect(sawFocus).toHaveBeenCalledExactlyOnceWith(false);
        expect(sawDismissal).toHaveBeenCalledExactlyOnceWith(true);
        await userEvent.keyboard('j');
        expect(document.activeElement).not.toBe(f.input);
        expect(
          f.input instanceof HTMLTextAreaElement
            ? f.input.value
            : f.input.textContent,
        ).toBe('Short message');
        const selection = document.getSelection();
        expect(
          selection?.anchorNode
            ? f.input.contains(selection.anchorNode)
            : false,
        ).toBe(false);
      }
      // Also retire an old caret if focus was already released before the click.
      await page.getByRole('textbox', { name: 'Ask AI' }).click();
      f.input.blur();
      await page.getByRole('button', { name: 'Canvas', exact: true }).click();
      await userEvent.keyboard('j');
      expect(document.activeElement).not.toBe(f.input);
      expect(
        f.input instanceof HTMLTextAreaElement
          ? f.input.value
          : f.input.textContent,
      ).toBe('Short message');
      await page.getByRole('textbox', { name: 'Ask AI' }).click();
      expect(document.activeElement).toBe(f.input);
      await userEvent.keyboard('j');
      expect(
        f.input instanceof HTMLTextAreaElement
          ? f.input.value
          : f.input.textContent,
      ).toContain('j');
    } finally {
      f.dispose();
      outside.remove();
    }
  },
);

it('centers the smaller focus hint on the placeholder line', async () => {
  const f = await fixture(true, 'work-surface', '⌘E to focus');
  try {
    const hint = page.getByText('⌘E to focus').element();
    const placeholder = page
      .getByText('What would you like to create?')
      .element();
    const hintStyle = getComputedStyle(hint);
    const placeholderStyle = getComputedStyle(placeholder);

    expect(parseFloat(hintStyle.fontSize)).toBeLessThan(
      parseFloat(placeholderStyle.fontSize),
    );
    expect(hintStyle.color).toBe(placeholderStyle.color);
    expect(getComputedStyle(f.input, '::before').content).toBe('none');
    const hintRect = hint.getBoundingClientRect();
    const placeholderRect = placeholder.getBoundingClientRect();
    expect(hintRect.y + hintRect.height / 2).toBeCloseTo(
      placeholderRect.y + placeholderRect.height / 2,
    );
  } finally {
    f.dispose();
  }
});

const surfaces: readonly AiChatInputSurface[] = [
  'floating',
  'work-surface',
  'chat',
];
it.each(
  [true, false].flatMap((rich) =>
    surfaces.map((surface) => ({ rich, surface })),
  ),
)(
  'grows and shrinks with text, scrolls after 150px and keeps that cap in shorter windows ($surface, rich: $rich)',
  async ({ rich, surface }) => {
    await page.viewport(900, 800);
    const f = await fixture(rich, surface);
    try {
      await expect
        .poll(() => f.scrolling.getBoundingClientRect().height)
        .toBe(surface === 'chat' ? 45 : 34);
      const initial = f.scrolling.getBoundingClientRect().height;
      const card = f.host.querySelector('[aria-label="AI prompt"]')!;
      const send = page.getByRole('button', { name: 'Send' }).element();
      expect(getComputedStyle(send).borderRadius).toBe(
        surface === 'chat' ? '6px' : '12px',
      );
      if (surface !== 'floating') {
        const radius = surface === 'chat' ? '16px' : '18px';
        expect(getComputedStyle(card).borderRadius).toBe(radius);
        expect(getComputedStyle(card.firstElementChild!).borderRadius).toBe(
          radius,
        );
      }
      const cardHeight = card.getBoundingClientRect().height;
      f.change('One line\nTwo lines\nThree lines');
      await expect
        .poll(() => f.scrolling.getBoundingClientRect().height)
        .toBeGreaterThan(initial);
      expect(card.getBoundingClientRect().height).toBeGreaterThan(cardHeight);
      f.change(
        Array.from({ length: 30 }, (_, i) => `Line ${i + 1}`).join('\n'),
      );
      await expect
        .poll(() => f.scrolling.getBoundingClientRect().height)
        .toBe(150);
      expect(f.scrolling.scrollHeight).toBeGreaterThan(
        f.scrolling.clientHeight,
      );
      f.scrolling.scrollTop = 60;
      expect(f.scrolling.scrollTop).toBeGreaterThan(0);
      await page.viewport(900, 600);
      expect(f.scrolling.getBoundingClientRect().height).toBe(150);
      f.change('Short message');
      await expect
        .poll(() => f.scrolling.getBoundingClientRect().height)
        .toBe(initial);
      expect(f.errors).toEqual([]);
    } finally {
      f.dispose();
      await page.viewport(1280, 900);
    }
  },
);
