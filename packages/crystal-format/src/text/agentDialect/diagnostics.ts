import { excerptValue } from '../../model/attrs';
import type { CrystalAttrValue } from '../../model/types';

/**
 * A value the agent dialect refused while lowering it to v1: the attribute, the sentence a
 * diagnostic shows, and what was `expected` against what it `got`, so a writer can correct
 * it in one round. A lenient parse drops the attribute; a strict one rejects the node.
 */
export interface AgentAttrError {
  readonly attr: string;
  readonly message: string;
  readonly expected?: string;
  readonly got?: string;
  /** The part of the value refused, when it has parts (`layer 2, stop 1`). */
  readonly detail?: string;
  /** `'unknown-attr'` for a name nothing resolves; a refused value otherwise. */
  readonly code?: 'unknown-attr';
}

export function refused(
  attr: string,
  expected: string,
  value: CrystalAttrValue,
  hint?: string,
): AgentAttrError {
  const got = excerptValue(value);
  return {
    attr,
    message: `${attr}: expected ${expected}; got ${JSON.stringify(got)}${hint ? ` (${hint})` : ''}`,
    expected,
    got,
  };
}
