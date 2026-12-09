import { describe, expect, it } from 'vitest';
import { TOKEN_DOMAIN } from '@repo/engine/tokens';
import { parse } from '../../src/text/parse';
import {
  parseTokenLine,
  printThemes,
  printTokenLine,
  printTokenSets,
} from '../../src/text/tokensSection';
import type { CrystalToken } from '../../src/model/types';

const brand: CrystalToken = {
  path: 'color.brand',
  type: 'color',
  value: { type: 'color', source: '#5b6cff' },
};
const faded: CrystalToken = {
  path: 'color.faded',
  type: 'color',
  value: {
    type: 'color',
    source: '{color.brand}',
    modifier: { type: 'alpha', value: '0.5', space: 'srgb' },
  },
  description: 'Brand at 50%',
};
const h1: CrystalToken = {
  path: 'type.h1',
  type: 'typography',
  value: { type: 'typography', parts: { fontFamily: 'Inter', fontSize: '56' } },
};

describe('token lines', () => {
  it('prints a plain source as a string and anything richer as an object', () => {
    expect(printTokenLine(brand)).toBe('color.brand: color = "#5b6cff"');
    expect(printTokenLine(faded)).toBe(
      'color.faded: color = {"modifier":{"space":"srgb","type":"alpha","value":"0.5"},"source":"{color.brand}"} -- "Brand at 50%"',
    );
    expect(printTokenLine(h1)).toBe(
      'type.h1: typography = {"parts":{"fontFamily":"Inter","fontSize":"56"}}',
    );
  });

  it('parses every printed form back', () => {
    for (const token of [brand, faded, h1]) {
      expect(parseTokenLine(printTokenLine(token))).toEqual({ token });
    }
  });

  it('rejects malformed lines with a message', () => {
    expect(parseTokenLine('color.brand = "#fff"')).toMatchObject({
      error: expect.stringContaining('type'),
    });
    expect(parseTokenLine('color.brand: color = #fff')).toMatchObject({
      error: expect.stringContaining('JSON'),
    });
    expect(parseTokenLine('color.brand: nope = "#fff"')).toMatchObject({
      error: expect.stringContaining('token type'),
    });
  });

  it('prints sets and themes with their tags', () => {
    expect(
      printTokenSets(
        [{ id: 'core', name: 'Core', status: 'enabled', tokens: [brand] }],
        '  ',
      ),
    ).toBe(
      '  <Tokens id="core" name="Core">\n    color color {\n      brand: #5b6cff;\n    }\n  </Tokens>\n',
    );
    expect(
      printTokenSets(
        [{ id: 'dark', name: 'Dark', status: 'disabled', tokens: [] }],
        '',
      ),
    ).toBe('<Tokens id="dark" name="Dark" status="disabled" />\n');
    expect(
      printThemes(
        [
          {
            id: 'mode',
            name: 'Mode',
            activeThemeId: 'light',
            themes: [
              {
                id: 'light',
                name: 'Light',
                sets: { core: 'enabled', dark: 'disabled' },
              },
            ],
          },
        ],
        '  ',
      ),
    ).toBe(
      '  <Themes>\n    <ThemeGroup id="mode" name="Mode" active="light">\n      <Theme id="light" name="Light" sets={{"core":"enabled","dark":"disabled"}} />\n    </ThemeGroup>\n  </Themes>\n',
    );
    expect(printThemes([], '')).toBe('');
  });

  it('handles paths containing colons in round-trip', () => {
    const weirdPath: CrystalToken = {
      path: 'weird:path',
      type: 'color',
      value: { type: 'color', source: '#fff' },
    };
    expect(parseTokenLine(printTokenLine(weirdPath))).toEqual({
      token: weirdPath,
    });
  });

  it('rejects token values with both source and parts', () => {
    expect(
      parseTokenLine('a.b: color = {"source":"a","parts":{"fontSize":"1"}}'),
    ).toMatchObject({
      error: expect.stringContaining('exactly one'),
    });
  });

  it('rejects empty token value objects', () => {
    expect(parseTokenLine('a.b: color = {}')).toMatchObject({
      error: expect.stringContaining('exactly one'),
    });
  });

  it('accepts every Token type the engine registry defines, including boolean', () => {
    const flag: CrystalToken = {
      path: 'feature.on',
      type: 'boolean',
      value: { type: 'boolean', source: 'true' },
    };
    expect(parseTokenLine(printTokenLine(flag))).toEqual({ token: flag });
    for (const { type } of TOKEN_DOMAIN.types) {
      expect(parseTokenLine(`a.b: ${type} = "x"`)).not.toHaveProperty('error');
    }
  });

  it('never lets a token value or description close its <Tokens> section', () => {
    const tricky: CrystalToken = {
      path: 'x.tricky',
      type: 'color',
      value: { type: 'color', source: '</Tokens><Page id="evil">' },
      description: 'ends with </Tokens>',
    };
    const line = printTokenLine(tricky);
    expect(line).not.toContain('<');
    expect(parseTokenLine(line)).toEqual({ token: tricky });
    const text = `<Crystal version="1" baseFontSize={16}>\n${printTokenSets([{ id: 's', name: 'S', status: 'enabled', tokens: [tricky] }], '  ')}</Crystal>\n`;
    const result = parse(text, { mode: 'strict' });
    expect(result.diagnostics).toEqual([]);
    expect(result.doc.tokenSets[0]?.tokens).toEqual([tricky]);
    expect(result.doc.pages).toEqual([]);
  });
});
