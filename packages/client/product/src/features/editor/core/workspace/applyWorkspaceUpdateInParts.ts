import type {
  DepartureHandle,
  LandingHandle,
  LandingPort,
} from '@repo/renderer';
import {
  createWorkspaceUpdateParts,
  workspaceUpdatePartsIfLarge,
  type WorkspaceDoc,
  type WorkspaceUpdateParts,
} from '@repo/workspace';
import { yieldToHost } from '@/shared/mainThreadWriteSlices';
import { getLiveDocumentCanvasSessions } from './currentMainCanvasSession';
import {
  beginWorkspaceCanonicalApply,
  type WorkspaceCanonicalCommit,
} from './workspaceCanonicalActivity';

/** A live write this large is integrated over several tasks, a part per budget. */
const PARTED_APPLY_MIN_BYTES = 64 * 1024;
/** Small fields can still create hundreds of entries for the scene observers. */
const PARTED_APPLY_MIN_STRUCTS = 128;
/** Main-thread time one task may spend integrating parts of a live write. */
const PART_BUDGET_MS = 4;
/**
 * One slice of a write in a hidden tab, or one closing: nobody sees it
 * presented, but input and timers still run between slices.
 */
const UNPRESENTED_SLICE_MS = 50;
/** What one part should cost; part sizes follow the cost measured so far. */
const PART_TARGET_MS = 2;
// The first partition has no measured cost yet. On an empty page 256 structs
// took 18 ms including scene observers, before the next task could adapt.
const PART_STRUCTS = { initial: 32, min: 16, max: 4096 } as const;

/**
 * The parts of a live write large enough to integrate across tasks, or `null`
 * to apply it whole. A small update is decoded here, once, for its parts.
 */
export function partedWorkspaceUpdate(
  document: WorkspaceDoc,
  update: Uint8Array,
): WorkspaceUpdateParts | null {
  return update.byteLength >= PARTED_APPLY_MIN_BYTES
    ? createWorkspaceUpdateParts(document.ydoc, update)
    : workspaceUpdatePartsIfLarge(
        document.ydoc,
        update,
        PARTED_APPLY_MIN_STRUCTS,
      );
}

export interface PartedWorkspaceApply {
  readonly done: Promise<void>;
  /**
   * Integrate what is left in larger slices: nobody will see it presented.
   * `done` still settles once it has landed.
   */
  hurry(): void;
}

/** A document destroyed while a write it accepted was still integrating. */
export class WorkspaceDestroyedDuringApplyError extends Error {
  constructor() {
    super('WORKSPACE_DESTROYED_DURING_APPLY');
  }
}

/** A write the document received and has not finished integrating. */
interface DocumentWrite {
  readonly done: Promise<unknown>;
  /** Some of it is in the document and the rest is not, nor its head. */
  integrating: boolean;
}

// The one registry of a document's unfinished writes, in arrival order.
const documentWrites = new WeakMap<WorkspaceDoc, Set<DocumentWrite>>();

function trackWrite(
  document: WorkspaceDoc,
  done: Promise<unknown>,
): DocumentWrite {
  const write: DocumentWrite = { done, integrating: false };
  const writes = documentWrites.get(document) ?? new Set<DocumentWrite>();
  documentWrites.set(document, writes);
  writes.add(write);
  const release = () => {
    writes.delete(write);
    if (writes.size === 0 && documentWrites.get(document) === writes)
      documentWrites.delete(document);
  };
  done.then(release, release);
  return write;
}

/**
 * Registers a write a document received but integrates later, once the writes
 * queued before it have landed. `done` settles when it has.
 */
export function trackWorkspaceWrite(
  document: WorkspaceDoc,
  done: Promise<unknown>,
): void {
  trackWrite(document, done);
}

/**
 * Settles once every write `document` received BEFORE this call has landed and
 * published its head, at a moment no write is half-integrated; `undefined` when
 * none is pending. A write received later is waited for only if it has already
 * begun integrating then, so a stream of writes cannot hold a reader back.
 * Rejects as a write it waits for does.
 */
export function workspaceWritesLanded(
  document: WorkspaceDoc,
): Promise<void> | undefined {
  return writesEnded(document, (done) => Promise.all(done));
}

/**
 * The same moment as {@link workspaceWritesLanded}, reached whether or not
 * the writes succeed: every write received before has ended, and none is
 * half-integrated. Never rejects.
 */
export function workspaceWritesSettled(
  document: WorkspaceDoc,
): Promise<void> | undefined {
  return writesEnded(document, (done) => Promise.allSettled(done));
}

type AwaitAll = (done: Promise<unknown>[]) => Promise<unknown>;

function writesEnded(
  document: WorkspaceDoc,
  all: AwaitAll,
): Promise<void> | undefined {
  const writes = documentWrites.get(document);
  if (!writes || writes.size === 0) return undefined;
  return all([...writes].map((write) => write.done)).then(() =>
    noWriteIntegrating(document, all),
  );
}

// Parts run in their own tasks, so after a write lands its successor has not
// begun yet; only writes overlapping from two sources are found midway here.
function noWriteIntegrating(
  document: WorkspaceDoc,
  all: AwaitAll,
): Promise<void> | void {
  const midway = [...(documentWrites.get(document) ?? [])].filter(
    (write) => write.integrating,
  );
  if (midway.length === 0) return;
  return all(midway.map((write) => write.done)).then(() =>
    noWriteIntegrating(document, all),
  );
}

/**
 * Integrates a live write across tasks, presenting its canonical commit once.
 * The caller owns the document until `done` settles; destroying it earlier
 * stops the write and rejects `done`.
 */
