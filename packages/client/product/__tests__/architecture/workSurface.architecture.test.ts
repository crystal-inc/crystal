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
  // `styles/index.css` declares `--app-prompt-tray-bg`, a chrome token for the
  // AI composer's tray that happens to share the light hex; it is themed on
  // its own (dark `#111111`, not the work surface's `#242424`), so it is not a
  // second owner of the work-surface colour.
  expect(productionLiteralOccurrences('#fafafa')).toEqual([
    'shared/work-surface.ts',
    'styles/index.css',
  ]);
  const promptTray = directScopeBlocks(
    parseStyleSheet(readFileSync(PRODUCT_STYLES_SOURCE, 'utf8')),
    ':root',
  ).flatMap((block) => directDeclarationValues(block, '--app-prompt-tray-bg'));
  expect(promptTray).toEqual(['#fafafa']);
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

  expect(themeBlocks).toHaveLength(1);
  expect(lightThemeBlocks).toHaveLength(1);
  expect(darkThemeBlocks).toHaveLength(1);

  const [themeBlock] = themeBlocks;
  const [lightThemeBlock] = lightThemeBlocks;
  const [darkThemeBlock] = darkThemeBlocks;
  if (!themeBlock || !lightThemeBlock || !darkThemeBlock) {
    throw new Error('Expected all work-surface CSS scopes');
  }

  expect(directDeclarationValues(themeBlock, '--color-canvas-dot')).toEqual([
    'var(--canvas-dot)',
  ]);
  expect(directDeclarationValues(lightThemeBlock, '--canvas-dot')).toEqual([
    '#d3d3d3',
  ]);
  expect(directDeclarationValues(darkThemeBlock, '--canvas-dot')).toEqual([
    'rgba(255, 255, 255, 0.22)',
  ]);
});
