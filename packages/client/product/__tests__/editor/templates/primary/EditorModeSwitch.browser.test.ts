import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { page, userEvent } from '@vitest/browser/context';
import { compile } from 'tailwindcss';
import appCss from '@/styles/index.css?raw';
import tailwindCss from 'tailwindcss/index.css?raw';
import themeCss from 'tailwindcss/theme.css?raw';
import preflightCss from 'tailwindcss/preflight.css?raw';
import utilitiesCss from 'tailwindcss/utilities.css?raw';
import { useCanvasPreferencesStore } from '@/features/editor/core/stores/canvasPreferences';
import { EditorModeSwitch } from '@/features/editor/templates/primary/EditorModeSwitch';
import { LiveModeTool } from '@/features/editor/ui/toolbar/tools/LiveModeTool';

it('toggles either side of the switch and keeps a single active icon', async () => {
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
  header.style.cssText =
    'display:flex;width:1000px;background:var(--app-shell-bg)';
  const toolbar = document.createElement('div');
  const theme = document.createElement('div');
  theme.append(header, toolbar);
  const styles = document.createElement('style');
  document.head.append(styles);
  document.body.append(theme);
  const root = createRoot(header);
  const toolbarRoot = createRoot(toolbar);
  const onChange = vi.fn();
  const originalProgramAnimation =
    useCanvasPreferencesStore.getState().programAnimation;
  const render = (mode: 'design' | 'code') => {
    flushSync(() => {
      useCanvasPreferencesStore.setState({ programAnimation: mode === 'code' });
      root.render(createElement(EditorModeSwitch, { mode, onChange }));
      toolbarRoot.render(createElement(LiveModeTool));
    });
    styles.textContent = compiler.build(
      Array.from(theme.querySelectorAll('[class]')).flatMap((element) => [
        ...element.classList,
      ]),
    );
  };
  const visible = (element: Element) =>
    element.getBoundingClientRect().width > 0;
  const centerX = (element: Element) => {
    const { left, width } = element.getBoundingClientRect();
    return left + width / 2;
  };
  try {
    render('design');
    const toggle = page.getByRole('switch', { name: 'Code mode' });
    const button = toggle.element();
    const track = button.querySelector('.compact-switch-track')!;
    const thumb = track.querySelector('.compact-switch-thumb')!;
    const liveButton = toolbar.querySelector('[role=switch]')!;
    const liveTrack = liveButton.querySelector('.compact-switch-track')!;
    const liveThumb = liveTrack.querySelector('.compact-switch-thumb')!;
    const selector = header.querySelector('.editor-mode-select')!;
    expect(visible(button)).toBe(true);
    expect(track.getBoundingClientRect().width).toBe(
      liveTrack.getBoundingClientRect().width,
    );
    expect(track.getBoundingClientRect().height).toBe(
      liveTrack.getBoundingClientRect().height,
    );
    expect(thumb.getBoundingClientRect().width).toBe(
      liveThumb.getBoundingClientRect().width,
    );
    expect(thumb.getBoundingClientRect().height).toBe(
      liveThumb.getBoundingClientRect().height,
    );
    expect(liveTrack.getBoundingClientRect().width).toBe(30);
    expect(liveTrack.getBoundingClientRect().height).toBe(18);
    expect(liveThumb.getBoundingClientRect().width).toBe(14);
    expect(liveThumb.getBoundingClientRect().height).toBe(14);
    expect(getComputedStyle(thumb).borderRadius).toBe(
      getComputedStyle(liveThumb).borderRadius,
    );
    expect(button.getBoundingClientRect().width).toBe(
      liveButton.getBoundingClientRect().width,
    );
    expect(button.getBoundingClientRect().height).toBe(30);
    expect(button.hasAttribute('data-tooltip-trigger')).toBe(true);
    const activeIcon = () => thumb.querySelector('svg')!;
    const designGlyph = activeIcon().innerHTML;
    expect(button.querySelectorAll('svg')).toHaveLength(1);
    expect(activeIcon().getBoundingClientRect().width).toBe(8);
    expect(centerX(activeIcon())).toBe(centerX(track) - 6);
    expect(button.getAttribute('aria-checked')).toBe('false');
    const lightTrack = getComputedStyle(liveTrack).backgroundColor;
    expect(getComputedStyle(track).backgroundColor).toBe(lightTrack);
    expect(getComputedStyle(thumb).color).toBe('rgb(17, 19, 24)');

    // Click the side with the already-active icon. The whole control toggles.
    await toggle.click({ position: { x: 16, y: 15 } });
    expect(onChange).toHaveBeenLastCalledWith('code');
    render('code');
    expect(button.getAttribute('aria-checked')).toBe('true');
    expect(button.querySelectorAll('svg')).toHaveLength(1);
    expect(activeIcon().innerHTML).not.toBe(designGlyph);
    expect(activeIcon().getBoundingClientRect().width).toBe(8);
    await expect.poll(() => centerX(activeIcon())).toBe(centerX(track) + 6);
    expect(getComputedStyle(track).backgroundColor).toBe(lightTrack);
    await expect
      .poll(() => getComputedStyle(liveTrack).backgroundColor)
      .toBe('rgb(17, 19, 24)');
    expect(getComputedStyle(thumb).backgroundColor).toBe('rgb(255, 255, 255)');
    expect(getComputedStyle(thumb).color).toBe('rgb(17, 19, 24)');

    await toggle.click({ position: { x: 28, y: 15 } });
    expect(onChange).toHaveBeenLastCalledWith('design');
    render('design');
    expect(document.activeElement).toBe(button);
    await userEvent.keyboard('{Enter}');
    expect(onChange).toHaveBeenLastCalledWith('code');
    render('code');

    theme.classList.add('dark');
    await expect
      .poll(() => getComputedStyle(track).backgroundColor)
      .toBe('rgb(116, 116, 116)');
    expect(getComputedStyle(liveTrack).backgroundColor).toBe(
      'rgb(144, 144, 144)',
    );
    expect(getComputedStyle(liveThumb).backgroundColor).toBe('rgb(37, 37, 37)');
    expect(getComputedStyle(thumb).backgroundColor).toBe('rgb(244, 244, 244)');
    expect(getComputedStyle(thumb).color).toBe('rgb(37, 37, 37)');
    render('design');
    expect(activeIcon().innerHTML).toBe(designGlyph);
    await expect
      .poll(() => getComputedStyle(liveTrack).backgroundColor)
      .toBe('rgb(116, 116, 116)');
    expect(getComputedStyle(track).backgroundColor).toBe('rgb(116, 116, 116)');
    expect(getComputedStyle(thumb).backgroundColor).toBe('rgb(244, 244, 244)');
    expect(getComputedStyle(thumb).color).toBe('rgb(37, 37, 37)');

    render('code');
    header.style.width = '759px';
    await expect.poll(() => visible(button)).toBe(false);
    expect(visible(selector)).toBe(true);
    await page.getByRole('combobox', { name: 'Editor mode' }).click();
    await page.getByRole('option', { name: 'Design', exact: true }).click();
    expect(onChange).toHaveBeenLastCalledWith('design');

    header.style.width = '760px';
    await expect.poll(() => visible(button)).toBe(true);
    expect(visible(selector)).toBe(false);
  } finally {
    flushSync(() => {
      root.unmount();
      toolbarRoot.unmount();
      useCanvasPreferencesStore.setState({
        programAnimation: originalProgramAnimation,
      });
    });
    theme.remove();
    styles.remove();
  }
});
