import { describe, expect, it } from 'vitest';
import { createStandaloneTokenStore } from '@repo/engine/testing';
import {
  applyPreparedTokenStoreImport,
  prepareStandardTokenStoreImport,
  serializeTokenStoreToStandard,
  TOKEN_DOMAIN,
  type StandardTokenEntry,
  type StandardTokenTree,
} from '@repo/engine/tokens';
import type { TokenStore } from '../../src/tokens/TokenStore';
import type { Token, TokenId, TokenType } from '../../src/tokens/types';

/**
 * The public normalization contract: which foreign `$type` spellings the
 * importer accepts, which it converts, which it retires — and what the
 * canonical projection writes back out.
 */

interface Seed {
  readonly path: string;
  readonly type: TokenType;
  readonly value: Token['value'];
}

function seedStore(seeds: readonly Seed[]): TokenStore {
  const store = createStandaloneTokenStore();
  const tokens: Record<string, Token> = {};
  for (const [index, seed] of seeds.entries()) {
    const id = `token-${index}` as TokenId;
    tokens[id] = {
      id,
      setId: 'set',
      path: seed.path,
      name: seed.path,
      type: seed.type,
      value: seed.value,
    };
  }
  store.addSet({ id: 'set', name: 'Set', tokens });
  return store;
}

function isEntry(
  node: StandardTokenTree | StandardTokenEntry,
): node is StandardTokenEntry {
  return '$value' in node && '$type' in node;
}

function entryAt(
  tree: StandardTokenTree,
  path: string,
): StandardTokenEntry {
  let current: StandardTokenTree | StandardTokenEntry = tree;
  for (const segment of path.split('.')) {
    if (isEntry(current)) throw new Error(`Entry before '${segment}'`);
    const next: StandardTokenTree | StandardTokenEntry | undefined =
      current[segment];
    if (!next) throw new Error(`Missing '${path}'`);
    current = next;
  }
  if (!isEntry(current)) throw new Error(`Group at '${path}'`);
  return current;
}

/** Import a standard document into a fresh store, failing loudly on rejection. */
function importStandard(document: unknown): { readonly store: TokenStore } {
  const store = createStandaloneTokenStore();
  const prepared = prepareStandardTokenStoreImport(store, document, 'replace');
  if (!prepared.ok) {
    throw new Error(
      `Import rejected: ${prepared.diagnostics.map((d) => `${d.code}@${d.path.join('.')}: ${d.message}`).join(' | ')}`,
    );
  }
  const applied = applyPreparedTokenStoreImport(store, prepared.value);
  expect(applied.ok).toBe(true);
  return { store };
}

function tokensByPath(store: TokenStore): Map<string, Token> {
  const byPath = new Map<string, Token>();
  for (const set of store.getSets().values()) {
    for (const token of set.tokens.values()) byPath.set(token.path, token);
  }
  return byPath;
}

describe('renamed Token types', () => {
  const renamed = seedStore([
    {
      path: 'stroke.width',
      type: 'strokeWidth',
      value: { type: 'strokeWidth', source: '2' },
    },
    {
      path: 'elevation.card',
      type: 'shadow',
      value: {
        type: 'shadow',
        parts: {
          type: 'dropShadow',
          color: '#00000040',
          x: '0',
          y: '4',
          blur: '8',
          spread: '0',
        },
      },
    },
    {
      path: 'outline.hairline',
      type: 'stroke',
      value: {
        type: 'stroke',
        parts: { color: '#000000ff', width: '1', style: 'solid' },
      },
    },
  ]);

  it('writes the renamed canonical `$type` into the standard projection', () => {
    const { tokenSets } = serializeTokenStoreToStandard(renamed);
    const tree = tokenSets.set!.tokens;

    // `strokeWidth` keeps DTCG's `dimension` on the wire and names itself in
    // the Crystal extension; `shadow` and `stroke` are the canonical `$type`.
    expect(entryAt(tree, 'stroke.width').$type).toBe('dimension');
    expect(entryAt(tree, 'elevation.card').$type).toBe('shadow');
    expect(entryAt(tree, 'outline.hairline').$type).toBe('stroke');
  });

  it('round-trips the renamed types through the standard projection unchanged', () => {
    const exported = serializeTokenStoreToStandard(renamed);
    const { store } = importStandard(structuredClone(exported));

    expect(serializeTokenStoreToStandard(store)).toEqual(exported);
    expect(
      [...tokensByPath(store)].map(([path, token]) => [path, token.type]),
    ).toEqual([
      ['elevation.card', 'shadow'],
      ['outline.hairline', 'stroke'],
      ['stroke.width', 'strokeWidth'],
    ]);
  });
});

describe('the Token type catalog', () => {
  const RETIRED = [
    'boolean',
    'string',
    'lineHeight',
    'paragraphSpacing',
    'paragraphIndent',
    'asset',
    'other',
  ] as const;

  it('carries exactly the seventeen types the product models', () => {
    expect(TOKEN_DOMAIN.types.map(({ type }) => type)).toEqual([
      'color',
      'number',
      'dimension',
      'opacity',
      'sizing',
      'spacing',
      'borderRadius',
      'strokeWidth',
      'fontSize',
      'letterSpacing',
      'fontFamily',
      'fontWeight',
      'textCase',
      'textDecoration',
      'typography',
      'shadow',
      'stroke',
    ]);
  });

  it('no longer declares any of the seven retired types', () => {
    const declared = new Set(TOKEN_DOMAIN.types.map(({ type }) => type));
    expect(RETIRED.filter((type) => declared.has(type as never))).toEqual([]);
  });

  it('keeps line height, paragraph spacing and paragraph indent as Typography parts', () => {
    const typography = TOKEN_DOMAIN.types.find(
      ({ type }) => type === 'typography',
    );
    expect(typography?.value.kind).toBe('composite');
    const fields =
      typography?.value.kind === 'composite' ? typography.value.fields : [];
    expect(fields.map(({ key }) => key)).toEqual([
      'fontFamily',
      'fontSize',
      'fontWeight',
      'lineHeight',
      'letterSpacing',
      'paragraphSpacing',
      'paragraphIndent',
      'textCase',
      'textDecoration',
    ]);
  });
});
