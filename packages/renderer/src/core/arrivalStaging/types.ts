/**
 * A LANDING is one large arrival of new nodes on the displayed page that the
 * renderer brings in off-screen over several frames and reveals at once. It is
 * renderer policy only: the document, history and sync never see it.
 */

/** Where a landing came from: a writer's explicit scope, or its size alone. */
export type LandingSource = 'explicit' | 'detected';

/**
 * `receiving`: an explicit scope is still open. `processing`: the renderer is
 * preparing it off-screen. `revealing`: it shows this frame. The last three
 * are terminal.
 */
export type LandingPhase =
  | 'receiving'
  | 'processing'
  | 'revealing'
  | 'revealed'
  | 'cancelled'
  | 'superseded';

export type LandingOutcome = 'revealed' | 'cancelled' | 'superseded';

export interface LandingProgress {
  readonly id: number;
  readonly source: LandingSource;
  readonly label?: string;
  readonly phase: LandingPhase;
  /** Nodes staged so far. */
  readonly nodes: number;
  /** Nodes the renderer has finished preparing (monotonic within a phase). */
  readonly done: number;
}

export interface BeginLandingOptions {
  /** The page the writer adds to; another page yields an inert handle. */
  readonly pageId: string;
  readonly label?: string;
  /** Size hint for progress; staging admits whatever actually arrives. */
  readonly expectedNodes?: number;
  /**
   * Keep the prepared content off screen until `release()`, so the writer can
   * show it in the same frame as changes of its own (a placeholder it removes).
   */
  readonly holdReveal?: boolean;
}

export interface LandingHandle {
  readonly id: number;
  /** No canvas shows the page: nothing is staged, the content shows as written. */
  readonly inert: boolean;
  /** Roots this writer adds: only they, and what lands under them, are staged. */
  claim(rootIds: Iterable<string>): void;
  /** The writer is done; the content shows once the renderer prepared it. */
  end(): void;
  /** Stop staging: whatever already arrived shows now. */
  cancel(): void;
  /**
   * With `holdReveal`: true once the content is prepared and waits only for
   * `release()`; false when it settled otherwise (or no canvas stages it).
   */
  readonly ready: Promise<boolean>;
  /** Show held content on the next frame. */
  release(): void;
  readonly settled: Promise<LandingOutcome>;
  onProgress(listener: (progress: LandingProgress) => void): () => void;
}

export interface BeginDepartureOptions {
  /** The page the writer removes from; another page yields an inert handle. */
  readonly pageId: string;
  /** The topmost nodes the writer removes; each goes with its whole subtree. */
  readonly rootIds: Iterable<string>;
}

/**
 * A DEPARTURE is the reverse of a landing: a large removal the writer applies
 * over several tasks. Its subtrees leave the canvas at once and stay off it
 * while they are removed; whatever is left at `end()` shows again.
 */
export interface DepartureHandle {
  end(): void;
}

/** The product-facing port, published by the engine like `sceneReveal`. */
export interface LandingPort {
  /**
   * Open a scope: every root the writer claims that lands on `pageId` while it
   * is open is staged together and revealed once, after `end()`.
   */
  beginLanding(options: BeginLandingOptions): LandingHandle;
  /** Take subtrees the writer is about to remove off the canvas now. */
  beginDeparture(options: BeginDepartureOptions): DepartureHandle;
  /** Whether a node exists in the document but is not on the canvas yet. */
  isStaged(id: string): boolean;
  /** Every landing's progress, explicit and detected. */
  subscribe(listener: (progress: LandingProgress) => void): () => void;
  /** Changes to canvas staging, independent of landing progress. */
  subscribeStaging(listener: () => void): () => void;
  /** The landings in flight now. */
  current(): readonly LandingProgress[];
  /** Changes when nodes enter or leave canvas staging. */
  revision(): number;
}

/** The roots whose canvas membership changed, or all roots after a reset. */
export type CanvasMembershipListener = (roots?: Iterable<string>) => void;

/** What systems, interactions and chrome read: one predicate, one answer. */
export interface ArrivalStagingRead {
  subscribeStaging?(listener: CanvasMembershipListener): () => void;
  isStaged(id: string): boolean;
  /** Arrival membership changes can add or remove a label candidate. */
  readonly arrivalRevision?: number;
  isArriving?(id: string): boolean;
  /** While a departure is active, hides its existing labels without rebuilding them. */
  readonly departureFilter?: ((id: string) => boolean) | undefined;
  /**
   * Nodes scene geometry does not lay out: departing subtrees, and arrivals
   * whose geometry their landing prepares itself. An arrival handed to the
   * ordinary path is laid out. `undefined` when there are none.
   */
  readonly offLayout?: ((id: string) => boolean) | undefined;
  /** Roots of the landings in flight. */
  stagedRoots(): readonly string[];
  /** Changes when nodes enter or leave canvas staging. */
  readonly revision: number;
  /** Roots of the subtrees a writer is removing, off the canvas meanwhile. */
  departingRoots?(): readonly string[];
  /** A departure just began or gained members. */
  onDeparted?(listener: () => void): () => void;
  /** What a departure that just ended did not remove: on the canvas again. */
  onDepartureEnded?(
    listener: (survivorIds: readonly string[]) => void,
  ): () => void;
  /** Members of a landing that just revealed, roots first. */
  onRevealed(listener: (rootIds: readonly string[]) => void): () => void;
  /** Work a landing's reveal needs, done ahead in bounded steps. */
  addPreparer(preparer: LandingPreparer): () => void;
}

/**
 * Prepares, off-screen and in deadline-bounded steps, what a consumer would
 * otherwise do for a whole landing in its reveal frame. A landing reveals
 * once every preparer answered ready for it.
 */
export interface LandingPreparer {
  /** True once the landing is prepared (a later step may be asked again). */
  prepare(
    landingId: number,
    roots: readonly string[],
    members: ReadonlySet<string>,
    deadline: number,
  ): boolean;
  /** This frame's changes: drop what they make stale. */
  noteChanges(ids: ReadonlySet<string>): void;
  release(landingId: number): void;
}

/** What one step of a landing's off-screen geometry left. */
export type StagedGeometryStep = 'more' | 'done' | 'fallback';

/**
 * The geometry owner's side of a landing: it prepares the landing's geometry
 * in deadline-bounded steps and publishes it before the landing is sent.
 * `fallback` hands the landing back to the ordinary path.
 */
export interface StagedGeometryPort {
  step(
    landingId: number,
    roots: readonly string[],
    members: ReadonlySet<string>,
    deadline: number,
  ): StagedGeometryStep;
  /**
   * This frame's changes outside the landing: a run reading one restarts.
   * Returns the landings whose finished geometry they made stale: the
   * ordinary path lays those out from then on.
   */
  noteChanges(ids: Iterable<string>): readonly number[];
  /** Start the landing's geometry over (a member changed). */
  restart(landingId: number): void;
  /** Forget the landing (revealed, cancelled or released). */
  release(landingId: number): void;
  /** Whether a member is as the landing's geometry read or published it. */
  isOwnEcho(id: string): boolean;
}
