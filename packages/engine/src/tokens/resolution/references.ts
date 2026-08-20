import type {
  TokenType,
  TokenValue,
  ResolvedValue,
  ColorModifier,
} from '../types';
import { isCompositeType } from '../helpers';
import { parseSource } from '../source/parseSource';
import { evalSource, type EvalContext } from '../source/evalSource';
import type { ParsedLiteral } from '../source/literalParsers';
import { isRGBA } from '@repo/paint';
import { deepFreeze } from '@repo/shared';
import { resolveCompositeTokenValue } from './composite';
import { applyColorModifier } from './modifier';
import { makeEvalContext } from './context';
import { narrowDimension } from '../narrowing';
import { asTokenResolutionContext, resolutionBaseFontSize } from './context';
import { asPureReference } from '../source/references';
import {
  freezeResolutionResult,
  type ResolutionResult,
  type TokenResolutionContextInput,
} from './types';

/**
 * Result of resolving a token — either a concrete ParsedLiteral (for
 * primitive tokens) or a composite resolved value.
 */
type TokenValueResolveResult = ResolutionResult<ParsedLiteral>;

/**
 * One memo entry: the resolution result, plus — when the resolved value came
 * from a primitive source — the exact `ParsedLiteral` that walk produced, kept
 * VERBATIM so a memo replay can hand it back untouched.
 *
 * Storing the literal is what makes a replay structurally identical to a real
 * reference hop. Reconstructing it from `result` is not good enough:
 * `resolvedValueToParsedLiteral(literalToResolvedValue(l))` is only
 * *observationally* equal to `l` — a `2rem` dimension comes back as `32px`,
 * losing its unit tag. Every consumer today either re-narrows (idempotent on
 * `px`) or reads only `literal.type`, so the difference is currently
 * invisible; the first one to read `literal.unit` would see `'rem'` on a cold
 * pass and `'px'` on a warm one, non-deterministically with resolution order.
 *
 * `replay.type` is the type the literal was parsed under — the referenced
 * token's DECLARED type. A reference hop re-parses the source under the
 * REQUESTING type, so a replay is only sound when the two agree.
 *
 * Entry invariant: `replay` is present exactly when `result` IS that literal
 * put through `literalToResolvedValue`. Composite values have no single
 * literal, and a colour whose own modifier was applied has a `result` that no
 * longer corresponds to its literal — an entry whose two halves described
 * different values would be a trap for any later reader. Both are therefore
 * stored without a `replay` and fall back to the real walk.
 */
export type TokenResolutionMemoEntry = {
  readonly result: ResolutionResult<ResolvedValue>;
  readonly replay?: {
    readonly literal: ParsedLiteral;
    readonly type: TokenType;
  };
};

/**
 * Per-pass cache of successful resolutions, keyed by token path.
 *
 * MUST be created by the caller and used for exactly one pass over exactly one
 * `TokenResolutionContextInput` — a memo shared across contexts would hand
 * back another context's answers. Never module-scoped, never a default
 * parameter that survives between calls.
 */
export type TokenResolutionMemo = Map<string, TokenResolutionMemoEntry>;

/**
 * Resolve a primitive token's source string to a concrete ParsedLiteral.
 *
 * Handles references, expressions, and literals via parseSource + evalSource.
 * Cycle detection is done via the `visited` set in the EvalContext.
 */
export function resolveTokenSource(
  source: string,
  type: TokenType,
  ctx: EvalContext,
): TokenValueResolveResult {
  const ast = parseSource(source, type);
  const result = evalSource(ast, type, ctx);
  return result;
}

/**
 * Resolve one primitive binding source while preserving modifier-bearing Token
 * semantics for atomic references. Numeric sources deliberately stay on the
 * literal-preserving parser path so rem/em/% tags survive until materialization.
 */
export function resolvePrimitiveSourceLiteral(
  source: string,
  type: TokenType,
  context: TokenResolutionContextInput,
  baseFontSize?: number,
): ParsedLiteral | null {
  const result = resolvePrimitiveSourceLiteralResult(
    source,
    type,
    context,
    baseFontSize,
  );
  return result.kind === 'Resolved' ? result.value : null;
}

/**
 * Structured counterpart to `resolvePrimitiveSourceLiteral`. Property
 * bindings use this seam to distinguish a missing Token, a cycle, an invalid
 * expression and a successful resolution without throwing away provenance.
 *
 * `baseFontSize` OVERRIDES the context's own; omitted, the context decides.
 */
