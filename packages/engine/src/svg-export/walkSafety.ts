export const MAX_SVG_SCENE_WALK_VISITS = 100_000;

export type SvgSceneWalkFailureKind = 'cycle' | 'limit';

export class SvgSceneWalkFailure extends Error {
  readonly kind: SvgSceneWalkFailureKind;

  constructor(kind: SvgSceneWalkFailureKind) {
    super(
      kind === 'cycle'
        ? 'SVG export scene contains a cycle'
        : 'SVG export scene walk exceeded its work budget',
    );
    this.kind = kind;
    this.name = 'SvgSceneWalkFailure';
  }
}

/** One cumulative work budget shared by physical and virtual scene expansion. */
export class SvgSceneWalkBudget {
  private visits = 0;
  private readonly maxVisits: number;

  constructor(maxVisits = MAX_SVG_SCENE_WALK_VISITS) {
    this.maxVisits = maxVisits;
  }

  visit(): void {
    this.visits += 1;
    if (this.visits > this.maxVisits) throw new SvgSceneWalkFailure('limit');
  }
}
