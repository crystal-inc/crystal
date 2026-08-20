import {
  CAPABILITIES,
  type AnalyzerCallSelector,
  type AnalyzerSyntax,
} from '../capabilities/descriptor';

type SyntaxChannel = Exclude<keyof AnalyzerSyntax, 'callSelectors'>;

export interface SelectedCallRoute extends AnalyzerCallSelector {
  method: string;
}

/**
 * Every index here is a `Map`, and that is a correctness requirement rather than
 * a preference.
 *
 * The analyzer looks these up by a name taken from the ANALYSED PLUGIN's own
 * source — `expr.getName()` on any property access. A plugin containing
 * `x.hasOwnProperty(y)`, `x.constructor(y)` or `x.toString()` is perfectly
 * ordinary, and against a plain object those names resolve to members of
 * `Object.prototype` instead of to `undefined`. Every guard the analyzer wrote
 * is a falsy check (`?? []`, `!name`), and a `Function` is truthy, so the guard
 * passed and a function was handed on to `.map`, `.length` or `for…of` — which
 * crashed `buildUniversalPlugin` on a plugin whose author has no way to know
 * why. A `Map` has no inherited members to find, so the name is simply absent.
 *
 * Building them by `set` rather than by `index[spelling] ??= []` matters for the
 * same reason at the other end: a descriptor spelling of `toString` would have
 * made `??=` see the inherited function, skip the assignment, and then call
 * `.includes` on it.
 */
function buildSyntaxIndex(channel: SyntaxChannel): ReadonlyMap<string, readonly string[]> {
  const index = new Map<string, string[]>();
  for (const descriptor of CAPABILITIES) {
    for (const spelling of descriptor.syntax?.[channel] ?? []) {
      let methods = index.get(spelling);
      if (methods === undefined) {
        methods = [];
        index.set(spelling, methods);
      }
      if (!methods.includes(descriptor.method)) methods.push(descriptor.method);
    }
  }
  return index;
}

/** Analyzer indexes derived from descriptor syntax: no parallel capability allowlist. */
export const CALL_SYNTAX_TO_METHODS = buildSyntaxIndex('calls');
export const QUALIFIED_CALL_SYNTAX_TO_METHODS = buildSyntaxIndex('qualifiedCalls');
export const WRITE_SYNTAX_TO_METHODS = buildSyntaxIndex('writes');
export const READ_SYNTAX_TO_METHODS = buildSyntaxIndex('reads');
export const CONFIG_SYNTAX_TO_METHODS = buildSyntaxIndex('config');

function buildSelectedCallIndex(): ReadonlyMap<string, readonly SelectedCallRoute[]> {
  const index = new Map<string, SelectedCallRoute[]>();
  for (const descriptor of CAPABILITIES) {
    for (const selector of descriptor.syntax?.callSelectors ?? []) {
      let routes = index.get(selector.call);
      if (routes === undefined) {
        routes = [];
        index.set(selector.call, routes);
      }
      routes.push({ ...selector, method: descriptor.method });
    }
  }
  return index;
}

export const SELECTED_CALL_SYNTAX_TO_ROUTES = buildSelectedCallIndex();

/**
 * Backwards-compatible one-method view used only by the small SSOT assertion.
 * The analyzer consumes the plural indexes above so conservative aliases such as
 * `effects` and `setProperties` can report every implicated capability.
 */
export const SYNTAX_TO_METHOD: ReadonlyMap<string, string> = new Map(
  [
    CALL_SYNTAX_TO_METHODS,
    QUALIFIED_CALL_SYNTAX_TO_METHODS,
    WRITE_SYNTAX_TO_METHODS,
    READ_SYNTAX_TO_METHODS,
    CONFIG_SYNTAX_TO_METHODS,
    new Map(
      [...SELECTED_CALL_SYNTAX_TO_ROUTES].map(([name, routes]) => [name, routes.map((route) => route.method)]),
    ),
  ].flatMap((index) => [...index].map(([name, methods]) => [name, methods[0]!] as const)),
);
