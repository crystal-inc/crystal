import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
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

it('owns the approved work-surface color in one neutral module', () => {
  expect(productionLiteralOccurrences('#fcfcfc')).toEqual([
    'shared/work-surface.ts',
  ]);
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
