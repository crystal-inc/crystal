import { describe, expect, it } from 'vitest';
import { promoteLegacyDimension } from '../../src/variables/migration';
import type { Variable } from '../../src/variables/types';

const dim = (scopes?: string[]): Variable => ({
  name: 'v',
  type: 'dimension',
  value: { kind: 'raw', value: 16 },
  ...(scopes ? { scopes } : {}),
});

describe('promoteLegacyDimension — scope-tag priority', () => {
  it('FONT_SIZE scope → fontSize', () => {
    const result = promoteLegacyDimension(dim(['FONT_SIZE']), []);
    expect(result.type).toBe('fontSize');
    expect(result.scopes).toBeUndefined();
  });
  it('LINE_HEIGHT → lineHeight', () => expect(promoteLegacyDimension(dim(['LINE_HEIGHT']), []).type).toBe('lineHeight'));
  it('LETTER_SPACING → letterSpacing', () => expect(promoteLegacyDimension(dim(['LETTER_SPACING']), []).type).toBe('letterSpacing'));
  it('PARAGRAPH_SPACING → paragraphSpacing', () => expect(promoteLegacyDimension(dim(['PARAGRAPH_SPACING']), []).type).toBe('paragraphSpacing'));
  it('BORDER_RADIUS → borderRadius', () => expect(promoteLegacyDimension(dim(['BORDER_RADIUS']), []).type).toBe('borderRadius'));
  it('BORDER_WIDTH → borderWidth', () => expect(promoteLegacyDimension(dim(['BORDER_WIDTH']), []).type).toBe('borderWidth'));
  it('WIDTH_HEIGHT → sizing', () => expect(promoteLegacyDimension(dim(['WIDTH_HEIGHT']), []).type).toBe('sizing'));
  it('SPACING → spacing', () => expect(promoteLegacyDimension(dim(['SPACING']), []).type).toBe('spacing'));
});

describe('promoteLegacyDimension — binding-site inference', () => {
  it('cornerRadius → borderRadius', () => {
    expect(promoteLegacyDimension(dim(), [{ kind: 'cornerRadius', field: 'all' }]).type).toBe('borderRadius');
  });
  it('stroke.width → borderWidth', () => {
    expect(promoteLegacyDimension(dim(), [{ kind: 'stroke', strokeKey: 's', field: 'width' }]).type).toBe('borderWidth');
  });
  it('transform.width → sizing', () => {
    expect(promoteLegacyDimension(dim(), [{ kind: 'transform', field: 'width' }]).type).toBe('sizing');
  });
  it('transform.x → spacing', () => {
    expect(promoteLegacyDimension(dim(), [{ kind: 'transform', field: 'x' }]).type).toBe('spacing');
  });
  it('text.fontSize → fontSize', () => {
    expect(promoteLegacyDimension(dim(), [{ kind: 'text', field: 'fontSize' }]).type).toBe('fontSize');
  });
  it('text.lineHeight → lineHeight', () => {
    expect(promoteLegacyDimension(dim(), [{ kind: 'text', field: 'lineHeight' }]).type).toBe('lineHeight');
  });
  it('effect.radius → spacing', () => {
    expect(promoteLegacyDimension(dim(), [{ kind: 'effect', effectKey: 'e', field: 'radius' }]).type).toBe('spacing');
  });
});

describe('promoteLegacyDimension — fallback + priority', () => {
  it('no scope + no bindings → spacing fallback', () => {
    expect(promoteLegacyDimension(dim(), []).type).toBe('spacing');
  });
  it('scope beats binding', () => {
    const result = promoteLegacyDimension(dim(['FONT_SIZE']), [{ kind: 'cornerRadius', field: 'all' }]);
    expect(result.type).toBe('fontSize');
  });
  it('non-dimension variable is returned untouched', () => {
    const color: Variable = { name: 'c', type: 'color', value: { kind: 'raw', value: { r: 1, g: 0, b: 0, a: 1 } } };
    expect(promoteLegacyDimension(color, [])).toBe(color);
  });
  it('strips scope tags from promoted variable', () => {
    const input = dim(['FONT_SIZE']);
    const result = promoteLegacyDimension(input, []);
    expect(result.scopes).toBeUndefined();
  });
});
