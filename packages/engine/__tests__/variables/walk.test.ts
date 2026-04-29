import { describe, expect, it } from 'vitest';
import { forEachSource, mapSources } from '../../src/variables/walk';
import type { AnyVariableValue, BoxShadowPart } from '../../src/variables/types';

function collect(value: AnyVariableValue): string[] {
  const out: string[] = [];
  forEachSource(value, (s) => out.push(s));
  return out;
}

describe('forEachSource', () => {
  it('visits a primitive source', () => {
    const v: AnyVariableValue = { type: 'dimension', source: '16px' };
    expect(collect(v)).toEqual(['16px']);
  });

  it('visits modifier value and color on a color token', () => {
    const v: AnyVariableValue = {
      type: 'color',
      source: '{palette.blue}',
      modifier: { type: 'mix', value: '{opacity.50}', space: 'srgb', color: '{palette.red}' },
    };
    expect(collect(v)).toEqual(['{palette.blue}', '{opacity.50}', '{palette.red}']);
  });

  it('visits a composite expressed as whole-source', () => {
    const v: AnyVariableValue = { type: 'typography', source: '{type.body}' };
    expect(collect(v)).toEqual(['{type.body}']);
  });

  it('visits typography parts (skipping non-string fields)', () => {
    const v: AnyVariableValue = {
      type: 'typography',
      parts: {
        fontFamily: 'Inter',
        fontSize: '{spacing.base} * 2',
        fontWeight: '500',
      },
    };
    expect(collect(v)).toEqual(['Inter', '{spacing.base} * 2', '500']);
  });

  it('visits boxShadow parts as a single object', () => {
    const single: BoxShadowPart = {
      type: 'dropShadow',
      color: '#000',
      x: '0',
      y: '2px',
      blur: '4px',
      spread: '0',
    };
    const v: AnyVariableValue = { type: 'boxShadow', parts: single };
    // Skips `type` discriminant; visits color, x, y, blur, spread
    expect(collect(v)).toEqual(['#000', '0', '2px', '4px', '0']);
  });

  it('visits boxShadow parts as an array', () => {
    const a: BoxShadowPart = {
      type: 'dropShadow',
      color: '#000',
      x: '0',
      y: '2',
      blur: '4',
      spread: '0',
    };
    const b: BoxShadowPart = {
      type: 'innerShadow',
      color: '#fff',
      x: '1',
      y: '1',
      blur: '2',
      spread: '0',
    };
    const v: AnyVariableValue = { type: 'boxShadow', parts: [a, b] };
    expect(collect(v)).toEqual([
      '#000', '0', '2', '4', '0',
      '#fff', '1', '1', '2', '0',
    ]);
  });
});

describe('mapSources', () => {
  it('returns the same reference when transform is identity', () => {
    const v: AnyVariableValue = { type: 'dimension', source: '16px' };
    expect(mapSources(v, (s) => s)).toBe(v);
  });

  it('rewrites a primitive source', () => {
    const v: AnyVariableValue = { type: 'dimension', source: '{old}' };
    const out = mapSources(v, (s) => s.replace('old', 'new'));
    expect(out).toEqual({ type: 'dimension', source: '{new}' });
    expect(out).not.toBe(v);
  });

  it('rewrites modifier value/color on color token', () => {
    const v: AnyVariableValue = {
      type: 'color',
      source: '{palette.blue}',
      modifier: { type: 'mix', value: '{opacity.50}', space: 'srgb', color: '{palette.red}' },
    };
    const out = mapSources(v, (s) => s.replace('palette', 'colors'));
    expect(out).toEqual({
      type: 'color',
      source: '{colors.blue}',
      modifier: { type: 'mix', value: '{opacity.50}', space: 'srgb', color: '{colors.red}' },
    });
  });

  it('rewrites typography parts', () => {
    const v: AnyVariableValue = {
      type: 'typography',
      parts: { fontFamily: 'Inter', fontSize: '{old}' },
    };
    const out = mapSources(v, (s) => s.replace('old', 'new'));
    expect(out).toEqual({
      type: 'typography',
      parts: { fontFamily: 'Inter', fontSize: '{new}' },
    });
  });

  it('rewrites boxShadow array parts', () => {
    const v: AnyVariableValue = {
      type: 'boxShadow',
      parts: [
        { type: 'dropShadow', color: '{old.shadow}', x: '0', y: '2', blur: '4', spread: '0' },
        { type: 'innerShadow', color: '{old.shadow}', x: '1', y: '1', blur: '2', spread: '0' },
      ],
    };
    const out = mapSources(v, (s) => s.replace('old', 'new'));
    expect(out).toEqual({
      type: 'boxShadow',
      parts: [
        { type: 'dropShadow', color: '{new.shadow}', x: '0', y: '2', blur: '4', spread: '0' },
        { type: 'innerShadow', color: '{new.shadow}', x: '1', y: '1', blur: '2', spread: '0' },
      ],
    });
  });

  it('returns the same reference when no source actually changes', () => {
    const v: AnyVariableValue = {
      type: 'typography',
      parts: { fontFamily: 'Inter', fontSize: '{base}' },
    };
    const out = mapSources(v, (s) => (s === '{base}' ? s : s.toUpperCase()));
    // fontFamily 'Inter' → 'INTER' so ref must be different
    expect(out).not.toBe(v);
    // and another that produces no change at all
    const out2 = mapSources(v, (s) => s);
    expect(out2).toBe(v);
  });
});
