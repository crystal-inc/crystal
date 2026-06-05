import { describe, it, expect } from 'vitest';
import { expandAtomsToMembers } from '@/features/editor/core/ai-layouts/expandAtomsToMembers';
import type { FlexBox } from '@/features/editor/core/ai-layouts/resolveFlexTree';
import type { Atom } from '@repo/ai/experiments/alt-layouts';

describe('expandAtomsToMembers', () => {
  it('rigid-translates members, preserving their relative offsets and sizes', () => {
    const atoms: Atom[] = [{ id: 'atom-0', label: 'card', bounds: { x: 20, y: 100, width: 360, height: 120 }, memberIds: ['bg', 'title'] }];
    const atomBoxes = new Map<string, FlexBox>([['atom-0', { x: 0, y: 0, width: 360, height: 120 }]]);
    const memberLocal = new Map<string, FlexBox>([
      ['bg', { x: 20, y: 100, width: 360, height: 120 }],
      ['title', { x: 32, y: 110, width: 200, height: 20 }],
    ]);
    const out = expandAtomsToMembers(atomBoxes, atoms, (id) => memberLocal.get(id)!);
    expect(out.get('bg')).toEqual({ x: 0, y: 0, width: 360, height: 120 });
    expect(out.get('title')).toEqual({ x: 12, y: 10, width: 200, height: 20 }); // (32-20, 110-100)
  });

  it('clamps an atom box origin to >= 0 (oversized atom never placed negative)', () => {
    const atoms: Atom[] = [{ id: 'atom-0', label: 'background', bounds: { x: 0, y: 0, width: 400, height: 900 }, memberIds: ['bg'] }];
    const atomBoxes = new Map<string, FlexBox>([['atom-0', { x: -12, y: -44, width: 400, height: 900 }]]);
    const out = expandAtomsToMembers(atomBoxes, atoms, () => ({ x: 0, y: 0, width: 400, height: 900 }));
    expect(out.get('bg')).toEqual({ x: 0, y: 0, width: 400, height: 900 });
  });

  it('skips an atom that has no resolved box', () => {
    const atoms: Atom[] = [{ id: 'atom-0', label: 'card', bounds: { x: 0, y: 0, width: 10, height: 10 }, memberIds: ['m'] }];
    const out = expandAtomsToMembers(new Map(), atoms, () => ({ x: 0, y: 0, width: 10, height: 10 }));
    expect(out.size).toBe(0);
  });
});
