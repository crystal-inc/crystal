import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const PRODUCT_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const SOURCE_ROOT = join(PRODUCT_ROOT, 'src');
const TEST_ROOT = join(PRODUCT_ROOT, '__tests__');

function filesUnder(directory: string): readonly string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return filesUnder(path);
    return entry.isFile() ? [path] : [];
  });
}

function joined(...parts: readonly string[]): string {
  return parts.join('');
}

describe('product-global AppShell vocabulary', () => {
  it('contains no retired chrome or metric vocabulary', () => {
    const retiredTerms = [
      joined('editor', '-shell'),
      joined('editor', '-surface'),
      joined('editor', '-control'),
      joined('editor', '-row-hover'),
      joined('editor', '-inverted'),
      joined('editor', '-ink'),
      joined('editor', '-label-muted'),
      joined('editor', '-toolbar-active'),
      joined('TITLE', 'BAR_HEIGHT'),
      joined('CANVAS', '_GUTTER'),
      joined('CANVAS', '_CORNER_RADIUS'),
      joined('INSPECTOR', '_'),
      joined('macos-titlebar', '-panel-inset'),
    ];
    const violations = [SOURCE_ROOT, TEST_ROOT].flatMap((root) =>
      filesUnder(root).flatMap((file) => {
        const source = readFileSync(file, 'utf8');
        return retiredTerms
          .filter((term) => source.includes(term))
          .map((term) => `${relative(PRODUCT_ROOT, file)}: ${term}`);
      }),
    );

    expect(violations).toEqual([]);
  });

  it('removes the editor-owned shell metrics module', () => {
    const retiredModule = join(
      SOURCE_ROOT,
      'features',
      'editor',
      'templates',
      'primary',
      'shell',
      'metrics.ts',
    );

    expect(existsSync(retiredModule)).toBe(false);
  });

  it('does not hard-code the shared bar height in the editor top bar', () => {
    const topBarSource = readFileSync(
      join(
        SOURCE_ROOT,
        'features',
        'editor',
        'ui',
        'editor',
        'components',
        'TopBar.tsx',
      ),
      'utf8',
    );

    expect(topBarSource).not.toContain(joined('h-[', '42px]'));
  });
});
