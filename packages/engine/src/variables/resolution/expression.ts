import { Parser } from 'expr-eval';
import { REFERENCE_RE } from '../source/refPatterns';

/**
 * Whitelisted math functions. Any un-whitelisted function call
 * (e.g. `sqrt(4)`) returns undefined from evaluateExpression.
 * Matches the surface described in the Variables spec §3.
 */
const WHITELIST = new Set<string>([
  'roundTo',
  'round',
  'floor',
  'ceil',
  'abs',
  'min',
  'max',
  'pow',
  'clamped',
  'lerp',
  'norm',
]);

/** TS-custom functions not built into expr-eval. */
const CUSTOM_FNS: Record<string, (...args: number[]) => number> = {
  roundTo: (x, n = 0) => {
    const f = Math.pow(10, n);
    return Math.round(x * f) / f;
  },
  clamped: (x, min, max) => Math.min(Math.max(x, min), max),
  lerp: (t, start, end) => start + (end - start) * t,
  norm: (x, start, end) => (x - start) / (end - start),
};

/**
 * Built-in expr-eval functions (on `parser.functions`) that are NOT in the
 * whitelist and must be removed so they fail as "unknown function".
 */
const DISALLOWED_BUILTINS = [
  'random',
  'fac',
  'hypot',
  'pyt',
  'atan2',
  'if',
  'gamma',
  'map',
  'fold',
  'filter',
  'indexOf',
  'join',
];

const parser = new Parser({
  operators: {
    // Arithmetic — allowed
    add: true,
    subtract: true,
    multiply: true,
    divide: true,
    remainder: true,
    power: true,
    // Whitelisted unary math helpers
    round: true,
    floor: true,
    ceil: true,
    abs: true,
    min: true,
    max: true,
    // Disallowed trig / log / misc — turned off so `sqrt(4)` etc. parse
    // to undefined instead of evaluating silently.
    sin: false,
    cos: false,
    tan: false,
    asin: false,
    acos: false,
    atan: false,
    sinh: false,
    cosh: false,
    tanh: false,
    asinh: false,
    acosh: false,
    atanh: false,
    sqrt: false,
    log: false,
    ln: false,
    lg: false,
    log10: false,
    trunc: false,
    exp: false,
    length: false,
    random: false,
    cbrt: false,
    expm1: false,
    log1p: false,
    sign: false,
    log2: false,
    factorial: false,
    // Non-arithmetic categories — turned off.
    comparison: false,
    logical: false,
    conditional: false,
    concatenate: false,
    in: false,
    assignment: false,
    fndef: false,
  },
});

// Register custom functions on the parser instance.
for (const [name, fn] of Object.entries(CUSTOM_FNS)) {
  (parser.functions as Record<string, unknown>)[name] = fn;
}

// Strip any built-in functions we don't want exposed.
for (const name of DISALLOWED_BUILTINS) {
  delete (parser.functions as Record<string, unknown>)[name];
}

/**
 * Normalise references into the `{path}` form that expr-eval understands.
 * `$path` occurrences become `{path}`; `{path}` occurrences pass through.
 */
function normaliseReferences(expr: string): string {
  return expr.replace(REFERENCE_RE, (raw, bracedPath, dollarPath) => {
    if (bracedPath !== undefined) return raw;
    return `{${dollarPath}}`;
  });
}

/**
 * Evaluate a math expression with variable references.
 *
 * - References: `{dot.path}` or `$dot.path` — resolved via `resolve` callback.
 * - Returns undefined on: empty input, syntax error, unresolved reference,
 *   unknown function (not in whitelist), division by zero, non-finite result.
 */
export function evaluateExpression(
  expr: string,
  resolve: (path: string) => number | undefined,
): number | undefined {
  const trimmed = expr.trim();
  if (trimmed.length === 0) return undefined;

  const normalised = normaliseReferences(trimmed);

  // Substitute {path} references with unique placeholders that expr-eval
  // will treat as variable names. Track placeholder→value in a map.
  const variables: Record<string, number> = {};
  let placeholderIdx = 0;
  const placeholderByPath = new Map<string, string>();
  const UNRESOLVED = '__UNRESOLVED_REF__';

  let unresolved = false;
  const substituted = normalised.replace(/\{([^}]+)\}/g, (_, path: string) => {
    const trimmedPath = path.trim();
    let placeholder = placeholderByPath.get(trimmedPath);
    if (!placeholder) {
      placeholder = `__ref_${placeholderIdx++}`;
      placeholderByPath.set(trimmedPath, placeholder);
    }
    const value = resolve(trimmedPath);
    if (value === undefined) {
      unresolved = true;
      return UNRESOLVED;
    }
    variables[placeholder] = value;
    return placeholder;
  });

  if (unresolved) return undefined;

  try {
    const parsed = parser.parse(substituted);

    // Reject any identifier that isn't a whitelisted function or a
    // reference placeholder. Disallowed built-in unary ops like `sqrt`
    // are turned off in the Parser config, so they appear here as
    // unresolved symbols rather than being silently evaluated.
    const placeholders = new Set(placeholderByPath.values());
    for (const sym of parsed.symbols()) {
      if (placeholders.has(sym)) continue;
      if (!WHITELIST.has(sym)) return undefined;
    }

    const result = parsed.evaluate(variables) as unknown;
    if (typeof result !== 'number' || !Number.isFinite(result)) return undefined;
    return result;
  } catch {
    return undefined;
  }
}
