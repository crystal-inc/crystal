/** Ephemeral screen-only paint. Semantic geometry, hit testing and exports stay canonical. */
export interface FrameHeightTransition {
  readonly generation: number;
  readonly previousGeneration?: number;
  readonly fromHeight: number;
  readonly toHeight: number;
  readonly elapsedMs: number;
  readonly durationMs: number;
}

export interface SceneReveal {
  readonly heightTransition?: FrameHeightTransition;
  readonly nodeId: string;
  /** Fraction of canonical local height to paint, including the frame silhouette. */
  readonly clip: number;
  /** Opacity of this subtree; existing siblings are unaffected. */
  readonly opacity: number;
}
export interface SceneRevealPort {
  /** Supply sampled clip values on hosts without a renderer-owned height clock. */
  readonly supportsFrameGrowth?: boolean;
  set(reveals: readonly SceneReveal[]): void;
}
