import { describe, expect, it } from 'vitest';
import { specializeDTCGDimension } from '../../src/variables/dtcg-import';
import type { Variable } from '../../src/variables/types';

const dim = (scopes?: string[]): Variable => ({
  name: 'v',
  type: 'dimension',
  value: { kind: 'raw', value: 16 },
  ...(scopes ? { scopes } : {}),
});

describe('specializeDTCGDimension — scope-tag priority', () => {
  it('FONT_SIZE scope → fontSize', () => {
    const result = specializeDTCGDimension(dim(['FONT_SIZE']));
    expect(result.type).toBe('fontSize');
    expect(result.scopes).toBeUndefined();
  });
  it('LINE_HEIGHT → lineHeight', () => expect(specializeDTCGDimension(dim(['LINE_HEIGHT'])).type).toBe('lineHeight'));
  it('LETTER_SPACING → letterSpacing', () => expect(specializeDTCGDimension(dim(['LETTER_SPACING'])).type).toBe('letterSpacing'));
  it('PARAGRAPH_SPACING → paragraphSpacing', () => expect(specializeDTCGDimension(dim(['PARAGRAPH_SPACING'])).type).toBe('paragraphSpacing'));
  it('PARAGRAPH_INDENT → paragraphIndent', () => expect(specializeDTCGDimension(dim(['PARAGRAPH_INDENT'])).type).toBe('paragraphIndent'));
  it('BORDER_RADIUS → borderRadius', () => expect(specializeDTCGDimension(dim(['BORDER_RADIUS'])).type).toBe('borderRadius'));
  it('BORDER_WIDTH → borderWidth', () => expect(specializeDTCGDimension(dim(['BORDER_WIDTH'])).type).toBe('borderWidth'));
  it('WIDTH_HEIGHT → sizing', () => expect(specializeDTCGDimension(dim(['WIDTH_HEIGHT'])).type).toBe('sizing'));
  it('SPACING → spacing', () => expect(specializeDTCGDimension(dim(['SPACING'])).type).toBe('spacing'));
});

describe('specializeDTCGDimension — fallback', () => {
  it('no scope → spacing fallback', () => {
    expect(specializeDTCGDimension(dim()).type).toBe('spacing');
  });
  it('non-dimension variable is returned untouched', () => {
    const color: Variable = { name: 'c', type: 'color', value: { kind: 'raw', value: { r: 1, g: 0, b: 0, a: 1 } } };
    expect(specializeDTCGDimension(color)).toBe(color);
  });
  it('strips scope tags from promoted variable', () => {
    const input = dim(['FONT_SIZE']);
    const result = specializeDTCGDimension(input);
    expect(result.scopes).toBeUndefined();
  });
});
