/**
 * Single, hardened `expr-eval` parser shared by every variable-expression
 * evaluator in the engine (the legacy `resolution/expression.ts` path AND the
 * source-AST `evalSource.ts` path).
 *
 * Hardening removes any function the variables spec doesn't allow — `sqrt`,
 * `random`, `if`, trigonometry, etc. — so a token like `"sqrt(16) + {a}"`
 * fails as "unknown function" instead of evaluating silently. Without a
 * shared parser, one branch could be hardened while the other quietly
 * accepted the same expression — that was the case before this file
 * existed (evalSource constructed a default `new Parser()`).
 *
 * Whitelist stays in sync via `WHITELIST` + `CUSTOM_FNS` here. New helpers
 * for the variables spec land in this file.
 */
import { Parser } from 'expr-eval';

/** Whitelisted math functions. Any un-whitelisted call returns undefined. */
export const EXPRESSION_WHITELIST = new Set<string>([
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

/** TS-implemented helpers not built into expr-eval. */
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

export const hardenedParser: Parser = new Parser({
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
  (hardenedParser.functions as Record<string, unknown>)[name] = fn;
}

// Strip any built-in functions we don't want exposed.
for (const name of DISALLOWED_BUILTINS) {
  delete (hardenedParser.functions as Record<string, unknown>)[name];
}
