import { describe, expect, it } from 'vitest';
import { LiteralIndex } from '../src/anchor';
import { scanLiterals } from '../src/literals';
import type { LiteralRef } from '../src/derive';

const before = `// theme\nconst theme = { surface: '#ffffff', accent: '#5b3df5', radius: 14 };\n`;

function refOf(raw: string): LiteralRef {
  const l = scanLiterals('theme.ts', before).find((x) => x.raw === raw)!;
  return {
    ...l,
    ordinal: new LiteralIndex(new Map([['theme.ts', before]])).ordinal(l),
  };
}

describe('LiteralIndex.relocate', () => {
  it('finds a literal after a neighbour on its line changed value', () => {
    const after = before.replace('#5b3df5', '#e8590c');
    expect(
      new LiteralIndex(new Map([['theme.ts', after]])).relocate(refOf('14'))
        ?.raw,
    ).toBe('14');
    expect(
      new LiteralIndex(new Map([['theme.ts', after]])).relocate(
        refOf('#ffffff'),
      )?.raw,
    ).toBe('#ffffff');
  });

  it('follows a literal whose own value changed, and lines inserted above it', () => {
    const after =
      `import x from './x';\n\n` + before.replace('radius: 14', 'radius: 18');
    const found = new LiteralIndex(new Map([['theme.ts', after]])).relocate(
      refOf('14'),
    );
    expect(found).toMatchObject({ raw: '18', line: 4 });
  });

  it('answers null once the line is gone', () => {
    expect(
      new LiteralIndex(new Map([['theme.ts', '// nothing here\n']])).relocate(
        refOf('14'),
      ),
    ).toBeNull();
  });
});
