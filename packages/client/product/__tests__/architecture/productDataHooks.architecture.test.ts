import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const PRODUCT_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SOURCE_ROOT = join(PRODUCT_ROOT, 'src');
const TEST_ROOT = join(PRODUCT_ROOT, '__tests__');
const VITEST_CONFIG = join(PRODUCT_ROOT, 'vitest.config.ts');
const TEST_FILE_PATTERN = /\.(?:(?:dom|types)\.)?test\.[cm]?[jt]sx?$/;

interface SourceTestViolation {
  readonly sourceFile: string;
  readonly reason: 'test-file' | 'test-directory';
}

function sourceTestViolations(
  directory: string,
): readonly SourceTestViolation[] {
  const violations: SourceTestViolation[] = [];

  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__') {
        violations.push({ sourceFile: path, reason: 'test-directory' });
        continue;
      }
      violations.push(...sourceTestViolations(path));
      continue;
    }
    if (entry.isFile() && TEST_FILE_PATTERN.test(entry.name)) {
      violations.push({ sourceFile: path, reason: 'test-file' });
    }
  }

  return violations;
}

function relativeViolations(): readonly string[] {
  return sourceTestViolations(SOURCE_ROOT)
    .map(
      ({ sourceFile, reason }) =>
        `${relative(SOURCE_ROOT, sourceFile)} (${reason})`,
    )
    .sort();
}

describe('product test ownership architecture', () => {
  it('keeps all product tests out of the production source tree', () => {
    expect(relativeViolations()).toEqual([]);
  });

  it('collects DOM tests only from the root test tree', () => {
    const config = readFileSync(VITEST_CONFIG, 'utf8');

    expect(config).toContain("include: ['__tests__/**/*.dom.test.tsx']");
    expect(config).not.toContain("'src/**/*.dom.test.tsx'");
  });

  it('mirrors every relocated source suite under the root test tree', () => {
    const expectedTests = [
      'features/editor/core/workspace/useBootstrapWorkspace.dom.test.tsx',
      'features/plugin-host/core/ports/exportPort.dom.test.tsx',
      'features/plugin-host/core/uiHost.dom.test.tsx',
    ];

    expect(
      expectedTests.filter((path) => !existsSync(join(TEST_ROOT, path))),
    ).toEqual([]);
  });
});
