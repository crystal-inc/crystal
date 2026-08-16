import type { EvalContext } from '../source/evalSource';
import type { ParsedLiteral } from '../source/literalParsers';
import type { TokenType } from '../types';
import { hasSource } from '../predicates';
import type { TokenResolutionMemo } from './references';
import type {
  TokenResolutionContext,
  TokenResolutionContextInput,
  TokenResolutionLookup,
} from './types';

export function asTokenResolutionContext(
  input: TokenResolutionContextInput,
): TokenResolutionContext {
  if (!('get' in input)) return input;
  const tokens = input;
  return {
    lookup(path: string): TokenResolutionLookup {
      const token = tokens.get(path);
      return token ? { kind: 'Found', token } : { kind: 'Missing', path };
    },
  };
}

/**
 * Build an EvalContext from a flat token context map.
 *
 * For each path, returns the primitive token's source string so that
 * expression/reference evaluation can resolve `{path}` tokens transitively.
 */
export function makeEvalContext(
  input: TokenResolutionContextInput,
  visited: Set<string>,
  memo?: TokenResolutionMemo,
  baseFontSize = 16,
): EvalContext {
  const context = asTokenResolutionContext(input);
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
    baseFontSize,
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
