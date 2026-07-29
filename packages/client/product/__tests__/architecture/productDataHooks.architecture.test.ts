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
const TANSTACK_TECHNICAL_EXCEPTIONS = new Set([
  join(SOURCE_ROOT, 'shared', 'api', 'ApiProvider.tsx'),
  join(SOURCE_ROOT, 'shared', 'api', 'queryClient.ts'),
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
    const importsWorkspaceCatalogNamespace = bindings.some(
      ({ imported, specifier }) =>
        imported === '*' && specifier === '@/features/workspace-catalog',
    );
    const allowedQueryKeyConsumer =
      sourceFile === join(WORKSPACE_CATALOG_ROOT, 'index.ts') ||
      sourceFile.startsWith(join(WORKSPACE_CATALOG_ROOT, 'queries') + '/');
    if (importsQueryKeys && !allowedQueryKeyConsumer) {
      violations.push(`${fromSourceRoot} imports workspaceCatalogQueryKeys`);
    }
    if (importsWorkspaceCatalogNamespace && !allowedQueryKeyConsumer) {
      violations.push(
        `${fromSourceRoot} namespace-imports the workspace catalog`,
      );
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

function isInside(directory: string, sourceFile: string): boolean {
  return sourceFile === directory || sourceFile.startsWith(directory + '/');
}

function workspaceCatalogDeepImportViolation(
  sourceFile: string,
  specifier: string,
): string | null {
  if (
    isInside(WORKSPACE_CATALOG_ROOT, sourceFile) ||
    !specifier.startsWith('@/features/workspace-catalog/')
  ) {
    return null;
  }
  return `${relative(SOURCE_ROOT, sourceFile)} imports ${specifier}`;
}

function workspaceCatalogBoundaryViolations(): readonly string[] {
  const violations = typeScriptSources(SOURCE_ROOT).flatMap((sourceFile) => {
    const fromSourceRoot = relative(SOURCE_ROOT, sourceFile);
    const bindings = importedBindings(sourceFile);
    const sourceViolations: string[] = [];
    const ownsTanStack =
      isInside(join(WORKSPACE_CATALOG_ROOT, 'queries'), sourceFile) ||
      isInside(join(WORKSPACE_CATALOG_ROOT, 'mutations'), sourceFile);

    if (
      isInside(WORKSPACE_CATALOG_ROOT, sourceFile) &&
      bindings.some(({ specifier }) => specifier === '@tanstack/react-query') &&
      !ownsTanStack
    ) {
      sourceViolations.push(`${fromSourceRoot} imports @tanstack/react-query`);
    }

    for (const { specifier } of bindings) {
      const violation = workspaceCatalogDeepImportViolation(
        sourceFile,
        specifier,
      );
      if (violation) sourceViolations.push(violation);
    }

    return sourceViolations;
  });

  const aggregateHook = join(
    WORKSPACE_CATALOG_ROOT,
    'mutations',
    'useWorkspaceMutations.ts',
  );
  if (existsSync(aggregateHook)) {
    violations.push(
      `${relative(SOURCE_ROOT, aggregateHook)} is an aggregate mutation hook`,
    );
  }

  return violations.sort();
}

function featureDataBoundaryViolations(featureName: string): readonly string[] {
  const featureRoot = join(SOURCE_ROOT, 'features', featureName);

  return typeScriptSources(SOURCE_ROOT)
    .flatMap((sourceFile) => {
      const fromSourceRoot = relative(SOURCE_ROOT, sourceFile);
      const bindings = importedBindings(sourceFile);
      const violations: string[] = [];

      if (
        isInside(featureRoot, sourceFile) &&
        bindings.some(
          ({ specifier }) => specifier === '@tanstack/react-query',
        ) &&
        !isInside(join(featureRoot, 'mutations'), sourceFile) &&
        !isInside(join(featureRoot, 'queries'), sourceFile)
      ) {
        violations.push(`${fromSourceRoot} imports @tanstack/react-query`);
      }

      if (!isInside(featureRoot, sourceFile)) {
        for (const { specifier } of bindings) {
          if (specifier.startsWith(`@/features/${featureName}/`)) {
            violations.push(`${fromSourceRoot} imports ${specifier}`);
          }
        }
      }

      return violations;
    })
    .sort();
}

function tanStackLocationViolations(): readonly string[] {
  return typeScriptSources(SOURCE_ROOT)
    .filter((sourceFile) =>
      importedBindings(sourceFile).some(
        ({ specifier }) => specifier === '@tanstack/react-query',
      ),
    )
    .filter(
      (sourceFile) =>
        !sourceFile.includes('/queries/') &&
        !sourceFile.includes('/mutations/') &&
        !TANSTACK_TECHNICAL_EXCEPTIONS.has(sourceFile),
    )
    .map(
      (sourceFile) =>
        `${relative(SOURCE_ROOT, sourceFile)} imports @tanstack/react-query`,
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

describe('product data hook ownership architecture', () => {
  it('keeps feature queries and workspace catalog keys in their owned query boundary', () => {
    expect(editorQueryOwnershipViolations()).toEqual([]);
    expect(misplacedQueryKeyFiles()).toEqual([]);
  });

  it('keeps workspace catalog TanStack access and public imports at their owned boundaries', () => {
    expect(workspaceCatalogBoundaryViolations()).toEqual([]);
  });

  it('reports both source and target for a cross-feature catalog deep import', () => {
    expect(
      workspaceCatalogDeepImportViolation(
        join(SOURCE_ROOT, 'features', 'editor', 'consumer.ts'),
        '@/features/workspace-catalog/queries/useCurrentTeam',
      ),
    ).toBe(
      'features/editor/consumer.ts imports ' +
        '@/features/workspace-catalog/queries/useCurrentTeam',
    );
  });

  it.each(['figma-import', 'web-import'])(
    'keeps %s TanStack access and external imports at its public boundary',
    (featureName) => {
      expect(featureDataBoundaryViolations(featureName)).toEqual([]);
    },
  );

  it('keeps direct TanStack imports in data-hook folders or exact technical boundaries', () => {
    expect(tanStackLocationViolations()).toEqual([]);
  });
});
