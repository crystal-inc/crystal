import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { CAPABILITIES } from '../../../src/capabilities/descriptor';
import * as figmaVocabulary from '../../../src/vocabulary/figma';
import { sourceFiles } from '../../_sourceFiles';

const CONVERTER_ROOT = fileURLToPath(new URL('../../../src/convert/figma', import.meta.url));
const ADAPTER = fileURLToPath(new URL('../../../src/backends/figma/adapter.ts', import.meta.url));

interface RefusalSite {
  readonly file: string;
  readonly line: number;
  readonly capability: string;
}

const tableCapabilityNames = (argument: ts.Expression, source: ts.SourceFile): readonly string[] => {
  if (!ts.isPropertyAccessExpression(argument) || argument.name.text !== 'capability') return [];
  let receiver: ts.Expression = argument.expression;
  while (ts.isElementAccessExpression(receiver) || ts.isPropertyAccessExpression(receiver)) receiver = receiver.expression;
  if (!ts.isIdentifier(receiver)) return [];
  const table = figmaVocabulary[receiver.text as keyof typeof figmaVocabulary];
  if (table === undefined || typeof table !== 'object' || table === null || Array.isArray(table) || table instanceof Map) {
    throw new Error(`${source.fileName}: unknown capability table ${receiver.text}`);
  }
  return Object.values(table).flatMap((row) => {
    if (typeof row !== 'object' || row === null || !('capability' in row)) return [];
    return typeof row.capability === 'string' ? [row.capability] : [];
  });
};

const capabilityNames = (argument: ts.Expression, source: ts.SourceFile, resolving = new Set<string>()): readonly string[] => {
  if (ts.isStringLiteral(argument) || ts.isNoSubstitutionTemplateLiteral(argument)) return [argument.text];
  if (argument.kind === ts.SyntaxKind.NullKeyword) return [];
  if (ts.isParenthesizedExpression(argument)) return capabilityNames(argument.expression, source, resolving);
  if (ts.isBinaryExpression(argument) && argument.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) {
    return [
      ...capabilityNames(argument.left, source, resolving),
      ...capabilityNames(argument.right, source, resolving),
    ];
  }
  if (ts.isConditionalExpression(argument)) {
    return [
      ...capabilityNames(argument.whenTrue, source, resolving),
      ...capabilityNames(argument.whenFalse, source, resolving),
    ];
  }
  if (ts.isIdentifier(argument) && !resolving.has(argument.text)) {
    let initializer: ts.Expression | undefined;
    const findDeclaration = (node: ts.Node): void => {
      if (initializer !== undefined) return;
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === argument.text) {
        initializer = node.initializer;
        return;
      }
      ts.forEachChild(node, findDeclaration);
    };
    findDeclaration(source);
    if (initializer !== undefined) {
      return capabilityNames(initializer, source, new Set([...resolving, argument.text]));
    }
  }
  return tableCapabilityNames(argument, source);
};

const refusalSites = (): readonly RefusalSite[] =>
  [...sourceFiles(CONVERTER_ROOT), ADAPTER].flatMap((path) => {
    const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true);
    const sites: RefusalSite[] = [];
    const visit = (node: ts.Node): void => {
      if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'Unavailable') {
        const capability = node.arguments?.[0];
        if (capability === undefined) throw new Error(`${path}: Unavailable has no capability argument`);

        const names = capabilityNames(capability, source);
        if (names.length === 0) {
          throw new Error(`${path}: Unavailable capability is not enumerable: ${capability.getText(source)}`);
        }
        const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
        for (const name of names) sites.push({ file: path, line, capability: name });
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    return sites;
  });

describe('every Figma converter refusal names a registry capability', () => {
  it('enumerates every Unavailable throw and rejects names descriptor.ts does not carry', () => {
    const methods = new Set(CAPABILITIES.map((row) => row.method));
    const ghosts = refusalSites()
      .filter((site) => !methods.has(site.capability))
      .map((site) => `${site.file}:${site.line} → ${site.capability}`);

    expect(ghosts).toEqual([]);
  });
});
