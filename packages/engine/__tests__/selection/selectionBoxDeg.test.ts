import { describe, expect, it } from 'vitest';
import { selectionBoxDeg } from '../../src/selection/selectionBoxDeg';
import { IDENTITY_AFFINE } from '../../src/geometry';
import {
  ORIENTED_PAIR,
  ORIENTED_PAIR_AABB,
  ORIENTED_PAIR_ORIENTATION,
  type MemberSpec,
} from './_orientedPair';
import type { Scope } from '../../src/selection/types';

function scopeOf(members: readonly MemberSpec[], parentId = 'f1'): Scope {
  return {
    parentId,
    members: members.map((m) => ({ id: m.id, transform: { ...m } })),
    carried: [],
    parentWorld: IDENTITY_AFFINE,
    bounds: ORIENTED_PAIR_AABB,
    // Deliberately the SHARED rotation, so a reader that mistook this field for
    // the drawn box's angle would pass the multi-member cases below.
    orientation: members[0]?.rotation ?? 0,
  };
}

const TURNED = 37;

describe('selectionBoxDeg', () => {
  it('is the element own angle when the selection is exactly one element', () => {
    const scopes = [scopeOf([{ id: 'a', x: 0, y: 0, width: 100, height: 40, rotation: TURNED }])];
    expect(selectionBoxDeg(scopes)).toBe(TURNED);
  });

  it('is zero for a lone UNROTATED element, so the common case needs no rotation at all', () => {
    const scopes = [scopeOf([{ id: 'a', x: 0, y: 0, width: 100, height: 40, rotation: 0 }])];
    expect(selectionBoxDeg(scopes)).toBe(0);
  });

  it('is ZERO when two members SHARE a rotation — the measured case', () => {
    // The reference tool draws the axis-aligned union for a multi-element
    // selection even when every member is turned the same way (963.62 × 650.11
    // at a shared 30°, see `__goldens__/scopeTransforms.ts`). A rule reading the
    // scope's shared `orientation` would answer 30 here.
    expect(selectionBoxDeg([scopeOf(ORIENTED_PAIR)])).toBe(0);
    expect(scopeOf(ORIENTED_PAIR).orientation).toBe(ORIENTED_PAIR_ORIENTATION);
  });

  it('is ZERO for two single-member scopes, not the first member angle', () => {
    // Two turned elements in two different frames. Each scope has ONE member, so
    // a rule keyed on the SCOPE's member count instead of the SELECTION's would
    // give each of them its own turned box and stretch neither along the box the
    // user is dragging.
    const scopes = [
      scopeOf([{ id: 'a', x: 0, y: 0, width: 100, height: 40, rotation: TURNED }], 'f1'),
      scopeOf([{ id: 'b', x: 0, y: 0, width: 100, height: 40, rotation: TURNED }], 'f2'),
    ];
    expect(selectionBoxDeg(scopes)).toBe(0);
  });

  it('is zero for an empty selection', () => {
    expect(selectionBoxDeg([])).toBe(0);
  });

  it('reads the MEMBER angle, not the scope orientation field', () => {
    // For a one-member scope `resolveScopes` fills `orientation` with that
    // member's rotation, so the two are equal wherever this function is called
    // from today and either would pass every case above. They are not the same
    // QUESTION: `orientation` is the members' shared rotation, an input to the
    // rotation snap, and what happens to it — a future rule reporting 0 for a
    // mirrored member, say — must not silently change which axes a resize runs
    // along. The disagreement below cannot occur in production; naming which
    // field is authoritative is the point.
    const scopes = [scopeOf([{ id: 'a', x: 0, y: 0, width: 100, height: 40, rotation: TURNED }])];
    const divergent = [{ ...scopes[0]!, orientation: TURNED + 11 }];
    expect(selectionBoxDeg(divergent)).toBe(TURNED);
  });
});
