import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceDoc, WorkspacePage } from '@repo/workspace';
import { pageFontUsages } from '../../../../src/features/editor/core/fonts/pageFontUsages';

function memoryStorage(): Storage {
  const items = new Map<string, string>();
  return {
    get length() {
      return items.size;
    },
    clear: () => items.clear(),
    getItem: (key) => items.get(key) ?? null,
    key: (index) => [...items.keys()][index] ?? null,
    removeItem: (key) => void items.delete(key),
    setItem: (key, value) => void items.set(key, String(value)),
  };
}

function fixture(revision: { value: string }) {
  const getAllNodes = vi.fn(() => new Map());
  const doc = {
    id: 'doc-1',
    getRevision: () => revision.value,
  } as unknown as WorkspaceDoc;
  const page = {
    id: 'page-1',
    sceneGraph: { getAllNodes },
  } as unknown as WorkspacePage;
  return { doc, page, getAllNodes };
}

describe('pageFontUsages', () => {
  beforeEach(() => vi.stubGlobal('localStorage', memoryStorage()));
  afterEach(() => vi.unstubAllGlobals());

  it('reads the page once per document revision', () => {
    const revision = { value: 'r1' };
    const { doc, page, getAllNodes } = fixture(revision);
    const first = pageFontUsages(doc, page);
    expect(pageFontUsages(doc, page)).toEqual(first);
    expect(getAllNodes).toHaveBeenCalledTimes(1);
  });

  it('reads the page again once the document has moved', () => {
    const revision = { value: 'r1' };
    const { doc, page, getAllNodes } = fixture(revision);
    pageFontUsages(doc, page);
    revision.value = 'r2';
    pageFontUsages(doc, page);
    expect(getAllNodes).toHaveBeenCalledTimes(2);
  });

  it('reads the page when what is kept is not a usage list', () => {
    const revision = { value: 'r1' };
    const { doc, page, getAllNodes } = fixture(revision);
    localStorage.setItem(
      'crystal:page-font-usages',
      JSON.stringify({
        [JSON.stringify(['doc-1', 'page-1'])]: {
          revision: 'r1',
          usages: [{ family: 'Inter' }],
        },
      }),
    );
    expect(pageFontUsages(doc, page)).toEqual([]);
    expect(getAllNodes).toHaveBeenCalledTimes(1);
  });
});
