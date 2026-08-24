import {
  Node,
  Project,
  SyntaxKind,
  VariableDeclarationKind,
  type Identifier,
  type TypeChecker,
} from 'ts-morph';
import {
  CALL_SYNTAX_TO_METHODS,
  CONFIG_SYNTAX_TO_METHODS,
  QUALIFIED_CALL_SYNTAX_TO_METHODS,
  READ_SYNTAX_TO_METHODS,
  SELECTED_CALL_SYNTAX_TO_ROUTES,
  WRITE_SYNTAX_TO_METHODS,
} from './syntaxMap';
import { CAPABILITIES } from '../capabilities/descriptor';

/**
 * Names that look like universal API (mapped or not) so we can report unknowns.
 *
 * `Map.has` rather than the `in` operator this used to be. `in` walks the
 * prototype chain, so it answered `true` for `toString`, `constructor` and
 * `hasOwnProperty` — names no descriptor ever declared. That was unobservable
 * only because the one caller is also gated on {@link API_SHAPED_CALL}, whose
 * verb list no prototype member happens to match; widening that regex, or adding
 * a table whose keys are not verb-prefixed, would have turned a coincidence into
 * a wrong answer with nothing in between.
 */
const isApiShaped = (name: string): boolean =>
  CALL_SYNTAX_TO_METHODS.has(name) || SELECTED_CALL_SYNTAX_TO_ROUTES.has(name);

/**
 * Imperative verb prefixes that mark a call as "universal-API-shaped". A camel
 * hump after the verb (`createRectangle`, `createWeirdThing`) keeps this narrow
 * enough that built-in method calls (`Math.max`, `console.log`) never match.
 */
const API_SHAPED_CALL = /^(create|add|set|get|append|remove)[A-Z]/;

/** A `create<Kind>(config)` call — its first arg is a create-config object. */
const CREATE_CALL = /^create[A-Z]/;

/** Names the analyzer contract treats as injected plugin API/facade bindings. */
const INJECTED_API_BINDINGS = new Set(['api', 'figma', 'penpot', 'tx', 'u', 'universal']);

function unboundInjectedRootName(node: Node, checker: TypeChecker): string | undefined {
  if (Node.isIdentifier(node)) {
    if (!INJECTED_API_BINDINGS.has(node.getText())) return undefined;
    return checker.getSymbolAtLocation(node) ? undefined : node.getText();
  }
  if (Node.isPropertyAccessExpression(node)) {
    return unboundInjectedRootName(node.getExpression(), checker);
  }
  return undefined;
}

/**
 * Resolve a bare call through the declaration selected by TypeScript at that
 * exact use site. Only immutable object destructuring from a genuinely
 * injected (unbound) facade establishes API provenance; mutable bindings and
 * locally declared facade lookalikes deliberately do not.
 */
function bareApiSourceName(identifier: Identifier, checker: TypeChecker): string | undefined {
  const symbol = checker.getSymbolAtLocation(identifier);
  const declarationAtUse = symbol?.getValueDeclaration();
  if (!Node.isBindingElement(declarationAtUse)) return undefined;

  const pattern = declarationAtUse.getParentIfKind(SyntaxKind.ObjectBindingPattern);
  const declaration = pattern?.getParentIfKind(SyntaxKind.VariableDeclaration);
  const declarationList = declaration?.getParentIfKind(SyntaxKind.VariableDeclarationList);
  if (!declaration || declarationList?.getDeclarationKind() !== VariableDeclarationKind.Const) return undefined;

  const initializer = declaration.getInitializer();
  if (!initializer || !unboundInjectedRootName(initializer, checker)) return undefined;

  const local = declarationAtUse.getNameNode();
  if (!Node.isIdentifier(local)) return undefined;
  return declarationAtUse.getPropertyNameNode()?.getText() ?? local.getText();
}

/**
 * Resolve a create-config object KEY to the capability method it configures.
 *
 * Descriptor config fields/aliases and explicit `syntax.config` spellings are
 * the only inputs. Shared fields deliberately return every implicated method:
 * static analysis cannot distinguish a solid fill from a gradient fill, or one
 * effect kind from another, without evaluating runtime values.
 */
function methodsForConfigField(field: string): readonly string[] {
  const explicit = CONFIG_SYNTAX_TO_METHODS.get(field) ?? [];
  const routed = CAPABILITIES.flatMap((descriptor) => {
    if (descriptor.route !== 'operation') return [];
    if (descriptor.configField === field || descriptor.configFieldAliases?.includes(field)) return [descriptor.method];
    return [];
  });
  return [...new Set([...explicit, ...routed])];
}

function methodsForSelectedCall(name: string, call: import('ts-morph').CallExpression): readonly string[] {
  const routes = SELECTED_CALL_SYNTAX_TO_ROUTES.get(name) ?? [];
  if (routes.length === 0) return [];

  const argument = call.getArguments()[0];
  if (!argument) {
    const defaults = routes.filter((route) => route.defaultWhenArgumentMissing);
    return (defaults.length === 0 ? routes : defaults).map((route) => route.method);
  }
  if (!Node.isObjectLiteralExpression(argument)) return routes.map((route) => route.method);

  const options = new Set(routes.map((route) => route.option));
  const property = argument.getProperties().find((candidate) =>
    Node.isPropertyAssignment(candidate) && options.has(candidate.getName()),
  );
  if (!property || !Node.isPropertyAssignment(property)) return routes.map((route) => route.method);

  const initializer = property.getInitializer();
  if (!initializer || (!Node.isStringLiteral(initializer) && !Node.isNoSubstitutionTemplateLiteral(initializer))) {
    return routes.map((route) => route.method);
  }
  const literal = initializer.getLiteralText();
  const matched = routes.filter((route) => route.literals.includes(literal));
  return (matched.length === 0 ? routes : matched).map((route) => route.method);
}

