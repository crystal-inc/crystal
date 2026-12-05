import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const PRODUCT_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const SOURCE_ROOT = join(PRODUCT_ROOT, 'src');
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
    sourcePath: join(SOURCE_ROOT, 'shared/app-shell/components/TopBar.tsx'),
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

function typeScriptFilesUnder(directory: string): readonly string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return typeScriptFilesUnder(path);
    return entry.isFile() && /\.tsx?$/.test(entry.name) ? [path] : [];
  });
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
    if (found) return;
    if (
      ts.isPropertyAssignment(node) &&
      propertyName(node.name) === property &&
      containsIdentifier(node.initializer, symbol)
    ) {
      found = true;
      return;
    }
    // A configurable bar forwards its defaulted height parameter into style.
    // Follow that binding instead of requiring the constant at the JSX site.
    if (ts.isShorthandPropertyAssignment(node) && node.name.text === property) {
      let owner: ts.Node | undefined = node.parent;
      while (owner && !ts.isFunctionDeclaration(owner)) owner = owner.parent;
      if (owner && ts.isFunctionDeclaration(owner)) {
        found = owner.parameters.some(
          (parameter) =>
            ts.isObjectBindingPattern(parameter.name) &&
            parameter.name.elements.some(
              (binding) =>
                ts.isIdentifier(binding.name) &&
                binding.name.text === property &&
                binding.initializer !== undefined &&
                containsIdentifier(binding.initializer, symbol),
            ),
        );
        if (found) return;
      }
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

function expectBarHeightConsumer(consumer: BarHeightConsumer): void {
  const sourceFile = parseTypeScript(consumer.sourcePath);
  expect(
    importsNamedSymbol(sourceFile, consumer.moduleSpecifier, BAR_HEIGHT_SYMBOL),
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
  it('exports only the current Editor compound members', () => {
    const sourceFile = parseTypeScript(EDITOR_NAMESPACE_SOURCE);

    expect(exportedObjectKeys(sourceFile, 'Editor')).toEqual([
      'Provider',
      'Content',
      'Canvas',
    ]);
  });

  function toasterUsage() {
    const importers = {
      Toaster: [] as string[],
      CanvasToaster: [] as string[],
    };
    const owners = { Toaster: [] as string[], CanvasToaster: [] as string[] };

    for (const file of [
      ...typeScriptFilesUnder(SOURCE_ROOT),
      join(PRODUCT_ROOT, '../../../apps/native/src/main.tsx'),
      join(PRODUCT_ROOT, '../../../apps/web/src/main.tsx'),
    ]) {
      const sourceFile = parseTypeScript(file);
      const toasterImports = sourceFile.statements.filter(
        (statement): statement is ts.ImportDeclaration =>
          ts.isImportDeclaration(statement) &&
          ts.isStringLiteral(statement.moduleSpecifier) &&
          statement.moduleSpecifier.text === '@repo/ui-kit/feedback/Toaster',
      );
      if (toasterImports.length === 0) continue;

      for (const symbol of ['Toaster', 'CanvasToaster'] as const) {
        // A named binding says which export a file takes; a namespace or
        // default binding does not, so it counts as taking every export.
        const localNames: string[] = [];
        const namespaceNames: string[] = [];
        let takesEveryExport = false;
        for (const declaration of toasterImports) {
          const clause = declaration.importClause;
          if (!clause) continue;
          if (clause.name) takesEveryExport = true;
          const bindings = clause.namedBindings;
          if (bindings && ts.isNamespaceImport(bindings)) {
            takesEveryExport = true;
            namespaceNames.push(bindings.name.text);
          } else if (bindings) {
            for (const element of bindings.elements) {
              if ((element.propertyName ?? element.name).text === symbol) {
                localNames.push(element.name.text);
              }
            }
          }
        }
        if (localNames.length === 0 && !takesEveryExport) continue;
        importers[symbol].push(relative(PRODUCT_ROOT, file));

        let renderCount = 0;
        function visit(node: ts.Node): void {
          if (
            (ts.isJsxSelfClosingElement(node) ||
              ts.isJsxOpeningElement(node)) &&
            ((ts.isIdentifier(node.tagName) &&
              localNames.includes(node.tagName.text)) ||
              (ts.isPropertyAccessExpression(node.tagName) &&
                ts.isIdentifier(node.tagName.expression) &&
                namespaceNames.includes(node.tagName.expression.text) &&
                node.tagName.name.text === symbol))
          ) {
            renderCount += 1;
          }
          ts.forEachChild(node, visit);
        }
        visit(sourceFile);

        owners[symbol].push(
          ...Array.from({ length: renderCount }, () =>
            relative(PRODUCT_ROOT, file),
          ),
        );
      }
    }

    return { importers, owners };
  }

  it('keeps app toasts at the host and canvas toasts in the main canvas pane', () => {
    const { importers, owners } = toasterUsage();
    const hosts = [
      '../../../apps/native/src/main.tsx',
      '../../../apps/web/src/main.tsx',
    ];
    expect(importers.Toaster).toEqual(hosts);
    expect(owners.Toaster).toEqual(hosts);

    const canvasPane = [
      'src/features/editor/ui/editor/components/EditorCanvases.tsx',
    ];
    expect(importers.CanvasToaster).toEqual(canvasPane);
    expect(owners.CanvasToaster).toEqual(canvasPane);
  });

  it('derives every bar-height consumer from the shared metric', () => {
    for (const consumer of BAR_HEIGHT_CONSUMERS) {
      expectBarHeightConsumer(consumer);
    }
  });
});
