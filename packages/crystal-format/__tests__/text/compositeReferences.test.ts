import { describe, expect, it } from 'vitest';
import type { PropertySourceTokenSnapshot, TokenValue } from '@repo/engine/tokens';
import { hexToRgba } from '@repo/paint';
import type { CrystalNode } from '../../src/model/types';
import { lowerCompositeReferences } from '../../src/text/compositeReferences';

const values = new Map<string, TokenValue>([
  ['type.body', { type: 'typography', parts: { fontFamily: 'Inter', fontSize: '20', fontWeight: '500', lineHeight: '28', letterSpacing: '0' } }],
  ['shadow.card', { type: 'shadow', parts: [
    { type: 'dropShadow', color: '#12345680', x: '0', y: '4', blur: '16', spread: '0' },
    { type: 'innerShadow', color: '#ABCDEF40', x: '1', y: '2', blur: '3', spread: '1' },
  ] }],
  ['border.card', { type: 'stroke', parts: { color: '#123456', width: '3', style: 'dashed' } }],
  ['color.border', { type: 'color', source: '#123456' }],
]);
const tokenSnapshot: PropertySourceTokenSnapshot = { values, enabledPaths: new Set(values.keys()) };
const rect: CrystalNode = { id: 'card', type: 'rect', pageId: 'p', parentId: null, attrs: { x: 10, y: 20, w: 300, h: 200 }, text: null };
const lower = (node: CrystalNode, fallback?: CrystalNode) => lowerCompositeReferences({ node, fallback, tokenSnapshot, baseFontSize: 16 });

