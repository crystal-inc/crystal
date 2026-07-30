import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const PRODUCT_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const SOURCE_ROOT = join(PRODUCT_ROOT, 'src');
const TEST_ROOT = join(PRODUCT_ROOT, '__tests__');
const CURRENT_TEST_SOURCE = fileURLToPath(import.meta.url);
const PRODUCT_STYLES_SOURCE = join(SOURCE_ROOT, 'styles/index.css');
const EDITOR_NAMESPACE_SOURCE = join(
  SOURCE_ROOT,
  'features/editor/ui/editor/index.ts',
);
const BAR_HEIGHT_SYMBOL = 'APP_SHELL_BAR_HEIGHT';
type BarHeightProperty =
  | 'height'
  | 'gridTemplateRows'
  | '--app-shell-bar-height';
interface BarHeightConsumer {
  readonly name: string;
  readonly sourcePath: string;
  readonly moduleSpecifier: string;
  readonly properties: readonly BarHeightProperty[];
}
const BAR_HEIGHT_CONSUMERS = [
  {
    name: 'shared AppShell top bar',
    sourcePath: join(
      SOURCE_ROOT,
      'shared/app-shell/components/TopBar.tsx',
    ),
    moduleSpecifier: '../metrics',
    properties: ['height'],
  },
  {
    name: 'shared titlebar controls',
    sourcePath: join(
      SOURCE_ROOT,
      'shared/app-shell/controls/TitlebarControls.tsx',
    ),
    moduleSpecifier: '../metrics',
    properties: ['height'],
  },
  {
    name: 'shared AppShell frame',
    sourcePath: join(SOURCE_ROOT, 'shared/app-shell/components/Frame.tsx'),
    moduleSpecifier: '../metrics',
    properties: ['--app-shell-bar-height', 'gridTemplateRows'],
  },
] as const satisfies readonly BarHeightConsumer[];
const RETIRED_FILES = [
  'src/features/editor/templates/primary/EditorPanelProvider.tsx',
  '__tests__/editor/templates/primary/EditorPanelProvider.dom.test.tsx',
  'src/features/editor/ui/editor/components/Shell.tsx',
  'src/features/editor/ui/editor/components/TopBar.tsx',
  '__tests__/editor/ui/editor/TopBar.dom.test.tsx',
  'src/features/editor/ui/editor/context/EditorContext.ts',
] as const;

function typeScriptFilesUnder(directory: string): readonly string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return typeScriptFilesUnder(path);
    return entry.isFile() && /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

function joined(...parts: readonly string[]): string {
  return parts.join('');
}

