import { describe, expect, it } from 'vitest';
import {
  compileTokenTypeRegistry,
  type TokenRegistryDefinition,
} from '../../src/tokens/registryCompiler';

const primitive = (
  overrides: Partial<TokenRegistryDefinition> = {},
): TokenRegistryDefinition => ({
  type: 'number',
  label: 'Number',
  iconKey: 'number',
  value: { kind: 'atomic', resolvedKind: 'number' },
  authoring: {
    kind: 'number-source',
    units: ['unitless'],
    functions: ['reference'],
  },
  appliesTo: ['geometry.rotation'],
  defaultValue: { type: 'number', source: '0' },
  standard: { dtcgType: 'number' },
  ...overrides,
});

describe('compileTokenTypeRegistry', () => {
  it('rejects duplicate type registrations', () => {
    expect(() => compileTokenTypeRegistry([primitive(), primitive()])).toThrow(
      /duplicate Token type 'number'/,
    );
  });

  it('rejects defaults that do not validate against the value schema', () => {
    expect(() =>
      compileTokenTypeRegistry([
        primitive({ defaultValue: { type: 'number', source: 'nope' } }),
      ]),
    ).toThrow(/Token type 'number'.*defaultValue/);

    expect(() =>
      compileTokenTypeRegistry([
        primitive({
          type: 'opacity',
          label: 'Opacity',
          authoring: {
            kind: 'number-source',
            units: ['unitless', '%'],
            functions: ['reference', 'arithmetic'],
          },
          defaultValue: { type: 'opacity', source: '10px' },
        }),
      ]),
    ).toThrow(/Token type 'opacity'.*defaultValue/);

    expect(() =>
      compileTokenTypeRegistry([
        primitive({
          authoring: {
            kind: 'number-source',
            units: ['unitless'],
            functions: ['reference', 'arithmetic'],
          },
          defaultValue: { type: 'number', source: '1 / 0' },
        }),
      ]),
    ).toThrow(/Token type 'number'.*defaultValue/);
  });

  it('rejects missing or incompatible Property contracts', () => {
    expect(() =>
      compileTokenTypeRegistry([primitive({ appliesTo: ['missing.target'] })]),
    ).toThrow(
      /Token type 'number'.*missing Property contract 'missing.target'/,
    );
    expect(() =>
      compileTokenTypeRegistry([primitive({ appliesTo: ['fill.paint'] })]),
    ).toThrow(/Token type 'number'.*Property contract 'fill.paint'.*color/);
  });

  it('rejects malformed composite fields and ambiguous standard mappings', () => {
    expect(() =>
      compileTokenTypeRegistry([
        primitive({
          type: 'typography',
          value: {
            kind: 'composite',
            resolvedKind: 'typography',
            cardinality: 'one',
            fields: [{ key: 'fontSize', type: 'missing-type', required: true }],
          },
          authoring: {
            kind: 'fields',
            cardinality: 'one',
            functions: ['reference'],
          },
          appliesTo: [],
          defaultValue: undefined,
        }),
      ]),
    ).toThrow(
      /Token type 'typography'.*field 'fontSize'.*missing Token type 'missing-type'/,
    );

    expect(() =>
      compileTokenTypeRegistry([
        primitive(),
        primitive({
          type: 'opacity',
          label: 'Opacity',
          defaultValue: { type: 'opacity', source: '0' },
        }),
      ]),
    ).toThrow(/Standard mapping 'number'.*ambiguous/);
  });

  it('rejects a composite schema whose registered fields do not match its Property projection', () => {
    expect(() =>
      compileTokenTypeRegistry([
        primitive({
          type: 'fontSize',
          label: 'Font size',
          iconKey: 'fontSize',
          appliesTo: ['text.fontSize'],
          defaultValue: { type: 'fontSize', source: '16' },
          standard: undefined,
        }),
        primitive({
          type: 'typography',
          label: 'Typography',
          iconKey: 'typography',
          value: {
            kind: 'composite',
            resolvedKind: 'typography',
            cardinality: 'one',
            fields: [{ key: 'fontSize', type: 'fontSize', required: true }],
          },
          authoring: {
            kind: 'fields',
            cardinality: 'one',
            functions: ['reference'],
          },
          appliesTo: ['text.typography'],
          defaultValue: undefined,
          standard: undefined,
        }),
      ]),
    ).toThrow(/Typography.*projection.*registered fields/i);
  });
});