const ASSIGNMENT_TOKENS = new Set([
  SyntaxKind.EqualsToken,
  SyntaxKind.PlusEqualsToken,
  SyntaxKind.MinusEqualsToken,
  SyntaxKind.AsteriskEqualsToken,
  SyntaxKind.AsteriskAsteriskEqualsToken,
  SyntaxKind.SlashEqualsToken,
  SyntaxKind.PercentEqualsToken,
  SyntaxKind.LessThanLessThanEqualsToken,
  SyntaxKind.GreaterThanGreaterThanEqualsToken,
  SyntaxKind.GreaterThanGreaterThanGreaterThanEqualsToken,
  SyntaxKind.AmpersandEqualsToken,
  SyntaxKind.BarEqualsToken,
  SyntaxKind.CaretEqualsToken,
  SyntaxKind.BarBarEqualsToken,
  SyntaxKind.AmpersandAmpersandEqualsToken,
  SyntaxKind.QuestionQuestionEqualsToken,
]);

export function analyzeSource(code: string): { methods: Set<string>; unknown: Set<string> } {
  const project = new Project({
    useInMemoryFileSystem: true,
    // Lexical symbol binding is sufficient here; loading standard library
    // declarations for every isolated source adds no provenance information.
    compilerOptions: { noLib: true },
  });
  const sf = project.createSourceFile('__plugin__.ts', code, { overwrite: true });
  const checker = project.getTypeChecker();

  const methods = new Set<string>();
  const unknown = new Set<string>();

  const addMethods = (candidates: readonly string[] | undefined): void => {
    for (const method of candidates ?? []) methods.add(method);
  };

  // Every table below is a `Map`, and there is no longer a `mapped()` helper in
  // between. The helper was correct and the reason it is gone is that a sibling
  // call site in this same file skipped it: `methodsForSelectedCall` read its
  // table directly and crashed the build on any plugin containing
  // `x.hasOwnProperty(y)`. Making the tables themselves immune leaves nothing
  // for the next call site to forget — see the note in `./syntaxMap.ts`.

  // Property writes are capability writes. Same-named reads are not silently
  // promoted to writes; explicit read syntax is handled separately below.
  for (const binary of sf.getDescendantsOfKind(SyntaxKind.BinaryExpression)) {
    if (!ASSIGNMENT_TOKENS.has(binary.getOperatorToken().getKind())) continue;
    const left = binary.getLeft();
    if (!Node.isPropertyAccessExpression(left)) continue;
    addMethods(WRITE_SYNTAX_TO_METHODS.get(left.getName()));
  }

  // Explicit read properties only: selection, characters, hierarchy, bounds, …
  for (const pa of sf.getDescendantsOfKind(SyntaxKind.PropertyAccessExpression)) {
    const parent = pa.getParent();
    if (Node.isCallExpression(parent) && parent.getExpression() === pa) continue;
    if (Node.isBinaryExpression(parent) && parent.getLeft() === pa && ASSIGNMENT_TOKENS.has(parent.getOperatorToken().getKind())) continue;
    addMethods(READ_SYNTAX_TO_METHODS.get(pa.getName()));
  }

  for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const expr = call.getExpression();
    if (Node.isPropertyAccessExpression(expr)) {
      addMethods(QUALIFIED_CALL_SYNTAX_TO_METHODS.get(expr.getText()));
    }
    const name = Node.isPropertyAccessExpression(expr)
      ? expr.getName()
      : Node.isIdentifier(expr)
        ? bareApiSourceName(expr, checker)
        : undefined;
    if (!name) continue;

    addMethods(CALL_SYNTAX_TO_METHODS.get(name));
    addMethods(methodsForSelectedCall(name, call));

    // Receiver and destructured bare calls share the same diagnostics contract.
    if (!isApiShaped(name) && API_SHAPED_CALL.test(name)) {
      unknown.add(name);
    }

    // Create-config object literal: `tx.createRectangle({ fills, cornerRadius, … })`.
    // Each config KEY implies the capability it configures.
    if (!CREATE_CALL.test(name)) continue;
    const firstArg = call.getArguments()[0];
    if (!firstArg || firstArg.getKind() !== SyntaxKind.ObjectLiteralExpression) continue;
    for (const prop of firstArg.asKindOrThrow(SyntaxKind.ObjectLiteralExpression).getProperties()) {
      if (!Node.isPropertyAssignment(prop) && !Node.isShorthandPropertyAssignment(prop)) continue;
      addMethods(methodsForConfigField(prop.getName()));
      // An unknown config key (typo, host-specific field with no descriptor row)
      // is silently ignored — the same convention as an unmapped property access.
    }
  }

  return { methods, unknown };
}
