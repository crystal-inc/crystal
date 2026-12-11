import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { decodeStoredEditorSpace } from '@/features/editor/compatibility/editor-space/index';
import { createEditorSpaceStorage } from '@/features/editor/core/storage/editorSpaceStorage';
import {
  MAIN_VIEW_STATE,
  releasedEditorSpaceReader,
  SPACE_WITH_PANES_V1,
} from './_fixtures';

const KEY = 'editor:editorSpace:reader';
let values: Map<string, string>;
beforeEach(() => {
  values = new Map();
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value),
      removeItem: (key: string) => void values.delete(key),
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('a 1.0.0 editor space through the space storage', () => {
  it("keeps Main's saved views and leaves the panes beside it out", () => {
    values.set(KEY, JSON.stringify(SPACE_WITH_PANES_V1));
    expect(createEditorSpaceStorage('reader').read()).toEqual({
      mainViews: [
        { key: 'ws-local', viewState: MAIN_VIEW_STATE },
        { key: 'ws-hosted', viewState: null },
      ],
    });
  });

  it("keeps Main's views even where 1.0.0 would have refused its panes", () => {
    values.set(
      KEY,
      JSON.stringify({
        ...SPACE_WITH_PANES_V1,
        layout: { shares: { main: 0.9, side: 0.4 }, maximizedPaneId: null },
      }),
    );
    expect(createEditorSpaceStorage('reader').read()?.mainViews).toHaveLength(
      2,
    );
  });

  it('skips saved views it cannot name, keeping the first of a repeated key', () => {
    values.set(
      KEY,
      JSON.stringify({
        ...SPACE_WITH_PANES_V1,
        mainViews: [
          { key: 'ws-local', viewState: MAIN_VIEW_STATE },
          { key: 'ws-local', viewState: null },
          { key: '', viewState: null },
          { viewState: null },
          'ws-hosted',
        ],
      }),
    );
    expect(createEditorSpaceStorage('reader').read()).toEqual({
      mainViews: [{ key: 'ws-local', viewState: MAIN_VIEW_STATE }],
    });
  });

  it.each([
    ['no payload', null],
    ['a future version', { ...SPACE_WITH_PANES_V1, version: 2 }],
    ['no version', { mainViews: [] }],
    ['no saved views', { ...SPACE_WITH_PANES_V1, mainViews: undefined }],
    ['a non-object', 'space'],
  ])('refuses %s', (_name, stored) => {
    values.set(KEY, JSON.stringify(stored));
    expect(createEditorSpaceStorage('reader').read()).toBeNull();
  });

  it('reads nothing saved for another owner', () => {
    values.set(KEY, JSON.stringify(SPACE_WITH_PANES_V1));
    expect(createEditorSpaceStorage('someone-else').read()).toBeNull();
  });

  it('does not rewrite the saved source while presenting the current space', () => {
    const stored = structuredClone(SPACE_WITH_PANES_V1);
    expect(decodeStoredEditorSpace(stored)?.mainViews).toHaveLength(2);
    expect(stored).toEqual(SPACE_WITH_PANES_V1);
  });
});

describe('the space a current client writes', () => {
  it("stays readable by the released 1.0.0 reader, with Main's views and no panes", () => {
    const storage = createEditorSpaceStorage('reader');
    const mainViews = [
      { key: 'ws-local', viewState: MAIN_VIEW_STATE },
      { key: 'ws-hosted', viewState: undefined },
    ];
    storage.write({ mainViews });
    const written: unknown = JSON.parse(values.get(KEY)!);
    const released = releasedEditorSpaceReader.safeParse(written);
    expect(released.success).toBe(true);
    expect(released.data).toMatchObject({
      version: 1,
      panes: [],
      layout: { maximizedPaneId: null },
      mainViews: [
        { key: 'ws-local', viewState: MAIN_VIEW_STATE },
        { key: 'ws-hosted' },
      ],
    });
    expect(storage.read()).toEqual({
      mainViews: [
        { key: 'ws-local', viewState: MAIN_VIEW_STATE },
        { key: 'ws-hosted', viewState: undefined },
      ],
    });
  });
});
