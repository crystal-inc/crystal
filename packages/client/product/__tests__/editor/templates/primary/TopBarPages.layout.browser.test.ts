import { SPACES_ENABLED } from '@/features/editor/core/editor-tabs/spacesEnabled';
import { createElement, createRef, useImperativeHandle } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { page } from '@vitest/browser/context';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { compile } from 'tailwindcss';
import appCss from '@/styles/index.css?raw';
import tailwindCss from 'tailwindcss/index.css?raw';
import themeCss from 'tailwindcss/theme.css?raw';
import preflightCss from 'tailwindcss/preflight.css?raw';
import utilitiesCss from 'tailwindcss/utilities.css?raw';
import {
  EditorTabsProvider,
  useEditorTabsOwner,
} from '@/features/editor/core/hooks/useEditorTabs';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { PageTabWorkSurfaceBridge } from '@/features/editor/templates/primary/page-tabs/PageTabWorkSurfaceBridge';
import { TopBarPages } from '@/features/editor/templates/primary/TopBarPages';
import { RouterProvider } from '@/navigation/RouterProvider';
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

it.skipIf(!SPACES_ENABLED)(
  'shares unused width and protects a full Page before a full Space on narrow strips',
  async () => {
    await page.viewport(1200, 800);
    const compiler = await compileTabStyles();
    const doc = await WorkspaceTesting.open({
      workspaceId: crypto.randomUUID(),
    });
    doc.addPage('A considerably longer page title');
    const [firstPage] = doc.getPages();
    const controller =
      createRef<ReturnType<typeof useEditorTabsOwner>['controller']>();
    function Fixture() {
      const { controller: tabs } = useEditorTabsOwner();
      useImperativeHandle(controller, () => tabs, [tabs]);
      const bridge = {
        canvasColor: '#fff',
        children: createElement(TopBarPages),
      };
      return createElement(PageTabWorkSurfaceBridge, bridge);
    }
    const container = document.createElement('div');
    container.style.cssText = 'width:920px;height:42px';
    const styles = document.createElement('style');
    document.body.append(container);
    document.head.append(styles);
    const root = createRoot(container);
    try {
      const tabsProps = {
        ownerId: doc.id,
        createBrowser: () => null,
        createCanvas: () => null,
        children: createElement(Fixture),
      };
      const workspaceProps = {
        value: doc,
        children: createElement(EditorTabsProvider, tabsProps),
      };
      flushSync(() =>
        root.render(
          createElement(
            RouterProvider,
            null,
            createElement(WorkspaceDocProvider, workspaceProps),
          ),
        ),
      );
      const tabs = controller.current!;
      const first = {
        kind: 'canvas',
        workspaceId: doc.id,
        pageId: firstPage!.id,
      } as const;
      const openBrowser = (id: string, title: string) =>
        tabs.open(
          { kind: 'browser', workspaceId: doc.id, contentViewId: id },
          title,
        );
      flushSync(() => {
        tabs.open(first, firstPage!.name);
        tabs.ensurePages(doc.id, doc.getPages());
        tabs.openSplit(first, 'left', firstPage!.name);
        for (let i = 1; i <= 9; i += 1) openBrowser(String(i), 'Browser ' + i);
      });

      const strip = container.querySelector<HTMLElement>('[role=tablist]')!;
      const measure = () => {
        styles.textContent = compiler.build(
          Array.from(container.querySelectorAll('[class]')).flatMap(
            (element) => [...element.classList],
          ),
        );
      };
      const lane = (name: 'pages' | 'spaces') => {
        const element = strip.querySelector<HTMLElement>(
          `.editor-tab-lane--${name}`,
        )!;
        const viewport = element.querySelector<HTMLElement>(
          '.editor-tab-viewport',
        )!;
        return { element, viewport };
      };
      const width = (element: Element) => element.getBoundingClientRect().width;
      const tabWidths = (name: 'pages' | 'spaces') =>
        [...lane(name).viewport.querySelectorAll('[role=tab]')].map(width);
      const labels = () =>
        [...strip.querySelectorAll('.editor-tab-add')].map(
          (button) => !button.hasAttribute('data-icon-only'),
        );
      const fullyVisibleTabs = (name: 'pages' | 'spaces') => {
        const { viewport } = lane(name);
        const bounds = viewport.getBoundingClientRect();
        return [...viewport.querySelectorAll('[role=tab]')].filter((tab) => {
          const rect = tab.getBoundingClientRect();
          return rect.left >= bounds.left && rect.right <= bounds.right;
        }).length;
      };
      const fullyVisibleSpaces = () => fullyVisibleTabs('spaces');

      measure();
      await expect.poll(() => fullyVisibleSpaces()).toBeGreaterThan(1);
      expect(tabWidths('pages')).toEqual([114, 114]);
      expect(tabWidths('spaces')).toEqual(Array(10).fill(130));
      expect(width(lane('spaces').element)).toBeGreaterThan(width(strip) / 3);
      expect(labels()).toEqual([true, true]);

      const firstTab = strip.querySelector<HTMLButtonElement>('[role=tab]')!;
      flushSync(() => firstTab.click());
      expect(firstTab.getAttribute('aria-selected')).toBe('true');
      expect(tabWidths('pages')).toEqual([114, 114]);
      const spaceViewport = lane('spaces').viewport;
      spaceViewport.scrollLeft = 144;
      await expect.poll(() => spaceViewport.scrollLeft).toBeGreaterThan(0);
      expect(lane('pages').viewport.scrollLeft).toBe(0);

      // Code mode and chat chrome can narrow the strip without resizing the
      // window. A full Space must not take the last full Page's room.
      container.style.width = '320px';
      await expect.poll(() => fullyVisibleTabs('pages')).toBeGreaterThan(0);
      expect(labels()).toEqual([false, false]);
      for (const button of strip.querySelectorAll('.editor-tab-add')) {
        const bounds = button.getBoundingClientRect();
        const header = strip.getBoundingClientRect();
        expect(bounds.left).toBeGreaterThanOrEqual(header.left);
        expect(bounds.right).toBeLessThanOrEqual(header.right + 0.25);
      }

      // Growing the same strip restores the Space minimum and both labels.
      container.style.width = '920px';
      await expect.poll(() => labels()).toEqual([true, true]);
      await expect.poll(() => fullyVisibleSpaces()).toBeGreaterThan(1);

      await page.viewport(760, 800);
      container.style.width = '500px';
      await expect.poll(() => labels()).toEqual([false, false]);
      expect(tabWidths('pages')).toEqual([104, 104]);
      expect(tabWidths('spaces')).toEqual(Array(10).fill(120));
      expect(fullyVisibleSpaces()).toBeGreaterThan(0);

      const firstId = firstTab.dataset.pageTabId;
      flushSync(() => {
        const others = tabs
          .getSnapshot()
          .tabs.filter((tab) => tab.id !== firstId);
        tabs.close(others.map((tab) => tab.id));
        openBrowser('only', 'Only space');
      });
      container.style.width = '490px';
      await expect.poll(() => labels()).toEqual([true, false]);
      expect(fullyVisibleSpaces()).toBe(1);

      flushSync(() => {
        tabs.close(
          tabs
            .getSnapshot()
            .tabs.filter((tab) => tab.id !== firstId)
            .map((tab) => tab.id),
        );
      });
      container.style.width = '315px';
      await expect.poll(() => labels()).toEqual([false, true]);
      expect(lane('spaces').viewport.hidden).toBe(true);
    } finally {
      root.unmount();
      container.remove();
      styles.remove();
      await doc.destroy();
    }
  },
);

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
    createBrowser: () => null,
    createCanvas: () => null,
    children: createElement(BoundTabs),
  };
  const { container, doc, unmount } = await renderWithProductData(
    createElement(RouterProvider, null, createElement(EditorTabsProvider, tabs)),
    { agentService: service },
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
