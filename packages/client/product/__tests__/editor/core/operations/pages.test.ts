import { describe, expect, it } from 'vitest';
import { nextPageName } from '@/features/editor/core/operations/pages/nextPageName';
import { neighborPageId } from '@/features/editor/core/operations/pages/neighborPageId';
import { pairPagesForSplit } from '@/features/editor/core/operations/pages/pairPagesForSplit';

describe('nextPageName', () => {
  it('numbers after the highest "Page N"', () => {
    expect(nextPageName([{ name: 'Page 1' }, { name: 'Page 4' }])).toBe(
      'Page 5',
    );
  });

  it('counts renamed pages so a new name never repeats a position', () => {
    expect(nextPageName([{ name: 'Home' }, { name: 'About' }])).toBe('Page 3');
  });
});

describe('neighborPageId', () => {
  const order = ['a', 'b', 'c', 'd'];
  it('prefers the next surviving page, then the previous one', () => {
    expect(neighborPageId(order, 'b', new Set(['b']))).toBe('c');
    expect(neighborPageId(order, 'b', new Set(['b', 'c', 'd']))).toBe('a');
  });

  it('answers null when nothing survives', () => {
    expect(neighborPageId(['a'], 'a', new Set(['a']))).toBe(null);
  });
});

describe('pairPagesForSplit', () => {
  const tabs = ['a', 'b', 'c'];
  it('puts a tab dropped on the side beside the tab before it, else after it', () => {
    expect(pairPagesForSplit(tabs, 'b', 'side')).toEqual({
      main: 'a',
      side: 'b',
    });
    expect(pairPagesForSplit(tabs, 'a', 'side')).toEqual({
      main: 'b',
      side: 'a',
    });
  });

  it('gives a tab dropped on Main the tab after it, or an empty side when it is last', () => {
    expect(pairPagesForSplit(tabs, 'b', 'main')).toEqual({
      main: 'b',
      side: 'c',
    });
    expect(pairPagesForSplit(tabs, 'c', 'main')).toEqual({
      main: 'c',
      side: null,
    });
  });

  it('opens an empty side when the tab has nothing to pair with', () => {
    expect(pairPagesForSplit(['a'], 'a', 'side')).toEqual({
      main: 'a',
      side: null,
    });
  });
});
