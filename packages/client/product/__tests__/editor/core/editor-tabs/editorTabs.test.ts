import { describe, expect, it } from 'vitest';
import {
  createEditorTabs,
  editorTabAnchor,
  mainViewAnchor,
  mainViewResource,
  tabsClosedBy,
  type EditorTabsSnapshot,
} from '@/features/editor/core/editor-tabs/editorTabs';
import { projectTabStrip } from '@/features/editor/core/editor-tabs/tabStripProjection';
import { showsOnWorkspaceStrip } from '@/features/editor/core/editor-tabs/editorTabs';

const EMPTY: EditorTabsSnapshot = {
  tabs: [],
  activeTabId: null,
  contextWorkspaceId: null,
};
const page = (pageId: string) =>
  ({ kind: 'canvas', workspaceId: 'w', pageId }) as const;

function setup() {
  const controller = createEditorTabs(EMPTY, () => {});
  const one = controller.open(page('p1'), 'Page 1');
  const two = controller.open(page('p2'), 'Page 2');
  const browser = controller.open(
    { kind: 'browser', contentViewId: 'v1' },
    'Docs',
  );
  return { controller, one, two, browser };
}

describe('splits as tabs', () => {
  it('keeps a new Space independent of the page from which it was opened', () => {
    const { controller } = setup();
    const space = controller.openSpace(page('p1'));

    expect(controller.getSnapshot().activeTabId).toBe(space.id);
    expect(space.title).toBe('New Space');
    expect(mainViewAnchor(space)).toBe(editorTabAnchor(space));

    controller.updateWorkspace('w', [{ id: 'p2', name: 'Page 2' }]);
    const saved = controller
      .getSnapshot()
      .tabs.find((tab) => tab.id === space.id);
    expect(saved?.title).toBe('New Space');
    expect(saved && mainViewResource(saved)).toEqual(page('p2'));
  });

  it('opens a split of a view as a tab of its own and activates it', () => {
    const { controller, one } = setup();
    const split = controller.openSplit(
      one.resource as never,
      'right',
      'Page 1',
    );

    expect(controller.getSnapshot().activeTabId).toBe(split.id);
    expect(split.resource).toMatchObject({
      kind: 'split',
      primary: page('p1'),
      mainSide: 'right',
    });
    // Main shows the page; the second view belongs to the split itself.
    expect(mainViewResource(split)).toEqual(page('p1'));
    expect(mainViewAnchor(split)).toBe(editorTabAnchor(one));
    expect(editorTabAnchor(split)).not.toBe(editorTabAnchor(one));
    // The page keeps its own tab.
    expect(controller.getSnapshot().tabs).toContainEqual(one);
  });

  it('never deduplicates two splits of the same page', () => {
    const { controller, one } = setup();
    const a = controller.openSplit(one.resource as never, 'left', 'Page 1');
    const b = controller.openSplit(one.resource as never, 'left', 'Page 1');
    expect(a.id).not.toBe(b.id);
  });

  it("replaces a split's Main view or the side it sits on", () => {
    const { controller, one, two } = setup();
    const split = controller.openSplit(one.resource as never, 'left', 'Page 1');
    const updated = controller.updateSplit(split.id, {
      primary: two.resource as never,
      title: 'Page 2',
      mainSide: 'right',
    });
    expect(updated?.resource).toMatchObject({
      primary: page('p2'),
      mainSide: 'right',
    });
    expect(updated?.title).toBe('Page 2');
  });

  it('closes a split whose Main is a browser along with that browser', () => {
    const { controller, one, browser } = setup();
    const split = controller.openSplit(
      browser.resource as never,
      'left',
      'Docs',
    );
    const pageSplit = controller.openSplit(
      one.resource as never,
      'left',
      'Page 1',
    );
    expect(
      tabsClosedBy(controller.getSnapshot().tabs, [browser.id]).map(
        (tab) => tab.id,
      ),
    ).toEqual([browser.id, split.id]);
    controller.close([browser.id]);
    const ids = controller.getSnapshot().tabs.map((tab) => tab.id);
    expect(ids).not.toContain(split.id);
    expect(ids).toContain(pageSplit.id);
  });

  it('drops a split whose Main page was deleted and renames it with its page', () => {
    const { controller, one, two } = setup();
    const gone = controller.openSplit(one.resource as never, 'left', 'Page 1');
    const kept = controller.openSplit(two.resource as never, 'left', 'Page 2');
    controller.updateWorkspace('w', [{ id: 'p2', name: 'Renamed' }]);
    const tabs = controller.getSnapshot().tabs;
    expect(tabs.some((tab) => tab.id === gone.id)).toBe(false);
    expect(tabs.find((tab) => tab.id === kept.id)?.title).toBe('Renamed');
  });
});

describe('projectTabStrip', () => {
  it('lists pages on the left and every other tab as a space on the right', () => {
    const { controller, one, two, browser } = setup();
    const split = controller.openSplit(one.resource as never, 'left', 'Page 1');
    const strip = projectTabStrip(controller.getSnapshot().tabs);

    expect(strip.sections.flatMap((section) => section.tabs)).toEqual([
      one,
      two,
    ]);
    expect(strip.spaces.map((tab) => tab.id)).toEqual([browser.id, split.id]);
    expect(strip.orderedTabs.map((tab) => tab.id)).toEqual([
      one.id,
      two.id,
      browser.id,
      split.id,
    ]);
    expect(strip.shortcutNumbers.get(split.id)).toBe(4);
  });
});

