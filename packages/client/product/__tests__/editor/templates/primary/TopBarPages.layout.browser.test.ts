import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { compile } from 'tailwindcss';
import appCss from '@/styles/index.css?raw';
import tailwindCss from 'tailwindcss/index.css?raw';
import themeCss from 'tailwindcss/theme.css?raw';
import preflightCss from 'tailwindcss/preflight.css?raw';
import utilitiesCss from 'tailwindcss/utilities.css?raw';
import { EditorTabsProvider } from '@/features/editor/core/hooks/useEditorTabs';
import { TopBarPages } from '@/features/editor/templates/primary/TopBarPages';
import { useEditorTabsBinding } from '@/features/editor/core/hooks/useEditorTabsBinding';
import { renderWithProductData } from '../../../_test-utils';
import { createFakeAgentSessionService } from '../../../features/agent/_fakeAgentSessionService';
import '../../../_setup/clientHost';

function compileTabStyles() {
  const sources: Record<string, string> = {
    tailwindcss: tailwindCss,
    './theme.css': themeCss,
    './preflight.css': preflightCss,
    './utilities.css': utilitiesCss,
  };
  return compile(appCss, {
    loadStylesheet: async (id) => ({
      path: id,
      base: '',
      content: sources[id],
    }),
  });
}

it('keeps the tabs as wide as their names through agent activity, and scrolls them once they run out of room', async () => {
  function BoundTabs() {
    useEditorTabsBinding();
    return createElement(TopBarPages);
  }

  // Wider than the strip, so that pointing at a tab never scrolls the window.
  await page.viewport(900, 400);
  const { service } = createFakeAgentSessionService();
  const provided = {
    ownerId: crypto.randomUUID(),
    children: createElement(BoundTabs),
  };
  const { container, doc, unmount } = await renderWithProductData(
    createElement(EditorTabsProvider, provided),
    { agentService: service, routed: true },
  );
  const styles = document.head.appendChild(document.createElement('style'));
  try {
    container.style.cssText = 'width:800px;height:42px';
    const compiler = await compileTabStyles();
    styles.textContent = compiler.build(
      Array.from(container.querySelectorAll('[class]')).flatMap((element) => [
        ...element.classList,
      ]),
    );
    const strip = container.querySelector<HTMLElement>('[role=tablist]')!;
    const viewport = strip.querySelector<HTMLElement>('.editor-tab-viewport')!;
    const tabs = () =>
      Array.from(strip.querySelectorAll<HTMLElement>('[role=tab]'));
    const width = () => tabs()[0]!.getBoundingClientRect().width;
    const nextFrame = () => new Promise(requestAnimationFrame);
    await expect.poll(width).toBeGreaterThan(40);
    const originalWidth = width();
    const pageId = doc.getUserPages()[0]!.id;
    const indicator = () => strip.querySelector('[data-agent-page]');
    flushSync(() =>
      service.canvas.notePending(doc.id, 'session', 'turn', [], pageId),
    );
    await nextFrame();
    expect(indicator()?.getAttribute('data-agent-page')).toBe(pageId);
    expect(width()).toBe(originalWidth);

    flushSync(() =>
      service.canvas.peek(doc)!.receive(
        'session',
        {
          seq: 1,
          turnId: 'turn',
          sessionPath: [],
          createdAt: new Date(0).toISOString(),
          payload: { kind: 'turn.completed' },
        },
        'live',
      ),
    );
    await nextFrame();
    expect(indicator()).toBeNull();
    expect(width()).toBe(originalWidth);

    flushSync(() => {
      doc.addPage('Another page');
      doc.addPage('A page with a longer name');
    });
    await expect.poll(() => tabs().length).toBe(3);
    // Each as wide as its own name, whatever the others are called.
    expect(width()).toBe(originalWidth);
    const [, second, third] = tabs().map(
      (tab) => tab.getBoundingClientRect().width,
    );
    expect(third).toBeGreaterThan(second!);
    expect(viewport.hasAttribute('data-scroll-overflowing')).toBe(false);

    // Pointing at a tab moves nothing. The open one takes the room its options
    // stand in, after its name, and gives it back.
    const boxes = () =>
      tabs().map((tab) => {
        const { left, width } = tab.getBoundingClientRect();
        return { left, width };
      });
    const resting = boxes();
    const room = 16;
    expect(resting[2]!.left - resting[1]!.left - resting[1]!.width).toBe(2);
    const name = () =>
      tabs()[2]!
        .closest('.page-tab')!
        .querySelector('[data-page-tab-content] > [aria-hidden] > *')!
        .getBoundingClientRect();
    await page.elementLocator(tabs()[2]!).hover();
    const options = () =>
      strip
        .querySelector('[aria-label="A page with a longer name options"]')!
        .getBoundingClientRect();
    expect(boxes()).toEqual(resting);
    await page.elementLocator(tabs()[2]!).click();
    await expect.poll(() => tabs()[2]!.ariaSelected).toBe('true');
    await expect.poll(() => options().width).toBe(20);
    expect(options().left).toBeGreaterThanOrEqual(name().right);
    expect(boxes()).toEqual([
      { ...resting[0]!, width: resting[0]!.width - room },
      { ...resting[1]!, left: resting[1]!.left - room },
      { left: resting[2]!.left - room, width: resting[2]!.width + room },
    ]);
    // The open tab's name is set heavier, and is still whole.
    const sizer = tabs()[2]!
      .closest('.page-tab')!
      .querySelector('.page-tab-sizer')!;
    expect(getComputedStyle(sizer).fontWeight).toBe('500');

    container.style.width = '200px';
    await expect
      .poll(() => viewport.hasAttribute('data-scroll-overflowing'))
      .toBe(true);
    const fade = (end: string) =>
      viewport.style.getPropertyValue(`--scroll-fade-${end}`);
    expect(fade('start')).toBe('0px');
    expect(fade('end')).toBe('16px');
    viewport.scrollLeft = viewport.scrollWidth;
    await expect.poll(() => fade('start')).toBe('16px');
    expect(fade('end')).toBe('0px');
  } finally {
    unmount();
    container.remove();
    styles.remove();
    service.dispose();
    await doc.destroy();
  }
});
