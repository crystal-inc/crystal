import { describe, expect, it } from 'vitest';
import { print, withNode } from '@repo/crystal-format';
import { rowDocument } from '../_fixtures';
import { attrUnidiff } from '@/features/canvas-autocomplete/editHistory/unidiff';

describe('attrUnidiff', () => {
  it('uses the actual node lines and positions in the canonical design.crystal', () => {
    const beforeDoc = rowDocument();
    const before = beforeDoc.nodes.get('b')!;
    const after = { ...before, attrs: { ...before.attrs, radius: 12 } };
    const afterDoc = withNode(beforeDoc, after, 1);
    expect(attrUnidiff(print(beforeDoc), print(afterDoc), before, after)).toBe(
      [
        '--- design.crystal',
        '+++ design.crystal',
        '@@ -5,1 +5,1 @@',
        '-      <Rect id="b" name="b" x={120} y={0} w={100} h={80} radius={8} />',
        '+      <Rect id="b" name="b" x={120} y={0} w={100} h={80} radius={12} />',
      ].join('\n'),
    );
  });
});
