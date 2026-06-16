import type { BaseNode } from '@repo/engine/nodes';
import type { SceneGraph } from '@repo/engine/scene';
import type { Atom, AltLayoutOption } from '@repo/ai/experiments/alt-layouts';
import { resolveFlexTree, type FlexBox, type Yoga } from './resolveFlexTree';
import { makeAtomIntrinsic } from './measureLeafSize';
import { expandAtomsToMembers } from './expandAtomsToMembers';
import { validateLayout } from './validateLayout';
import { rankLayouts, type LayoutCandidate } from './rankLayouts';

/** A ranked option paired with the resolved, frame-local pixel boxes the
 *  carousel places its child ghosts at — keyed by MEMBER (direct child) id. */
export interface ResolvedOption {
  option: AltLayoutOption;
  bounds: ReadonlyMap<string, FlexBox>;
}

/** The member's live frame-local box. Members are DIRECT children of the source
 *  frame, so their transform IS already frame-local — read it straight off. */
export function memberFrameLocalBox(graph: SceneGraph, id: string): FlexBox {
  const t = graph.getNode(id)!.components.transform;
  return { x: t.x, y: t.y, width: t.width, height: t.height };
}

/**
 * Resolve, validate, and rank a fresh option set against the source frame.
 *
 * The model's flex tree references ATOM ids as leaves (rigid blocks of one or
 * more real children). Each option is resolved by Yoga to ATOM-keyed boxes
 * (each atom sized from its union bounds via `makeAtomIntrinsic`), then EXPANDED
 * to MEMBER-keyed boxes by `expandAtomsToMembers` (a rigid translate of each
 * atom's members). From that point on the pipeline is UNCHANGED: the resulting
 * member-keyed map flows through `validateLayout` / `rankLayouts` /
 * `buildGhostSet` exactly as before — atom ids never reach rank / validate /
 * build. Yoga flex never overlaps or scatters siblings, so an option either
 * validates clean (kept) or fails (dropped with a warning). Survivors are
 * ordered best→worst by `rankLayouts` (echoes / near-duplicates pruned).
 */
export function resolveOptions(
  yoga: Yoga,
  graph: SceneGraph,
  source: BaseNode,
  options: readonly AltLayoutOption[],
  atoms: readonly Atom[],
): ResolvedOption[] {
  const t = source.components.transform;
  const frameW = t.width;
  const frameH = t.height;
  const getAtomIntrinsic = makeAtomIntrinsic(atoms);

  const expectedMemberIds = new Set(graph.getChildIds(source.id));

  const candidates: LayoutCandidate[] = [];
  const boundsByOption = new Map<AltLayoutOption, ReadonlyMap<string, FlexBox>>();
  for (const option of options) {
    // 1. Resolve the atom-leaf tree → atom-keyed boxes.
    const atomBoxes = resolveFlexTree(yoga, option.tree, frameW, frameH, getAtomIntrinsic);
    // 2. Expand atoms → member-keyed boxes (rigid translate).
    const bounds = expandAtomsToMembers(atomBoxes, atoms, (id) => memberFrameLocalBox(graph, id));
    // 3. Validate against the real child id set — UNCHANGED, member-keyed.
    const { ok, errors } = validateLayout(bounds, expectedMemberIds);

    if (!ok) {
      console.warn('[ai-layouts] dropped invalid option', option.strategyName, errors);
      continue;
    }

    candidates.push({ option, bounds });
    boundsByOption.set(option, bounds);
  }

  // Original arrangement (current child transform boxes) — the dissimilarity
  // baseline `rankLayouts` scores against. Member-keyed, UNCHANGED.
  const original = new Map<string, FlexBox>();
  for (const child of graph.getChildren(source.id)) {
    const ct = child.components.transform;
    original.set(child.id, { x: ct.x, y: ct.y, width: ct.width, height: ct.height });
  }

  const ranked = rankLayouts(candidates, original, frameW, frameH);
  return ranked.map((option) => ({ option, bounds: boundsByOption.get(option)! }));
}
