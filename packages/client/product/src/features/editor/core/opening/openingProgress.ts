import { getOptionalClientHost } from '@/platform/clientHostRegistry';

/**
 * How far opening a file has come, measured rather than guessed.
 *
 * Opening a file passes the same milestones every time. Each one is MARKED
 * where it happens (the document acquisition, the canvas engine) so the
 * loading bar stands exactly on the last milestone reached and is full only
 * once the editor's canvas has painted the file.
 *
 * Between two milestones the bar moves on its own, toward the next one, at the
 * pace that same stretch took the last time this file was opened on this
 * device. The thread is often blocked for seconds inside a stretch (the
 * document's own decode), so the bar is driven as a compositor animation from
 * a start, a target and a duration, never by JavaScript frame by frame.
 */

/** The milestones, in order. Reaching the last one means the file is open. */
export const OPENING_MILESTONES = [
  /** The document starts loading. A local preview can still be in flight. */
  'document',
  /** The document is loaded in memory. */
  'document-loaded',
  /** The canvas engine starts. */
  'engine',
  /** The canvas engine holds the scene. */
  'engine-ready',
  /** The canvas has painted the file. */
  'painted',
] as const;

export type OpeningMilestone = (typeof OPENING_MILESTONES)[number];

/**
 * How long each stretch up to a milestone took when nothing is known about the
 * file yet, in ms. Only proportions matter until the first real measurement:
 * the bar never passes a milestone it has not reached.
 */
const DEFAULT_STRETCH_MS: readonly number[] = [400, 1500, 900, 600, 1200];

/** Share of a stretch the bar covers on its own before its milestone arrives. */
export const STRETCH_LEAD = 0.92;

/** Files whose measured stretches this device keeps. */
const MEASURED_FILES_KEPT = 32;
const STORAGE_KEY = 'crystal:opening-stretches';

export interface OpeningProgress {
  /** Fraction of the bar the last reached milestone stands for (0..1). */
  readonly reached: number;
  /** Fraction of the next milestone, or 1 once the file is open. */
  readonly next: number;
  /** When the last milestone was reached (`performance.now()` clock). */
  readonly reachedAt: number;
  /** How long the stretch to the next milestone is expected to take, in ms. */
  readonly expectedMs: number;
  /** The file is open. */
  readonly done: boolean;
}

interface Opening {
  readonly stretches: readonly number[];
  readonly marks: number[];
  readonly startedAt: number;
  progress: OpeningProgress;
}

const openings = new Map<string, Opening>();
const listeners = new Map<
  string,
  Set<(progress: OpeningProgress | null) => void>
>();

const now = () => performance.now();

function readMeasured(): Record<string, number[]> {
  try {
    const parsed: unknown = JSON.parse(
      globalThis.localStorage?.getItem(STORAGE_KEY) ?? '{}',
    );
    return parsed && typeof parsed === 'object'
      ? (parsed as Record<string, number[]>)
      : {};
  } catch {
    return {};
  }
}

function measuredStretches(workspaceId: string): readonly number[] {
  const measured = readMeasured()[workspaceId];
  return Array.isArray(measured) &&
    measured.length === OPENING_MILESTONES.length &&
    measured.every((ms) => Number.isFinite(ms) && ms >= 0)
    ? measured
    : DEFAULT_STRETCH_MS;
}

function keepMeasured(workspaceId: string, stretches: number[]): void {
  try {
    const measured = readMeasured();
    delete measured[workspaceId];
    const kept = Object.entries(measured).slice(-(MEASURED_FILES_KEPT - 1));
    kept.push([workspaceId, stretches.map((ms) => Math.round(ms))]);
    globalThis.localStorage?.setItem(
      STORAGE_KEY,
      JSON.stringify(Object.fromEntries(kept)),
    );
  } catch {
    // A pace that cannot be kept only means the next bar uses the defaults.
  }
}

function progressOf(opening: Opening, at: number): OpeningProgress {
  const total = opening.stretches.reduce((sum, ms) => sum + ms, 0) || 1;
  const reachedCount = opening.marks.length;
  let reached = 0;
  for (let index = 0; index < reachedCount; index++)
    reached += opening.stretches[index]! / total;
  const done = reachedCount === OPENING_MILESTONES.length;
  const nextStretch = done ? 0 : opening.stretches[reachedCount]!;
  return {
    reached: done ? 1 : Math.min(reached, 1),
    next: done ? 1 : Math.min(reached + nextStretch / total, 1),
    reachedAt: at,
    expectedMs: nextStretch,
    done,
  };
}

