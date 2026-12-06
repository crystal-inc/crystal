import { readFileSync, readdirSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const PRODUCT_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SOURCE_ROOT = join(PRODUCT_ROOT, 'src');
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
  join(SOURCE_ROOT, 'shared', 'api', 'invalidateQueries.ts'),
  join(SOURCE_ROOT, 'shared', 'api', 'queryClient.ts'),
]);
const BACKGROUND_TASK_REGISTRY = join(
  SOURCE_ROOT,
  'shared',
  'background',
  'backgroundTaskRegistry.ts',
);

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

interface ProductSource {
  readonly path: string;
  readonly specifiers: readonly string[];
  readonly bindings: readonly ImportedBinding[];
}

function moduleSpecifiers(ast: ts.SourceFile): readonly string[] {
  const specifiers: string[] = [];

  function visit(node: ts.Node): void {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteralLike(node.moduleSpecifier)
    ) {
      specifiers.push(node.moduleSpecifier.text);
      return;
    }
    if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference) &&
      node.moduleReference.expression &&
      ts.isStringLiteralLike(node.moduleReference.expression)
    ) {
      specifiers.push(node.moduleReference.expression.text);
      return;
    }
    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword
    ) {
      const [argument] = node.arguments;
      if (argument && ts.isStringLiteralLike(argument)) {
        specifiers.push(argument.text);
      }
      return;
    }
    ts.forEachChild(node, visit);
  }

  visit(ast);
  return specifiers;
}

