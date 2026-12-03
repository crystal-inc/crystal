import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  generate,
  parse,
  type Block,
  type Declaration,
  type StyleSheet,
} from 'css-tree';
import { expect, it } from 'vitest';

const PRODUCT_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SOURCE_ROOT = join(PRODUCT_ROOT, 'src');
const CANVAS_PREFERENCES_SOURCE = join(
  SOURCE_ROOT,
  'features/editor/core/stores/canvasPreferences.ts',
);
const WORK_SURFACE_SOURCE = join(
  SOURCE_ROOT,
  'shared/app-shell/components/WorkSurface.tsx',
);
const APP_SHELL_INDEX_SOURCE = join(SOURCE_ROOT, 'shared/app-shell/index.ts');
const PRODUCT_STYLES_SOURCE = join(SOURCE_ROOT, 'styles/index.css');
const WORK_SURFACE_MODULE_SOURCE = join(SOURCE_ROOT, 'shared/work-surface.ts');

function productionFiles(directory: string): readonly string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return productionFiles(path);
    return entry.isFile() ? [path] : [];
  });
}

function productionLiteralOccurrences(literal: string): readonly string[] {
  return productionFiles(SOURCE_ROOT).flatMap((sourceFile) => {
    const occurrences =
      readFileSync(sourceFile, 'utf8').split(literal).length - 1;
    return Array.from({ length: occurrences }, () =>
      relative(SOURCE_ROOT, sourceFile),
    );
  });
}

function parseStyleSheet(styles: string): StyleSheet {
  const stylesheet = parse(styles, { context: 'stylesheet' });
  if (stylesheet.type !== 'StyleSheet') {
    throw new Error(`Expected a stylesheet, received ${stylesheet.type}`);
  }
  return stylesheet;
}

function directScopeBlocks(
  stylesheet: StyleSheet,
  scope: '@theme' | ':root' | '.dark',
): readonly Block[] {
  return stylesheet.children.toArray().flatMap((node) => {
    if (scope === '@theme') {
      return node.type === 'Atrule' &&
        node.name === 'theme' &&
        node.block !== null
        ? [node.block]
        : [];
    }
    return node.type === 'Rule' && generate(node.prelude).trim() === scope
      ? [node.block]
      : [];
  });
}

function directDeclarationValues(
  block: Block,
  property: string,
): readonly string[] {
  return block.children
    .toArray()
    .filter(
      (node): node is Declaration =>
        node.type === 'Declaration' && node.property === property,
    )
    .map((declaration) => generate(declaration.value).trim());
}

it('owns the approved work-surface color in one neutral module', () => {
  // The colour itself is @repo/workspace's DEFAULT_PAGE_CANVAS_COLOR, which a
  // page preview is drawn on too (3354bfe30); the product binds it once.
  expect(readFileSync(WORK_SURFACE_MODULE_SOURCE, 'utf8')).toContain(
    'export const DEFAULT_WORK_SURFACE_COLOR = DEFAULT_PAGE_CANVAS_COLOR;',
  );
  // No product source restates the hex. The stylesheet carries it only as
  // chrome tokens themed on their own — the composer's tray and the
  // `color.bg.subtle` surfaces (7f7551374), each dark on its own value rather
  // than the work surface's — so none of them is a second owner.
  expect(
    productionLiteralOccurrences('#fafafa').filter(
      (file) => file !== 'styles/index.css',
    ),
  ).toEqual([]);
  const stylesheet = parseStyleSheet(
    readFileSync(PRODUCT_STYLES_SOURCE, 'utf8'),
  );
  const holders = directScopeBlocks(stylesheet, ':root')
    .flatMap((block) => block.children.toArray())
    .filter(
      (node): node is Declaration =>
        node.type === 'Declaration' &&
        generate(node.value).trim().toLowerCase() === '#fafafa',
    )
    .map((declaration) => declaration.property)
    .sort();
  expect(holders).toEqual(['--app-prompt-tray-bg', '--app-subtle-bg']);
});

it('keeps consumers coupled to the neutral owner without re-exporting it', () => {
  expect(readFileSync(CANVAS_PREFERENCES_SOURCE, 'utf8')).toContain(
    "from '@/shared/work-surface'",
  );
  expect(readFileSync(WORK_SURFACE_SOURCE, 'utf8')).toContain(
    "from '../../work-surface'",
  );
  expect(readFileSync(APP_SHELL_INDEX_SOURCE, 'utf8')).not.toContain(
    'DEFAULT_WORK_SURFACE_COLOR',
  );
});

it('does not expose the shared background through a canvas-specific token', () => {
  expect(productionLiteralOccurrences('--canvas-bg')).toEqual([]);
  expect(productionLiteralOccurrences('--color-canvas-bg')).toEqual([]);
});

it('preserves the renderer-owned canvas dot declarations', () => {
  const stylesheet = parseStyleSheet(
    readFileSync(PRODUCT_STYLES_SOURCE, 'utf8'),
  );
  const themeBlocks = directScopeBlocks(stylesheet, '@theme');
  const lightThemeBlocks = directScopeBlocks(stylesheet, ':root');
  const darkThemeBlocks = directScopeBlocks(stylesheet, '.dark');

  // One @theme block. `:root` and `.dark` each span several rules (a toast's
  // tokens, 5e2fb1d13; the dark text-selection override, 0198ab5b5), so the dot
  // is read across all of a scope's rules and must still be declared once.
  expect(themeBlocks).toHaveLength(1);
  const [themeBlock] = themeBlocks;
  if (!themeBlock) throw new Error('Expected the @theme block');
  const acrossScope = (blocks: readonly Block[], property: string) =>
    blocks.flatMap((block) => directDeclarationValues(block, property));

  expect(directDeclarationValues(themeBlock, '--color-canvas-dot')).toEqual([
    'var(--canvas-dot)',
  ]);
  expect(acrossScope(lightThemeBlocks, '--canvas-dot')).toEqual(['#d3d3d3']);
  expect(acrossScope(darkThemeBlocks, '--canvas-dot')).toEqual([
    'rgba(255, 255, 255, 0.22)',
  ]);
});
