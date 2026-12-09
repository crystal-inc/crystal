import { describe, expect, it } from 'vitest';
import {
  mainOpeningCamera,
  resolveMainOpening,
} from '@/features/editor/core/workspace/mainOpening';
import type { EditorTabsSnapshot } from '@/features/editor/core/editor-tabs/editorTabs';

const saved = {
  workspaceId: 'w',
  pageId: 'p1',
  camera: { x: -100, y: 40, scale: 0.5 },
  pageCameras: { p2: { x: 10, y: 20, scale: 2 } },
  selection: { targets: [] },
};
type Resource = EditorTabsSnapshot['tabs'][number]['resource'];
const tabs = (resource: Resource): EditorTabsSnapshot => ({
  tabs: [{ id: 't', resource, title: '' }],
  activeTabId: 't',
  contextWorkspaceId: 'w',
});
const page = (workspaceId: string, pageId: string): Resource => ({
  kind: 'canvas',
  workspaceId,
  pageId,
});
const open = (input: Partial<Parameters<typeof resolveMainOpening>[0]> = {}) =>
  resolveMainOpening({
    workspaceId: 'w',
    key: 'w',
    savedView: (key) => (key === 'w' ? saved : undefined),
    tabs: undefined,
    hasPage: () => true,
    currentPageId: null,
    ...input,
  });

describe('resolveMainOpening', () => {
  it('opens the saved page through its saved camera', () => {
    const opening = open();
    expect(opening.pageId).toBe('p1');
    expect(opening.restoring?.pageId).toBe('p1');
    expect(mainOpeningCamera(opening)).toEqual(saved.camera);
  });

  it('opens the page the active tab names, through that page’s own camera', () => {
    const opening = open({ tabs: tabs(page('w', 'p2')) });
    expect(opening.pageId).toBe('p2');
    expect(opening.restoring).toBeUndefined();
    expect(mainOpeningCamera(opening)).toEqual(saved.pageCameras.p2);
  });

  it('has no camera for a page this device never showed', () => {
    const opening = open({ tabs: tabs(page('w', 'p3')) });
    expect(opening.pageId).toBe('p3');
    expect(mainOpeningCamera(opening)).toBeUndefined();
  });

  it('ignores a tab of another file and a page the document lacks', () => {
    expect(open({ tabs: tabs(page('x', 'p2')) }).pageId).toBe('p1');
    const gone = open({
      tabs: tabs(page('w', 'p2')),
      hasPage: (pageId) => pageId !== 'p2',
    });
    expect(gone.pageId).toBe('p1');
  });

  it('reads the legacy key, and nothing saved for another file', () => {
    expect(open({ key: 'ref', legacyKey: 'w' }).restoring?.pageId).toBe('p1');
    const other = open({ workspaceId: 'x' });
    expect(other.pageId).toBeUndefined();
    expect(mainOpeningCamera(other)).toBeUndefined();
  });

  it('behind a browser tab restores only the page Main already shows', () => {
    const browser = tabs({ kind: 'browser', contentViewId: 'b' });
    expect(
      open({ tabs: browser, currentPageId: 'p1' }).restoring?.pageId,
    ).toBe('p1');
    const elsewhere = open({ tabs: browser, currentPageId: 'p2' });
    expect(elsewhere.restoring).toBeUndefined();
    expect(elsewhere.pageId).toBe('p2');
  });
});
