import { describe, expect, it } from 'vitest';
import { createStandaloneTokenStore } from '@repo/engine/testing';
import {
  applyPreparedTokenStoreImport,
  prepareStandardTokenStoreImport,
  serializeTokenStoreToStandard,
  TOKEN_DOMAIN,
  type StandardTokenEntry,
  type StandardTokenTree,
  type TokenStoreDiagnostic,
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

function entryAt(tree: StandardTokenTree, path: string): StandardTokenEntry {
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
function importStandard(document: unknown): {
  readonly store: TokenStore;
  readonly notices: readonly TokenStoreDiagnostic[];
} {
  const store = createStandaloneTokenStore();
  const prepared = prepareStandardTokenStoreImport(store, document, 'replace');
  if (!prepared.ok) {
    throw new Error(
      `Import rejected: ${prepared.diagnostics.map((d) => `${d.code}@${d.path.join('.')}: ${d.message}`).join(' | ')}`,
    );
  }
  const applied = applyPreparedTokenStoreImport(store, prepared.value);
  expect(applied.ok).toBe(true);
  return { store, notices: prepared.diagnostics };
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
      type: 'effect',
      value: {
        type: 'effect',
        parts: {
          type: 'dropShadow',
          color: '#00000040',
          x: '0',
          y: '4',
          radius: '8',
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
    expect(entryAt(tree, 'elevation.card').$type).toBe('effect');
    expect(entryAt(tree, 'outline.hairline').$type).toBe('stroke');
  });

  it('round-trips the renamed types through the standard projection unchanged', () => {
    const exported = serializeTokenStoreToStandard(renamed);
    const { store } = importStandard(structuredClone(exported));

    expect(serializeTokenStoreToStandard(store)).toEqual(exported);
    expect(
      [...tokensByPath(store)].map(([path, token]) => [path, token.type]),
    ).toEqual([
      ['elevation.card', 'effect'],
      ['outline.hairline', 'stroke'],
      ['stroke.width', 'strokeWidth'],
    ]);
  });
});

describe('the Token type catalog', () => {
  const RETIRED = [
    'string',
    'paragraphSpacing',
    'paragraphIndent',
    'asset',
    'other',
  ] as const;

  it('carries exactly the nineteen types the product models', () => {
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
      'lineHeight',
      'letterSpacing',
      'fontFamily',
      'fontWeight',
      'textCase',
      'textDecoration',
      'boolean',
      'typography',
      'effect',
      'stroke',
    ]);
  });

  it('no longer declares any of the five retired types', () => {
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

/**
 * A standard document whose Token entries use FOREIGN `$type` spellings and
 * carry no Crystal extension — what a file exported by another tool looks
 * like once its Sets are named.
 */
function foreignDocument(
  entries: Readonly<Record<string, StandardTokenEntry>>,
): unknown {
  return {
    kind: 'crystal-standard-token-store',
    schemaVersion: 1,
    tokenSets: { set: { id: 'set', name: 'Set', tokens: entries } },
    themes: {},
    themeGroups: {},
    activeThemes: {},
    tokenSetOrder: ['set'],
    tokenSetStatuses: { set: 'enabled' },
  };
}

const entry = (type: string, value: unknown): StandardTokenEntry => ({
  $value: value,
  $type: type,
});

describe('Tokens Studio spellings', () => {
  const document = foreignDocument({
    family: entry('fontFamilies', 'Inter'),
    weight: entry('fontWeights', 700),
    size: entry('fontSizes', 16),
    radius: entry('borderRadius', 8),
    hairline: entry('borderWidth', 1),
    tracking: entry('letterSpacing', 0),
    casing: entry('textCase', 'upper'),
    gap: entry('spacing', 12),
    box: entry('sizing', 240),
    dim: entry('opacity', 0.5),
    // Converted, not dropped.
    leadingRatio: entry('lineHeights', 1.5),
    leadingLength: entry('lineHeights', '24px'),
    paraGap: entry('paragraphSpacing', 8),
    paraIndent: entry('paragraphIndent', 16),
    elevation: entry('effect', {
      type: 'dropShadow',
      color: '#00000040',
      x: 0,
      y: 4,
      radius: 8,
      spread: 0,
    }),
    // Retired — reported, never silent.
    flag: entry('boolean', true),
    copy: entry('string', 'Hello'),
    logo: entry('asset', 'logo.svg'),
    misc: entry('other', 'anything'),
  });

  it('resolves every supported Tokens Studio spelling to its Crystal type', () => {
    const { store } = importStandard(document);
    const byPath = tokensByPath(store);

    expect(
      Object.fromEntries(
        [...byPath].map(([path, token]) => [path, token.type]),
      ),
    ).toEqual({
      family: 'fontFamily',
      weight: 'fontWeight',
      size: 'fontSize',
      radius: 'borderRadius',
      hairline: 'strokeWidth',
      tracking: 'letterSpacing',
      casing: 'textCase',
      gap: 'spacing',
      box: 'sizing',
      dim: 'opacity',
      leadingRatio: 'number',
      leadingLength: 'dimension',
      paraGap: 'dimension',
      paraIndent: 'dimension',
      elevation: 'effect',
      flag: 'boolean',
    });
  });

  it('reports every retired spelling instead of dropping it silently', () => {
    const { notices } = importStandard(document);
    const retired = notices.filter(({ code }) => code === 'retired-type');

    expect(retired.map(({ path }) => path.at(-2))).toEqual([
      'copy',
      'logo',
      'misc',
    ]);
    expect(retired.every(({ message }) => message.length > 0)).toBe(true);
  });

  it('reports each converted spelling with the Crystal type it became', () => {
    const { notices } = importStandard(document);
    const converted = notices.filter(({ code }) => code === 'converted-type');

    expect(
      converted.map(({ path, message }) => [path.at(-2), message]),
    ).toEqual([
      ['leadingRatio', "Converted standard type 'lineHeights' to 'number'"],
      ['leadingLength', "Converted standard type 'lineHeights' to 'dimension'"],
      ['paraGap', "Converted standard type 'paragraphSpacing' to 'dimension'"],
      [
        'paraIndent',
        "Converted standard type 'paragraphIndent' to 'dimension'",
      ],
    ]);
  });

  it('round-trips the imported document: values survive an edit and re-export', () => {
    const { store } = importStandard(document);
    const first = serializeTokenStoreToStandard(store);

    const { store: reimported } = importStandard(structuredClone(first));
    expect(serializeTokenStoreToStandard(reimported)).toEqual(first);

    // Converted Tokens keep the value they arrived with.
    const byPath = tokensByPath(reimported);
    expect(byPath.get('leadingRatio')?.value).toMatchObject({ source: '1.5' });
    expect(byPath.get('leadingLength')?.value).toMatchObject({
      source: '24px',
    });
    expect(byPath.get('paraGap')?.value).toMatchObject({ source: '8' });
  });
});

describe('Penpot spellings', () => {
  const document = foreignDocument({
    radius: entry('border-radius', 8),
    hairline: entry('stroke-width', 1),
    family: entry('font-family', 'Inter'),
    weight: entry('font-weight', 700),
    size: entry('font-size', 16),
    tracking: entry('letter-spacing', 0),
    casing: entry('text-case', 'upper'),
    underline: entry('text-decoration', 'underline'),
    turn: entry('rotation', 45),
    elevation: entry('effect', {
      type: 'dropShadow',
      color: '#00000040',
      x: 0,
      y: 4,
      radius: 8,
      spread: 0,
    }),
  });

  it('resolves kebab-case spellings that used to fail the import outright', () => {
    const { store } = importStandard(document);

    expect(
      Object.fromEntries(
        [...tokensByPath(store)].map(([path, token]) => [path, token.type]),
      ),
    ).toEqual({
      radius: 'borderRadius',
      hairline: 'strokeWidth',
      family: 'fontFamily',
      weight: 'fontWeight',
      size: 'fontSize',
      tracking: 'letterSpacing',
      casing: 'textCase',
      underline: 'textDecoration',
      turn: 'number',
      elevation: 'effect',
    });
  });

  it('round-trips a Penpot-shaped document through one colour edit', () => {
    const { store } = importStandard(
      foreignDocument({
        ...(
          document as {
            tokenSets: { set: { tokens: Record<string, StandardTokenEntry> } };
          }
        ).tokenSets.set.tokens,
        brand: entry('color', '#000000ff'),
      }),
    );
    const setId = store.getSetOrder()[0]!;
    const before = serializeTokenStoreToStandard(store);
    const brand = [...store.getSet(setId)!.tokens.values()].find(
      (token) => token.path === 'brand',
    )!;

    const written = store.setToken(setId, brand.id, {
      ...brand,
      value: { type: 'color', source: '#336699ff' },
    });
    expect(written).toMatchObject({ ok: true });

    const after = serializeTokenStoreToStandard(store);
    const { store: reimported } = importStandard(structuredClone(after));

    expect(serializeTokenStoreToStandard(reimported)).toEqual(after);
    expect(after).not.toEqual(before);
    expect(tokensByPath(reimported).get('brand')?.value).toMatchObject({
      type: 'color',
      source: '#336699ff',
    });
    // Every untouched Token survived the edit unchanged.
    expect(tokensByPath(reimported).get('hairline')?.type).toBe('strokeWidth');
    expect(tokensByPath(reimported).get('turn')?.type).toBe('number');
    expect(tokensByPath(reimported).get('underline')?.type).toBe(
      'textDecoration',
    );
  });
});

describe('DTCG spellings', () => {
  it('lands a plain DTCG `dimension` on the general Dimension type', () => {
    const { store } = importStandard(
      foreignDocument({
        gap: entry('dimension', 8),
        brand: entry('color', '#336699ff'),
        body: entry('typography', {
          fontFamily: 'Inter',
          fontSize: 16,
          fontWeight: 400,
          lineHeight: 24,
          letterSpacing: 0,
        }),
      }),
    );

    expect(
      Object.fromEntries(
        [...tokensByPath(store)].map(([path, token]) => [path, token.type]),
      ),
    ).toEqual({ gap: 'dimension', brand: 'color', body: 'typography' });
  });

  it("maps DTCG's `border` onto our `stroke`", () => {
    const { store } = importStandard(
      foreignDocument({
        outline: entry('border', {
          color: '#000000ff',
          width: 1,
          style: 'solid',
        }),
      }),
    );

    expect(tokensByPath(store).get('outline')?.type).toBe('stroke');
  });
});
