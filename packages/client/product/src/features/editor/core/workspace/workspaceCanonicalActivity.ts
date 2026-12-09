import { componentNodeAddressKey } from '@repo/engine/scene';
import { devTrace, getDevTraceStore, measureDevWork } from '@repo/shared';
import type { WorkspaceDoc } from '@repo/workspace';
import type { RealtimeAuthor } from '@repo/api-contracts';

export interface WorkspaceCanonicalActivity {
  /** `abandoned` ends a commit whose apply stopped midway: nothing follows it. */
  readonly phase: 'before' | 'applied' | 'abandoned';
  readonly generation: number;
  readonly serverSequence: number;
  readonly stateHash: string;
  readonly author?: RealtimeAuthor;
  readonly nodeIds: readonly string[];
  readonly targets?: readonly { pageId: string; nodeId: string }[];
  readonly delivery: 'live' | 'reconcile' | 'backfill';
}
export type WorkspaceCanonicalCommit = Pick<
  WorkspaceCanonicalActivity,
  'generation' | 'serverSequence' | 'stateHash' | 'author'
>;
// Activity decorates only a bounded sample of a canonical commit.
const ACTIVITY_SAMPLE = { maxInstances: 4096, maxAncestorVisits: 32768 };
type Listener = (activity: WorkspaceCanonicalActivity) => void;
type ListenerOrder = 'presentation' | 'after-presentation';
type DocumentObservers = Record<ListenerOrder, Set<Listener>>;
// Listener registry, weakly owned by the exact document acquisition, not a cache.
const observers = new WeakMap<WorkspaceDoc, DocumentObservers>();

export function subscribeWorkspaceCanonicalActivity(
  document: WorkspaceDoc,
  listener: Listener,
  order: ListenerOrder = 'presentation',
): () => void {
  let entry = observers.get(document);
  if (!entry) {
    entry = { presentation: new Set(), 'after-presentation': new Set() };
    observers.set(document, entry);
  }
  const listeners = entry[order];
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (
      entry.presentation.size === 0 &&
      entry['after-presentation'].size === 0 &&
      observers.get(document) === entry
    ) {
      observers.delete(document);
    }
  };
}

/** Decorative observers must never reject or delay a canonical document operation. */
export function publishWorkspaceCanonicalActivity(
  document: WorkspaceDoc,
  activity: WorkspaceCanonicalActivity,
): void {
  const entry = observers.get(document);
  if (!entry) return;
  // All views need their reveal deadlines before a store releases committed outlines.
  for (const listener of [
    ...entry.presentation,
    ...entry['after-presentation'],
  ]) {
    try {
      listener(activity);
    } catch (error) {
      console.error('[agent canvas activity] observer failed', error);
    }
  }
}

/** The document mutation stays synchronous. Only its visual presentation can be delayed. */
export function observeWorkspaceCanonicalApply(
  document: WorkspaceDoc,
  commit: WorkspaceCanonicalCommit,
  apply: () => void,
): void {
  const observation = beginWorkspaceCanonicalApply(document, commit);
  observation.step(apply);
  observation.finish();
}

/** Hears the nodes a page's graph reports changed during a step. */
export type WorkspaceStepChanges = (
  pageId: string,
  nodeIds: Iterable<string>,
) => void;

/** One canonical commit applied in one or more synchronous steps, presented once. */
export interface WorkspaceCanonicalApply {
  /** `changes`, when given, hears what the step changes, through the same listeners. */
  step(apply: () => void, changes?: WorkspaceStepChanges): void;
  finish(): void;
  /** Ends a commit that will not be finished, so observers drop its state. */
  abandon(): void;
}

