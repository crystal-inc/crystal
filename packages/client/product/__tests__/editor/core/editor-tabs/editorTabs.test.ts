import { describe, expect, it } from 'vitest';
import {
  createEditorTabs,
  isWorkspacePage,
  type EditorTabsSnapshot,
} from '@/features/editor/core/editor-tabs/editorTabs';
import { projectTabStrip } from '@/features/editor/core/editor-tabs/tabStripProjection';

const EMPTY: EditorTabsSnapshot = {
  tabs: [],
  activeTabId: null,
  contextWorkspaceId: null,
};
const page = (pageId: string, workspaceId = 'w') =>
  ({ kind: 'canvas', workspaceId, pageId }) as const;

function setup() {
  const controller = createEditorTabs(EMPTY, () => {});
  const one = controller.open(page('p1'), 'Page 1');
  const two = controller.open(page('p2'), 'Page 2');
  const three = controller.open(page('p3'), 'Page 3');
  return { controller, one, two, three };
}

describe('open', () => {
  it('reuses the tab of a page that is already open and renames it', () => {
    const { controller, one } = setup();
    const again = controller.open(page('p1'), 'Renamed');
    expect(again.id).toBe(one.id);
    expect(again.title).toBe('Renamed');
    expect(controller.getSnapshot().activeTabId).toBe(one.id);
    expect(controller.getSnapshot().tabs).toHaveLength(3);
  });

  it('drops the tab of a deleted page and renames the rest with their pages', () => {
    const { controller, one, two } = setup();
    controller.updateWorkspace('w', [
      { id: 'p2', name: 'Renamed' },
      { id: 'p3', name: 'Page 3' },
    ]);
    const tabs = controller.getSnapshot().tabs;
    expect(tabs.some((tab) => tab.id === one.id)).toBe(false);
    expect(tabs.find((tab) => tab.id === two.id)?.title).toBe('Renamed');
  });
});

describe('projectTabStrip', () => {
  it('lists the pages of the open document in document order', () => {
    const { controller, one, two, three } = setup();
    controller.open(page('other', 'x'), 'Elsewhere');
    const strip = projectTabStrip(controller.getSnapshot().tabs, 'w', [
      'p3',
      'p1',
      'p2',
    ]);

    expect(strip.pages.map((tab) => tab.id)).toEqual([
      three.id,
      one.id,
      two.id,
    ]);
    expect(strip.sections.map((section) => section.key)).toEqual(['w']);
    expect(strip.shortcutNumbers.get(one.id)).toBe(2);
  });
});

describe('pages belong to their document', () => {
  it("never activates another document's page when the active page closes", () => {
    const controller = createEditorTabs(EMPTY, () => {});
    const a1 = controller.open(page('p1', 'a'), 'A page');
    controller.open(page('p2', 'b'), 'B page');
    controller.activate(a1.id);
    const aLater = controller.open(page('p3', 'a'), 'A later');
    const next = controller.close([aLater.id]);

    expect(next?.id).toBe(a1.id);
    expect(next && isWorkspacePage(next, 'a')).toBe(true);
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
      { id: 'p4', name: 'Page 4' },
    ]);
    controller.updateWorkspace('w', [
      { id: 'p1', name: 'Page 1' },
      { id: 'p2', name: 'Page 2' },
      { id: 'p3', name: 'Page 3' },
      { id: 'p4', name: 'Page 4' },
    ]);
    expect(stillCurrent()).toBe(true);
    controller.activate(two.id);
    expect(stillCurrent()).toBe(false);
  });

  it('is retired when the page on screen disappears', () => {
    const { controller, one } = setup();
    controller.activate(one.id);
    const stillCurrent = controller.captureIntent();
    controller.updateWorkspace('w', [
      { id: 'p2', name: 'Page 2' },
      { id: 'p3', name: 'Page 3' },
    ]);
    expect(stillCurrent()).toBe(false);
  });
});

describe('close and move', () => {
  it('returns to the last active surviving tab before using a neighbor', () => {
    const { controller, one, two, three } = setup();
    controller.activate(one.id);
    controller.activate(three.id);
    controller.activate(two.id);
    expect(controller.close([two.id, three.id])?.id).toBe(one.id);
  });

  it('uses the last active tab even when another tab is closer', () => {
    const { controller, one, two, three } = setup();
    controller.activate(one.id);
    controller.activate(two.id);
    expect(controller.close([two.id])?.id).toBe(one.id);
    expect(controller.getSnapshot().tabs).toContainEqual(three);
  });

  it('uses the neighbor rule for saved tabs without activation history', () => {
    const { controller, one, two, three } = setup();
    const { contextWorkspaceId, tabs } = controller.getSnapshot();
    const restored = createEditorTabs(
      { contextWorkspaceId, tabs, activeTabId: two.id },
      () => {},
    );
    expect(restored.close([two.id])?.id).toBe(three.id);
    expect(restored.close([three.id])?.id).toBe(one.id);
  });

  it('moves a tab before another, or after every tab with no target', () => {
    const { controller, one, two, three } = setup();
    const ids = () => controller.getSnapshot().tabs.map((tab) => tab.id);

    controller.move(three.id, one.id);
    expect(ids()).toEqual([three.id, one.id, two.id]);

    controller.move(three.id, null);
    expect(ids()).toEqual([one.id, two.id, three.id]);
  });
});
