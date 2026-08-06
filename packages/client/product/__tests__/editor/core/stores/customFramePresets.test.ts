import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EDITOR_STORAGE_KEYS } from '@/features/editor/core/storage/editorStorage';
import {
  readCustomFramePresets,
  useCustomFramePresetsStore,
} from '@/features/editor/core/stores/customFramePresets';

/**
 * Env is assigned by file name (the node project), so `window` is absent by
 * default — stub a minimal in-memory `window.localStorage` so the preferences
 * seam has a backing store. Matches `canvasPreferences.test.ts`.
 */
function createLocalStorageMock() {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
  };
}

const STORAGE_KEY = `editor:${EDITOR_STORAGE_KEYS.customFramePresets}`;

describe('custom frame presets', () => {
  beforeEach(() => {
    vi.stubGlobal('window', { localStorage: createLocalStorageMock() });
    useCustomFramePresetsStore.setState({ presets: [] });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('starts empty', () => {
    expect(useCustomFramePresetsStore.getState().presets).toEqual([]);
  });

  it('adds a preset with a generated id and persists it', () => {
    useCustomFramePresetsStore.getState().addPreset({
      name: 'Hero',
      width: 1200,
      height: 400,
    });

    const { presets } = useCustomFramePresetsStore.getState();
    expect(presets).toHaveLength(1);
    expect(presets[0].name).toBe('Hero');
    expect(presets[0].width).toBe(1200);
    expect(presets[0].height).toBe(400);
    expect(presets[0].id.length).toBeGreaterThan(0);

    expect(JSON.parse(window.localStorage.getItem(STORAGE_KEY)!)).toEqual([
      { id: presets[0].id, name: 'Hero', width: 1200, height: 400 },
    ]);
  });

  it('gives two presets with the same name distinct ids', () => {
    const store = useCustomFramePresetsStore.getState();
    store.addPreset({ name: 'Hero', width: 100, height: 100 });
    store.addPreset({ name: 'Hero', width: 200, height: 200 });

    const { presets } = useCustomFramePresetsStore.getState();
    expect(presets[0].id).not.toBe(presets[1].id);
  });

  it('removes only the targeted preset', () => {
    const store = useCustomFramePresetsStore.getState();
    store.addPreset({ name: 'Keep', width: 100, height: 100 });
    store.addPreset({ name: 'Drop', width: 200, height: 200 });

    const dropId = useCustomFramePresetsStore
      .getState()
      .presets.find((preset) => preset.name === 'Drop')!.id;
    useCustomFramePresetsStore.getState().removePreset(dropId);

    const { presets } = useCustomFramePresetsStore.getState();
    expect(presets.map((preset) => preset.name)).toEqual(['Keep']);
    expect(JSON.parse(window.localStorage.getItem(STORAGE_KEY)!)).toHaveLength(1);
  });

  it('hydrates stored presets after the module reloads', async () => {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify([{ id: 'c1', name: 'Hero', width: 1200, height: 400 }]),
    );

    vi.resetModules();
    const { useCustomFramePresetsStore: reloaded } = await import(
      '@/features/editor/core/stores/customFramePresets'
    );

    expect(reloaded.getState().presets).toEqual([
      { id: 'c1', name: 'Hero', width: 1200, height: 400 },
    ]);
  });

  it('hydrates through the validating reader, so a corrupt entry never reaches the store', async () => {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify([
        { id: 'ok', name: 'Good', width: 100, height: 100 },
        { id: 'broken', name: 'No size' },
      ]),
    );

    vi.resetModules();
    const { useCustomFramePresetsStore: reloaded } = await import(
      '@/features/editor/core/stores/customFramePresets'
    );

    expect(reloaded.getState().presets).toEqual([
      { id: 'ok', name: 'Good', width: 100, height: 100 },
    ]);
  });

  it('drops malformed stored entries instead of throwing', () => {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify([
        { id: 'ok', name: 'Good', width: 100, height: 100 },
        { id: 'missing-size', name: 'No size' },
        { id: '', name: 'No id', width: 100, height: 100 },
        { id: 'zero', name: 'Zero', width: 0, height: 100 },
        { id: 'nan', name: 'Not a number', width: 'wide', height: 100 },
        'not an object',
        null,
      ]),
    );

    expect(readCustomFramePresets()).toEqual([
      { id: 'ok', name: 'Good', width: 100, height: 100 },
    ]);
  });

  it('returns an empty list when storage holds something that is not an array', () => {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ nope: true }));

    expect(readCustomFramePresets()).toEqual([]);
  });
});
