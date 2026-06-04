import { describe, it, expect, beforeEach } from 'vitest';
import { currentSelectionIds } from '@/features/editor/core/stores/aiAgent';
import { useSelectionStore } from '@/features/editor/core/stores/selection';

describe('currentSelectionIds — live selection → render-agent reference', () => {
  beforeEach(() => {
    useSelectionStore.getState().clearSelection();
  });

  it('returns [] for an empty selection', () => {
    expect(currentSelectionIds()).toEqual([]);
  });

  it('spreads the selectedIds Set into an array', () => {
    useSelectionStore.getState().setSelection(['a', 'b', 'c']);
    expect(currentSelectionIds().sort()).toEqual(['a', 'b', 'c']);
  });

  it('reflects the live store at call time', () => {
    useSelectionStore.getState().select('only');
    expect(currentSelectionIds()).toEqual(['only']);
    useSelectionStore.getState().setSelection(['x', 'y']);
    expect(currentSelectionIds().sort()).toEqual(['x', 'y']);
  });

  it('returns a real array (not the underlying Set)', () => {
    useSelectionStore.getState().setSelection(['a']);
    expect(Array.isArray(currentSelectionIds())).toBe(true);
  });
});
