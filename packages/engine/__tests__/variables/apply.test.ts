import { describe, it, expect } from 'vitest';
import { defaultTargetForVariable } from '../../src/variables/apply';
import { createNode } from '../../src/nodes/factory';

describe('defaultTargetForVariable', () => {
  it('color → fill when node has fills', () => {
    const rect = createNode('rect', { x: 0, y: 0, width: 100, height: 100 });
    const target = defaultTargetForVariable(rect, 'color');
    expect(target?.kind).toBe('fill');
  });

  it('borderRadius → cornerRadius when node supports it', () => {
    const rect = createNode('rect', { x: 0, y: 0, width: 100, height: 100 });
    expect(defaultTargetForVariable(rect, 'borderRadius')).toEqual({ kind: 'cornerRadius', field: 'all' });
  });

  it('fontSize only applies to text nodes', () => {
    const rect = createNode('rect', { x: 0, y: 0, width: 100, height: 100 });
    expect(defaultTargetForVariable(rect, 'fontSize')).toBeUndefined();
  });

  it('opacity → appearance for any node', () => {
    const rect = createNode('rect', { x: 0, y: 0, width: 100, height: 100 });
    expect(defaultTargetForVariable(rect, 'opacity')).toEqual({ kind: 'appearance', field: 'opacity' });
  });
});
