/**
 * The per-frame budget one build chunk is allowed to occupy before yielding.
 * A settled large tree materializes across as many 12ms chunks as it needs, so
 * no single chunk blocks the main thread past one frame.
 */
export const ACCESSIBILITY_CHUNK_BUDGET_MS = 12;

/**
 * The read-only slice of the scene a build walks: root ids, ordered child ids,
 * and the parent link used to resolve a priority node up to its root branch.
 */
export interface AccessibilityBuildSceneReader {
  getRootIds(): readonly string[];
  getChildIds(parentId: string): readonly string[];
  getParentId(id: string): string | null;
}

export interface AccessibilityBuildPlan {
  readonly scene: AccessibilityBuildSceneReader;
  /**
   * Nodes whose branch should build FIRST (selected + editing). The scheduler
   * resolves each to its root ancestor and materializes those root branches
   * before the rest of the tree, so a name query for a selected node resolves
   * without waiting for the whole page.
   */
  readonly priorityIds: ReadonlySet<string>;
  /**
   * Materialize exactly one node. `false` skips a hidden node's subtree, matching
   * the synchronous projection; `'defer'` leaves it unvisited because its parent
   * is not shown yet, so the parent's own visit can reach it again.
   */
  readonly materialize: (id: string) => boolean | 'defer';
  /** Refresh attempt-local read projections at each animation-frame boundary. */
  readonly beforeChunk?: () => void;
  /** Fired exactly once when the live build drains. */
  readonly onComplete: () => void;
}

/** One pending visit, with the parent it was listed under. */
interface Visit {
  readonly id: string;
  readonly parentId: string | null;
}

export interface AccessibilityBuildSchedulerOptions {
  /** Monotonic clock (`performance.now` in production; injected in tests). */
  readonly now: () => number;
  /** Defer the next chunk (`requestAnimationFrame` in production). */
  readonly scheduleChunk: (run: () => void) => void;
  readonly chunkBudgetMs?: number;
}

/**
 * Materializes an active-page tree in bounded, time-sliced chunks instead of one
 * synchronous stall. Priority (selected/visible) branches build first, then the
 * remainder in graph order. Every build carries a monotonic generation: starting
 * a new build (or cancelling) supersedes the in-flight one, so a stale chunk that
 * still fires performs no work, materializes no duplicate, and never completes.
 *
 * The first chunk runs synchronously inside `start()`: a small tree therefore
 * materializes eagerly (no empty first frame), while a large tree does bounded
 * work up front and defers the rest through `scheduleChunk`.
 */
export class AccessibilityBuildScheduler {
  private readonly now: () => number;
  private readonly scheduleChunk: (run: () => void) => void;
  private readonly chunkBudgetMs: number;

  private generation = 0;
  private plan: AccessibilityBuildPlan | null = null;
  private stack: Visit[] = [];
  private visited = new Set<string>();
  private active = false;

  constructor(options: AccessibilityBuildSchedulerOptions) {
    this.now = options.now;
    this.scheduleChunk = options.scheduleChunk;
    this.chunkBudgetMs = options.chunkBudgetMs ?? ACCESSIBILITY_CHUNK_BUDGET_MS;
  }

  /** True while a build is materializing across chunks. */
  get running(): boolean {
    return this.active;
  }

  /** Begin (or restart) a build, superseding any in-flight one. */
  start(plan: AccessibilityBuildPlan): void {
    const generation = ++this.generation;
    this.plan = plan;
    this.visited = new Set();
    this.stack = this.buildInitialStack(plan);
    this.active = true;
    this.runChunk(generation);
  }

  /** True once the live build has visited `id` (or was told it is shown). */
  hasVisited(id: string): boolean {
    return this.active && this.visited.has(id);
  }

  /** Another writer showed `id` with its whole subtree; the build skips it. */
  markVisited(id: string): void {
    if (this.active) this.visited.add(id);
  }

  /**
   * `id` now sits under `parentId`, which this build has already expanded (or at
   * the root), so no pending listing reaches it there: list it again.
   */
  revisit(id: string, parentId: string | null): void {
    if (this.active && !this.visited.has(id)) this.stack.push({ id, parentId });
  }

  /** Another writer removed `ids`; the build may reach them again where they now are. */
  forget(ids: Iterable<string>): void {
    if (!this.active) return;
    for (const id of ids) this.visited.delete(id);
  }

  /** Cancel the in-flight build; no further chunk or `onComplete` fires. */
  cancel(): void {
    this.generation++;
    this.active = false;
    this.plan = null;
    this.stack = [];
    this.visited = new Set();
  }

  /**
   * Priority-first DFS frontier. Root branches containing a priority node come
   * first (in graph order), then the rest (in graph order). The frontier is
   * reversed because the DFS pops LIFO, so the first entry is visited first.
   */
  private buildInitialStack(plan: AccessibilityBuildPlan): Visit[] {
    const priorityRoots = this.resolvePriorityRoots(plan);
    const priorityFrontier: Visit[] = [];
    const rest: Visit[] = [];
    for (const id of plan.scene.getRootIds()) {
      const visit = { id, parentId: null };
      if (priorityRoots.has(id)) priorityFrontier.push(visit);
      else rest.push(visit);
    }
    return [...priorityFrontier, ...rest].reverse();
  }

  /** Walk each priority id up its parent links to the owning root branch. */
  private resolvePriorityRoots(plan: AccessibilityBuildPlan): Set<string> {
    const roots = new Set<string>();
    for (const id of plan.priorityIds) {
      let current: string | null = id;
      const seen = new Set<string>();
      while (current !== null && !seen.has(current)) {
        seen.add(current);
        const parent = plan.scene.getParentId(current);
        if (parent === null) break;
        current = parent;
      }
      if (current !== null) roots.add(current);
    }
    return roots;
  }

  private runChunk(generation: number): void {
    if (generation !== this.generation) return;
    const plan = this.plan;
    if (!plan) return;

    const started = this.now();
    plan.beforeChunk?.();
    if (generation !== this.generation || this.plan !== plan) return;
    let materializedThisChunk = 0;
    while (this.stack.length > 0) {
      // Yield once the budget is spent, but only after at least one node this
      // chunk, so a coarse clock (or a single expensive node) can never starve
      // forward progress. One node is the smallest indivisible unit of work.
      if (
        materializedThisChunk > 0 &&
        this.now() - started >= this.chunkBudgetMs
      ) {
        this.scheduleChunk(() => this.runChunk(generation));
        return;
      }

      const visit = this.stack.pop();
      if (!visit || this.visited.has(visit.id)) continue;
      const { id, parentId } = visit;
      // A node moved since it was listed is visited from its current parent.
      if (plan.scene.getParentId(id) !== parentId) continue;
      this.visited.add(id);
      materializedThisChunk++;

      const shown = plan.materialize(id);
      if (shown === 'defer') this.visited.delete(id);
      if (shown !== true) continue; // hidden → skip subtree
      const children = plan.scene.getChildIds(id);
      for (let i = children.length - 1; i >= 0; i--) {
        const child = children[i];
        if (child !== undefined) this.stack.push({ id: child, parentId: id });
      }
    }

    this.active = false;
    this.plan = null;
    plan.onComplete();
  }
}