export function resolvePrimitiveSourceLiteralResult(
  source: string,
  type: TokenType,
  context: TokenResolutionContextInput,
  baseFontSize?: number,
): ResolutionResult<ParsedLiteral> {
  // Bound once so BOTH branches resolve under the same base font size — the
  // override reaches the Token-walking branch too, not only the source parser.
  const resolutionContext = asTokenResolutionContext(context, baseFontSize);
  const pureReference = asPureReference(source);
  if (pureReference !== null && isModifierAwareAtomicType(type)) {
    const resolved = resolveFromContext(pureReference, resolutionContext);
    if (resolved.kind !== 'Resolved') return resolved;
    const literal = resolvedValueToParsedLiteral(resolved.value);
    return literal === null
      ? freezeResolutionResult({
          kind: 'Invalid',
          path: pureReference,
          reason: `Resolved value is incompatible with '${type}'`,
        })
      : freezeResolutionResult({ kind: 'Resolved', value: literal });
  }
  return resolveTokenSource(
    source,
    type,
    makeEvalContext(resolutionContext, new Set()),
  );
}

function isModifierAwareAtomicType(type: TokenType): boolean {
  return (
    type === 'color' ||
    type === 'fontFamily' ||
    type === 'textCase' ||
    type === 'textDecoration'
  );
}

/**
 * Resolve a token path from a flat context map.
 *
 * Handles cycle detection via a `visited` set. For composite tokens with
 * `parts`, delegates to `resolveCompositeTokenValue`. For composite tokens with
 * a `source`, resolves the source first then delegates.
 *
 * Returns one closed tag for success, missing data, conflicts, cycles, or invalid input.
 *
 * @param visited BORROWED, not copied. `path` is added before descending and
 *   removed again on every exit path (return, early return, throw), so the set
 *   is observably unchanged when this function returns — but it IS mutated in
 *   between. Do not pass a frozen set, and do not pass a set another observer
 *   reads concurrently. Omit it to get a fresh one.
 */
export function resolveFromContext(
  path: string,
  context: TokenResolutionContextInput,
  visited?: Set<string>,
  memo?: TokenResolutionMemo,
): ResolutionResult<ResolvedValue> {
  const cached = memo?.get(path);
  if (cached) return cached.result;

  // Mutable backtracking set — add before descending, delete on the way out.
  // Copying it per level (`new Set(visited)`) made one resolution O(depth²).
  const branch = visited ?? new Set<string>();
  if (branch.has(path)) {
    return freezeResolutionResult({
      kind: 'Cycle',
      path,
      cycle: [...branch, path],
    });
  }
  branch.add(path);
  try {
    const lookup = asTokenResolutionContext(context).lookup(path);
    if (lookup.kind !== 'Found') return freezeResolutionResult(lookup);

    const { result: resolved, literal } = resolveTokenValueInternal(
      lookup.token.value,
      lookup.token.type,
      context,
      branch,
      memo,
    );
    const result = freezeResolutionResult(
      resolved.kind === 'Invalid' && resolved.path === undefined
        ? { ...resolved, path }
        : resolved,
    );
    // Cache successes only. A Cycle or Missing result is a property of the
    // traversal that produced it, not of the path, so caching it would leak
    // one branch's failure into an unrelated branch.
    if (result.kind === 'Resolved') {
      memo?.set(
        path,
        literal === undefined
          ? { result }
          : {
              result,
              replay: {
                literal: deepFreeze(literal),
                type: lookup.token.type,
              },
            },
      );
    }
    return result;
  } finally {
    branch.delete(path);
  }
}

/**
 * Resolve an TokenValue against a flat token context.
 *
 * For composite tokens: dispatch to resolveCompositeTokenValue.
 * For primitive tokens: use parseSource + evalSource, then apply modifier if present.
 *
 * @param visited BORROWED, not copied — see `resolveFromContext`. Mutated
 *   while descending and restored on every exit path.
 */
export function resolveTokenValue(
  value: TokenValue,
  type: TokenType,
  context: TokenResolutionContextInput,
  visited?: Set<string>,
  memo?: TokenResolutionMemo,
): ResolutionResult<ResolvedValue> {
  return resolveTokenValueInternal(value, type, context, visited, memo)
    .result;
}

/**
 * `resolveTokenValue` plus the intermediate `ParsedLiteral`, which
 * `resolveFromContext` stores in the memo so a replay can return it verbatim.
 *
 * `literal` is present only when the resolved value IS that literal converted
 * by `literalToResolvedValue` — the primitive path with no colour modifier
 * applied. Composites and modifier-applied colours report `undefined`, keeping
 * the memo entry self-consistent (see `TokenResolutionMemoEntry`).
 */
