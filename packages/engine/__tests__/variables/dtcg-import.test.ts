import { describe, expect, it } from 'vitest';
import { specializeDTCGDimension } from '../../src/variables/dtcg-import';
import type { Variable, VariableScope } from '../../src/variables/types';

const dim = (scopes?: VariableScope[]): Variable => ({
  name: 'v',
  type: 'dimension',
  value: { type: 'dimension', source: '16' },
  ...(scopes ? { scopes } : {}),
});

describe('specializeDTCGDimension — scope-tag priority', () => {
  it('FONT_SIZE scope → fontSize', () => {
    const result = specializeDTCGDimension(dim(['FONT_SIZE']));
    expect(result.type).toBe('fontSize');
    expect(result.value.type).toBe('fontSize');
    expect(result.scopes).toBeUndefined();
  });
  it('LINE_HEIGHT → lineHeight', () =>
    expect(specializeDTCGDimension(dim(['LINE_HEIGHT'])).type).toBe('lineHeight'));
  it('LETTER_SPACING → letterSpacing', () =>
    expect(specializeDTCGDimension(dim(['LETTER_SPACING'])).type).toBe('letterSpacing'));
  it('PARAGRAPH_SPACING → paragraphSpacing', () =>
    expect(specializeDTCGDimension(dim(['PARAGRAPH_SPACING'])).type).toBe('paragraphSpacing'));
  it('PARAGRAPH_INDENT → paragraphIndent', () =>
    expect(specializeDTCGDimension(dim(['PARAGRAPH_INDENT'])).type).toBe('paragraphIndent'));
  it('CORNER_RADIUS → borderRadius', () =>
    expect(specializeDTCGDimension(dim(['CORNER_RADIUS'])).type).toBe('borderRadius'));
  it('STROKE_FLOAT → borderWidth', () =>
    expect(specializeDTCGDimension(dim(['STROKE_FLOAT'])).type).toBe('borderWidth'));
  it('WIDTH_HEIGHT → sizing', () =>
    expect(specializeDTCGDimension(dim(['WIDTH_HEIGHT'])).type).toBe('sizing'));
  it('GAP → spacing', () => expect(specializeDTCGDimension(dim(['GAP'])).type).toBe('spacing'));
});

describe('specializeDTCGDimension — fallback', () => {
  it('no scope → spacing fallback', () => {
    const result = specializeDTCGDimension(dim());
    expect(result.type).toBe('spacing');
    expect(result.value.type).toBe('spacing');
  });
  it('non-dimension variable is returned untouched', () => {
    const color: Variable = {
      name: 'c',
      type: 'color',
      value: { type: 'color', source: '#ff0000' },
    };
    expect(specializeDTCGDimension(color)).toBe(color);
  });
  it('strips scope tags from promoted variable', () => {
    const input = dim(['FONT_SIZE']);
    const result = specializeDTCGDimension(input);
    expect(result.scopes).toBeUndefined();
  });
});
