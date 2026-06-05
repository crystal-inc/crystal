import type { Atom } from '@repo/ai/experiments/alt-layouts';
import type { FlexBox } from './resolveFlexTree';

/**
 * Expand resolved ATOM boxes into MEMBER boxes by a RIGID translate: each member
 * keeps its original size and its offset within the atom, and the whole block is
 * moved to the atom's resolved position. The atom box origin is clamped to >= 0
 * (an oversized atom centered by Yoga must not land negative and fail the
 * top/left validation). `memberFrameLocal(id)` returns the member's live
 * frame-local box (members are direct frame children). Output keyed by member id —
 * the same shape the rest of the carousel pipeline (rank / validate / build) consumes.
 */
export function expandAtomsToMembers(
  atomBoxes: ReadonlyMap<string, FlexBox>,
  atoms: readonly Atom[],
  memberFrameLocal: (memberId: string) => FlexBox,
): Map<string, FlexBox> {
  const out = new Map<string, FlexBox>();
  for (const atom of atoms) {
    const box = atomBoxes.get(atom.id);
    if (!box) continue;
    const ox = Math.max(0, box.x);
    const oy = Math.max(0, box.y);
    for (const id of atom.memberIds) {
      const m = memberFrameLocal(id);
      out.set(id, { x: ox + (m.x - atom.bounds.x), y: oy + (m.y - atom.bounds.y), width: m.width, height: m.height });
    }
  }
  return out;
}