describe('composite Token shorthand', () => {
  it('projects typography through canonical engine selectors and keeps text content', () => {
    const node: CrystalNode = { ...rect, type: 'text', attrs: { ...rect.attrs, typography: '{type.body}' }, text: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hello' }] }] } };
    const result = lower(node);
    expect(result.errors).toEqual([]);
    expect(result.node.attrs.typography).toBeUndefined();
    expect(result.node.attrs.bind).toMatchObject({
      'text:fontFamily': { source: '{type.body}', subField: 'fontFamily' },
      'text:fontSize': { source: '{type.body}', subField: 'fontSize' },
      'text:fontWeight': { source: '{type.body}', subField: 'fontWeight' },
    });
    expect(result.node.text?.content?.[0]?.content?.[0]).toMatchObject({ type: 'text', text: 'Hello', marks: expect.arrayContaining([
      { type: 'fontFamily', attrs: { value: 'Inter', tokenRef: null } },
      { type: 'fontSize', attrs: { value: 20, tokenRef: null } },
    ]) });
    expect(result.node.attrs.x).toBe(10);
  });

  it('materializes multi-shadow effects while preserving unrelated effects and stable identities', () => {
    const blur = { referenceId: 'blur', type: 'blur', radius: 6, visible: true };
    const old = { referenceId: 'old-shadow', type: 'dropShadow', radius: 4, visible: false, color: { ...hexToRgba('#000000') }, offset: { x: 0, y: 1 }, spread: 0 };
    const fallback: CrystalNode = { ...rect, attrs: { ...rect.attrs, effects: [blur, old] } };
    const result = lower({ ...rect, attrs: { ...rect.attrs, effects: '{shadow.card}', gap: '{space.md}' } }, fallback);
    expect(result.errors).toEqual([]);
    expect(result.node.attrs.effects).toEqual([
      blur,
      expect.objectContaining({ referenceId: 'old-shadow', type: 'dropShadow', visible: false, radius: 16, offset: { x: 0, y: 4 } }),
      expect.objectContaining({ type: 'innerShadow', radius: 3, offset: { x: 1, y: 2 } }),
    ]);
    expect(result.node.attrs.bind).toMatchObject({ 'effect:old-shadow:radius': { source: '{shadow.card}', subField: '0.blur' } });
    expect(result.node.attrs.gap).toBe('{space.md}');
  });

  it('binds a composite stroke with the existing stroke identity and alignment', () => {
    const stroke = { referenceId: 'old-stroke', paint: { type: 'solid', color: { ...hexToRgba('#FF0000') } }, weight: { kind: 'uniform', value: 1 }, position: 'inside', visible: false, opacity: 0.5 };
    const fallback: CrystalNode = { ...rect, attrs: { ...rect.attrs, stroke: [stroke] } };
    const result = lower({ ...rect, attrs: { ...rect.attrs, stroke: '{border.card}' } }, fallback);
    expect(result.errors).toEqual([]);
    expect(result.node.attrs.stroke).toEqual([expect.objectContaining({ referenceId: 'old-stroke', position: 'inside', visible: false, opacity: 0.5, weight: { kind: 'uniform', value: 3 }, dashPattern: expect.any(Array) })]);
    expect(result.node.attrs.bind).toEqual({
      'stroke:old-stroke:paint': { source: '{border.card}', subField: 'color' },
      'stroke:old-stroke:width': { source: '{border.card}', subField: 'width' },
      'stroke:old-stroke:style': { source: '{border.card}', subField: 'style' },
    });
    expect(lower({ ...rect, attrs: { stroke: '{color.border}' } }).node.attrs.stroke).toBe('{color.border}');
  });

  it('returns actionable errors without changing nodes for incompatible or conflicting sources', () => {
    const missing = lower({ ...rect, attrs: { effects: '{shadow.missing}' } });
    expect(missing.errors).toEqual([{ attr: 'effects', message: "effects: Token 'shadow.missing' does not exist" }]);
    const conflict = lower({ ...rect, attrs: { stroke: '{border.card}', bind: { 'stroke:stroke:width': { source: '4' } } } });
    expect(conflict.errors).toEqual([{ attr: 'stroke', message: 'stroke: conflicts with explicit bind target "stroke:stroke:width"' }]);
    expect(conflict.node.attrs.stroke).toBe('{border.card}');
    const incompatible = lower({ ...rect, attrs: { typography: '{type.body}' } });
    expect(incompatible.errors).toEqual([{ attr: 'typography', message: 'typography: Typography requires a text target' }]);
  });


  it('avoids rebuilding nodes without composite shorthand and validates typography syntax', () => {
    expect(lower(rect)).toEqual({ node: rect, errors: [] });
    expect(lower(rect).node).toBe(rect);
    expect(lower({ ...rect, attrs: { typography: 'body' } }).errors).toEqual([{ attr: 'typography', message: 'typography: expected a Token reference' }]);
    const created = lower({ ...rect, attrs: { stroke: '{border.card}', effects: '{shadow.card}' } });
    expect(created.errors).toEqual([]);
    expect(created.node.attrs.stroke).toEqual([expect.objectContaining({ referenceId: 'stroke', weight: { kind: 'uniform', value: 3 } })]);
    expect(created.node.attrs.effects).toHaveLength(2);
  });


  it('rejects a second width source but allows alignment outside the composite schema', () => {
    for (const strokeWidth of [8, '{width.thick}']) {
      expect(lower({ ...rect, attrs: { stroke: '{border.card}', strokeWidth } }).errors).toEqual([{ attr: 'strokeWidth', message: 'strokeWidth: conflicts with the width in the composite stroke Token' }]);
    }
    const aligned = lower({ ...rect, attrs: { stroke: '{border.card}', strokeAlign: 'outside' } });
    expect(aligned.errors).toEqual([]);
    expect(aligned.node.attrs.stroke).toEqual([expect.objectContaining({ position: 'outside', weight: { kind: 'uniform', value: 3 } })]);
    expect(lower({ ...rect, attrs: { stroke: '{border.card}', strokeAlign: 'bad' } }).errors).toEqual([expect.objectContaining({ attr: 'strokeAlign' })]);
    expect(lower({ ...rect, attrs: { typography: '$type.body' } }).errors).toEqual([{ attr: 'typography', message: 'typography: expected a Token reference' }]);
  });

});
