import { describe, it, expect } from 'vitest';
import { compatibleTargetsForVariable, defaultTargetForVariable } from '../../src/variables/apply';
import { createNode } from '../../src/nodes/factory';
import { DEFAULT_LAYOUT_CONFIG } from '../../src/layout/defaults';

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

describe('compatibleTargetsForVariable — Phase 3 expansions', () => {
  // 3.1
  it('boolean → appearance-visibility', () => {
    const rect = createNode('rect');
    expect(compatibleTargetsForVariable(rect, 'boolean')).toEqual([
      { kind: 'appearance-visibility' },
    ]);
  });

  it('boolean → appearance-visibility on any node type', () => {
    const text = createNode('text');
    const frame = createNode('frame');
    expect(compatibleTargetsForVariable(text, 'boolean')).toEqual([
      { kind: 'appearance-visibility' },
    ]);
    expect(compatibleTargetsForVariable(frame, 'boolean')).toEqual([
      { kind: 'appearance-visibility' },
    ]);
  });

  // 3.2
  it('borderRadius → all + 4 corners on rect with cornerRadius', () => {
    const rect = createNode('rect');
    const targets = compatibleTargetsForVariable(rect, 'borderRadius');
    expect(targets).toEqual([
      { kind: 'cornerRadius', field: 'all' },
      { kind: 'cornerRadius', field: 'topLeft' },
      { kind: 'cornerRadius', field: 'topRight' },
      { kind: 'cornerRadius', field: 'bottomRight' },
      { kind: 'cornerRadius', field: 'bottomLeft' },
    ]);
  });

  it('borderRadius → empty on node without cornerRadius (ellipse)', () => {
    const ellipse = createNode('ellipse');
    expect(compatibleTargetsForVariable(ellipse, 'borderRadius')).toEqual([]);
  });

  // 3.3
  it('spacing → layout fields when auto-layout present', () => {
    const frame = createNode('frame', undefined, {
      children: { clipContent: true, layout: { ...DEFAULT_LAYOUT_CONFIG } },
    });
    expect(compatibleTargetsForVariable(frame, 'spacing')).toEqual([
      { kind: 'layout', field: 'gap' },
      { kind: 'layout', field: 'paddingTop' },
      { kind: 'layout', field: 'paddingRight' },
      { kind: 'layout', field: 'paddingBottom' },
      { kind: 'layout', field: 'paddingLeft' },
    ]);
  });

  it('spacing → empty when no auto-layout', () => {
    const frame = createNode('frame');
    expect(compatibleTargetsForVariable(frame, 'spacing')).toEqual([]);
  });

  it('spacing → empty for non-frame nodes', () => {
    const rect = createNode('rect');
    expect(compatibleTargetsForVariable(rect, 'spacing')).toEqual([]);
  });

  // 3.4
  it('string → text.content on text node', () => {
    const text = createNode('text');
    expect(compatibleTargetsForVariable(text, 'string')).toEqual([
      { kind: 'text', field: 'content' },
    ]);
  });

  it('string → empty on non-text node', () => {
    const rect = createNode('rect');
    expect(compatibleTargetsForVariable(rect, 'string')).toEqual([]);
  });

  // 3.5
  it('dimension umbrella covers expected slots on rect', () => {
    const rect = createNode('rect');
    const targets = compatibleTargetsForVariable(rect, 'dimension');
    expect(targets).toContainEqual({ kind: 'transform', field: 'width' });
    expect(targets).toContainEqual({ kind: 'transform', field: 'height' });
    expect(targets).toContainEqual({ kind: 'cornerRadius', field: 'all' });
    expect(targets).toContainEqual({ kind: 'cornerRadius', field: 'topLeft' });
    expect(targets).toContainEqual({ kind: 'cornerRadius', field: 'topRight' });
    expect(targets).toContainEqual({ kind: 'cornerRadius', field: 'bottomRight' });
    expect(targets).toContainEqual({ kind: 'cornerRadius', field: 'bottomLeft' });
    expect(targets).toContainEqual({ kind: 'transform', field: 'x' });
    expect(targets).toContainEqual({ kind: 'transform', field: 'y' });
    expect(targets).not.toContainEqual({ kind: 'appearance', field: 'opacity' });
    expect(targets).not.toContainEqual({ kind: 'transform', field: 'rotation' });
  });

  it('dimension umbrella excludes layout fields when no auto-layout', () => {
    const rect = createNode('rect');
    const targets = compatibleTargetsForVariable(rect, 'dimension');
    expect(targets).not.toContainEqual({ kind: 'layout', field: 'gap' });
    expect(targets).not.toContainEqual({ kind: 'layout', field: 'paddingTop' });
  });

  it('dimension umbrella includes layout fields when auto-layout present', () => {
    const frame = createNode('frame', undefined, {
      children: { clipContent: true, layout: { ...DEFAULT_LAYOUT_CONFIG } },
    });
    const targets = compatibleTargetsForVariable(frame, 'dimension');
    expect(targets).toContainEqual({ kind: 'layout', field: 'gap' });
    expect(targets).toContainEqual({ kind: 'layout', field: 'paddingTop' });
    expect(targets).toContainEqual({ kind: 'layout', field: 'paddingRight' });
    expect(targets).toContainEqual({ kind: 'layout', field: 'paddingBottom' });
    expect(targets).toContainEqual({ kind: 'layout', field: 'paddingLeft' });
  });

  it('dimension umbrella excludes cornerRadius targets when node lacks cornerRadius (ellipse)', () => {
    const ellipse = createNode('ellipse');
    const targets = compatibleTargetsForVariable(ellipse, 'dimension');
    expect(targets).not.toContainEqual({ kind: 'cornerRadius', field: 'all' });
  });

  it('dimension umbrella includes stroke width target when strokes exist', () => {
    const rect = createNode('rect', undefined, {
      strokes: {
        strokes: [{
          referenceId: 'stroke-1',
          paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
          width: 2,
          opacity: 1,
          position: 'center',
          visible: true,
        }],
      },
    });
    const targets = compatibleTargetsForVariable(rect, 'dimension');
    expect(targets).toContainEqual({ kind: 'stroke', strokeKey: 'stroke-1', field: 'width' });
  });

  it('dimension umbrella includes background-blur effect radius when present', () => {
    const rect = createNode('rect', undefined, {
      effects: {
        effects: [{
          referenceId: 'effect-bg',
          type: 'backgroundBlur',
          visible: true,
          radius: 4,
        }],
      },
    });
    const targets = compatibleTargetsForVariable(rect, 'dimension');
    expect(targets).toContainEqual({ kind: 'effect', effectKey: 'effect-bg', field: 'radius' });
  });

  // 3.6
  it('number umbrella = dimension umbrella + rotation', () => {
    const rect = createNode('rect');
    const dim = compatibleTargetsForVariable(rect, 'dimension');
    const num = compatibleTargetsForVariable(rect, 'number');
    expect(num).toEqual([...dim, { kind: 'transform', field: 'rotation' }]);
  });

  it('number umbrella on auto-layout frame includes layout + rotation', () => {
    const frame = createNode('frame', undefined, {
      children: { clipContent: true, layout: { ...DEFAULT_LAYOUT_CONFIG } },
    });
    const targets = compatibleTargetsForVariable(frame, 'number');
    expect(targets).toContainEqual({ kind: 'layout', field: 'gap' });
    expect(targets).toContainEqual({ kind: 'transform', field: 'rotation' });
  });
});
