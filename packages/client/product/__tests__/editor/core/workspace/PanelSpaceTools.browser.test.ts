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
import { mainCanvasViewState } from '@/features/editor/core/engine/canvasStateBinding';
import { PanelSpaceTools } from '@/features/editor/ui/editor/components/PanelSpaceTools';
import { workspaceViewIdentity } from '@/features/editor/core/workspace/workspaceViewIdentity';
import { getWorkspaceDocumentRef } from '@/features/workspace-runtime/workspaceDocumentReferences';
import { RouterProvider } from '@/navigation/RouterProvider';
import '../../../_setup/clientHost';

// Thumbnail rendering is independent of the Recent/Tools layout being measured.
vi.mock('@/features/editor/ui/editor/components/RecentCanvasPreview', () => ({
  RecentCanvasPreview: () => null,
}));

it('caps Recent chips, fades only clipped names and never scrolls New tab horizontally', async () => {
  await page.viewport(1200, 800);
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
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  const first = doc.getPages()[0]!;
  const workspaceKey = workspaceViewIdentity(
    doc.id,
    getWorkspaceDocumentRef(doc),
  ).key;
  const oldPage = mainCanvasViewState.page.getState().activePageId;
  mainCanvasViewState.page.getState().setActivePageId(first.id);
  const controller =
    createRef<ReturnType<typeof useEditorTabsOwner>['controller']>();
  function Fixture() {
    const { controller: tabs } = useEditorTabsOwner();
    useImperativeHandle(controller, () => tabs, [tabs]);
    return createElement(PanelSpaceTools, {
      paneId: 'space-1',
      anchor: null,
      viewId: 'test',
      single: false,
    });
  }
  const pane = document.createElement('div');
  pane.style.cssText = 'position:relative;width:390px;height:550px';
  const styles = document.createElement('style');
  document.head.append(styles);
  document.body.append(pane);
  const root = createRoot(pane);
  try {
    const tabsProps = {
      ownerId: doc.id,
      createBrowser: () => null,
      createCanvas: () => null,
      children: createElement(Fixture),
    };
    const routerProps = {
      children: createElement(EditorTabsProvider, tabsProps),
    };
    const documentProps = {
      value: doc,
      children: createElement(RouterProvider, routerProps),
    };
    flushSync(() =>
      root.render(createElement(WorkspaceDocProvider, documentProps)),
    );
    const longTitle = 'Crystal | AI UI Design Tool & Collaborative Editor';
    flushSync(() => {
      const longPage = doc.addPage(longTitle);
      for (let i = 0; i < 5; i++) {
        const pageId = doc.addPage(`Page ${i + 2}`);
        controller.current!.rememberView(workspaceKey, {
          kind: 'canvas',
          workspaceId: doc.id,
          pageId,
          title: `Page ${i + 2}`,
        });
      }
      controller.current!.rememberView(workspaceKey, {
        kind: 'canvas',
        workspaceId: doc.id,
        pageId: longPage,
        title: longTitle,
      });
      controller.current!.rememberView(workspaceKey, {
        kind: 'canvas',
        workspaceId: doc.id,
        pageId: first.id,
        title: first.name,
      });
    });
    styles.textContent = compiler.build(
      Array.from(pane.querySelectorAll('[class]')).flatMap((element) => [
        ...element.classList,
      ]),
    );
    const section = pane.querySelector<HTMLElement>(
      '[aria-label="Choose a view"]',
    )!;
    const recent = pane.querySelector('[aria-label="Recent pages"]')!;
    const chip = [...recent.querySelectorAll('button')].find(
      (button) => button.textContent === longTitle,
    )!;
    for (const width of [390, 260, 180, 510, 320]) {
      pane.style.width = `${width}px`;
      await expect
        .poll(() => section.scrollWidth - section.clientWidth)
        .toBeLessThanOrEqual(1);
      expect(pane.scrollWidth - pane.clientWidth).toBeLessThanOrEqual(1);
      expect(chip.getBoundingClientRect().width).toBeLessThanOrEqual(200);
      await expect
        .poll(() =>
          chip
            .querySelector('.overflow-fade-text')
            ?.hasAttribute('data-overflowing'),
        )
        .toBe(true);
    }
    pane.style.width = '510px';
    const featured = recent.querySelector<HTMLButtonElement>(
      `[aria-label="${first.name}"]`,
    )!;
    await expect
      .poll(() =>
        featured
          .querySelector('.overflow-fade-text')
          ?.hasAttribute('data-overflowing'),
      )
      .toBe(false);
    expect(visibleChipCount(recent)).toBeGreaterThan(1);
    await page.getByRole('button', { name: 'Open page', exact: true }).click();
    expect(section.scrollWidth - section.clientWidth).toBeLessThanOrEqual(1);
  } finally {
    flushSync(() => root.unmount());
    pane.remove();
    styles.remove();
    doc.destroy();
    mainCanvasViewState.page.getState().setActivePageId(oldPage);
  }
});
function visibleChipCount(recent: Element) {
  return [...recent.querySelectorAll('button')].filter(
    (button) => getComputedStyle(button).visibility !== 'hidden',
  ).length;
}
