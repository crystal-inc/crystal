import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '../../src');

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? files(join(dir, entry.name))
      : /\.tsx?$/.test(entry.name)
        ? [join(dir, entry.name)]
        : [],
  );
}

describe('client bundles', () => {
  it('load one language: no client component imports every dictionary', () => {
    const offenders = files(SRC).filter((file) => {
      const source = readFileSync(file, 'utf8');
      return (
        /^['"]use client['"]/.test(source) &&
        /from ['"][./]*(content\/)?i18n['"]|content\/i18n['"]/.test(source)
      );
    });
    expect(offenders).toEqual([]);
  });

  it('read words from the page’s language, not English, in components', () => {
    const offenders = files(join(SRC, 'components')).filter((file) =>
      /^import \{ landingCopy \}/m.test(readFileSync(file, 'utf8')),
    );
    expect(offenders).toEqual([]);
  });
});
