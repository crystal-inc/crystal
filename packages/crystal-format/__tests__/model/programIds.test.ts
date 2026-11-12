import { describe, expect, it } from 'vitest';
import { documentPrograms, emptyDocument, nodeProgramIds, type CrystalNode } from '../../src';

const node = (attrs: Record<string, unknown>, text: CrystalNode['text'] = null): CrystalNode =>
  ({ id: 'n', type: 'rect', pageId: 'p', parentId: null, attrs, text }) as unknown as CrystalNode;

describe('public program id helpers', () => {
  it('names the programs a node uses in its fills, effects and text paints', () => {
    const used = nodeProgramIds(node(
      {
        fill: [{ paint: { type: 'program', programId: 'grain', inputs: {} }, opacity: 1, visible: true }],
        effects: [{ type: 'program', programId: 'dither', inputs: {}, visible: true }],
      },
    ));
    expect([...used].sort()).toEqual(['dither', 'grain']);
  });

  it('answers an empty map for a document without programs', () => {
    const { programs: _programs, ...legacy } = emptyDocument();
    expect(documentPrograms(legacy).size).toBe(0);
  });
});
