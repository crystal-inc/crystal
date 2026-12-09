import { describe, expect, it } from 'vitest';
import {
  asPureReference,
  containsReference,
  findReferences,
  replaceReference,
  substituteReferences,
} from '../../../src/tokens/source/references';

describe('token source references', () => {
  it('finds mixed references in a nested expression in textual order', () => {
    const source = 'calc({ spacing.base } + $a-b.c_d * {spacing.lg})';
    const expected = ['spacing.base', 'a-b.c_d', 'spacing.lg'];
    expect(findReferences(source)).toEqual(expected);
    expect(containsReference(source)).toBe(true);
    expect(asPureReference(source)).toBeNull();
  });

  it('separates adjacent references without treating them as one alias', () => {
    expect(findReferences('{a}{b}')).toEqual(['a', 'b']);
    expect(containsReference('{a}{b}')).toBe(true);
    expect(asPureReference('{a}{b}')).toBeNull();
  });

  it.each([
    ['  { a.b.c }  ', 'a.b.c'],
    ['  $a-b.c_d  ', 'a-b.c_d'],
  ])('recognizes the standalone wrapped path %j', (source, path) => {
    expect(findReferences(source)).toEqual([path]);
    expect(containsReference(source)).toBe(true);
    expect(containsReference(source)).toBe(true);
    expect(asPureReference(source)).toBe(path);
  });

  it.each([
    ['$a + 1', 'a'],
    ['rgba({color}, 0.5)', 'color'],
  ])(
    'distinguishes a one-reference expression from a pure reference in %j',
    (source, path) => {
      expect(findReferences(source)).toEqual([path]);
      expect(containsReference(source)).toBe(true);
      expect(asPureReference(source)).toBeNull();
    },
  );

  it.each(['', '  ', 'plain text', 'rgba(255, 0, 0, 0.5)'])(
    'leaves reference-free source %j literal',
    (source) => {
      expect(findReferences(source)).toEqual([]);
      expect(containsReference(source)).toBe(false);
      expect(asPureReference(source)).toBeNull();
    },
  );

  it('renames every exact reference while preserving its wrapper and neighboring paths', () => {
    const source =
      'mix({ palette.blue }, $palette.blue, 0.5) + {palette.blue} + $palette.blue-color + {theme.palette.blue}';
    expect(replaceReference(source, 'palette.blue', 'brand.blue_2')).toBe(
      'mix({brand.blue_2}, $brand.blue_2, 0.5) + {brand.blue_2} + $palette.blue-color + {theme.palette.blue}',
    );
    expect(replaceReference(source, 'missing.path', 'brand.blue_2')).toBe(
      source,
    );
    expect(replaceReference('$a_b-c', 'a_b-c', 'x_y-z')).toBe('$x_y-z');
  });

  it('substitutes both wrappers with their own result and passes bare paths in order', () => {
    const paths: string[] = [];
    const result = substituteReferences(
      'rgba({ palette.blue }, 0.5) + $a-b.c_d + {palette.blue}',
      (path) => {
        paths.push(path);
        return path.toUpperCase();
      },
    );
    expect(result).toBe('rgba(PALETTE.BLUE, 0.5) + A-B.C_D + PALETTE.BLUE');
    expect(paths).toEqual(['palette.blue', 'a-b.c_d', 'palette.blue']);
  });
});
