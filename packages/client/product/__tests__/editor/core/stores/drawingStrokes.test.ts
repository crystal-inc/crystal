import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { uniformValue } from '@repo/shared';

/** The node project has no `window`: back the session seam with a map. */
function createSessionStorageMock() {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
  };
}

const load = async () => {
  vi.resetModules();
  return (await import('@/features/editor/core/stores/drawingStrokes'))
    .useDrawingStrokeStore;
};

const RED = { r: 1, g: 0, b: 0, a: 1 };

describe('drawing strokes', () => {
  beforeEach(() => {
    vi.stubGlobal('window', { sessionStorage: createSessionStorageMock() });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('remembers each tool’s stroke for the session, apart from the other tool', async () => {
    const store = await load();
    store.getState().update('pen', {
      color: RED,
      opacity: 0.5,
      weight: uniformValue(6),
    });

    const reloaded = (await load()).getState();
    expect(reloaded.strokes.pen).toMatchObject({
      paint: { type: 'solid', color: RED },
      opacity: 0.5,
      weight: uniformValue(6),
    });
    expect(reloaded.strokes.pencil).toMatchObject({
      paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
      weight: uniformValue(3),
    });
  });

  it('keeps a stroke object until it changes, so a draft repaints only on a change', async () => {
    const store = await load();
    const before = store.getState().strokes;
    store.getState().update('pen', { opacity: 1 });
    expect(store.getState().strokes).toBe(before);
    store.getState().update('pencil', { opacity: 0.25 });
    expect(store.getState().strokes.pen).toBe(before.pen);
    expect(store.getState().strokes.pencil).not.toBe(before.pencil);
  });

  it('falls back to the built-in stroke for a corrupt remembered value, and reset forgets it', async () => {
    window.sessionStorage.setItem(
      'editor:drawingStroke:pen',
      JSON.stringify({
        version: 1,
        value: { color: RED, opacity: 2, weight: uniformValue(4) },
      }),
    );
    const store = await load();
    expect(store.getState().strokes.pen.opacity).toBe(1);
    expect(store.getState().strokes.pen.weight).toEqual(uniformValue(1));

    store.getState().update('pen', { weight: uniformValue(8) });
    store.getState().reset();
    expect(store.getState().strokes.pen.weight).toEqual(uniformValue(1));
    expect(
      window.sessionStorage.getItem('editor:drawingStroke:pen'),
    ).toBeNull();
  });
});
