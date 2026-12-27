import {
  prepareNumericPropertyValue,
  type PropertySourceTokenSnapshot,
} from '@repo/engine/tokens';
import { sameCanonical } from '../../model/canonical';
import { canonicalNumber } from '../../model/numbers';
import type { CrystalAttrValue, CrystalAttrs } from '../../model/types';
import { inlineReference } from '../inlineReferences';
import { refused, type AgentAttrError } from './diagnostics';
import type { SizeAxis } from './geometry';

const SIZES = {
  w: { key: 'transform:width', property: 'geometry.width' },
  h: { key: 'transform:height', property: 'geometry.height' },
} as const;

/** The Tokens in force on a node that a reference reaches, or why they cannot be read. */
export type SizeTokens =
  | {
      readonly snapshot: PropertySourceTokenSnapshot;
      readonly baseFontSize: number;
    }
  | { readonly problem: string };

export interface SizeReferencesRead {
  /** The written attributes, each reference as the number it stands for. */
  readonly attrs: CrystalAttrs;
  /** The references as written, for `lowerInlineReferences` to bind. */
  readonly references: Readonly<Partial<Record<SizeAxis, string>>>;
  /** What the references new to the node resolve to: the value it holds beside the binding. */
  readonly resolved: Readonly<Partial<Record<SizeAxis, number>>>;
  readonly errors: readonly AgentAttrError[];
}

function resolveSize(
  axis: SizeAxis,
  reference: string,
  tokens: SizeTokens,
): number | AgentAttrError {
  const refuse = (problem: string): AgentAttrError =>
    refused(axis, 'a Token that gives a size in px', reference, problem);
  if ('problem' in tokens) return refuse(tokens.problem);
  const result = prepareNumericPropertyValue({
    propertyTarget: SIZES[axis].property,
    authoredSource: reference,
    grammar: 'sizing',
    tokenSnapshot: tokens.snapshot,
    environment: { baseFontSize: tokens.baseFontSize },
  });
  return result.ok
    ? canonicalNumber(result.value.resolvedValue as number)
    : refuse(
        result.error.code === 'missing-reference'
          ? `${result.error.message}: define it before ${axis} uses it`
          : result.error.message,
      );
}

/**
 * Parse side, before anything reads the size: `w` / `h` written as a Token reference
 * (`h="{size.row}"`) stand for the number the Token gives, as the engine resolves it for the
 * binding. Path data is then drawn at that size, and the write changes `w` / `h` themselves,
 * so a writer rescales what the node holds as for a plain number. A binding the source node
 * already has keeps the source's number and resolves nothing: an echo is no change, whatever
 * became of the Token. A Token that gives no size is refused.
 */
export function resolveSizeReferences(
  attrs: CrystalAttrs,
  source: CrystalAttrs | undefined,
  tokens: (reference: string) => SizeTokens,
): SizeReferencesRead {
  const out: Record<string, CrystalAttrValue> = { ...attrs };
  const references: Partial<Record<SizeAxis, string>> = {};
  const resolved: Partial<Record<SizeAxis, number>> = {};
  const errors: AgentAttrError[] = [];
  const bindings = (source?.bind ?? {}) as Readonly<
    Record<string, CrystalAttrValue>
  >;
  for (const axis of ['w', 'h'] as const) {
    const reference = inlineReference(attrs[axis]);
    if (reference === null) continue;
    delete out[axis];
    if (
      sameCanonical(bindings[SIZES[axis].key], { source: reference }) &&
      source !== undefined
    ) {
      references[axis] = reference;
      if (source[axis] !== undefined) out[axis] = source[axis];
      continue;
    }
    const size = resolveSize(axis, reference, tokens(reference));
    if (typeof size !== 'number') {
      errors.push(size);
      continue;
    }
    references[axis] = reference;
    out[axis] = resolved[axis] = size;
  }
  return { attrs: out, references, resolved, errors };
}
