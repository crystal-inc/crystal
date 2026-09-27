import { describe, expect, it } from 'vitest';
import { createDismissals } from '@/features/canvas-autocomplete/accept/dismissals';

describe('dismissals', () => {
  it('remembers a key per page until reset', () => {
    const d = createDismissals();
    d.add('p1', 'k');
    expect(d.has('p1', 'k')).toBe(true);
    expect(d.has('p2', 'k')).toBe(false);
    d.reset();
    expect(d.has('p1', 'k')).toBe(false);
  });
});
