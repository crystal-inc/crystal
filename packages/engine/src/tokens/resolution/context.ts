import type { EvalContext } from '../source/evalSource';
import type { ParsedLiteral } from '../source/literalParsers';
import type { TokenType } from '../types';
import { DEFAULT_BASE_FONT_SIZE } from '../narrowing';
import { hasSource } from '../predicates';
import type { TokenResolutionMemo } from './references';
import type {
  TokenResolutionContext,
  TokenResolutionContextInput,
  TokenResolutionLookup,
} from './types';

/**
 * Read any accepted context input as a `TokenResolutionContext`.
 *
 * `baseFontSize` is optional and OVERRIDES whatever the input carried — it is
 * how a caller holding a flat token map plus a document (the Tokens panel, a
 * preview) says which document that map is being read for. Omit it and a
 * context passes through unchanged, which is what every internal `.lookup`
 * caller wants.
 */
export function asTokenResolutionContext(
  input: TokenResolutionContextInput,
  baseFontSize?: number,
): TokenResolutionContext {
  if (!('get' in input)) {
    if (baseFontSize === undefined || input.baseFontSize === baseFontSize) {
      return input;
    }
    return { lookup: (path) => input.lookup(path), baseFontSize };
  }
  const tokens = input;
  return {
    lookup(path: string): TokenResolutionLookup {
      const token = tokens.get(path);
      return token ? { kind: 'Found', token } : { kind: 'Missing', path };
    },
    baseFontSize,
  };
}

/**
 * The base font size a resolution should measure `rem` against: an explicit
 * override first, then the context's own, then the no-document default.
 *
 * Written without building a context so it stays free to call on the hot path
 * — `resolveTokenValue` asks once per token, per pass.
 */
export function resolutionBaseFontSize(
  input: TokenResolutionContextInput,
  override?: number,
): number {
  if (override !== undefined) return override;
  if ('get' in input) return DEFAULT_BASE_FONT_SIZE;
  return input.baseFontSize ?? DEFAULT_BASE_FONT_SIZE;
}

/**
 * Build an EvalContext from a flat token context map.
 *
 * For each path, returns the primitive token's source string so that
 * expression/reference evaluation can resolve `{path}` tokens transitively.
 *
 * `baseFontSize` is an OVERRIDE, not a default: omitted, the context's own is
 * used, and only a context that has none falls back to
 * `DEFAULT_BASE_FONT_SIZE`. It used to default to 16 here, which meant a caller
 * that omitted it silently overrode a document that had said otherwise.
 */
export function makeEvalContext(
  input: TokenResolutionContextInput,
  visited: Set<string>,
  memo?: TokenResolutionMemo,
  baseFontSize?: number,
): EvalContext {
  const context = asTokenResolutionContext(input);
  const effectiveBaseFontSize = resolutionBaseFontSize(input, baseFontSize);
  return {
    lookup: (path) => {
      const found = context.lookup(path);
      if (found.kind !== 'Found') return found;
      return hasSource(found.token.value)
        ? { kind: 'Found', source: found.token.value.source }
        : {
            kind: 'Invalid',
            path,
            reason: 'Referenced token has no scalar source',
          };
    },
    visited,
    baseFontSize: effectiveBaseFontSize,
    resolveMemoized:
      memo && ((path, type) => memoizedLiteral(memo, path, type)),
  };
}

/**
 * Replay a memoized resolution as the literal a reference hop would have
 * produced.
 *
 * The literal is handed back exactly as the earlier walk produced it — the memo
 * entry stores it verbatim (see `TokenResolutionMemoEntry`), so no
 * reconstruction happens here and there is nothing for a round-trip to lose. A
 * replayed hop is structurally identical to a walked one by construction, unit
 * tag included.
 *
 * Two conditions still have to hold, and both are recorded in the entry rather
 * than re-derived from the context:
 *
 *  - the entry must HAVE a literal. Composite values and colours whose own
 *    modifier was applied are stored without one (see
 *    `TokenResolutionMemoEntry`), so they always fall back to the walk;
 *  - the literal must have been parsed under the requesting type. The memo runs
 *    under the referenced token's DECLARED type, while a hop re-parses its
 *    source under the type the referrer asked for; `"bold"` is `700`-shaped as a
 *    fontWeight and not a number at all.
 *
 * Returning `undefined` simply falls back to the uncached walk, so a missed
 * opportunity costs time, never correctness.
 */
function memoizedLiteral(
  memo: TokenResolutionMemo,
  path: string,
  type: TokenType,
): ParsedLiteral | undefined {
  const replay = memo.get(path)?.replay;
  if (replay === undefined || replay.type !== type) return undefined;
  return replay.literal;
}
