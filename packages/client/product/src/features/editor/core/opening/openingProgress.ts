/**
 * How far opening a file has come, measured rather than guessed.
 *
 * Opening a file passes the same milestones every time. Each one is MARKED
 * where it happens — the document acquisition, the canvas engine — so the
 * loading bar stands exactly on the last milestone reached and is full only
 * once the editor's canvas has painted the file.
 *
 * Between two milestones the bar moves on its own, toward the next one, at the
 * pace that same stretch took the last time this file was opened on this
 * device. The thread is often blocked for seconds inside a stretch (the
 * document's own decode), so the bar is driven as a compositor animation from
 * a start, a target and a duration — never by JavaScript frame by frame.
 */

/** The milestones, in order. Reaching the last one means the file is open. */
export const OPENING_MILESTONES = [
  /** The document starts loading (the last picture, if any, is on screen). */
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
  /** What the wait is for, when it is more than opening (`Importing e2e.com…`). */
  readonly note?: string;
}

/**
 * Work that has to finish before the file can open at all — a web page being
 * imported into it — shown as the first stretches of the same bar.
 */
export interface OpeningPrelude {
  /** Names the prelude's measured pace (`web-import`), shared by every file. */
  readonly kind: string;
  /** Its milestones, in order, each with the stretch it takes when nothing is measured. */
  readonly milestones: readonly {
    readonly name: string;
    readonly defaultMs: number;
  }[];
  readonly note?: string;
}

interface Opening {
  readonly milestones: readonly string[];
  readonly stretches: readonly number[];
  readonly marks: number[];
  readonly startedAt: number;
  readonly prelude?: OpeningPrelude;
  /** The file's own opening has taken over from the prelude. */
  joined: boolean;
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

function measuredStretches(
  key: string,
  defaults: readonly number[],
): readonly number[] {
  const measured = readMeasured()[key];
  return Array.isArray(measured) &&
    measured.length === defaults.length &&
    measured.every((ms) => Number.isFinite(ms) && ms >= 0)
    ? measured
    : defaults;
}

const preludeKey = (prelude: OpeningPrelude) => `prelude:${prelude.kind}`;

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
  const done = reachedCount === opening.milestones.length;
  const nextStretch = done ? 0 : opening.stretches[reachedCount]!;
  return {
    reached: done ? 1 : Math.min(reached, 1),
    next: done ? 1 : Math.min(reached + nextStretch / total, 1),
    reachedAt: at,
    expectedMs: nextStretch,
    done,
    ...(opening.prelude?.note ? { note: opening.prelude.note } : {}),
  };
}

function notify(workspaceId: string, progress: OpeningProgress | null): void {
  for (const listener of [...(listeners.get(workspaceId) ?? [])])
    listener(progress);
}

const preludeDone = (opening: Opening) =>
  opening.marks.length >= (opening.prelude?.milestones.length ?? 0);

/**
 * A new attempt to open `workspaceId` starts; any earlier one is forgotten.
 *
 * With a `prelude`, the bar first stands for that work, then for the opening.
 * Until the prelude is done no other attempt replaces or abandons it (the
 * prelude may open the document itself to write it); the file's own attempt
 * that begins after it continues the same bar instead of starting a new one.
 */
export function beginOpening(
  workspaceId: string,
  options: { readonly prelude?: OpeningPrelude } = {},
): void {
  const existing = openings.get(workspaceId);
  if (existing?.prelude && !options.prelude) {
    if (preludeDone(existing)) existing.joined = true;
    return;
  }
  const at = now();
  const { prelude } = options;
  const opening: Opening = {
    milestones: [
      ...(prelude?.milestones.map((milestone) => milestone.name) ?? []),
      ...OPENING_MILESTONES,
    ],
    stretches: [
      ...(prelude
        ? measuredStretches(
            preludeKey(prelude),
            prelude.milestones.map((milestone) => milestone.defaultMs),
          )
        : []),
      ...measuredStretches(workspaceId, DEFAULT_STRETCH_MS),
    ],
    marks: [],
    startedAt: at,
    prelude,
    joined: false,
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
 * opening — the engine restarting on a page switch long after the file opened
 * — and marks out of order are ignored.
 */
export function markOpening(
  workspaceId: string,
  milestone: OpeningMilestone | (string & {}),
): void {
  const opening = openings.get(workspaceId);
  if (!opening) return;
  const index = opening.milestones.indexOf(milestone);
  if (index !== opening.marks.length) return;
  // The file's own milestones count once its own attempt has taken over.
  if (
    opening.prelude &&
    index >= opening.prelude.milestones.length &&
    !opening.joined
  )
    return;
  const at = now();
  opening.marks.push(at);
  opening.progress = progressOf(opening, at);
  if (opening.progress.done) {
    const stretches = opening.marks.map(
      (mark, i) => mark - (i === 0 ? opening.startedAt : opening.marks[i - 1]!),
    );
    const own = stretches.length - OPENING_MILESTONES.length;
    if (opening.prelude)
      keepMeasured(preludeKey(opening.prelude), stretches.slice(0, own));
    keepMeasured(workspaceId, stretches.slice(own));
    openings.delete(workspaceId);
  }
  notify(workspaceId, opening.progress);
}

/**
 * The attempt to open `workspaceId` ended before the file opened. An opening
 * still in its prelude is ended only by the prelude's owner (`prelude: true`).
 */
export function abandonOpening(
  workspaceId: string,
  options: { readonly prelude?: boolean } = {},
): void {
  const opening = openings.get(workspaceId);
  if (!opening) return;
  if (opening.prelude && !opening.joined && !options.prelude) return;
  openings.delete(workspaceId);
  notify(workspaceId, null);
}

/**
 * Where opening `workspaceId` stands: `null` when no opening is under way —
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
 * Where the bar should be drawn at `at`: the reached milestone plus the share
 * of its stretch the expected pace has covered, never past `STRETCH_LEAD` of
 * it — the bar waits for the milestone rather than run ahead of it.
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
