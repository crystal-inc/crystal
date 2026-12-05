import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  generate,
  parse,
  walk,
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
const CANVAS_BACKGROUND_SOURCE = fileURLToPath(
  new URL('../../../../workspace/src/design-document/pageCanvasBackground.ts', import.meta.url),
);

function productionFiles(directory: string): readonly string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return productionFiles(path);
    return entry.isFile() ? [path] : [];
  });
}

function productionLiteralOccurrences(
  literal: string,
  files = productionFiles(SOURCE_ROOT),
): readonly string[] {
  return files.flatMap((sourceFile) => {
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

it('owns the approved work-surface color at the shared canvas default', () => {
  const neutralOwner = readFileSync(join(SOURCE_ROOT, 'shared/work-surface.ts'), 'utf8');
  expect(neutralOwner).toContain(
    "import { DEFAULT_PAGE_CANVAS_COLOR } from '@repo/workspace'",
  );
  expect(neutralOwner).toContain(
    'export const DEFAULT_WORK_SURFACE_COLOR = DEFAULT_PAGE_CANVAS_COLOR',
  );
  expect(readFileSync(CANVAS_BACKGROUND_SOURCE, 'utf8')).toContain(
    "export const DEFAULT_PAGE_CANVAS_COLOR = '#fafafa'",
  );
  expect(productionLiteralOccurrences(
    '#fafafa',
    productionFiles(SOURCE_ROOT).filter((file) => file !== PRODUCT_STYLES_SOURCE),
  )).toEqual([]);

  const stylesheet = parseStyleSheet(readFileSync(PRODUCT_STYLES_SOURCE, 'utf8'));
  const otherLightSurfaces: string[] = [];
  walk(stylesheet, {
    visit: 'Declaration',
    enter(node) {
      if (generate(node.value).includes('#fafafa')) {
        otherLightSurfaces.push(node.property);
      }
    },
  });
  // These independently themed surfaces use the same light gray.
  expect(otherLightSurfaces.sort()).toEqual([
    '--app-prompt-tray-bg',
    '--app-subtle-bg',
    '--auth-bg',
    '--dashboard-bg-subtle',
  ]);
  const promptTray = directScopeBlocks(stylesheet, ':root').flatMap(
    (block) => directDeclarationValues(block, '--app-prompt-tray-bg'),
  );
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
  const values = (scope: '@theme' | ':root' | '.dark', property: string) =>
    directScopeBlocks(stylesheet, scope).flatMap(
      (block) => directDeclarationValues(block, property),
    );

  expect(values('@theme', '--color-canvas-dot')).toEqual(['var(--canvas-dot)']);
  expect(values(':root', '--canvas-dot')).toEqual(['#d3d3d3']);
  expect(values('.dark', '--canvas-dot')).toEqual(['rgba(255, 255, 255, 0.22)']);
});
