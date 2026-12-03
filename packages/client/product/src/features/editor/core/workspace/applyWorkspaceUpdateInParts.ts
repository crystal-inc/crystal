import type { DepartureHandle, LandingHandle, LandingPort } from '@repo/renderer';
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
 * The share of a frame interval left to the next frame's own work and input:
 * between frames, task slices run until the next frame is this close.
 */
const FRAME_RESERVE_SHARE = 0.35;
/**
 * The share of a frame interval the first slice after a frame always gets,
 * however long the frame's own work ran: a canvas busy every frame (an
 * animation, a gesture) still lets the write progress, a frame at a time.
 */
const FRAME_MIN_SLICE_SHARE = 0.125;
/** A frame interval is assumed until two frames measure it. */
const DEFAULT_FRAME_INTERVAL_MS = 1000 / 60;
/**
 * The display's interval is the shortest gap among this many recent frames:
 * a long frame or a skipped one lengthens a gap, never shortens it.
 */
const FRAME_INTERVAL_SAMPLES = 16;
/** Gaps outside this range are no display's interval. */
const FRAME_INTERVAL_RANGE_MS = { min: 4, max: 50 } as const;
/**
 * A visible WebKit view can stop issuing frames; a part waits no longer than
 * this for one before it runs from tasks until frames come again.
 */
const FRAME_DEADLINE_MS = 50;
/**
 * One slice of a write in a hidden tab, or one closing: no frames to share,
 * but input and timers still run between slices.
 */
const UNPRESENTED_SLICE_MS = 50;
/** What one part should cost; part sizes follow the cost measured so far. */
const PART_TARGET_MS = 2;
// The first partition has no measured cost yet. On an empty page 256 structs
// took 18 ms including scene observers, before the next task could adapt.
const PART_STRUCTS = { initial: 32, min: 16, max: 4096 } as const;
/** What a struct is assumed to cost until a part measures it. */
const ASSUMED_STRUCT_MS = 18 / 256;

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
    : workspaceUpdatePartsIfLarge(document.ydoc, update, PARTED_APPLY_MIN_STRUCTS);
}

export interface PartedWorkspaceApply {
  readonly done: Promise<void>;
  /**
   * Integrate what is left without pacing it by frames, in larger slices:
   * nobody will see it presented. `done` still settles once it has landed.
   */
  hurry(): void;
}

