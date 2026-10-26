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
  it('opens a split of a view as a tab of its own and activates it', () => {
    const { controller, one } = setup();
    const split = controller.openSplit(one.resource as never, 'right', 'Page 1');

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