export function applyWorkspaceUpdateInParts({
  document,
  parts,
  origin,
  commit,
  settled,
  applied,
}: {
  document: WorkspaceDoc;
  parts: WorkspaceUpdateParts;
  origin: object;
  commit: WorkspaceCanonicalCommit;
  settled?: () => void;
  applied?: () => void;
}): PartedWorkspaceApply {
  const observation = beginWorkspaceCanonicalApply(document, commit);
  const releaseCompaction = document.deferJournalCompaction();
  // The canvas stages what the write adds as one landing, shown once it is
  // all in, and takes what it removes off at once while it is removed.
  const landings = new Map<string, Map<LandingPort, LandingHandle>>();
  const canvasPorts = () =>
    getLiveDocumentCanvasSessions(document).flatMap((session) => {
      const port = session.getEngine()?.landings;
      return port ? [port] : [];
    });
  const departures: DepartureHandle[] = [];
  const releaseCanvas = (landingsEnd: (landing: LandingHandle) => void) => {
    for (const page of landings.values())
      for (const landing of page.values()) landingsEnd(landing);
    for (const departure of departures.splice(0)) departure.end();
  };
  const claim = (
    ports: readonly LandingPort[],
    touched: ReadonlyMap<string, string[]>,
  ) => {
    for (const [pageId, touchedIds] of touched) {
      const current = document.getPage(pageId);
      if (!current?.isSceneGraphLoaded) continue;
      const graph = current.sceneGraph;
      const ids = touchedIds.filter((id) => graph.getNode(id) !== undefined);
      if (ids.length === 0) continue;
      let page = landings.get(pageId);
      if (!page) {
        page = new Map();
        landings.set(pageId, page);
      }
      for (const port of ports) {
        let landing = page.get(port);
        if (!landing) {
          landing = port.beginLanding({ pageId });
          if (landing.inert) continue;
          page.set(port, landing);
        }
        landing.claim(ids);
      }
    }
  };
  let minStructs: number = PART_STRUCTS.initial;
  // Yjs integrates a part before its observers run, so an observer's throw
  // loses nothing: the rest still lands, and the error is reported at the end.
  let observerFailure: { error: unknown } | undefined;
  let finished = false;
  let hurried = false;
  let settle!: () => void;
  let fail!: (error: unknown) => void;
  const done = new Promise<void>((resolve, reject) => {
    settle = resolve;
    fail = reject;
  });
  const write = trackWrite(document, done);
  // Every release runs whatever an earlier one throws: a destroyed document
  // must not keep its landings or its deferred compaction.
  const end = (release: () => void) => {
    if (finished) return;
    finished = true;
    document.ydoc.off('destroy', onDestroy);
    try {
      settled?.();
    } catch (error) {
      // The owner's own failure must not leave the write half-released.
      console.error('[parted apply] settling the write failed', error);
    } finally {
      try {
        releaseCompaction?.();
      } finally {
        release();
      }
    }
  };
  const abort = (error: unknown) => {
    try {
      end(() => {
        try {
          releaseCanvas((landing) => landing.cancel());
        } finally {
          observation.abandon();
        }
      });
    } finally {
      fail(error);
    }
  };
  function onDestroy() {
    if (!finished) abort(new WorkspaceDestroyedDuringApplyError());
  }
  document.ydoc.on('destroy', onDestroy);
  const run = (budgetMs: number): void => {
    if (finished) return;
    write.integrating = true;
    try {
      const deadline = performance.now() + budgetMs;
      const ports = canvasPorts();
      const touched = new Map<string, string[]>();
      let spent = false;
      // One presentation step per task, however many parts fit in it.
      observation.step(
        () => {
          for (;;) {
            const started = performance.now();
            const part = parts.next(minStructs);
            if (part === null) {
              spent = true;
              return;
            }
            if (part.removedRoots)
              for (const [pageId, rootIds] of part.removedRoots)
                for (const port of ports)
                  departures.push(port.beginDeparture({ pageId, rootIds }));
            if (part.apply) {
              try {
                part.apply(origin);
              } catch (error) {
                if (finished) throw error;
                observerFailure ??= { error };
              }
              const ms = performance.now() - started;
              // Paced by the work the part did, which can exceed what was
              // asked where one node's writes span further. At most double:
              // a cheap part says little about the next one.
              if (ms > 0)
                minStructs = Math.min(
                  PART_STRUCTS.max,
                  minStructs * 2,
                  Math.max(
                    PART_STRUCTS.min,
                    Math.round(
                      ((part.size ?? minStructs) * PART_TARGET_MS) / ms,
                    ),
                  ),
                );
            }
            if (performance.now() >= deadline) return;
          }
        },
        ports.length === 0
          ? undefined
          : (pageId, ids) => {
              let list = touched.get(pageId);
              if (!list) {
                list = [];
                touched.set(pageId, list);
              }
              for (const id of ids) list.push(id);
            },
      );
      if (ports.length > 0) claim(ports, touched);
      if (spent) {
        end(() => {
          releaseCanvas((landing) => landing.end());
          observation.finish();
          applied?.();
        });
        if (observerFailure) fail(observerFailure.error);
        else settle();
        return;
      }
      schedule();
    } catch (error) {
      abort(error);
    }
  };
  // Paced only for a document someone may see: a hidden or closing one
  // presents nothing, and a task message is what the host still runs there.
  const schedule = () => {
    yieldToHost().then(() =>
      run(hurried || documentHidden() ? UNPRESENTED_SLICE_MS : PART_BUDGET_MS),
    );
  };
  // The work that admitted the update and the first integration slice need
  // separate turns, just like successive slices of the same update.
  schedule();
  return {
    done,
    hurry: () => {
      hurried = true;
    },
  };
}

function documentHidden(): boolean {
  return globalThis.document?.visibilityState === 'hidden';
}
