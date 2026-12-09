import { describe, expect, it } from 'vitest';
import {
  InvalidVariableDefinitionError,
  colorVariable,
  numberVariable,
  variableRef,
  variableSetRef,
} from '../src/variable';

describe('neutral variable authoring values', () => {
  it('builds the exact common number and color literal subset', () => {
    expect(numberVariable(12.5)).toEqual({ type: 'number', value: 12.5 });
    expect(colorVariable('#ff00aa80')).toEqual({
      type: 'color',
      value: '#ff00aa80',
    });
  });

  it('rejects non-finite numbers and non-hex colors', () => {
    expect(() => numberVariable(Number.NaN)).toThrow(
      InvalidVariableDefinitionError,
    );
    expect(() => colorVariable('red')).toThrow(InvalidVariableDefinitionError);
  });

  it('keeps action refs opaque while rejecting empty identities', () => {
    expect(variableSetRef('set-ref')).toBe('set-ref');
    expect(variableRef('variable-ref')).toBe('variable-ref');
    expect(() => variableSetRef('')).toThrow(InvalidVariableDefinitionError);
    expect(() => variableRef('')).toThrow(InvalidVariableDefinitionError);
  });
});
