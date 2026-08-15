import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import { createStandaloneVariableStore } from '@repo/engine/testing';
import {
  applyPreparedTokenStoreImport,
  prepareStandardTokenStoreImport,
  prepareTokenStoreImport,
  serializeTokenStore,
  serializeTokenStoreToStandard,
  type TokenValue,
} from '@repo/engine/tokens';
import { TOKEN_REGISTRY_DEFINITIONS } from '../../../src/tokens/registry';
import type { VariableId } from '../../../src/variables/types';

function numericSource(seed: number, units: readonly string[]): string {
  const unit = units[Math.abs(seed) % units.length] ?? 'unitless';
  return `${Math.abs(seed % 97)}${unit === 'unitless' ? '' : unit}`;
}

function valueFor(
  definition: (typeof TOKEN_REGISTRY_DEFINITIONS)[number],
  seed: number,
): TokenValue {
  if (definition.type === 'typography') {
    return {
      type: 'typography',
      parts: {
        fontFamily: seed % 2 === 0 ? 'Inter' : '{font.family}',
        fontSize: `${12 + Math.abs(seed % 40)}px`,
        fontWeight: seed % 3 === 0 ? '{font.weight}' : '600',
        lineHeight: seed % 2 === 0 ? '120%' : '24px',
        letterSpacing: seed % 2 === 0 ? '-0.02em' : '1px',
        ...(seed % 2 === 0 ? { paragraphSpacing: '8px' } : {}),
        ...(seed % 3 === 0 ? { paragraphIndent: '-4px' } : {}),
        ...(seed % 5 === 0 ? { textCase: 'small-caps' } : {}),
        ...(seed % 7 === 0 ? { textDecoration: 'underline-strike' } : {}),
      },
    };
  }
  if (definition.type === 'boxShadow') {
    const first = {
      type: 'dropShadow' as const,
      color: '#00000040',
      x: '0px',
      y: '4px',
      blur: '12px',
      spread: '-2px',
      blendMode: 'multiply',
    };
    return {
      type: 'boxShadow',
      parts:
        seed % 2 === 0
          ? [
              first,
              {
                type: 'innerShadow',
                color: '{shadow.highlight}',
                x: '0px',
                y: '1px',
                blur: '2px',
                spread: '0px',
              },
            ]
          : first,
    };
  }
  if (definition.type === 'border') {
    return {
      type: 'border',
      parts: {
        color: seed % 2 === 0 ? '#123456ff' : '{border.color}',
        width: `${1 + Math.abs(seed % 4)}px`,
        style: (['solid', 'dashed', 'dotted'] as const)[Math.abs(seed) % 3]!,
      },
    };
  }
  if (definition.type === 'color') {
    return {
      type: 'color',
      source: seed % 2 === 0 ? '#12345678' : '{palette.primary}',
      modifier:
        seed % 3 === 0
          ? { type: 'alpha', value: '50%', space: 'srgb' }
          : {
              type: 'mix',
              value: '0.25',
              space: 'p3',
              color: '{palette.overlay}',
            },
    };
  }
  if (definition.authoring.kind === 'number-source') {
    return {
      type: definition.type,
      source: numericSource(seed, definition.authoring.units),
    } as TokenValue;
  }
  if (definition.authoring.kind === 'toggle') {
    return {
      type: definition.type,
      source: seed % 2 === 0 ? 'true' : 'false',
    } as TokenValue;
  }
  if (definition.authoring.kind === 'select') {
    return {
      type: definition.type,
      source: definition.authoring.options[Math.abs(seed) % definition.authoring.options.length]!,
    } as TokenValue;
  }
  return {
    type: definition.type,
    source: seed % 2 === 0 ? `literal-${Math.abs(seed)}` : '{shared.text}',
  } as TokenValue;
}

it.prop([
  fc.array(fc.integer({ min: -1_000, max: 1_000 }), {
    minLength: 24,
    maxLength: 24,
  }),
])(
  'native and standard codecs exactly round-trip every one of the 24 registry Token types',
  (seeds) => {
    const source = createStandaloneVariableStore();
    source.addSet({ id: 'catalog', name: 'Catalog/All', variables: {} });
    TOKEN_REGISTRY_DEFINITIONS.forEach((definition, index) => {
      const tokenId = `token-${definition.type}` as VariableId;
      expect(
        source.setVariable('catalog', tokenId, {
          id: tokenId,
          setId: 'catalog',
          path: `catalog.${definition.type}`,
          name: `catalog.${definition.type}`,
          type: definition.type,
          value: valueFor(definition, seeds[index]!),
        }),
      ).toMatchObject({ ok: true });
    });
    const native = serializeTokenStore(source);
    expect(Object.values(native.tokens).map(({ type }) => type).sort()).toEqual(
      TOKEN_REGISTRY_DEFINITIONS.map(({ type }) => type).sort(),
    );

    const nativeTarget = createStandaloneVariableStore();
    const nativePrepared = prepareTokenStoreImport(nativeTarget, native, 'replace');
    expect(nativePrepared.ok).toBe(true);
    if (!nativePrepared.ok) return;
    expect(applyPreparedTokenStoreImport(nativeTarget, nativePrepared.value)).toEqual({ ok: true });
    expect(serializeTokenStore(nativeTarget)).toEqual(native);

    const standardTarget = createStandaloneVariableStore();
    const standardPrepared = prepareStandardTokenStoreImport(
      standardTarget,
      serializeTokenStoreToStandard(source),
      'replace',
    );
    expect(standardPrepared.ok).toBe(true);
    if (!standardPrepared.ok) return;
    expect(applyPreparedTokenStoreImport(standardTarget, standardPrepared.value)).toEqual({ ok: true });
    expect(serializeTokenStore(standardTarget)).toEqual(native);
  },
);
