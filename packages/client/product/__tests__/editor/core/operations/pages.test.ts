import { describe, expect, it } from 'vitest';
import { nextPageName } from '@/features/editor/core/operations/pages/nextPageName';
import { neighborPageId } from '@/features/editor/core/operations/pages/neighborPageId';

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
