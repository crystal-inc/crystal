import { describe, it, expect } from 'vitest';
import {
  GENERAL_TYPE_CHILDREN,
  GENERAL_TYPE_OPTIONS,
  isGeneralAncestorOf,
} from '../../src/variables/typeHierarchy';
import { DIMENSION_SUBTYPES, getDefaultVariableValue } from '../../src/variables/helpers';
import { PersistedVariableDecodeError } from '../../src/variables/persistedVariable';
import type { VariableType } from '../../src/variables/types';

// Every concrete VariableType — the runtime source of truth for "is this a
// valid type" in the table assertions below. Built from the discriminant union
// via getDefaultVariableValue's exhaustive switch is not enumerable, so we keep
// a literal list mirroring src/variables/types.ts and assert each entry is real.
const ALL_VARIABLE_TYPES: readonly VariableType[] = [
  'color', 'number', 'boolean', 'string',
  'dimension', 'opacity',
  'sizing', 'spacing',
  'borderRadius', 'borderWidth',
  'fontSize', 'lineHeight', 'letterSpacing',
  'paragraphSpacing', 'paragraphIndent',
  'fontFamily', 'fontWeight',
  'textCase', 'textDecoration',
  'asset', 'other',
  'typography', 'boxShadow', 'border',
];

function isValidVariableType(type: string): type is VariableType {
  return (ALL_VARIABLE_TYPES as readonly string[]).includes(type);
}

describe('isGeneralAncestorOf', () => {
  it('number is an ancestor of every dimension subtype and opacity', () => {
    for (const child of [...DIMENSION_SUBTYPES, 'opacity']) {
      expect(isGeneralAncestorOf('number', child)).toBe(true);
    }
  });

  it('number is NOT an ancestor of non-numeric types', () => {
    expect(isGeneralAncestorOf('number', 'color')).toBe(false);
    expect(isGeneralAncestorOf('number', 'boolean')).toBe(false);
    expect(isGeneralAncestorOf('number', 'string')).toBe(false);
  });

  it('specific dimension subtypes are not ancestors of each other', () => {
    expect(isGeneralAncestorOf('sizing', 'spacing')).toBe(false);
    expect(isGeneralAncestorOf('spacing', 'sizing')).toBe(false);
  });

  it('a type is not its own ancestor', () => {
    expect(isGeneralAncestorOf('number', 'number')).toBe(false);
  });
});

describe('GENERAL_TYPE_CHILDREN', () => {
  it('number includes opacity', () => {
    expect(GENERAL_TYPE_CHILDREN.number?.has('opacity')).toBe(true);
  });
});

describe('GENERAL_TYPE_OPTIONS', () => {
  it('every child.type is a valid VariableType', () => {
    for (const option of GENERAL_TYPE_OPTIONS) {
      for (const child of option.children) {
        expect(isValidVariableType(child.type)).toBe(true);
        // sanity: a default value can be produced for it
        expect(getDefaultVariableValue(child.type).type).toBe(child.type);
      }
    }
  });

  it('every non-null defaultType is a valid VariableType', () => {
    for (const option of GENERAL_TYPE_OPTIONS) {
      if (option.defaultType !== null) {
        expect(isValidVariableType(option.defaultType)).toBe(true);
      }
    }
  });

  it('groupings have defaultType === null and non-empty children', () => {
    const groupings = GENERAL_TYPE_OPTIONS.filter((o) => o.kind === 'grouping');
    expect(groupings.length).toBeGreaterThan(0);
    for (const option of groupings) {
      expect(option.defaultType).toBeNull();
      expect(option.children.length).toBeGreaterThan(0);
    }
  });

  it('leaves have empty children and a non-null defaultType', () => {
    const leaves = GENERAL_TYPE_OPTIONS.filter((o) => o.kind === 'leaf');
    expect(leaves.length).toBeGreaterThan(0);
    for (const option of leaves) {
      expect(option.children.length).toBe(0);
      expect(option.defaultType).not.toBeNull();
    }
  });

  it('umbrellas have a non-null defaultType and non-empty children', () => {
    const umbrellas = GENERAL_TYPE_OPTIONS.filter((o) => o.kind === 'umbrella');
    expect(umbrellas.length).toBeGreaterThan(0);
    for (const option of umbrellas) {
      expect(option.defaultType).not.toBeNull();
      expect(option.children.length).toBeGreaterThan(0);
    }
  });

  it('the Number umbrella children are all registered numeric children', () => {
    const numberOption = GENERAL_TYPE_OPTIONS.find((o) => o.defaultType === 'number');
    expect(numberOption).toBeDefined();
    for (const child of numberOption!.children) {
      expect(GENERAL_TYPE_CHILDREN.number?.has(child.type)).toBe(true);
    }
  });

  it('does not surface the legacy "dimension" type in any child list', () => {
    for (const option of GENERAL_TYPE_OPTIONS) {
      expect(option.children.some((c) => c.type === 'dimension')).toBe(false);
    }
  });
});

describe('getDefaultVariableValue', () => {
  it('rejects an invalid persisted type with the canonical named decode error', () => {
    expect(() => getDefaultVariableValue('removed-type' as VariableType)).toThrow(
      PersistedVariableDecodeError,
    );
  });
});
