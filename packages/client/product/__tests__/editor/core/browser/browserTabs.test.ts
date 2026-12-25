import { describe, expect, it, vi } from 'vitest';
import type { BrowserHost } from '@/platform';
import { createBrowserTabs } from '@/features/editor/core/browser/browserTabs';
import { createEditorSpace } from '@/features/editor/core/editor-space/editorSpace';
import { fakeBrowserSession } from '../../../_browserHostFixture';

function setup() {
  const pages: ReturnType<typeof fakeBrowserSession>[] = [];
  const browser: BrowserHost = {
    openExternal: async () => {},
    createSession(options) {
      const page = fakeBrowserSession(options);
      pages.push(page);
      return page.session;
    },
  };
  const space = createEditorSpace();
  const undo = vi.fn(async () => {});
  space.register({
    descriptor: {
      viewId: 'main-canvas',
      paneId: 'main',
      resource: { kind: 'canvas', key: 'page' },
    },
    signal: new AbortController().signal,
    commands: { undo },
    release: () => {},
  });
  const tabs = createBrowserTabs(space, () => browser);
  const active = () => {
    const { activeId } = tabs.getSnapshot();
    return tabs.getSnapshot().tabs.findIndex((tab) => tab.id === activeId);
  };
  return { active, pages, space, tabs, undo };
}

describe('browser tabs', () => {
  it('opens a page beside the design and takes the canvas’s commands off it', async () => {
    const { active, space, tabs, undo } = setup();
    tabs.open();
    expect(active()).toBe(0);
    expect(space.getFocusedCanvasSession()).toBeNull();
    await space.history.undo();
    expect(undo).not.toHaveBeenCalled();

    tabs.showPage();
    expect(tabs.getSnapshot().activeId).toBeNull();
    await space.history.undo();
    expect(undo).toHaveBeenCalledOnce();
  });

  it('gives way when the canvas is focused elsewhere, and keeps the page loaded', () => {
    const { pages, space, tabs } = setup();
    tabs.open({ url: 'https://example.com/' });
    space.focus('main-canvas');
    expect(tabs.getSnapshot().activeId).toBeNull();
    expect(tabs.getSnapshot().tabs).toHaveLength(1);
    expect(pages[0]!.session.close).not.toHaveBeenCalled();
  });

  it('closes to the next tab, then the previous one, then the page', () => {
    const { active, pages, space, tabs } = setup();
    tabs.open();
    tabs.open();
    tabs.open();
    const [first, second, third] = tabs.getSnapshot().tabs;
    tabs.show(second!.id);
    tabs.close(second!.id);
    expect(tabs.getSnapshot().activeId).toBe(third!.id);
    tabs.close(third!.id);
    expect(tabs.getSnapshot().activeId).toBe(first!.id);
    tabs.close(first!.id);
    expect(active()).toBe(-1);
    expect(space.getFocusedViewId()).toBe('main-canvas');
    for (const page of pages) expect(page.session.close).toHaveBeenCalledOnce();
  });

  it('opens a page’s new window as a tab, brought forward only from the tab on screen', () => {
    const { active, pages, tabs } = setup();
    tabs.open({ url: 'https://example.com/' });
    pages[0]!.options.onOpenUrl?.('https://example.com/child');
    expect(active()).toBe(1);
    expect(pages[1]!.session.navigate).toHaveBeenCalledWith(
      'https://example.com/child',
    );
    // The first page is out of sight now.
    pages[0]!.options.onOpenUrl?.('https://example.com/other');
    expect(tabs.getSnapshot().tabs).toHaveLength(3);
    expect(active()).toBe(1);
  });

  it('answers the shortcuts a page hands back', () => {
    const { pages, tabs } = setup();
    tabs.open();
    const focusAddress = vi.fn();
    tabs.getSnapshot().tabs[0]!.subscribeFocusAddress(focusAddress);
    pages[0]!.options.onFocusAddress?.();
    expect(focusAddress).toHaveBeenCalledOnce();
    pages[0]!.options.onNewTab?.();
    expect(tabs.getSnapshot().tabs).toHaveLength(2);
    pages[1]!.options.onCloseTab?.();
    expect(tabs.getSnapshot().tabs).toHaveLength(1);
  });

  it('starts a failed page over in its place', () => {
    const { active, pages, tabs } = setup();
    tabs.open();
    tabs.open();
    tabs.show(tabs.getSnapshot().tabs[0]!.id);
    tabs.restart(tabs.getSnapshot().tabs[0]!.id);
    expect(tabs.getSnapshot().tabs).toHaveLength(2);
    expect(active()).toBe(0);
    expect(pages[0]!.session.close).toHaveBeenCalledOnce();
    expect(pages[2]!.session.close).not.toHaveBeenCalled();
  });

  it('closes every page at once and stays usable', () => {
    const { active, pages, space, tabs } = setup();
    tabs.open();
    tabs.open();
    tabs.closeAll();
    expect(tabs.getSnapshot()).toEqual({ tabs: [], activeId: null });
    expect(space.getFocusedViewId()).toBe('main-canvas');
    for (const page of pages) expect(page.session.close).toHaveBeenCalledOnce();
    tabs.open();
    expect(active()).toBe(0);
  });

  it('leaves its pages behind when another file opens, and keeps them for the same one', () => {
    const { pages, space, tabs } = setup();
    tabs.enterDocument('first');
    tabs.open({ url: 'https://example.com/' });
    tabs.enterDocument('first');
    expect(tabs.getSnapshot().tabs).toHaveLength(1);

    tabs.enterDocument('second');
    expect(tabs.getSnapshot()).toEqual({ tabs: [], activeId: null });
    expect(space.getFocusedViewId()).toBe('main-canvas');
    expect(pages[0]!.session.close).toHaveBeenCalledOnce();
  });

  it('opens nothing where the app cannot show a page', () => {
    const tabs = createBrowserTabs(createEditorSpace(), () => undefined);
    tabs.open();
    expect(tabs.getSnapshot().tabs).toHaveLength(0);
  });
});
