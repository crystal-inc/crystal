import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { page } from '@vitest/browser/context';
import { compile } from 'tailwindcss';
import appCss from '@/styles/index.css?raw';
import tailwindCss from 'tailwindcss/index.css?raw';
import themeCss from 'tailwindcss/theme.css?raw';
import preflightCss from 'tailwindcss/preflight.css?raw';
import utilitiesCss from 'tailwindcss/utilities.css?raw';
import { EditorModeSwitch } from '@/features/editor/templates/primary/EditorModeSwitch';

it('uses compact named icons and preserves the narrow-header mode selector', async () => {
  await page.viewport(1400, 800);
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
  const header = document.createElement('div');
  header.setAttribute('data-editor-canvas-titlebar', '');
  header.style.cssText = 'display:flex;width:1000px';
  const colors = document.createElement('div');
  colors.style.cssText =
    'color:var(--page-tab-resource-icon);background-color:var(--app-control-hover-bg)';
  const styles = document.createElement('style');
  document.head.append(styles);
  document.body.append(header, colors);
  const root = createRoot(header);
  const onChange = vi.fn();
  const render = (mode: 'design' | 'code') => {
    flushSync(() =>
      root.render(createElement(EditorModeSwitch, { mode, onChange })),
    );
    styles.textContent = compiler.build(
      Array.from(header.querySelectorAll('[class]')).flatMap((element) => [
        ...element.classList,
      ]),
    );
  };
  const visible = (element: Element) =>
    element.getBoundingClientRect().width > 0;
  const checkInactiveHover = async (button: HTMLButtonElement) => {
    await expect.poll(() => getComputedStyle(button).color).toBe(
      getComputedStyle(colors).color,
    );
    await expect.poll(() => getComputedStyle(button).backgroundColor).toBe(
      'rgba(0, 0, 0, 0)',
    );
    await page
      .getByRole('button', { name: button.ariaLabel!, exact: true })
      .hover();
    await expect.poll(() => getComputedStyle(button).backgroundColor).toBe(
      getComputedStyle(colors).backgroundColor,
    );
    await expect.poll(() => getComputedStyle(button).color).toBe(
      getComputedStyle(header.querySelector('[aria-pressed=true]')!).color,
    );
  };
  try {
    render('design');
    const group = header.querySelector('[role=group]')!;
    const design = group.querySelector<HTMLButtonElement>(
      '[aria-label=Design]',
    )!;
    const code = group.querySelector<HTMLButtonElement>('[aria-label=Code]')!;
    const selector = header.querySelector('.editor-mode-select')!;
    expect(visible(group)).toBe(true);
    expect(group.getBoundingClientRect().width).toBe(70);
    expect(group.getBoundingClientRect().height).toBe(32);
    for (const button of [design, code]) {
      expect(button.textContent).toBe('');
      expect(button.querySelector('svg')).not.toBeNull();
      expect(button.hasAttribute('data-tooltip-trigger')).toBe(true);
    }
    expect(design.getAttribute('aria-pressed')).toBe('true');
    await checkInactiveHover(code);
    code.click();
    expect(onChange).toHaveBeenLastCalledWith('code');
    render('code');
    expect(code.getAttribute('aria-pressed')).toBe('true');
    await checkInactiveHover(design);
    design.click();
    expect(onChange).toHaveBeenLastCalledWith('design');

    header.style.width = '759px';
    await expect.poll(() => visible(group)).toBe(false);
    expect(visible(selector)).toBe(true);
    await page.getByRole('combobox', { name: 'Editor mode' }).click();
    await page.getByRole('option', { name: 'Design', exact: true }).click();
    expect(onChange).toHaveBeenLastCalledWith('design');

    header.style.width = '760px';
    await expect.poll(() => visible(group)).toBe(true);
    expect(visible(selector)).toBe(false);
  } finally {
    flushSync(() => root.unmount());
    header.remove();
    colors.remove();
    styles.remove();
  }
});
