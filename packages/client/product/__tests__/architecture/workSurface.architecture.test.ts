import { readFileSync } from 'node:fs';
import { join } from 'node:path';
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

it('preserves the renderer-owned canvas dot declarations', () => {
  const stylesheet = parseStyleSheet(
    readFileSync(PRODUCT_STYLES_SOURCE, 'utf8'),
  );
  const values = (scope: '@theme' | ':root' | '.dark', property: string) =>
    directScopeBlocks(stylesheet, scope).flatMap((block) =>
      directDeclarationValues(block, property),
    );

  expect(values('@theme', '--color-canvas-dot')).toEqual(['var(--canvas-dot)']);
  expect(values(':root', '--canvas-dot')).toEqual(['#d3d3d3']);
  expect(values('.dark', '--canvas-dot')).toEqual([
    'rgba(255, 255, 255, 0.22)',
  ]);
});
