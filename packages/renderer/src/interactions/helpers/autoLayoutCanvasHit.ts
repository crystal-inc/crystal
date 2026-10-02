import type { AutoLayoutCanvasHit } from '../../render-core/chrome/autoLayoutCanvasState';

export type AutoLayoutCompetitor =
  | 'spacing'
  | 'corner'
  | 'transform'
  | 'label'
  | 'body';
interface Candidate {
  readonly kind: AutoLayoutCompetitor;
  readonly distancePx: number;
}
/** Nearest visible target wins. Ties follow paint order: spacing, corner,
 * transform, label, body. Only the small knob and its 8px allowance can claim
 * an overlapping body interior; a long gap band cannot swallow that body. */
export function arbitrateAutoLayoutHit(
  hit: AutoLayoutCanvasHit,
  competitors: readonly Candidate[],
): AutoLayoutCompetitor {
  const body = competitors.find((candidate) => candidate.kind === 'body');
  const coreClaimsBody = hit.knobDistancePx <= 8;
  const candidates: Candidate[] = [
    ...(!body || body.distancePx > 0 || coreClaimsBody
      ? [{ kind: 'spacing' as const, distancePx: hit.distancePx }]
      : []),
    ...competitors.filter(
      (candidate) => !(candidate.kind === 'body' && coreClaimsBody),
    ),
  ];
  const order: Record<AutoLayoutCompetitor, number> = {
    spacing: 0,
    corner: 1,
    transform: 2,
    label: 3,
    body: 4,
  };
  candidates.sort(
    (a, b) => a.distancePx - b.distancePx || order[a.kind] - order[b.kind],
  );
  return candidates[0]?.kind ?? 'spacing';
}
