import { it, fc } from '@fast-check/vitest';
import { beforeEach, afterEach, expect, vi } from 'vitest';
import { createEditorSpaceStorage } from '@/features/editor/core/storage/editorSpaceStorage';

let values: Map<string, string>;
beforeEach(() => {
  values = new Map();
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => {
        values.set(key, value);
      },
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

const mainViews = fc
  .uniqueArray(fc.uuid(), { minLength: 0, maxLength: 12 })
  .chain((keys) =>
    fc.tuple(
      ...keys.map((key) =>
        fc
          .record({
            x: fc.integer({ min: -1_000_000, max: 1_000_000 }),
            scale: fc.double({ min: 0.01, max: 256, noNaN: true }),
          })
          .map(({ x, scale }) => ({
            key,
            viewState: {
              workspaceId: key,
              pageId: 'page',
              camera: { x, y: 0, scale },
              selection: { targets: [] },
            },
          })),
      ),
    ),
  );

it.prop([mainViews])(
  "roundtrips Main's saved views, in order, through durable public storage",
  (views) => {
    createEditorSpaceStorage('reader').write({ mainViews: views });
    expect(createEditorSpaceStorage('reader').read()).toEqual({
      mainViews: views,
    });
  },
);

it.prop([mainViews.filter((views) => views.length > 0)])(
  'restores one saved view per key, the first written, instead of two owners',
  (views) => {
    createEditorSpaceStorage('duplicate-reader').write({
      mainViews: [...views, { ...views[0]!, viewState: null }],
    });
    expect(createEditorSpaceStorage('duplicate-reader').read()).toEqual({
      mainViews: views,
    });
  },
);

it.prop([mainViews])(
  'writes the envelope released 1.0.0 reads: version 1, no panes, a normalized layout',
  (views) => {
    createEditorSpaceStorage('envelope-reader').write({ mainViews: views });
    const written = JSON.parse(
      values.get('editor:editorSpace:envelope-reader')!,
    );
    expect(written.version).toBe(1);
    expect(written.panes).toEqual([]);
    expect(written.layout.maximizedPaneId).toBeNull();
    const total = Object.values<number>(written.layout.shares).reduce(
      (sum, share) => sum + share,
      0,
    );
    expect(Math.abs(total - 1)).toBeLessThan(1e-9);
  },
);
