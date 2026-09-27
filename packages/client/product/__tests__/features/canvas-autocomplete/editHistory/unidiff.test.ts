import { describe, expect, it } from 'vitest';
import { node } from './_fixtures';
import { attrUnidiff } from '@/features/canvas-autocomplete/editHistory/unidiff';

describe('attrUnidiff', () => {
  it('emits one removed and one added open-tag line in unified diff form', () => {
    const before = node('a', 'rect', 'f1', { x: 0, y: 0, w: 100, h: 80 }, { radius: 8 });
    const after = { ...before, attrs: { ...before.attrs, radius: 12 } };
    expect(attrUnidiff(before, after)).toBe(
      [
        '--- design.crystal',
        '+++ design.crystal',
        '@@ -1 +1 @@',
        '-<Rect id="a" name="a" x={0} y={0} w={100} h={80} radius={8}',
        '+<Rect id="a" name="a" x={0} y={0} w={100} h={80} radius={12}',
      ].join('\n'),
    );
  });
});
