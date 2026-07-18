import { describe, it, expect, afterEach } from 'vitest';
import { resolveCanvasBackend } from '@/features/editor/core/engine/engineFlip';

/**
 * The backend resolver is a single fact: native Metal fork inside a Tauri shell,
 * WASM fork in a browser. There is no override, kill-switch, or third backend rung —
 * render-core is the only renderer. These tests pin exactly those two outcomes.
 */
describe('resolveCanvasBackend', () => {
  afterEach(() => {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  });

  /** Make `isTauri()` report true by installing the Tauri v2 internals marker. */
  function enterTauri(): void {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
  }

  it('resolves the WASM render-core fork outside Tauri', () => {
    expect(resolveCanvasBackend()).toBe('render-core');
  });

  it('resolves the native Metal render-core fork inside a Tauri shell', () => {
    enterTauri();
    expect(resolveCanvasBackend()).toBe('render-core-native');
  });
});
