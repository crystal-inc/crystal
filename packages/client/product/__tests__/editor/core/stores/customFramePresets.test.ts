import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FramePreset } from '@repo/engine/nodes';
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

  it('starts empty when storage holds nothing', async () => {
    // Asserting against the `beforeEach` seed would only test zustand's
    // `setState`, so hydrate from genuinely empty storage instead.
    vi.resetModules();
    const { useCustomFramePresetsStore: reloaded } =
      await import('@/features/editor/core/stores/customFramePresets');

    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(reloaded.getState().presets).toEqual([]);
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

  it('freezes the presets it hands out', () => {
    useCustomFramePresetsStore.getState().addPreset({
      name: 'Hero',
      width: 1200,
      height: 400,
    });

    // Deliberately NOT the `beforeEach` seed, which is an unfrozen literal.
    const { presets } = useCustomFramePresetsStore.getState();
    expect(Object.isFrozen(presets)).toBe(true);
    expect(Object.isFrozen(presets[0])).toBe(true);
    expect(() => {
      (presets[0] as { name: string }).name = 'Mutated';
    }).toThrow(TypeError);
    expect(() => {
      (presets as FramePreset[]).push({
        id: 'x',
        name: 'x',
        width: 1,
        height: 1,
      });
    }).toThrow(TypeError);
    expect(presets[0].name).toBe('Hero');
  });

  it('freezes what the reader returns', () => {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify([{ id: 'c1', name: 'Hero', width: 1200, height: 400 }]),
    );

    const presets = readCustomFramePresets();
    expect(Object.isFrozen(presets)).toBe(true);
    expect(Object.isFrozen(presets[0])).toBe(true);
  });

  it('appends new presets after existing ones, in storage too', () => {
    const store = useCustomFramePresetsStore.getState();
    store.addPreset({ name: 'First', width: 100, height: 100 });
    store.addPreset({ name: 'Second', width: 200, height: 200 });

    expect(
      useCustomFramePresetsStore
        .getState()
        .presets.map((preset) => preset.name),
    ).toEqual(['First', 'Second']);
    expect(
      (
        JSON.parse(window.localStorage.getItem(STORAGE_KEY)!) as FramePreset[]
      ).map((preset) => preset.name),
    ).toEqual(['First', 'Second']);
  });

  it('ignores sizes that are not usable, so nothing is persisted then silently dropped', () => {
    const store = useCustomFramePresetsStore.getState();
    store.addPreset({ name: '', width: 100, height: 100 });
    store.addPreset({ name: '   ', width: 100, height: 100 });
    store.addPreset({ name: 'Zero', width: 0, height: 100 });
    store.addPreset({ name: 'Negative', width: -100, height: 100 });
    store.addPreset({ name: 'NaN', width: Number.NaN, height: 100 });
    store.addPreset({
      name: 'Infinite',
      width: Number.POSITIVE_INFINITY,
      height: 100,
    });
    store.addPreset({ name: 'Bad height', width: 100, height: 0 });

    expect(useCustomFramePresetsStore.getState().presets).toEqual([]);
    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it('stores a trimmed name so the write and read paths agree on what is usable', () => {
    useCustomFramePresetsStore.getState().addPreset({
      name: '  Hero  ',
      width: 1200,
      height: 400,
    });

    const { presets } = useCustomFramePresetsStore.getState();
    expect(presets[0].name).toBe('Hero');
    expect(readCustomFramePresets()).toEqual([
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
    expect(presets).toEqual([
      { id: presets[0].id, name: 'Keep', width: 100, height: 100 },
    ]);
    // Naming the whole surviving entry, not just the count: a `removePreset`
    // that persists the REMOVED preset also leaves storage at length 1.
    expect(JSON.parse(window.localStorage.getItem(STORAGE_KEY)!)).toEqual([
      { id: presets[0].id, name: 'Keep', width: 100, height: 100 },
    ]);
  });

  it('hydrates stored presets after the module reloads', async () => {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify([{ id: 'c1', name: 'Hero', width: 1200, height: 400 }]),
    );

    vi.resetModules();
    const { useCustomFramePresetsStore: reloaded } =
      await import('@/features/editor/core/stores/customFramePresets');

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
    const { useCustomFramePresetsStore: reloaded } =
      await import('@/features/editor/core/stores/customFramePresets');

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
