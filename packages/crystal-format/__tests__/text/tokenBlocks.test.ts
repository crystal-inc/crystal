import { describe, expect, it } from 'vitest';
import { it as propIt } from '@fast-check/vitest';
import fc from 'fast-check';
import { TOKEN_DOMAIN } from '@repo/engine/tokens';
import type { CrystalToken } from '../../src/model/types';
import { parseTokenBody, printTokenSets } from '../../src/text/tokensSection';

function bodyOf(tokens: readonly CrystalToken[]): string {
  return printTokenSets(
    [{ id: 'base', name: 'Base', status: 'enabled', tokens }],
    '',
  )
    .replace(/^<Tokens[^>]*>\n/, '')
    .replace(/<\/Tokens>\n$/, '');
}

describe('typed token blocks', () => {
  it('expands shared prefixes without changing typed sources or aliases', () => {
    expect(
      parseTokenBody(`color forge.color {
  bg: #151816;
  accent: #D2F65A;
}
spacing forge.space { md: 24; section: {forge.space.md} * 2; }
fontFamily forge.font { body: "Archivo"; }`),
    ).toEqual({
      tokens: [
        {
          path: 'forge.color.bg',
          type: 'color',
          value: { type: 'color', source: '#151816' },
        },
        {
          path: 'forge.color.accent',
          type: 'color',
          value: { type: 'color', source: '#D2F65A' },
        },
        {
          path: 'forge.space.md',
          type: 'spacing',
          value: { type: 'spacing', source: '24' },
        },
        {
          path: 'forge.space.section',
          type: 'spacing',
          value: { type: 'spacing', source: '{forge.space.md} * 2' },
        },
        {
          path: 'forge.font.body',
          type: 'fontFamily',
          value: { type: 'fontFamily', source: 'Archivo' },
        },
      ],
      errors: [],
    });
  });

  it('round-trips old declarations, rich values and escaped delimiters beside blocks', () => {
    const tokens: readonly CrystalToken[] = [
      { path: 'ink', type: 'color', value: { type: 'color', source: '#111' } },
      {
        path: 'brand.color.soft',
        type: 'color',
        value: {
          type: 'color',
          source: '{ink}',
          modifier: { type: 'alpha', value: '0.5', space: 'srgb' },
        },
        description: 'Half; ink',
      },
      {
        path: 'brand.type.heading',
        type: 'typography',
        value: {
          type: 'typography',
          parts: { fontFamily: 'Inter', fontSize: '56' },
        },
      },
      {
        path: 'brand.effect.blur',
        type: 'effect',
        value: {
          type: 'effect',
          parts: { type: 'backgroundBlur', radius: '12' },
        },
      },
      {
        path: 'weird:path',
        type: 'number',
        value: { type: 'number', source: '2' },
      },
      {
        path: 'a.source',
        type: 'number',
        value: { type: 'number', source: '24' },
        description: 'Use "large"; not </Tokens>',
      },
      {
        path: 'a.expression',
        type: 'spacing',
        value: { type: 'spacing', source: '1rem * 2' },
      },
      {
        path: 'a.json',
        type: 'fontFamily',
        value: { type: 'fontFamily', source: '{"source":"literal"}' },
      },
    ];
    const printed = bodyOf(tokens);
    expect(printed).toContain('color brand.color {');
    expect(printed).toContain('ink: color = "#111"');
    expect(printed).toContain('expression: 1rem * 2;');
    expect(parseTokenBody(printed)).toEqual({ tokens, errors: [] });
  });

  it('reports malformed blocks at their source offset without swallowing following declarations', () => {
    const text = 'spacing a {\n gap 24;\n good: 8;\n}\ncolor a { ink: #111; }';
    const parsed = parseTokenBody(text);
    expect(parsed.errors).toEqual([
      {
        offset: text.indexOf('gap'),
        message: 'expected "<name>: <value>;" inside token block',
      },
    ]);
    expect(parsed.tokens.map((token) => token.path)).toEqual([
      'a.good',
      'a.ink',
    ]);
    expect(parseTokenBody('spacing a { gap: 24;').errors).toEqual([
      { offset: 0, message: 'unclosed token block' },
    ]);
    expect(parseTokenBody('nope a { x: 1; }').errors).toEqual([
      { offset: 0, message: 'unknown token type "nope"' },
    ]);
    expect(parseTokenBody(`spacing a {\n gap: 24\n next: 8;\n}`)).toEqual({
      tokens: [
        {
          path: 'a.next',
          type: 'spacing',
          value: { type: 'spacing', source: '8' },
        },
      ],
      errors: [{ offset: 13, message: 'token declaration must end with ";"' }],
    });
  });

  it('preserves every registered type, exact paths and set status', () => {
    const tokens: CrystalToken[] = TOKEN_DOMAIN.types.map(
      ({ type }) =>
        ({
          path: `brand.${type}.primary`,
          type,
          value: { type, source: '{base.value}' },
        }) as CrystalToken,
    );
    const printed = printTokenSets(
      [{ id: 'brand', name: 'Brand', status: 'reference-only', tokens }],
      '',
    );
    expect(printed).toContain('status="reference-only"');
    expect(parseTokenBody(bodyOf(tokens))).toEqual({ tokens, errors: [] });
  });

  propIt.prop({
    type: fc.constantFrom('fontFamily', 'number', 'color'),
    source: fc.string(),
    description: fc.option(fc.string(), { nil: undefined }),
  })(
    'round-trips arbitrary quoted source text and descriptions safely',
    ({ type, source, description }) => {
      const token: CrystalToken = {
        path: 'brand.font.body',
        type,
        value: { type, source },
        ...(description === undefined ? {} : { description }),
      };
      const printed = bodyOf([token]);
      expect(printed).not.toContain('<Tokens');
      expect(printed).not.toContain('</Tokens>');
      expect(parseTokenBody(printed)).toEqual({ tokens: [token], errors: [] });
    },
  );
});
