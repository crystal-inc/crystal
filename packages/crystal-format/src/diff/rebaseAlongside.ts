import { emptyDocument } from '../model/document';
import type { CrystalDocument } from '../model/types';
import { applyPatchToModel } from './applyToModel';
import { merge3 } from './merge3';
import type { CrystalPatch } from './patch';

/**
 * `diff(emptyDocument(), target)` restated as the patch that adds `target`
 * alongside whatever `current` holds: nothing of `current` is removed or
 * changed, and where both hold the same id or attribute `current` wins.
 */
export function rebaseAlongside(
  patch: CrystalPatch,
  current: CrystalDocument,
): CrystalPatch {
  const base = emptyDocument();
  return merge3(base, applyPatchToModel(base, patch), current, {
    sameAttr: 'theirs',
  }).patch;
}
