import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { devTrace, getDevTraceStore } from '@repo/shared';
import {
  EDITOR_DEVTOOLS_INSTALL_SENTINEL,
  EDITOR_TRACE_PREFERENCE_KEY,
  installEditorDevtools,
  isEditorTraceEnabled,
  setEditorTraceEnabled,
  subscribeEditorTrace,
} from '@/features/editor/devtools/installEditorDevtools';

const productAppSource = readFileSync(
  new URL('../../../src/ProductApp.tsx', import.meta.url),
  'utf8',
);

/** A minimal `sessionStorage` — this suite runs in the node environment. */
function stubSessionStorage(): Map<string, string> {
  const entries = new Map<string, string>();
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => void entries.set(key, value),
    removeItem: (key: string) => void entries.delete(key),
  });
  return entries;
}

beforeEach(() => {
  stubSessionStorage();
});

afterEach(() => {
  getDevTraceStore()?.dispose();
  vi.unstubAllGlobals();
});

describe('the editor trace switch', () => {
  it('leaves the trace uninstalled when nothing asked for it', () => {
    installEditorDevtools();

    expect(isEditorTraceEnabled()).toBe(false);
    expect(getDevTraceStore()).toBeNull();
  });

  it('collects nothing while it is off', () => {
    devTrace('interaction.while-off', { ignored: true });

    expect(getDevTraceStore()).toBeNull();
  });

  it('installs with the editor-devtools sentinel id once turned on', () => {
    setEditorTraceEnabled(true);

    expect(EDITOR_DEVTOOLS_INSTALL_SENTINEL).toBe(
      'CRYSTAL_EDITOR_DEVTOOLS_TRACE_INSTALL',
    );
    expect(getDevTraceStore()?.installationId).toBe(
      'CRYSTAL_EDITOR_DEVTOOLS_TRACE_INSTALL',
    );
    expect(isEditorTraceEnabled()).toBe(true);
  });

  it('collects while on and stops collecting once turned back off', () => {
    setEditorTraceEnabled(true);
    devTrace('interaction.while-on', { kept: true });
    const collected = getDevTraceStore()?.entries.length ?? 0;

    setEditorTraceEnabled(false);
    devTrace('interaction.after-off', { ignored: true });

    expect(collected).toBe(1);
    expect(getDevTraceStore()).toBeNull();
  });

  it('restores an opt-in this tab made earlier, and forgets one it revoked', () => {
    const entries = stubSessionStorage();

    setEditorTraceEnabled(true);
    expect(entries.get(EDITOR_TRACE_PREFERENCE_KEY)).toBe('on');
    getDevTraceStore()?.dispose();
    installEditorDevtools();
    expect(isEditorTraceEnabled()).toBe(true);

    setEditorTraceEnabled(false);
    installEditorDevtools();
    expect(isEditorTraceEnabled()).toBe(false);
  });

  it('notifies subscribers on each transition, and not on a repeat', () => {
    const seen: boolean[] = [];
    const unsubscribe = subscribeEditorTrace(() =>
      seen.push(isEditorTraceEnabled()),
    );

    setEditorTraceEnabled(true);
    setEditorTraceEnabled(true);
    setEditorTraceEnabled(false);
    unsubscribe();
    setEditorTraceEnabled(true);

    expect(seen).toEqual([true, false]);
  });

  it('is restored once behind ProductApp’s direct DEV gate, never installed there', () => {
    expect(productAppSource).not.toContain('installDevTrace');
    expect(
      productAppSource.match(/\binstallEditorDevtools\s*\(\s*\)/g),
    ).toHaveLength(1);
    expect(productAppSource).toMatch(
      /if\s*\(\s*import\.meta\.env\.DEV\s*\)\s*installEditorDevtools\s*\(\s*\)\s*;/,
    );
  });
});