/** Run `apply`, reporting what each loaded page's graph says it changed. */
function withPageChanges(
  document: WorkspaceDoc,
  changes: WorkspaceStepChanges,
  apply: () => void,
  more: (() => void)[] = [],
): void {
  // Inactive Compact pages can still be loading in the background.
  const releases = document
    .getPages()
    .filter((page) => page.isSceneGraphLoaded)
    .map((page) =>
      page.sceneGraph.subscribeAll((ids) => changes(page.id, ids)),
    );
  releases.push(...more);
  try {
    apply();
  } finally {
    for (const release of releases) release();
  }
}

/**
 * The presentation of a commit whose bytes integrate over several steps (a
 * large write applied in parts): `before` now, the nodes every step changed,
 * and `applied` once, after the last step.
 */
export function beginWorkspaceCanonicalApply(
  document: WorkspaceDoc,
  commit: WorkspaceCanonicalCommit,
): WorkspaceCanonicalApply {
  if (!observers.has(document))
    return {
      step: (apply, changes) =>
        changes ? withPageChanges(document, changes, apply) : apply(),
      finish: () => {},
      abandon: () => {},
    };
  const tracing =
    commit.author?.kind === 'agent' && getDevTraceStore() !== null;
  const started = tracing ? performance.now() : 0;
  measureDevWork('workspace.canonical.before-observers', () =>
    publishWorkspaceCanonicalActivity(document, {
      ...commit,
      phase: 'before',
      nodeIds: [],
      delivery: 'live',
    }),
  );
  const afterBefore = tracing ? performance.now() : 0;
  let applyMs = 0;
  const changed = new Map<string, { pageId: string; nodeId: string }>();
  const record = (target: { pageId: string; nodeId: string }) => {
    if (changed.size < ACTIVITY_SAMPLE.maxInstances)
      changed.set(componentNodeAddressKey(target), target);
  };
  const pages = document.getPages();
  return {
    step(apply, changes) {
      // Only the commit's own steps are recorded, not edits made between them.
      const stepStarted = tracing ? performance.now() : 0;
      withPageChanges(
        document,
        (pageId, ids) => {
          for (const id of ids) record({ pageId, nodeId: id });
          changes?.(pageId, ids);
        },
        () => measureDevWork('workspace.canonical.apply', apply),
        [
          document.componentRegistry.subscribeComponentIndex((change) => {
            for (const address of document.componentRegistry.affectedInstances(
              change,
              ACTIVITY_SAMPLE,
            ))
              record(address);
          }),
        ],
      );
      if (tracing) applyMs += performance.now() - stepStarted;
    },
    abandon() {
      publishWorkspaceCanonicalActivity(document, {
        ...commit,
        phase: 'abandoned',
        nodeIds: [],
        delivery: 'live',
      });
    },
    finish() {
      const afterApply = tracing ? performance.now() : 0;
      const existingPages = new Set(pages.map((page) => page.id));
      for (const page of document.getPages()) {
        if (existingPages.has(page.id) || !page.isSceneGraphLoaded) continue;
        for (const nodeId of page.sceneGraph.getAllNodes().keys()) {
          if (changed.size >= ACTIVITY_SAMPLE.maxInstances) break;
          record({ pageId: page.id, nodeId });
        }
      }
      const targets = [...changed.values()];
      const beforeApplied = tracing ? performance.now() : 0;
      measureDevWork(
        'workspace.canonical.applied-observers',
        () =>
          publishWorkspaceCanonicalActivity(document, {
            ...commit,
            phase: 'applied',
            nodeIds: [...new Set(targets.map((target) => target.nodeId))],
            targets,
            delivery: 'live',
          }),
        () => ({ targets: targets.length, pages: pages.length }),
      );
      if (tracing) {
        const finished = performance.now();
        devTrace('design-agent.canonical-apply', () => ({
          serverSequence: commit.serverSequence,
          generation: commit.generation,
          pageCount: pages.length,
          targetCount: targets.length,
          beforeObserversMs: afterBefore - started,
          applyAndCollectMs: applyMs,
          collectNewPagesMs: beforeApplied - afterApply,
          appliedObserversMs: finished - beforeApplied,
        }));
      }
    },
  };
}
