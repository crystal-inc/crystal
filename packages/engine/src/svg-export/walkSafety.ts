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
  private work = 0;
  private readonly maxWork: number;

  constructor(maxWork = MAX_SVG_SCENE_WALK_VISITS) {
    this.maxWork = maxWork;
  }

  visit(): void {
    this.allocate(1);
  }

  /** Reject known pending work before callers materialize its adapters. */
  preflight(pending: number): void {
    if (pending > this.maxWork - this.work) {
      throw new SvgSceneWalkFailure('limit');
    }
  }

  /** Charge a known allocation or batch of constant-size work. */
  allocate(units: number): void {
    this.preflight(units);
    this.work += units;
  }
}
