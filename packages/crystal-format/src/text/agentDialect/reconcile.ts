import type { NodeType } from '@repo/engine/nodes';
import type { CrystalAttrValue, CrystalAttrs } from '../../model/types';
import { PAINT_RECONCILERS } from './paints/reconcilers';

/**
 * One attribute whose agent spelling can lose representation details that do not change
 * what is drawn (a gradient stop's id, a path vertex's type, an item's `referenceId`).
 * `reconcile` answers the source node's value when `written` draws exactly what `source`
 * draws, and `undefined` when the writer changed something: the written value stands.
 */
export interface SourceReconciler {
  readonly attr: string;
  reconcile(
    written: CrystalAttrValue,
    source: CrystalAttrValue,
    context: { readonly type: NodeType; readonly attrs: CrystalAttrs },
  ): CrystalAttrValue | undefined;
}

/**
 * THE reconcilers the agent dialect applies, each arriving with the spelling it reconciles:
 * `fill`, `stroke` and `effects` written as CSS lists (`paints/`).
 */
export const SOURCE_RECONCILERS: readonly SourceReconciler[] = [
  ...PAINT_RECONCILERS,
];

/**
 * Reconcile with source: `attrs` (already lowered to v1 values) with every attribute a
 * reconciler recognises as an unchanged echo of `source`'s taken from `source`, so reading a
 * view back is no change. Like `lowerInlineReferences(attrs, fallbackAttrs)`, it needs the
 * node the writer read; without one (a new node, another type) `attrs` stands.
 *
 * `only`, when given, limits it to the attributes the text spelled in the dialect: a value
 * written in v1 already says everything it means and is read exactly as v1 reads it.
 */
export function reconcileWithSource(
  type: NodeType,
  attrs: CrystalAttrs,
  source: { readonly type: NodeType; readonly attrs: CrystalAttrs } | undefined,
  reconcilers: readonly SourceReconciler[] = SOURCE_RECONCILERS,
  only?: ReadonlySet<string>,
): CrystalAttrs {
  if (!source || source.type !== type || reconcilers.length === 0) return attrs;
  let result: Record<string, CrystalAttrValue> | undefined;
  for (const reconciler of reconcilers) {
    if (only && !only.has(reconciler.attr)) continue;
    const written = attrs[reconciler.attr];
    const previous = source.attrs[reconciler.attr];
    if (written === undefined || previous === undefined) continue;
    const kept = reconciler.reconcile(written, previous, { type, attrs });
    if (kept === undefined) continue;
    result ??= { ...attrs };
    result[reconciler.attr] = kept;
  }
  return result ?? attrs;
}
