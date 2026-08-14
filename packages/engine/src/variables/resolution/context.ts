import type { EvalContext } from '../source/evalSource';
import type { ParsedLiteral } from '../source/literalParsers';
import type { VariableType } from '../types';
import { hasSource } from '../predicates';
import type { VariableResolutionMemo } from './references';
import type {
  VariableResolutionContext,
  VariableResolutionContextInput,
  VariableResolutionLookup,
} from './types';

export function asVariableResolutionContext(
  input: VariableResolutionContextInput,
): VariableResolutionContext {
  if (!('get' in input)) return input;
  const variables = input;
  return {
    lookup(path: string): VariableResolutionLookup {
      const variable = variables.get(path);
      return variable ? { kind: 'Found', variable } : { kind: 'Missing', path };
    },
  };
}

/**
 * Build an EvalContext from a flat variable context map.
 *
 * For each path, returns the primitive variable's source string so that
 * expression/reference evaluation can resolve `{path}` tokens transitively.
 */
export function makeEvalContext(
  input: VariableResolutionContextInput,
  visited: Set<string>,
  memo?: VariableResolutionMemo,
  baseFontSize = 16,
): EvalContext {
  const context = asVariableResolutionContext(input);
  return {
    lookup: (path) => {
      const found = context.lookup(path);
      if (found.kind !== 'Found') return found;
      return hasSource(found.variable.value)
        ? { kind: 'Found', source: found.variable.value.source }
        : {
            kind: 'Invalid',
            path,
            reason: 'Referenced variable has no scalar source',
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
 * entry stores it verbatim (see `VariableResolutionMemoEntry`), so no
 * reconstruction happens here and there is nothing for a round-trip to lose. A
 * replayed hop is structurally identical to a walked one by construction, unit
 * tag included.
 *
 * Two conditions still have to hold, and both are recorded in the entry rather
 * than re-derived from the context:
 *
 *  - the entry must HAVE a literal. Composite values and colours whose own
 *    modifier was applied are stored without one (see
 *    `VariableResolutionMemoEntry`), so they always fall back to the walk;
 *  - the literal must have been parsed under the requesting type. The memo runs
 *    under the referenced variable's DECLARED type, while a hop re-parses its
 *    source under the type the referrer asked for; `"bold"` is `700`-shaped as a
 *    fontWeight and not a number at all.
 *
 * Returning `undefined` simply falls back to the uncached walk, so a missed
 * opportunity costs time, never correctness.
 */
function memoizedLiteral(
  memo: VariableResolutionMemo,
  path: string,
  type: VariableType,
): ParsedLiteral | undefined {
  const replay = memo.get(path)?.replay;
  if (replay === undefined || replay.type !== type) return undefined;
  return replay.literal;
}
