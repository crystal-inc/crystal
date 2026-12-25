import { createElement } from 'react';
import { afterEach, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { compile } from 'tailwindcss';
import appCss from '@/styles/index.css?raw';
import tailwindCss from 'tailwindcss/index.css?raw';
import themeCss from 'tailwindcss/theme.css?raw';
import preflightCss from 'tailwindcss/preflight.css?raw';
import utilitiesCss from 'tailwindcss/utilities.css?raw';
import { cleanup, render } from '@testing-library/react';
import { InspectorColumn } from '@/features/editor/templates/primary/InspectorColumn';
import { useAppShellRightOverlayPanelController } from '@/shared/app-shell/hooks/useAppShellRightOverlayPanelController';
import { PROPERTIES_PANEL_DEFAULT_HEIGHT } from '@/shared/app-shell/metrics';
import { Panel } from '@/shared/panel';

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
  cleanup();
  styles.remove();
  localStorage.clear();
});

const ROOM = 700;

function Inspector({ rows }: { rows: number }) {
  const { state, actions, meta } = useAppShellRightOverlayPanelController();
  return createElement(
    'div',
    { style: { height: ROOM, width: 280 } },
    // The provider requires its children as a prop.
    // eslint-disable-next-line react/no-children-prop
    createElement(Panel.Provider, {
      state,
      actions,
      meta,
      children: createElement(
        InspectorColumn,
        null,
        createElement(
          'div',
          { 'data-properties-panel': '' },
          Array.from({ length: rows }, (_, index) =>
            createElement('div', { key: index, style: { height: 40 } }, index),
          ),
        ),
      ),
    }),
  );
}

it('fades what runs past the card inside it, and opens it up to all of it and back', async () => {
  await page.viewport(400, 800);
  const { container, rerender } = render(
    createElement(Inspector, { rows: 16 }),
  );
  await applyStyles(container);
  const card = () =>
    container.querySelector<HTMLElement>('[data-floating-container]')!;
  const height = () => Math.round(card().getBoundingClientRect().height);
  const button = (name: string) => page.getByRole('button', { name });

  await expect.poll(height).toBe(PROPERTIES_PANEL_DEFAULT_HEIGHT);
  const scroller = card().querySelector('[data-properties-scroll]')!;
  expect(getComputedStyle(scroller).maskImage).toContain('gradient');
  expect(getComputedStyle(card()).maskImage).toBe('none');

  await expect.element(button('Show all properties')).toBeInTheDocument();
  await applyStyles(container);
  await userEvent.click(button('Show all properties'));
  await applyStyles(container);
  // Its content and the arrow's row.
  await expect.poll(height).toBe(16 * 40 + 28);
  await userEvent.click(button('Show fewer properties'));
  await applyStyles(container);
  await expect.poll(height).toBe(PROPERTIES_PANEL_DEFAULT_HEIGHT);

  // More than there is room for: the card takes the room and scrolls.
  rerender(createElement(Inspector, { rows: 40 }));
  await userEvent.click(button('Show all properties'));
  await applyStyles(container);
  await expect.poll(height).toBe(ROOM);

  // What fits needs no arrow, and nothing to show is no card.
  rerender(createElement(Inspector, { rows: 5 }));
  await expect.poll(height).toBe(5 * 40);
  expect(container.querySelectorAll('button')).toHaveLength(0);
  rerender(createElement(Inspector, { rows: 0 }));
  await expect.poll(height).toBe(0);
});
