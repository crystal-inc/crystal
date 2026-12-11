import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { expect, it, vi } from 'vitest';
import { compile } from 'tailwindcss';
import appCss from '@/styles/index.css?raw';
import tailwindCss from 'tailwindcss/index.css?raw';
import themeCss from 'tailwindcss/theme.css?raw';
import preflightCss from 'tailwindcss/preflight.css?raw';
import utilitiesCss from 'tailwindcss/utilities.css?raw';
import { EditorTabsProvider } from '@/features/editor/core/hooks/useEditorTabs';
import { PageTabWorkSurfaceBridge } from '@/features/editor/templates/primary/page-tabs/PageTabWorkSurfaceBridge';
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

it('keeps the lane width through agent activity and reallocates it when the row or strip changes size', async () => {
  function BoundTabs() {
    useEditorTabsBinding();
    const bridge = {
      canvasColor: '#fff',
      children: createElement(TopBarPages),
    };
    return createElement(PageTabWorkSurfaceBridge, bridge);
  }

  const { service } = createFakeAgentSessionService();
  const tabs = {
    ownerId: crypto.randomUUID(),
    children: createElement(BoundTabs),
  };
  const { container, doc, unmount } = await renderWithProductData(
    createElement(EditorTabsProvider, tabs),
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
    const laneWidth = () =>
      parseFloat(strip.style.getPropertyValue('--tab-pages-width'));
    await expect.poll(laneWidth).toBeGreaterThan(114);
    // Let the browser deliver the initial sizes, including the viewport whose
    // size depends on the first allocation, before counting agent work.
    const nextFrame = () => new Promise(requestAnimationFrame);
    await nextFrame();
    await nextFrame();
    const originalWidth = laneWidth();
    const measure = vi.spyOn(strip, 'getBoundingClientRect');
    const pageId = doc.getUserPages()[0]!.id;
    const indicator = () => strip.querySelector('[data-agent-page]');
    flushSync(() =>
      service.canvas.notePending(doc.id, 'session', 'turn', [], pageId),
    );
    await nextFrame();
    expect(indicator()?.getAttribute('data-agent-page')).toBe(pageId);
    expect(laneWidth()).toBe(originalWidth);
    expect(measure).not.toHaveBeenCalled();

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
    expect(laneWidth()).toBe(originalWidth);
    expect(measure).not.toHaveBeenCalled();

    flushSync(() => {
      doc.addPage('Another page');
    });
    await expect.poll(laneWidth).toBeGreaterThan(originalWidth);
    expect(measure).toHaveBeenCalled();
    container.style.width = '160px';
    await expect.poll(laneWidth).toBe(160);
  } finally {
    unmount();
    container.remove();
    styles.remove();
    service.dispose();
    await doc.destroy();
  }
});