function parseTypeScript(sourceFile: string): ts.SourceFile {
  return ts.createSourceFile(
    sourceFile,
    readFileSync(sourceFile, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
}

function importsNamedSymbol(
  sourceFile: ts.SourceFile,
  moduleSpecifier: string,
  symbol: string,
): boolean {
  return sourceFile.statements.some(
    (statement) =>
      ts.isImportDeclaration(statement) &&
      ts.isStringLiteral(statement.moduleSpecifier) &&
      statement.moduleSpecifier.text === moduleSpecifier &&
      statement.importClause?.namedBindings !== undefined &&
      ts.isNamedImports(statement.importClause.namedBindings) &&
      statement.importClause.namedBindings.elements.some(
        (element) => (element.propertyName ?? element.name).text === symbol,
      ),
  );
}

function propertyName(node: ts.PropertyName): string | undefined {
  if (
    ts.isIdentifier(node) ||
    ts.isStringLiteral(node) ||
    ts.isNumericLiteral(node)
  ) {
    return node.text;
  }
  return undefined;
}

function containsIdentifier(node: ts.Node, identifier: string): boolean {
  if (ts.isIdentifier(node) && node.text === identifier) return true;
  let found = false;
  ts.forEachChild(node, (child) => {
    if (!found && containsIdentifier(child, identifier)) found = true;
  });
  return found;
}

function propertyUsesSymbol(
  sourceFile: ts.SourceFile,
  property: string,
  symbol: string,
): boolean {
  let found = false;
  function visit(node: ts.Node): void {
    if (
      ts.isPropertyAssignment(node) &&
      propertyName(node.name) === property &&
      containsIdentifier(node.initializer, symbol)
    ) {
      found = true;
      return;
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
  return found;
}

function exportedObjectKeys(
  sourceFile: ts.SourceFile,
  exportName: string,
): readonly string[] {
  const statement = sourceFile.statements.find(
    (candidate): candidate is ts.VariableStatement =>
      ts.isVariableStatement(candidate) &&
      candidate.modifiers?.some(
        (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword,
      ) === true &&
      candidate.declarationList.declarations.some(
        (declaration) =>
          ts.isIdentifier(declaration.name) &&
          declaration.name.text === exportName,
      ),
  );
  const declaration = statement?.declarationList.declarations.find(
    (candidate) =>
      ts.isIdentifier(candidate.name) && candidate.name.text === exportName,
  );
  if (!declaration?.initializer) {
    throw new Error(`Expected exported ${exportName} object`);
  }

  let expression: ts.Expression = declaration.initializer;
  while (
    ts.isAsExpression(expression) ||
    ts.isTypeAssertionExpression(expression) ||
    ts.isParenthesizedExpression(expression) ||
    ts.isSatisfiesExpression(expression)
  ) {
    expression = expression.expression;
  }
  if (!ts.isObjectLiteralExpression(expression)) {
    throw new Error(`Expected exported ${exportName} to be an object literal`);
  }

  return expression.properties.map((member) => {
    if (ts.isShorthandPropertyAssignment(member)) return member.name.text;
    if (
      ts.isPropertyAssignment(member) ||
      ts.isMethodDeclaration(member) ||
      ts.isGetAccessorDeclaration(member) ||
      ts.isSetAccessorDeclaration(member)
    ) {
      return propertyName(member.name) ?? '<computed>';
    }
    return `<${ts.SyntaxKind[member.kind]}>`;
  });
}

function expectBarHeightConsumer(
  consumer: BarHeightConsumer,
): void {
  const sourceFile = parseTypeScript(consumer.sourcePath);
  expect(
    importsNamedSymbol(
      sourceFile,
      consumer.moduleSpecifier,
      BAR_HEIGHT_SYMBOL,
    ),
    `${consumer.name} must import ${BAR_HEIGHT_SYMBOL}`,
  ).toBe(true);
  for (const property of consumer.properties) {
    expect(
      propertyUsesSymbol(sourceFile, property, BAR_HEIGHT_SYMBOL),
      `${consumer.name} must derive ${property} from ${BAR_HEIGHT_SYMBOL}`,
    ).toBe(true);
  }
}

describe('product-global AppShell vocabulary', () => {
  it('contains no retired chrome or metric vocabulary', () => {
    const retiredTerms = [
      joined('editor', '-shell'),
      joined('editor', '-surface'),
      joined('editor', '-control'),
      joined('editor', '-control-hover'),
      joined('editor', '-row-hover'),
      joined('editor', '-inverted'),
      joined('editor', '-inverted-foreground'),
      joined('editor', '-ink'),
      joined('editor', '-label-muted'),
      joined('editor', '-surface-shadow'),
      joined('editor', '-toolbar-active'),
      joined('TITLE', 'BAR_HEIGHT'),
      joined('CANVAS', '_GUTTER'),
      joined('CANVAS', '_CORNER_RADIUS'),
      joined('INSPECTOR', '_WIDTH'),
      joined('INSPECTOR', '_OFFSET'),
      joined('INSPECTOR', '_MODULE_RADIUS'),
      joined('INSPECTOR', '_CONTROLS_TOP'),
      joined('INSPECTOR', '_TOP_OFFSET'),
      joined('macos-titlebar', '-panel-inset'),
      joined('Canvas', 'Shell', 'Frame'),
      joined('Editor', 'PanelProvider'),
      joined('Editor', 'Shell'),
      joined('Editor', 'TopBar'),
      joined('Editor', '.Shell'),
      joined('Editor', '.TopBar'),
      joined('Editor', 'Context'),
      joined('useEditor', 'Context'),
      joined('leftPanel', 'Visible'),
      joined('rightPanel', 'Visible'),
      joined('toggleLeft', 'Panel'),
      joined('toggleRight', 'Panel'),
      joined('app-shell', '-menu-item'),
      joined('app-shell', '-titlebar-inset'),
    ];
    const scannedFiles = [
      ...typeScriptFilesUnder(SOURCE_ROOT),
      ...typeScriptFilesUnder(TEST_ROOT).filter(
        (file) => file !== CURRENT_TEST_SOURCE,
      ),
      PRODUCT_STYLES_SOURCE,
    ];
    const violations = scannedFiles.flatMap((file) => {
      const source = readFileSync(file, 'utf8');
      return retiredTerms
        .filter((term) => source.includes(term))
        .map((term) => `${relative(PRODUCT_ROOT, file)}: ${term}`);
    });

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

  it('removes the editor-owned work surface frame', () => {
    const retiredModule = join(
      SOURCE_ROOT,
      'features',
      'editor',
      'templates',
      'primary',
      'shell',
      joined('Canvas', 'Shell', 'Frame.tsx'),
    );

    expect(existsSync(retiredModule)).toBe(false);
  });

  it('removes retired editor shell boundaries and compatibility tests', () => {
    expect(
      RETIRED_FILES.filter((path) => existsSync(join(PRODUCT_ROOT, path))),
    ).toEqual([]);
  });

  it('exports only the current Editor compound members', () => {
    const sourceFile = parseTypeScript(EDITOR_NAMESPACE_SOURCE);

    expect(exportedObjectKeys(sourceFile, 'Editor')).toEqual([
      'Provider',
      'Content',
      'Canvas',
    ]);
  });

  it('owns exactly one production Toaster at the product root', () => {
    const importers: string[] = [];
    const owners: string[] = [];

    for (const file of typeScriptFilesUnder(SOURCE_ROOT)) {
      const sourceFile = parseTypeScript(file);
      const toasterImport = sourceFile.statements.find(
        (statement) =>
          ts.isImportDeclaration(statement) &&
          ts.isStringLiteral(statement.moduleSpecifier) &&
          statement.moduleSpecifier.text ===
            '@repo/ui-kit/feedback/Toaster',
      );
      if (!toasterImport || !ts.isImportDeclaration(toasterImport)) continue;

      importers.push(relative(PRODUCT_ROOT, file));
      const localNames =
        toasterImport.importClause?.namedBindings &&
        ts.isNamedImports(toasterImport.importClause.namedBindings)
          ? toasterImport.importClause.namedBindings.elements
              .filter(
                (element) =>
                  (element.propertyName ?? element.name).text === 'Toaster',
              )
              .map((element) => element.name.text)
          : [];

      let renderCount = 0;
      function visit(node: ts.Node): void {
        if (
          (ts.isJsxSelfClosingElement(node) ||
            ts.isJsxOpeningElement(node)) &&
          ts.isIdentifier(node.tagName) &&
          localNames.includes(node.tagName.text)
        ) {
          renderCount += 1;
        }
        ts.forEachChild(node, visit);
      }
      visit(sourceFile);

      owners.push(
        ...Array.from(
          { length: renderCount },
          () => relative(PRODUCT_ROOT, file),
        ),
      );
    }

    expect(importers).toEqual(['src/ProductApp.tsx']);
    expect(owners).toEqual(['src/ProductApp.tsx']);
  });

  it('derives every bar-height consumer from the shared metric', () => {
    for (const consumer of BAR_HEIGHT_CONSUMERS) {
      expectBarHeightConsumer(consumer);
    }
  });
});