function importedBindings(ast: ts.SourceFile): readonly ImportedBinding[] {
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

function readProductSources(): readonly ProductSource[] {
  return typeScriptSources(SOURCE_ROOT).map((path) => {
    const ast = ts.createSourceFile(
      path,
      readFileSync(path, 'utf8'),
      ts.ScriptTarget.Latest,
    );
    return {
      path,
      specifiers: moduleSpecifiers(ast),
      bindings: importedBindings(ast),
    };
  });
}

function editorQueryOwnershipViolations(
  sources: readonly ProductSource[],
): readonly string[] {
  return sources.flatMap(({ path: sourceFile, bindings }) => {
    const fromSourceRoot = relative(SOURCE_ROOT, sourceFile);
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

function misplacedQueryKeyFiles(
  sources: readonly ProductSource[],
): readonly string[] {
  const featurePrefix = join(SOURCE_ROOT, 'features') + sep;
  return sources
    .map(({ path }) => path)
    .filter((sourceFile) => sourceFile.startsWith(featurePrefix))
    .filter((sourceFile) => basename(sourceFile) === 'queryKeys.ts')
    .filter((sourceFile) => basename(dirname(sourceFile)) !== 'queries')
    .map((sourceFile) => relative(SOURCE_ROOT, sourceFile));
}

function isInside(directory: string, sourceFile: string): boolean {
  return sourceFile === directory || sourceFile.startsWith(directory + '/');
}

function resolveModuleTarget(
  sourceFile: string,
  specifier: string,
): string | null {
  if (specifier.startsWith('@/')) {
    return resolve(SOURCE_ROOT, specifier.slice(2));
  }
  if (specifier.startsWith('.')) {
    return resolve(dirname(sourceFile), specifier);
  }
  return null;
}

function workspaceCatalogDeepImportViolation(
  sourceFile: string,
  specifier: string,
): string | null {
  const target = resolveModuleTarget(sourceFile, specifier);
  if (
    isInside(WORKSPACE_CATALOG_ROOT, sourceFile) ||
    target === null ||
    target === WORKSPACE_CATALOG_ROOT ||
    !isInside(WORKSPACE_CATALOG_ROOT, target)
  ) {
    return null;
  }
  return `${relative(SOURCE_ROOT, sourceFile)} imports ${specifier}`;
}

function workspaceCatalogBoundaryViolations(
  sources: readonly ProductSource[],
): readonly string[] {
  const violations = sources.flatMap(({ path: sourceFile, specifiers }) => {
    const fromSourceRoot = relative(SOURCE_ROOT, sourceFile);
    const sourceViolations: string[] = [];
    const ownsTanStack =
      isInside(join(WORKSPACE_CATALOG_ROOT, 'queries'), sourceFile) ||
      isInside(join(WORKSPACE_CATALOG_ROOT, 'mutations'), sourceFile);

    if (
      isInside(WORKSPACE_CATALOG_ROOT, sourceFile) &&
      specifiers.includes('@tanstack/react-query') &&
      !ownsTanStack
    ) {
      sourceViolations.push(`${fromSourceRoot} imports @tanstack/react-query`);
    }

    for (const specifier of specifiers) {
      const violation = workspaceCatalogDeepImportViolation(
        sourceFile,
        specifier,
      );
      if (violation) sourceViolations.push(violation);
    }

    return sourceViolations;
  });

  return violations.sort();
}

function featureDataBoundaryViolations(
  sources: readonly ProductSource[],
  featureName: string,
): readonly string[] {
  const featureRoot = join(SOURCE_ROOT, 'features', featureName);

  return sources
    .flatMap(({ path: sourceFile, specifiers }) => {
      const fromSourceRoot = relative(SOURCE_ROOT, sourceFile);
      const violations: string[] = [];

      if (
        isInside(featureRoot, sourceFile) &&
        specifiers.includes('@tanstack/react-query') &&
        !isInside(join(featureRoot, 'mutations'), sourceFile) &&
        !isInside(join(featureRoot, 'queries'), sourceFile)
      ) {
        violations.push(`${fromSourceRoot} imports @tanstack/react-query`);
      }

      if (!isInside(featureRoot, sourceFile)) {
        for (const specifier of specifiers) {
          const target = resolveModuleTarget(sourceFile, specifier);
          // The worker's task registry may not load a feature root (it
          // carries UI), so it lists a feature's background task directly.
          const isBackgroundTask =
            sourceFile === BACKGROUND_TASK_REGISTRY &&
            target !== null &&
            isInside(join(featureRoot, 'background'), target);
          if (
            target !== null &&
            target !== featureRoot &&
            isInside(featureRoot, target) &&
            !isBackgroundTask
          ) {
            violations.push(`${fromSourceRoot} imports ${specifier}`);
          }
        }
      }

      return violations;
    })
    .sort();
}

function tanStackLocationViolations(
  sources: readonly ProductSource[],
): readonly string[] {
  return sources
    .filter(({ specifiers }) => specifiers.includes('@tanstack/react-query'))
    .map(({ path }) => path)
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

function sceneRootPresenceStoreBoundaryViolations(
  sources: readonly ProductSource[],
): readonly string[] {
  return sources
    .filter(({ bindings }) =>
      bindings.some(
        ({ imported, specifier }) =>
          imported === 'useSceneHasRootNodes' &&
          specifier === '@/features/editor/core/stores/scene',
      ),
    )
    .map(
      ({ path: sourceFile }) =>
        `${relative(SOURCE_ROOT, sourceFile)} imports useSceneHasRootNodes from the scene store`,
    )
    .sort();
}

describe('product test ownership architecture', () => {
  it('keeps all product tests out of the production source tree', () => {
    expect(relativeViolations()).toEqual([]);
  });

  it('collects DOM tests only from the root test tree', () => {
    const config = readFileSync(VITEST_CONFIG, 'utf8');

    // The rule is WHERE they come from, not which extensions the glob spells:
    // `.tsx` for component tests and `.ts` for one that needs browser globals
    // without rendering. Both must be rooted in the test tree.
    expect(config).toContain("include: ['__tests__/**/*.dom.test.{ts,tsx}']");
    expect(config).not.toMatch(/'src\/\*\*\/\*\.dom\.test/);
  });
});

describe('product data hook ownership architecture', () => {
  it('checks data boundaries against the same production import graph', () => {
    const sources = readProductSources();
    expect
      .soft(
        sceneRootPresenceStoreBoundaryViolations(sources),
        'Root-layer subscriptions',
      )
      .toEqual([]);
    expect
      .soft(
        editorQueryOwnershipViolations(sources),
        'Feature queries and workspace catalog keys',
      )
      .toEqual([]);
    expect
      .soft(misplacedQueryKeyFiles(sources), 'Query key file placement')
      .toEqual([]);
    expect
      .soft(
        workspaceCatalogBoundaryViolations(sources),
        'Workspace catalog imports and TanStack access',
      )
      .toEqual([]);

    for (const feature of ['figma-import', 'web-import']) {
      expect
        .soft(
          featureDataBoundaryViolations(sources, feature),
          `${feature} imports and TanStack access`,
        )
        .toEqual([]);
    }
    expect
      .soft(
        tanStackLocationViolations(sources),
        'TanStack imports outside approved boundaries',
      )
      .toEqual([]);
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

    expect(
      workspaceCatalogDeepImportViolation(
        join(SOURCE_ROOT, 'features', 'editor', 'consumer.ts'),
        '../workspace-catalog/queries/useCurrentTeam',
      ),
    ).toBe(
      'features/editor/consumer.ts imports ' +
        '../workspace-catalog/queries/useCurrentTeam',
    );
  });

  it('recognizes imports, re-exports, side effects, and dynamic imports', () => {
    expect(
      moduleSpecifiers(
        ts.createSourceFile(
          'architecture-fixture.ts',
          `
        import value from '@/features/workspace-catalog/queries/value';
        import '@/features/workspace-catalog/queries/side-effect';
        export { other } from '@/features/workspace-catalog/queries/other';
        export * from '@/features/workspace-catalog/queries/all';
        const typed = <string>value;
        import legacy = require('@/features/workspace-catalog/queries/legacy');
        void import('@/features/workspace-catalog/queries/lazy');
      `,
          ts.ScriptTarget.Latest,
        ),
      ),
    ).toEqual([
      '@/features/workspace-catalog/queries/value',
      '@/features/workspace-catalog/queries/side-effect',
      '@/features/workspace-catalog/queries/other',
      '@/features/workspace-catalog/queries/all',
      '@/features/workspace-catalog/queries/legacy',
      '@/features/workspace-catalog/queries/lazy',
    ]);
  });
});
