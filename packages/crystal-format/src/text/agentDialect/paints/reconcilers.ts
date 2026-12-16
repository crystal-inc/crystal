import { sameCanonical } from '../../../model/canonical';
import type { CrystalAttrValue } from '../../../model/types';
import type { SourceReconciler } from '../reconcile';
import { withoutIdentity } from './exact';

function item(
  value: CrystalAttrValue | undefined,
): Readonly<Record<string, CrystalAttrValue>> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Readonly<Record<string, CrystalAttrValue>>)
    : undefined;
}

/**
 * A paint or effect list spelled in CSS loses only identities: gradient stop `id`s and the
 * items' `referenceId`s. When the written list draws exactly what the source list draws, the
 * source's list (with its identities) is the value. An identity the writer did state (a
 * `{token}` layer's item, which its binding addresses) must be the source's at that position.
 */
function sameListButIdentity(
  written: CrystalAttrValue,
  source: CrystalAttrValue,
): CrystalAttrValue | undefined {
  if (!Array.isArray(written) || !Array.isArray(source)) return undefined;
  if (written.length !== source.length) return undefined;
  const statedElsewhere = written.some((value, index) => {
    const stated = item(value)?.referenceId;
    return stated !== undefined && stated !== item(source[index])?.referenceId;
  });
  if (statedElsewhere) return undefined;
  return sameCanonical(withoutIdentity(written), withoutIdentity(source))
    ? source
    : undefined;
}

export const PAINT_RECONCILERS: readonly SourceReconciler[] = [
  { attr: 'fill', reconcile: sameListButIdentity },
  { attr: 'stroke', reconcile: sameListButIdentity },
  { attr: 'effects', reconcile: sameListButIdentity },
];