/** How a parted write ended: every part in, or stopped with some of it in. */
export type PartedApplyOutcome =
  | { readonly kind: 'applied' }
  | { readonly kind: 'aborted'; readonly error: unknown };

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
  settled?: (outcome: PartedApplyOutcome) => void;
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
  const claim = (ports: readonly LandingPort[], touched: ReadonlyMap<string, string[]>) => {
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
  // Bounds a part by what is left of its slice, measured from the last part.
  let structMs = ASSUMED_STRUCT_MS;
  let finished = false;
  let hurried = false;
  let frame: number | undefined;
  let frameDeadline: ReturnType<typeof setTimeout> | undefined;
  let onVisibility: (() => void) | undefined;
  // The last frame's start on the performance clock and the interval measured
  // between frames; the first task after a frame then sets when the next one
  // is due, which bounds the slices until it.
  let frameStart = Number.NEGATIVE_INFINITY;
  let lastFrameTime: number | undefined;
  const frameGaps: number[] = [];
  let frameInterval = DEFAULT_FRAME_INTERVAL_MS;
  let nextFrameDue = Number.NEGATIVE_INFINITY;
  let frameSliceOwed = false;
  // The view issued no frame within the deadline: nothing is drawn to keep a
  // reserve for, so slices run from tasks until a frame comes again.
  let framesStalled = false;
  let taskQueued = false;
  const stopWaitingForFrame = () => {
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    if (frameDeadline !== undefined) clearTimeout(frameDeadline);
    frameDeadline = undefined;
    if (onVisibility)
      globalThis.document?.removeEventListener('visibilitychange', onVisibility);
    onVisibility = undefined;
  };
  let settle!: () => void;
  let fail!: (error: unknown) => void;
  const done = new Promise<void>((resolve, reject) => {
    settle = resolve;
    fail = reject;
  });
  const write = trackWrite(document, done);
  // Every release runs whatever an earlier one throws: a destroyed document
  // must not keep its landings or its deferred compaction.
  const end = (outcome: PartedApplyOutcome, release: () => void) => {
    if (finished) return;
    finished = true;
    stopWaitingForFrame();
    document.ydoc.off('destroy', onDestroy);
    try {
      settled?.(outcome);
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
      end({ kind: 'aborted', error }, () => {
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
            // A part fits what is left of the slice, at least the smallest
            // part: a short slice still lands one, never a far larger one.
            const asked = Math.min(
              minStructs,
              Math.max(PART_STRUCTS.min, Math.floor((deadline - started) / structMs)),
            );
            const part = parts.next(asked);
            if (part === null) {
              spent = true;
              return;
            }
            if (part.removedRoots)
              for (const [pageId, rootIds] of part.removedRoots)
                for (const port of ports)
                  departures.push(port.beginDeparture({ pageId, rootIds }));
            if (part.apply) {
              part.apply(origin);
              const ms = performance.now() - started;
              // Paced by the work the part did, which can exceed what was
              // asked where one node's writes span further. At most double:
              // a cheap part says little about the next one.
              const size = part.size ?? asked;
              if (ms > 0 && size > 0) {
                structMs = ms / size;
                minStructs = Math.min(
                  PART_STRUCTS.max,
                  minStructs * 2,
                  Math.max(PART_STRUCTS.min, Math.round((size * PART_TARGET_MS) / ms)),
                );
              }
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
        end({ kind: 'applied' }, () => {
          releaseCanvas((landing) => landing.end());
          observation.finish();
          applied?.();
        });
        settle();
        return;
      }
      schedule();
    } catch (error) {
      abort(error);
    }
  };
  // A hidden tab draws nothing, so its slices need leave nothing to frames.
  // A visible one keeps every frame's reserve, whatever canvas it draws:
  // another document's, a loading surface's, an editor booting.
  const unpresented = () => hurried || documentHidden();
  /** What is left for parts before the next frame's reserve. */
  const frameRoom = () =>
    nextFrameDue - frameInterval * FRAME_RESERVE_SHARE - performance.now();
  const paced = () => typeof requestAnimationFrame === 'function';
  // One task at a time: a frame arriving while one is queued only marks the
  // slice it owes, which that task then runs.
  const runTask = () => {
    if (taskQueued) return;
    taskQueued = true;
    yieldToHost().then(() => {
      taskQueued = false;
      if (finished) return;
      if (unpresented()) {
        frameSliceOwed = false;
        return run(UNPRESENTED_SLICE_MS);
      }
      if (!paced() || framesStalled) {
        frameSliceOwed = false;
        return run(PART_BUDGET_MS);
      }
      if (frameSliceOwed) {
        frameSliceOwed = false;
        // This task follows the frame's own work, however long it ran: the
        // next frame is due at the first interval boundary after now.
        const elapsed = performance.now() - frameStart;
        nextFrameDue =
          frameStart + (Math.floor(Math.max(0, elapsed) / frameInterval) + 1) * frameInterval;
        return run(
          Math.min(
            PART_BUDGET_MS,
            Math.max(frameInterval * FRAME_MIN_SLICE_SHARE, frameRoom()),
          ),
        );
      }
      const room = frameRoom();
      // The next frame's reserve has begun: wait for it.
      if (room <= 0) return schedule();
      run(Math.min(PART_BUDGET_MS, room));
    });
  };
  /** The display's interval: the shortest of the recent gaps between frames. */
  const learnInterval = (time: number) => {
    if (lastFrameTime !== undefined) {
      const gap = time - lastFrameTime;
      if (gap >= FRAME_INTERVAL_RANGE_MS.min && gap <= FRAME_INTERVAL_RANGE_MS.max) {
        frameGaps.push(gap);
        if (frameGaps.length > FRAME_INTERVAL_SAMPLES) frameGaps.shift();
        frameInterval = Math.min(...frameGaps);
      }
    }
    lastFrameTime = time;
  };
  const startFrame = (time: number) => {
    stopWaitingForFrame();
    framesStalled = false;
    learnInterval(time);
    // A frame's timestamp is when it began, which its callback follows.
    frameStart = Math.min(time, performance.now());
    frameSliceOwed = true;
    runTask();
  };
  const waitForFrame = () => {
    frame = requestAnimationFrame(startFrame);
    // Hidden while it waits, the frame never comes.
    onVisibility = () => {
      if (!documentHidden()) return;
      stopWaitingForFrame();
      schedule();
    };
    globalThis.document?.addEventListener('visibilitychange', onVisibility);
  };
  // A visible tab works in task slices between frames: the first after a
  // frame always gets a share of the interval, the rest run up to a reserve
  // before the next frame, so frames and input keep their time and the write
  // progresses on every frame. A hidden tab's slices run as tasks, which the
  // host does not throttle like timers.
  const schedule = () => {
    if (finished) return;
    if (unpresented() || !paced()) {
      runTask();
      return;
    }
    if (framesStalled) {
      // Watching for the frame that ends the stall, still working meanwhile.
      if (frame === undefined) waitForFrame();
      runTask();
      return;
    }
    if (frameRoom() > 0) {
      runTask();
      return;
    }
    waitForFrame();
    // A view that stops issuing frames while visible must not stall the
    // write. Its timer is no frame: neither the interval nor the grid of
    // frames is read from it.
    frameDeadline = setTimeout(() => {
      frameDeadline = undefined;
      lastFrameTime = undefined;
      framesStalled = true;
      runTask();
    }, FRAME_DEADLINE_MS);
  };
  // The work that admitted the update and the first integration slice need
  // separate turns, just like successive slices of the same update.
  schedule();
  return {
    done,
    hurry: () => {
      if (hurried || finished) return;
      hurried = true;
      if (frame === undefined) return;
      stopWaitingForFrame();
      schedule();
    },
  };
}

function documentHidden(): boolean {
  return globalThis.document?.visibilityState === 'hidden';
}
