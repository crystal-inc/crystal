import { describe, expect, it } from 'vitest';
import { prepareStandardTokenStoreImport } from '@repo/engine/tokens';
import { createStandaloneTokenStore } from '@repo/engine/testing';
import {
  classifyTokenFile,
  countTokenImport,
  formatImportSummary,
  type ImportableTokenFile,
} from '@/features/tokens/shared/domain/tokenFileFormats';

function ids() {
  let n = 0;
  return () => `id-${++n}`;
}

function accepted(
  result: ReturnType<typeof classifyTokenFile>,
): ImportableTokenFile {
  if (!result.ok) throw new Error(result.error);
  return result;
}

const DTCG = {
  $schema: 'https://design-tokens.org/schema.json',
  color: {
    $type: 'color',
    primary: { $value: '#ff0000' },
    secondary: { $value: '#00ff00', $description: 'Accent' },
  },
};

const STUDIO = {
  core: { spacing: { sm: { value: '8', type: 'spacing' } } },
  light: { bg: { value: '#ffffff', type: 'color', description: 'Page' } },
  $themes: [
    {
      id: 'studio-1',
      name: 'Light',
      group: 'Mode',
      selectedTokenSets: { core: 'source', light: 'enabled' },
    },
  ],
  $metadata: { tokenSetOrder: ['light', 'core'] },
};

describe('classifyTokenFile', () => {
  it('passes native and standard envelopes through', () => {
    const native = { kind: 'crystal-token-store', schemaVersion: 1 };
    expect(classifyTokenFile(native, 'x.json')).toMatchObject({
      ok: true,
      kind: 'native',
      format: 'native',
      input: native,
    });
    const standard = { kind: 'crystal-standard-token-store', schemaVersion: 1 };
    expect(classifyTokenFile(standard, 'x.json')).toMatchObject({
      ok: true,
      kind: 'standard',
      format: 'standard',
    });
  });

  it('wraps a DTCG tree as one Set named after the file and strips root metadata keys', () => {
    const file = accepted(classifyTokenFile(DTCG, 'brand.tokens.json', ids()));
    expect(file.kind).toBe('dtcg');
    const input = file.input as {
      tokenSets: Record<
        string,
        { name: string; tokens: Record<string, unknown> }
      >;
    };
    const [set] = Object.values(input.tokenSets);
    expect(set!.name).toBe('brand');
    expect(set!.tokens).not.toHaveProperty('$schema');
    expect(
      prepareStandardTokenStoreImport(
        createStandaloneTokenStore(),
        file.input,
        'replace',
      ).ok,
    ).toBe(true);
    expect(countTokenImport(file)).toEqual({
      tokens: 2,
      sets: 1,
      themeGroups: 0,
    });
  });

  it('rewrites Tokens Studio legacy leaves and keeps its Set order and Themes', () => {
    const file = accepted(classifyTokenFile(STUDIO, 'tokens.json', ids()));
    expect(file.kind).toBe('tokens-studio');
    const input = file.input as {
      tokenSets: Record<
        string,
        { name: string; tokens: Record<string, unknown> }
      >;
      tokenSetOrder: string[];
      themeGroups: Record<string, { name: string; themeIds: string[] }>;
      themes: Record<
        string,
        { name: string; tokenSetStatuses: Record<string, string> }
      >;
    };
    expect(input.tokenSetOrder.map((id) => input.tokenSets[id]!.name)).toEqual([
      'light',
      'core',
    ]);
    expect(input.tokenSets[input.tokenSetOrder[0]!]!.tokens).toEqual({
      bg: { $value: '#ffffff', $type: 'color', $description: 'Page' },
    });
    const [group] = Object.values(input.themeGroups);
    expect(group!.name).toBe('Mode');
    const theme = input.themes[group!.themeIds[0]!]!;
    const byName = Object.fromEntries(
      Object.entries(theme.tokenSetStatuses).map(([id, status]) => [
        input.tokenSets[id]!.name,
        status,
      ]),
    );
    expect(byName).toEqual({ core: 'reference-only', light: 'enabled' });
    expect(
      prepareStandardTokenStoreImport(
        createStandaloneTokenStore(),
        file.input,
        'replace',
      ).ok,
    ).toBe(true);
    expect(formatImportSummary(countTokenImport(file))).toBe(
      '+2 tokens, 2 sets, 1 theme group',
    );
  });

  it('keeps a hostile "__proto__" key as plain data, never as a prototype', () => {
    const json = JSON.parse(
      '{"__proto__":{"a":{"$value":"#ffffff","$type":"color"}},"b":{"$value":"#000000","$type":"color"}}',
    );
    const file = accepted(classifyTokenFile(json, 'x.json', ids()));
    const input = file.input as {
      tokenSets: Record<string, { tokens: object }>;
    };
    const [set] = Object.values(input.tokenSets);
    expect(Object.getPrototypeOf(set!.tokens)).toBe(Object.prototype);
    expect(Object.keys(set!.tokens)).toEqual(['__proto__', 'b']);
  });

  it('ignores a Tokens Studio status that is not one of its own spellings', () => {
    const file = accepted(
      classifyTokenFile(
        {
          ...STUDIO,
          $themes: [
            {
              name: 'Odd',
              selectedTokenSets: { core: 'constructor', light: 'toString' },
            },
          ],
        },
        'tokens.json',
        ids(),
      ),
    );
    const input = file.input as {
      themes: Record<string, { tokenSetStatuses: object }>;
    };
    const [theme] = Object.values(input.themes);
    expect(theme!.tokenSetStatuses).toEqual({});
  });

  it('rejects arrays, primitives and token-less objects', () => {
    for (const json of [[], 42, null, { foo: { bar: 1 } }]) {
      expect(classifyTokenFile(json, 'x.json')).toEqual({
        ok: false,
        error: 'The file contains no tokens in a supported format',
      });
    }
  });
});
