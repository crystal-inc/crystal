/** Ephemeral screen-only paint. Semantic geometry, hit testing and exports stay canonical. */
export interface SceneReveal {
  readonly nodeId: string;
  /** Fraction of canonical local height to paint, including the frame silhouette. */
  readonly clip: number;
  /** Opacity of this subtree; existing siblings are unaffected. */
  readonly opacity: number;
}
export interface SceneRevealPort {
  set(reveals: readonly SceneReveal[]): void;
}