describe('spaces belong to the workspace they were opened in', () => {
  const pageOf = (workspaceId: string, pageId: string) =>
    ({ kind: 'canvas', workspaceId, pageId }) as const;
  const browserOf = (workspaceId: string, contentViewId: string) =>
    ({ kind: 'browser', workspaceId, contentViewId }) as const;

  function twoWorkspaces() {
    const controller = createEditorTabs(EMPTY, () => {});
    const a1 = controller.open(pageOf('a', 'p1'), 'A page');
    const aBrowser = controller.open(browserOf('a', 'va'), 'A docs');
    // A page of B opened while working in A.
    const bFromA = controller.open(pageOf('b', 'p2'), 'B page');
    const bBrowser = controller.open(browserOf('b', 'vb'), 'B docs');
    return { controller, a1, aBrowser, bFromA, bBrowser };
  }

  it('lists only the spaces opened in the open workspace', () => {
    const { controller, aBrowser, bFromA, bBrowser } = twoWorkspaces();
    const { tabs } = controller.getSnapshot();

    expect(projectTabStrip(tabs, 'a').spaces.map((tab) => tab.id)).toEqual([
      aBrowser.id,
      bFromA.id,
    ]);
    expect(projectTabStrip(tabs, 'b').spaces.map((tab) => tab.id)).toEqual([
      bBrowser.id,
    ]);
  });

  it('keeps the active tab on the strip even when it was opened elsewhere', () => {
    const { controller, aBrowser } = twoWorkspaces();
    const { tabs } = controller.getSnapshot();

    expect(
      projectTabStrip(tabs, 'b', [], aBrowser.id).spaces.map((tab) => tab.id),
    ).toContain(aBrowser.id);
  });

  it("never activates another workspace's space when the active space closes", () => {
    const { controller, a1, bBrowser } = twoWorkspaces();
    controller.activate(a1.id);
    // Opened in A, but stored after B's browser.
    const aLater = controller.open(browserOf('a', 'va2'), 'A later');
    const next = controller.close([aLater.id]);

    expect(next?.id).not.toBe(bBrowser.id);
    expect(next && showsOnWorkspaceStrip(next, 'a')).toBe(true);
  });
});

describe('captured intent', () => {
  // Adding a page publishes its tab before the action that added it resumes;
  // that must not read as the reader having moved on.
  it('survives changes that only follow the document', () => {
    const { controller, two } = setup();
    const stillCurrent = controller.captureIntent();
    controller.ensurePages('w', [
      { id: 'p1', name: 'Page 1' },
      { id: 'p2', name: 'Renamed' },
      { id: 'p3', name: 'Page 3' },
    ]);
    controller.updateWorkspace('w', [
      { id: 'p1', name: 'Page 1' },
      { id: 'p2', name: 'Page 2' },
      { id: 'p3', name: 'Page 3' },
    ]);
    controller.updateTitle('v1', 'Docs home');
    expect(stillCurrent()).toBe(true);
    controller.activate(two.id);
    expect(stillCurrent()).toBe(false);
  });

  it('is retired when the page on screen disappears', () => {
    const { controller, one } = setup();
    controller.activate(one.id);
    const stillCurrent = controller.captureIntent();
    controller.updateWorkspace('w', [{ id: 'p2', name: 'Page 2' }]);
    expect(stillCurrent()).toBe(false);
  });
});

describe('move', () => {
  it('returns to the last active surviving main tab before using a neighbor', () => {
    const { controller, one, two, browser } = setup();
    controller.activate(one.id);
    controller.activate(browser.id);
    controller.activate(two.id);
    expect(controller.close([two.id, browser.id])?.id).toBe(one.id);
  });

  it('uses the last active tab even when another tab is closer', () => {
    const { controller, one, two, browser } = setup();
    controller.activate(one.id);
    controller.activate(two.id);
    expect(controller.close([two.id])?.id).toBe(one.id);
    expect(controller.getSnapshot().tabs).toContainEqual(browser);
  });

  it('uses the existing neighbor rule for saved tabs without activation history', () => {
    const { controller, one, two, browser } = setup();
    const { contextWorkspaceId, tabs } = controller.getSnapshot();
    const restored = createEditorTabs(
      { contextWorkspaceId, tabs, activeTabId: two.id },
      () => {},
    );
    expect(restored.close([two.id])?.id).toBe(browser.id);
    expect(restored.close([browser.id])?.id).toBe(one.id);
  });

  it('moves a tab before another, or after every tab with no target', () => {
    const { controller, one, two, browser } = setup();
    const ids = () => controller.getSnapshot().tabs.map((tab) => tab.id);

    controller.move(browser.id, one.id);
    expect(ids()).toEqual([browser.id, one.id, two.id]);

    controller.move(browser.id, null);
    expect(ids()).toEqual([one.id, two.id, browser.id]);
  });
});
