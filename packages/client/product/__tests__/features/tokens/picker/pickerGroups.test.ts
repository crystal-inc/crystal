import { describe, expect, it } from 'vitest';
import type { Token, TokenValue } from '@repo/engine/tokens';
import {
  buildPickerGroups,
  type PickerAccepts,
} from '@/features/tokens/picker/domain/pickerGroups';

function token(path: string, setId: string, value: TokenValue): Token {
  return { name: path, path, setId, type: value.type, value };
}

const WIDTH: PickerAccepts = {
  kind: 'binding',
  target: { kind: 'transform', field: 'width' },
};
const SETS = [
  { id: 'core', name: 'Core' },
  { id: 'late', name: 'Late' },
];
const CONTEXT = new Map<string, Token>([
  ['size.md', token('size.md', 'core', { type: 'sizing', source: '120' })],
  [
    'size.(x).LG',
    token('size.(x).LG', 'late', { type: 'sizing', source: '240' }),
  ],
  [
    'brand.primary',
    token('brand.primary', 'core', { type: 'color', source: '#3366ff' }),
  ],
  ['size.ref', token('size.ref', 'core', { type: 'sizing', source: '8' })],
  [
    'type.heading',
    token('type.heading', 'core', {
      type: 'typography',
      parts: {
        fontFamily: 'Inter',
        fontSize: '32',
        fontWeight: '700',
        lineHeight: '40',
        letterSpacing: '0',
      },
    }),
  ],
]);
const ENABLED = new Set([
  'size.md',
  'size.(x).LG',
  'brand.primary',
  'type.heading',
]);

function paths(groups: ReturnType<typeof buildPickerGroups>) {
  return groups.map((group) => [
    group.setName,
    group.tokens.map((entry) => entry.path),
  ]);
}

describe('buildPickerGroups', () => {
  it('lists compatible participating Tokens grouped by Set in cascade order', () => {
    const groups = buildPickerGroups({
      accepts: WIDTH,
      query: '',
      sets: SETS,
      flatContext: CONTEXT,
      enabledPaths: ENABLED,
    });
    expect(paths(groups)).toEqual([
      ['Core', ['size.md']],
      ['Late', ['size.(x).LG']],
    ]);
  });

  it('leaves out Tokens whose path does not participate', () => {
    const groups = buildPickerGroups({
      accepts: WIDTH,
      query: 'ref',
      sets: SETS,
      flatContext: CONTEXT,
      enabledPaths: ENABLED,
    });
    expect(groups).toEqual([]);
  });

  it('matches the path literally and case-insensitively, special characters included', () => {
    const run = (query: string) =>
      paths(
        buildPickerGroups({
          accepts: WIDTH,
          query,
          sets: SETS,
          flatContext: CONTEXT,
          enabledPaths: ENABLED,
        }),
      );
    expect(run('(x).lg')).toEqual([['Late', ['size.(x).LG']]]);
    expect(run('  SIZE.MD ')).toEqual([['Core', ['size.md']]]);
    expect(run('[')).toEqual([]);
  });

  it('offers only the matching style type to a composite picker', () => {
    const groups = buildPickerGroups({
      accepts: { kind: 'composite', property: 'text.typography' },
      query: '',
      sets: SETS,
      flatContext: CONTEXT,
      enabledPaths: ENABLED,
    });
    expect(paths(groups)).toEqual([['Core', ['type.heading']]]);
  });
});