function resolveTokenValueInternal(
  value: TokenValue,
  type: TokenType,
  context: TokenResolutionContextInput,
  visited?: Set<string>,
  memo?: TokenResolutionMemo,
): { result: ResolutionResult<ResolvedValue>; literal?: ParsedLiteral } {
  const branch = visited ?? new Set<string>();
  const baseFontSize = resolutionBaseFontSize(context);

  if (isCompositeType(type)) {
    return {
      result: resolveCompositeTokenValue(value, type, context, branch, memo),
    };
  }

  // Primitive value
  const primitiveToken = value as {
    type: TokenType;
    source: string;
    modifier?: unknown;
  };

  const evalCtx = makeEvalContext(context, branch, memo);
  // Color aliases must resolve the referenced Token as a Token, not merely
  // reparse its raw source. This preserves every referenced Token-owned
  // modifier. The current Token's modifier is applied below, giving the stable
  // order: deepest referenced Token -> alias Token -> Property modifier.
  const colorReference =
    type === 'color' ? asPureReference(primitiveToken.source) : null;
  let result: ReturnType<typeof resolveTokenSource>;
  if (colorReference === null) {
    result = resolveTokenSource(primitiveToken.source, type, evalCtx);
  } else {
    const referencedColor = resolveFromContext(
      colorReference,
      context,
      branch,
      memo,
    );
    if (referencedColor.kind !== 'Resolved') {
      return { result: freezeResolutionResult(referencedColor) };
    }
    if (!isRGBA(referencedColor.value)) {
      return {
        result: freezeResolutionResult({
          kind: 'Invalid',
          reason: 'Referenced color did not resolve to a color',
        }),
      };
    }
    result = {
      kind: 'Resolved',
      value: { type: 'color', rgba: referencedColor.value },
    };
  }
  if (result.kind !== 'Resolved')
    return { result: freezeResolutionResult(result) };

  const literal = result.value;

  // Apply color modifier if present
  if (primitiveToken.modifier && type === 'color' && literal.type === 'color') {
    const colorMod = primitiveToken.modifier as ColorModifier;
    const modCtx = makeEvalContext(context, branch, memo);
    const modified = applyColorModifier(literal.rgba, colorMod, modCtx);
    // No `literal`: the answer is the MODIFIED colour while `literal` still
    // holds the unmodified one, so returning both would break the memo entry's
    // "result is this literal resolved" invariant.
    return {
      result: freezeResolutionResult(
        modified === undefined
          ? { kind: 'Invalid', reason: 'Color modifier could not be resolved' }
          : { kind: 'Resolved', value: modified },
      ),
    };
  }

  // Convert ParsedLiteral to ResolvedValue
  return {
    result: freezeResolutionResult({
      kind: 'Resolved',
      value: literalToResolvedValue(literal, baseFontSize),
    }),
    literal,
  };
}

/**
 * Convert a ParsedLiteral to the canonical resolved value representation.
 *
 * `baseFontSize` is required for the same reason it is required on
 * `narrowDimension`: this is the last step of the READ path, and it is where a
 * missing base font size used to turn every `1rem` into 16 regardless of what
 * the document said.
 */
export function literalToResolvedValue(
  literal: ParsedLiteral,
  baseFontSize: number,
): ResolvedValue {
  switch (literal.type) {
    case 'dimension':
      // rem/em → multiply by baseFontSize, % → divide by 100, px/null → as-is.
      return narrowDimension(literal, baseFontSize);
    case 'color':
      return literal.rgba;
    case 'boolean':
      return literal.value;
    case 'fontWeight':
      return literal.value;
    case 'string':
      return literal.value;
  }
}

/**
 * Convert a primitive ResolvedValue back to a ParsedLiteral for writing to
 * the scene graph. Composite / array values return `null` — only primitive
 * scalars (number, boolean, RGBA, string) are supported.
 *
 * Numbers are wrapped as dimension literals with `unit: 'px'` since by the
 * time `resolve*` returns a number it has already been converted to px.
 */
export function resolvedValueToParsedLiteral(
  value: ResolvedValue,
): ParsedLiteral | null {
  if (isRGBA(value)) return { type: 'color', rgba: value };
  if (typeof value === 'number')
    return { type: 'dimension', value, unit: 'px' };
  if (typeof value === 'boolean') return { type: 'boolean', value };
  if (typeof value === 'string') return { type: 'string', value };
  return null; // composite / string[] — not writable as a single literal
}
