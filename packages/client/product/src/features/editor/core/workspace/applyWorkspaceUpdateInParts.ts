import * as Y from 'yjs';
import type { DepartureHandle, LandingHandle, LandingPort } from '@repo/renderer';
import {
  createWorkspaceUpdateParts,
  workspaceUpdateNeedsSlicing,
  type WorkspaceDoc,
} from '@repo/workspace';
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
/** What one part should cost; part sizes follow the cost measured so far. */
const PART_TARGET_MS = 2;
// The first partition has no measured cost yet. On an empty page 256 structs
// took 18 ms including scene observers, before the next task could adapt.
const PART_STRUCTS = { initial: 32, min: 16, max: 4096 } as const;

export function needsPartedWorkspaceApply(
  document: WorkspaceDoc,
  update: Uint8Array,
): boolean {
  return (
    update.byteLength >= PARTED_APPLY_MIN_BYTES ||
    workspaceUpdateNeedsSlicing(document.ydoc, update, PARTED_APPLY_MIN_STRUCTS)
  );
}

export interface PartedWorkspaceApply {
  readonly done: Promise<void>;
  finishNow(): void;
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
  const writes = documentWrites.get(document);
  if (!writes || writes.size === 0) return undefined;
  return Promise.all([...writes].map((write) => write.done)).then(() =>
    noWriteIntegrating(document),
  );
}

// Parts run in their own tasks, so after a write lands its successor has not
// begun yet; only writes overlapping from two sources are found midway here.
function noWriteIntegrating(document: WorkspaceDoc): Promise<void> | void {
  const midway = [...(documentWrites.get(document) ?? [])].filter(
    (write) => write.integrating,
  );
  if (midway.length === 0) return;
  return Promise.all(midway.map((write) => write.done)).then(() =>
    noWriteIntegrating(document),
  );
}

/** Integrates a live write across tasks, presenting its canonical commit once. */
export function applyWorkspaceUpdateInParts({
  document,
  update,
  origin,
  commit,
  isCancelled,
  settled,
  applied,
}: {
  document: WorkspaceDoc;
  update: Uint8Array;
  origin: object;
  commit: WorkspaceCanonicalCommit;
  isCancelled?: () => boolean;
  settled?: () => void;
  applied?: () => void;
}): PartedWorkspaceApply {
  const parts = createWorkspaceUpdateParts(document.ydoc, update);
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
  const claim = (step: () => void) => {
    const ports = canvasPorts();
    if (ports.length === 0) {
      step();
      return;
    }
    const touched = new Map<string, string[]>();
    const stops = document
      .getPages()
      .filter((page) => page.isSceneGraphLoaded)
      .map((page) =>
        page.sceneGraph.subscribeAll((ids) => {
          const list = touched.get(page.id) ?? [];
          for (const id of ids) list.push(id);
          touched.set(page.id, list);
        }),
      );
    try {
      step();
    } finally {
      for (const stop of stops) stop();
    }
    for (const [pageId, touchedIds] of touched) {
      const current = document.getPage(pageId);
      if (!current?.isSceneGraphLoaded) continue;
      const graph = current.sceneGraph;
      const ids = touchedIds.filter((id) => graph?.getNode(id) !== undefined);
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
  let finished = false;
  let scheduled: ReturnType<typeof setTimeout> | undefined;
  let settle!: () => void;
  let fail!: (error: unknown) => void;
  const done = new Promise<void>((resolve, reject) => {
    settle = resolve;
    fail = reject;
  });
  const write = trackWrite(document, done);
  const end = () => {
    if (finished) return;
    finished = true;
    if (scheduled !== undefined) clearTimeout(scheduled);
    try {
      settled?.();
    } finally {
      releaseCompaction?.();
    }
  };
  const run = (budgetMs: number): void => {
    if (finished) return;
    write.integrating = true;
    try {
      const deadline = performance.now() + budgetMs;
      for (;;) {
        if (isCancelled?.()) {
          end();
          releaseCanvas((landing) => landing.cancel());
          settle();
          return;
        }
        const started = performance.now();
        const part = parts.next(minStructs);
        if (part === null) {
          end();
          releaseCanvas((landing) => landing.end());
          observation.finish();
          applied?.();
          settle();
          return;
        }
        if (part.removedRoots) {
          const ports = canvasPorts();
          for (const [pageId, rootIds] of part.removedRoots)
            for (const port of ports)
              departures.push(port.beginDeparture({ pageId, rootIds }));
        }
        const update = part.update;
        if (update)
          claim(() =>
            observation.step(() =>
              Y.applyUpdate(document.ydoc, update, origin),
            ),
          );
        const ms = performance.now() - started;
        // At most double: a cheap part says little about the next one, and
        // a part that only prepared says nothing about applying.
        if (update && ms > 0)
          minStructs = Math.min(
            PART_STRUCTS.max,
            minStructs * 2,
            Math.max(
              PART_STRUCTS.min,
              Math.round((minStructs * PART_TARGET_MS) / ms),
            ),
          );
        if (performance.now() >= deadline) break;
      }
      scheduled = setTimeout(() => run(PART_BUDGET_MS), 0);
    } catch (error) {
      try {
        end();
        releaseCanvas((landing) => landing.cancel());
      } finally {
        fail(error);
      }
    }
  };
  const handle = { done, finishNow: () => run(Infinity) };
  // The work that admitted the update and the first integration slice need
  // separate turns, just like successive slices of the same update.
  scheduled = setTimeout(() => run(PART_BUDGET_MS), 0);
  return handle;
}
