import { describe, expect, it } from 'vitest';
import {
  resolveMainOpening,
  type MainOpening,
} from '@/features/editor/core/workspace/mainOpening';
import type { EditorTabsSnapshot } from '@/features/editor/core/editor-tabs/editorTabs';

// Main last showed p2; p1 is the file's first page.
const saved = {
  workspaceId: 'w',
  pageId: 'p2',
  camera: { x: -100, y: 40, scale: 0.5 },
  pageCameras: { p1: { x: 10, y: 20, scale: 2 } },
  selection: { targets: [] },
};
type Resource = EditorTabsSnapshot['tabs'][number]['resource'];
const tabs = (resource: Resource): EditorTabsSnapshot => ({
  tabs: [{ id: 't', resource, title: '' }],
  activeTabId: 't',
  contextWorkspaceId: 'w',
});
const page = (pageId: string): Resource => ({
  kind: 'canvas',
  workspaceId: 'w',
  pageId,
});
const open = (input: Partial<Parameters<typeof resolveMainOpening>[0]> = {}) =>
  resolveMainOpening({
    workspaceId: 'w',
    key: 'w',
    savedView: (key) => (key === 'w' ? saved : undefined),
    tabs: undefined,
    firstPageId: 'p1',
    hasPage: () => true,
    currentPageId: null,
    ...input,
  });

/** The camera Main opens its page through, if this device kept one. */
const openingCamera = (opening: MainOpening) =>
  opening.pageId === undefined ? undefined : opening.cameras[opening.pageId];

describe('resolveMainOpening', () => {
  it('opens the first page through its own camera, whichever page was shown last', () => {
    for (const opening of [open(), open({ tabs: tabs(page('p2')) })]) {
      expect(opening.pageId).toBe('p1');
      expect(opening.restoring).toBeUndefined();
      expect(openingCamera(opening)).toEqual(saved.pageCameras.p1);
    }
  });

  it('restores the saved view when it was of the first page', () => {
    const opening = open({ firstPageId: 'p2' });
    expect(opening.restoring?.pageId).toBe('p2');
    expect(openingCamera(opening)).toEqual(saved.camera);
  });

  it('has no camera for a first page this device never showed', () => {
    expect(openingCamera(open({ firstPageId: 'p3' }))).toBeUndefined();
  });

  it('keeps a Space on the page it shows beside', () => {
    const split = tabs({
      kind: 'split',
      splitId: 's',
      primary: page('p2'),
      mainSide: 'left',
    });
    const opening = open({ tabs: split });
    expect(opening.pageId).toBe('p2');
    expect(opening.restoring?.pageId).toBe('p2');
  });

  it('behind a browser tab keeps the page Main already shows', () => {
    const browser = tabs({ kind: 'browser', contentViewId: 'b' });
    expect(open({ tabs: browser, currentPageId: 'p2' }).restoring?.pageId).toBe(
      'p2',
    );
  });

  it('reads the legacy key, and nothing saved for another file', () => {
    expect(
      openingCamera(open({ key: 'ref', legacyKey: 'w' })),
    ).toEqual(saved.pageCameras.p1);
    expect(openingCamera(open({ workspaceId: 'x' }))).toBeUndefined();
  });
});
