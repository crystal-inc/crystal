import { describe, it, expect } from 'vitest';
import { DraftScene } from '../../../src/features/ai-preview/DraftScene';

describe('DraftScene', () => {
  it('tracks ghost ids via add / has / delete', () => {
    const d = new DraftScene();
    d.add('g1');
    expect(d.has('g1')).toBe(true);
    expect(d.size()).toBe(1);
    d.delete('g1');
    expect(d.has('g1')).toBe(false);
    expect(d.size()).toBe(0);
  });

  it('clear empties the ghost set', () => {
    const d = new DraftScene();
    d.add('g1');
    d.add('g2');
    expect(d.size()).toBe(2);
    d.clear();
    expect(d.size()).toBe(0);
  });

  it('ids() yields every tracked id', () => {
    const d = new DraftScene();
    d.add('a');
    d.add('b');
    d.add('c');
    expect(new Set(d.ids())).toEqual(new Set(['a', 'b', 'c']));
  });

  it('add is idempotent for the same id', () => {
    const d = new DraftScene();
    d.add('g1');
    d.add('g1');
    expect(d.size()).toBe(1);
  });
});
