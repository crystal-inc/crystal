// packages/renderer/__tests__/render-core/gpu/_fakeTimerQueryContext.ts
//
// A WebGL2 context stand-in for the timer-query channel.
//
// It exists for the disjoint case above all: `GPU_DISJOINT_EXT` fires when the
// GPU is interrupted, which no test can provoke on real hardware, so the only
// way to pin what the channel does about it is to hand it a context that says it
// happened. The same double covers the other two things a real GPU will not do
// on demand — a query that stays unavailable for a while, and a context loss.
import type {
  TimerQueryContext,
  TimerQueryHandle,
} from '../../../src/render-core/gpu/webglTimerQuery';

export const TIME_ELAPSED_EXT = 0x88bf;
export const GPU_DISJOINT_EXT = 0x8fbb;
const QUERY_RESULT_AVAILABLE = 0x9194;
const QUERY_RESULT = 0x9193;

interface FakeQuery {
  readonly id: number;
  ended: boolean;
  deleted: boolean;
  available: boolean;
  elapsedNs: number;
}

export interface FakeTimerQueryContextOptions {
  /** Expose the extension. `false` drives the fallback path. */
  readonly extension?: boolean;
  /** Results land only when a test says so. */
  readonly autoResolve?: boolean;
}

export class FakeTimerQueryContext implements TimerQueryContext {
  readonly QUERY_RESULT_AVAILABLE = QUERY_RESULT_AVAILABLE;
  readonly QUERY_RESULT = QUERY_RESULT;

  /** Every query ever created, in creation order. */
  readonly queries: FakeQuery[] = [];
  /** How many times the extension was asked for. */
  extensionRequests = 0;
  /** How many times `GPU_DISJOINT_EXT` was read — it clears on read. */
  disjointReads = 0;

  private readonly hasExtension: boolean;
  private readonly autoResolve: boolean;
  private nextId = 1;
  private activeTarget: number | null = null;
  private disjoint = false;
  private lost = false;

  constructor(options: FakeTimerQueryContextOptions = {}) {
    this.hasExtension = options.extension !== false;
    this.autoResolve = options.autoResolve !== false;
  }

  // ── test controls ─────────────────────────────────────────────────────────

  /** Raise the disjoint flag. The next read consumes and clears it. */
  raiseDisjoint(): void {
    this.disjoint = true;
  }

  loseContext(): void {
    this.lost = true;
  }

  /** Make an outstanding query answer with `elapsedNs`. */
  resolve(index: number, elapsedNs: number): void {
    const query = this.queries[index];
    if (!query) throw new Error(`no query at index ${index}`);
    query.available = true;
    query.elapsedNs = elapsedNs;
  }

  /** Queries created and not yet deleted. */
  liveQueries(): number {
    return this.queries.filter((query) => !query.deleted).length;
  }

  // ── TimerQueryContext ─────────────────────────────────────────────────────

  getExtension(name: string): unknown {
    this.extensionRequests += 1;
    if (!this.hasExtension) return null;
    if (name !== 'EXT_disjoint_timer_query_webgl2') return null;
    return { TIME_ELAPSED_EXT, GPU_DISJOINT_EXT };
  }

  getParameter(pname: number): unknown {
    if (pname === GPU_DISJOINT_EXT) {
      this.disjointReads += 1;
      const value = this.disjoint;
      this.disjoint = false;
      return value;
    }
    return null;
  }

  createQuery(): TimerQueryHandle | null {
    const query: FakeQuery = {
      id: this.nextId++,
      ended: false,
      deleted: false,
      available: false,
      elapsedNs: 0,
    };
    this.queries.push(query);
    return query;
  }

  deleteQuery(query: TimerQueryHandle | null): void {
    if (query) (query as FakeQuery).deleted = true;
  }

  beginQuery(target: number, query: TimerQueryHandle): void {
    if (this.activeTarget !== null) {
      throw new Error('a TIME_ELAPSED query is already active');
    }
    if ((query as FakeQuery).deleted) {
      throw new Error('beginQuery on a deleted query');
    }
    this.activeTarget = target;
  }

  endQuery(target: number): void {
    if (this.activeTarget !== target) {
      throw new Error('endQuery without a matching beginQuery');
    }
    this.activeTarget = null;
    const open = this.queries[this.queries.length - 1];
    if (open) {
      open.ended = true;
      if (this.autoResolve) {
        open.available = true;
        open.elapsedNs = 1_000_000; // 1 ms, unless a test overrides it
      }
    }
  }

  getQueryParameter(query: TimerQueryHandle, pname: number): unknown {
    const fake = query as FakeQuery;
    if (fake.deleted) throw new Error('getQueryParameter on a deleted query');
    if (pname === QUERY_RESULT_AVAILABLE) return fake.available;
    if (pname === QUERY_RESULT) return fake.elapsedNs;
    return null;
  }

  isContextLost(): boolean {
    return this.lost;
  }
}