function notify(workspaceId: string, progress: OpeningProgress | null): void {
  for (const listener of [...(listeners.get(workspaceId) ?? [])])
    listener(progress);
}

/** A new attempt to open `workspaceId` starts; any earlier one is forgotten. */
export function beginOpening(workspaceId: string): void {
  getOptionalClientHost()?.cancelCanvasCleanup?.();
  const at = now();
  const opening: Opening = {
    stretches: measuredStretches(workspaceId),
    marks: [],
    startedAt: at,
    progress: {
      reached: 0,
      next: 0,
      reachedAt: at,
      expectedMs: 0,
      done: false,
    },
  };
  opening.progress = progressOf(opening, at);
  openings.set(workspaceId, opening);
  notify(workspaceId, opening.progress);
}

/**
 * `milestone` was reached while opening `workspaceId`. Marks outside an
 * opening (the engine restarting on a page switch long after the file opened)
 * and marks out of order are ignored.
 */
export function markOpening(
  workspaceId: string,
  milestone: OpeningMilestone,
): void {
  const opening = openings.get(workspaceId);
  if (!opening) return;
  const index = OPENING_MILESTONES.indexOf(milestone);
  if (index !== opening.marks.length) return;
  const at = now();
  opening.marks.push(at);
  opening.progress = progressOf(opening, at);
  if (opening.progress.done) {
    keepMeasured(
      workspaceId,
      opening.marks.map(
        (mark, i) =>
          mark - (i === 0 ? opening.startedAt : opening.marks[i - 1]!),
      ),
    );
    openings.delete(workspaceId);
  }
  notify(workspaceId, opening.progress);
}

/** The attempt to open `workspaceId` ended before the file opened. */
export function abandonOpening(workspaceId: string): void {
  if (!openings.delete(workspaceId)) return;
  notify(workspaceId, null);
}

/**
 * Where opening `workspaceId` stands: `null` when no opening is under way;
 * none has begun, or the file is open (the last notice carries `done`).
 */
export function getOpeningProgress(
  workspaceId: string,
): OpeningProgress | null {
  return openings.get(workspaceId)?.progress ?? null;
}

/**
 * Called whenever opening `workspaceId` moves: a new progress at each
 * milestone (the last one `done`), or `null` when the attempt was abandoned.
 */
export function subscribeOpeningProgress(
  workspaceId: string,
  listener: (progress: OpeningProgress | null) => void,
): () => void {
  let set = listeners.get(workspaceId);
  if (!set) listeners.set(workspaceId, (set = new Set()));
  set.add(listener);
  return () => {
    set.delete(listener);
    if (set.size === 0) listeners.delete(workspaceId);
  };
}

/**
 * Calls `run` once opening `workspaceId` no longer needs the thread: the canvas
 * has painted the file, or the attempt ended without it. At once when no
 * opening is under way. The returned function takes the call back.
 */
export function afterOpening(
  workspaceId: string,
  run: () => void,
): () => void {
  if (!openings.has(workspaceId)) {
    run();
    return () => {};
  }
  const stop = subscribeOpeningProgress(workspaceId, (progress) => {
    if (progress && !progress.done) return;
    stop();
    run();
  });
  return stop;
}

/**
 * Where the bar should be drawn at `at`: the reached milestone plus the share
 * of its stretch the expected pace has covered, never past `STRETCH_LEAD` of
 * it; the bar waits for the milestone rather than run ahead of it.
 */
export function openingBarPosition(
  progress: OpeningProgress,
  at: number,
): number {
  if (progress.done) return 1;
  const elapsed = Math.max(0, at - progress.reachedAt);
  const covered =
    progress.expectedMs > 0 ? Math.min(1, elapsed / progress.expectedMs) : 1;
  return (
    progress.reached +
    (progress.next - progress.reached) * STRETCH_LEAD * covered
  );
}

/** Forget every opening and listener. Tests only. */
export function resetOpeningProgressForTests(): void {
  openings.clear();
  listeners.clear();
}
