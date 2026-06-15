import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  resolveCanvasBackend,
  useRenderCoreEngine,
  RENDERER_OVERRIDE_STORAGE_KEY,
} from '@/features/editor/core/engine/engineFlip';

/**
 * Drive the resolution helper by manipulating the URL search + localStorage +
 * the build env flag, then asserting the precedence order:
 *   URL override > localStorage override > VITE_RENDER_CORE > PixiJS default.
 */
describe('resolveCanvasBackend', () => {
  const originalSearch = window.location.search;

  function setSearch(search: string): void {
    // jsdom: history.replaceState updates window.location.search.
    window.history.replaceState({}, '', `/${search}`);
  }

  // This env's `window.localStorage` is a bare object without Storage methods —
  // install a Map-backed one so the resolver's getItem call works under test.
  let store: Map<string, string>;

  beforeEach(() => {
    store = new Map();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
      clear: () => store.clear(),
    });
    setSearch('');
    vi.unstubAllEnvs();
  });

  afterEach(() => {
    window.history.replaceState({}, '', originalSearch || '/');
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('defaults to render-core when nothing is set (the flip)', () => {
    expect(resolveCanvasBackend()).toBe('render-core');
    expect(useRenderCoreEngine()).toBe(true);
  });

  it('VITE_RENDER_CORE=0 forces pixi (explicit build opt-out / kill-switch)', () => {
    vi.stubEnv('VITE_RENDER_CORE', '0');
    expect(resolveCanvasBackend()).toBe('pixi');
    expect(useRenderCoreEngine()).toBe(false);
  });

  it('selects render-core when VITE_RENDER_CORE=1 and no override', () => {
    vi.stubEnv('VITE_RENDER_CORE', '1');
    expect(resolveCanvasBackend()).toBe('render-core');
    expect(useRenderCoreEngine()).toBe(true);
  });

  it('?renderer=pixi forces pixi even with the env flag on (kill-switch)', () => {
    vi.stubEnv('VITE_RENDER_CORE', '1');
    setSearch('?renderer=pixi');
    expect(resolveCanvasBackend()).toBe('pixi');
    expect(useRenderCoreEngine()).toBe(false);
  });

  it('?renderer=render-core opts in even with the env flag off', () => {
    setSearch('?renderer=render-core');
    expect(resolveCanvasBackend()).toBe('render-core');
  });

  it('localStorage override forces pixi when the env flag is on', () => {
    vi.stubEnv('VITE_RENDER_CORE', '1');
    window.localStorage.setItem(RENDERER_OVERRIDE_STORAGE_KEY, 'pixi');
    expect(resolveCanvasBackend()).toBe('pixi');
  });

  it('localStorage override opts into render-core when the env flag is off', () => {
    window.localStorage.setItem(RENDERER_OVERRIDE_STORAGE_KEY, 'render-core');
    expect(resolveCanvasBackend()).toBe('render-core');
  });

  it('URL override wins over a conflicting localStorage override', () => {
    window.localStorage.setItem(RENDERER_OVERRIDE_STORAGE_KEY, 'render-core');
    setSearch('?renderer=pixi');
    expect(resolveCanvasBackend()).toBe('pixi');
  });

  it('ignores an unrecognized override value and falls through to the env default', () => {
    vi.stubEnv('VITE_RENDER_CORE', '1');
    setSearch('?renderer=bogus');
    expect(resolveCanvasBackend()).toBe('render-core');
  });
});
