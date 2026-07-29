import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const PRODUCT_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SOURCE_ROOT = join(PRODUCT_ROOT, 'src');
const TEST_ROOT = join(PRODUCT_ROOT, '__tests__');
const VITEST_CONFIG = join(PRODUCT_ROOT, 'vitest.config.ts');
const TEST_FILE_PATTERN = /\.(?:(?:dom|types)\.)?test\.[cm]?[jt]sx?$/;
const TYPESCRIPT_FILE_PATTERN = /\.[cm]?[jt]sx?$/;
const WORKSPACE_CATALOG_ROOT = join(
  SOURCE_ROOT,
  'features',
  'workspace-catalog',
);
const TRANSITIONAL_QUERY_KEY_CONSUMERS = new Set([
  join(WORKSPACE_CATALOG_ROOT, 'context', 'WorkspaceCatalogProvider.tsx'),
]);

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

function typeScriptSources(directory: string): readonly string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return typeScriptSources(path);
    return entry.isFile() && TYPESCRIPT_FILE_PATTERN.test(entry.name)
      ? [path]
      : [];
  });
}

interface ImportedBinding {
  readonly imported: string;
  readonly specifier: string;
}

function importedBindings(sourceFile: string): readonly ImportedBinding[] {
  const source = readFileSync(sourceFile, 'utf8');
  const ast = ts.createSourceFile(
    sourceFile,
    source,
    ts.ScriptTarget.Latest,
    true,
  );
  const bindings: ImportedBinding[] = [];

  for (const statement of ast.statements) {
    if (
      !ts.isImportDeclaration(statement) ||
      !ts.isStringLiteral(statement.moduleSpecifier)
    ) {
      continue;
    }
    const specifier = statement.moduleSpecifier.text;
    const clause = statement.importClause;
    if (!clause) continue;
    if (clause.name) {
      bindings.push({ imported: 'default', specifier });
    }
    const namedBindings = clause.namedBindings;
    if (!namedBindings) continue;
    if (ts.isNamespaceImport(namedBindings)) {
      bindings.push({ imported: '*', specifier });
      continue;
    }
    for (const element of namedBindings.elements) {
      bindings.push({
        imported: element.propertyName?.text ?? element.name.text,
        specifier,
      });
    }
  }

  return bindings;
}

function editorQueryOwnershipViolations(): readonly string[] {
  return typeScriptSources(SOURCE_ROOT).flatMap((sourceFile) => {
    const fromSourceRoot = relative(SOURCE_ROOT, sourceFile);
    const bindings = importedBindings(sourceFile);
    const violations: string[] = [];

    if (
      bindings.some(
        ({ imported, specifier }) =>
          specifier === '@tanstack/react-query' && imported === 'useQuery',
      ) &&
      !fromSourceRoot.includes('/queries/')
    ) {
      violations.push(`${fromSourceRoot} imports useQuery`);
    }

    const importsQueryKeys = bindings.some(
      ({ imported }) => imported === 'workspaceCatalogQueryKeys',
    );
    const allowedQueryKeyConsumer =
      sourceFile === join(WORKSPACE_CATALOG_ROOT, 'index.ts') ||
      sourceFile.startsWith(join(WORKSPACE_CATALOG_ROOT, 'queries') + '/') ||
      TRANSITIONAL_QUERY_KEY_CONSUMERS.has(sourceFile);
    if (importsQueryKeys && !allowedQueryKeyConsumer) {
      violations.push(`${fromSourceRoot} imports workspaceCatalogQueryKeys`);
    }

    return violations;
  });
}

function misplacedQueryKeyFiles(): readonly string[] {
  return typeScriptSources(join(SOURCE_ROOT, 'features'))
    .filter((sourceFile) => basename(sourceFile) === 'queryKeys.ts')
    .filter((sourceFile) => basename(dirname(sourceFile)) !== 'queries')
    .map((sourceFile) => relative(SOURCE_ROOT, sourceFile));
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

describe('product data hook ownership architecture', () => {
  it('keeps feature queries and workspace catalog keys in their owned query boundary', () => {
    expect(editorQueryOwnershipViolations()).toEqual([]);
    expect(misplacedQueryKeyFiles()).toEqual([]);
  });
});
