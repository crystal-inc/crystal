import { createElement } from 'react';
import { afterEach, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { compile } from 'tailwindcss';
import appCss from '@/styles/index.css?raw';
import tailwindCss from 'tailwindcss/index.css?raw';
import themeCss from 'tailwindcss/theme.css?raw';
import preflightCss from 'tailwindcss/preflight.css?raw';
import utilitiesCss from 'tailwindcss/utilities.css?raw';
import { OverlayProvider } from '@repo/ui-kit/overlays';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { useEditorChromeStore } from '@/features/editor/core/stores/editorChrome';
import { PageHeader } from '@/features/editor/templates/primary/PageHeader';
import { APP_SHELL_BAR_HEIGHT } from '@/shared/app-shell/metrics';
import { renderWithDoc } from '../../../_test-utils';
import '../../../_setup/clientHost';

const styles = document.createElement('style');
async function applyStyles(container: Element) {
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
  styles.textContent = compiler.build(
    Array.from(container.querySelectorAll('[class]')).flatMap((element) => [
      ...element.classList,
    ]),
  );
  document.head.append(styles);
}

afterEach(() => {
  styles.remove();
});

it('shows each of the header’s arrows only while the pointer is there', async () => {
  await page.viewport(900, 400);
  useEditorChromeStore.getState().update({ headerOpen: true });
  const { container, unmount } = await renderWithDoc(
    createElement(
      OverlayProvider,
      null,
      createElement(
        'div',
        {
          'data-canvas': '',
          style: {
            position: 'fixed',
            inset: `${APP_SHELL_BAR_HEIGHT}px 0 0`,
            background: 'linear-gradient(90deg, #f7f7f7 50%, #1a1a1a 50%)',
          },
        },
        createElement(PageHeader),
      ),
    ),
    {
      setup: (doc) =>
        useActivePageStore
          .getState()
          .setActivePageId(doc.getUserPages()[0]!.id),
    },
  );
  try {
    await applyStyles(container);
    const canvas = container.querySelector('[data-canvas]')!;
    const arrow = (label: string) =>
      container.querySelector<HTMLElement>(`[aria-label="${label}"]`)!;
    const opacity = (label: string) => getComputedStyle(arrow(label)).opacity;
    const at = (x: number, y: number) =>
      userEvent.hover(canvas, { position: { x, y }, force: true });

    await at(450, 300);
    await expect.poll(() => opacity('Hide header')).toBe('0');
    await at(700, 20);
    await expect.poll(() => opacity('Hide header')).toBe('1');
    await userEvent.click(arrow('Hide header'));

    await applyStyles(container);
    await at(450, 300);
    await expect.poll(() => opacity('Show header')).toBe('0');
    // Nothing stands between the canvas and the pointer until the arrow comes.
    expect(document.elementFromPoint(450, APP_SHELL_BAR_HEIGHT + 14)).toBe(
      canvas,
    );
    await at(200, 30);
    await expect.poll(() => opacity('Show header')).toBe('1');
    await applyStyles(container);
    await userEvent.click(arrow('Show header'));
    expect(arrow('Hide header')).toBeTruthy();
  } finally {
    unmount();
  }
});
