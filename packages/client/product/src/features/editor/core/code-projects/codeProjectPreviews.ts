import { sha256 } from '@repo/shared';
import type {
  CodeProject,
  CodeProjectLocalInput,
  CodeProjectPreviewState,
  CodeProjectLocalResult,
} from '@repo/api-contracts';

export interface CodeProjectBrowserReference {
  readonly id: string;
  readonly name: string;
  readonly previewRecipe?: string;
  readonly previewAttemptId?: string;
}
export interface CodeProjectReference extends CodeProjectBrowserReference {
  readonly workspaceId: string;
}

export function codeProjectPreviewReference(
  project: CodeProject,
  workspaceId: string,
): CodeProjectReference {
  return {
    id: project.id,
    name: project.name,
    workspaceId,
    ...(project.preview
      ? { previewRecipe: sha256(project.preview.command) }
      : project.runtime?.attemptId
        ? { previewAttemptId: project.runtime.attemptId }
        : {}),
  };
}

export function codeProjectPreviewFromStatus(
  result: Extract<CodeProjectLocalResult, { project: CodeProject }>,
  workspaceId: string,
): CodeProjectReference {
  const reference = codeProjectPreviewReference(result.project, workspaceId);
  const runtime = result.project.runtime;
  if (runtime?.phase !== 'ready' || !runtime.attemptId || !runtime.url)
    return reference;
  return {
    id: reference.id,
    name: reference.name,
    workspaceId,
    ...('activePreviewRecipe' in result && result.activePreviewRecipe
      ? { previewRecipe: result.activePreviewRecipe }
      : { previewAttemptId: runtime.attemptId }),
  };
}

export function sameCodeProjectPreview(
  left: CodeProjectBrowserReference | undefined,
  right: CodeProjectBrowserReference,
) {
  return (
    left?.id === right.id &&
    left.previewRecipe === right.previewRecipe &&
    left.previewAttemptId === right.previewAttemptId
  );
}
export const codeProjectPreviewKey = (ref: CodeProjectReference) =>
  JSON.stringify([
    ref.workspaceId,
    ref.id,
    ref.previewRecipe ?? null,
    ref.previewAttemptId ?? null,
  ]);

interface CodePreviewSnapshot {
  readonly runtime: CodeProjectPreviewState;
  readonly refreshRevision: number;
  readonly canStart: boolean;
}
const idle = (): CodeProjectPreviewState => ({
  phase: 'idle',
  attemptId: null,
  url: null,
  step: null,
  error: null,
  logs: '',
  pid: null,
  processGroupId: null,
  logFile: null,
});

/** Account-owned live preview observations. Leased tabs retain entries; processes live in the helper. */
export function createCodeProjectPreviews(
  execute?: (
    workspaceId: string,
    input: CodeProjectLocalInput,
    operationId: string,
    signal?: AbortSignal,
  ) => Promise<CodeProjectLocalResult>,
) {
  const lifetime = new AbortController();
  const entries = new Map<string, ReturnType<typeof createEntry>>();
  function createEntry(ref: CodeProjectReference) {
    const controller = new AbortController();
    const signal = AbortSignal.any([lifetime.signal, controller.signal]);
    const listeners = new Set<() => void>();
    let state: CodePreviewSnapshot = {
      runtime: idle(),
      refreshRevision: 0,
      canStart: false,
    };
    let leases = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    type Work = {
      controller: AbortController;
      signal: AbortSignal;
      generation: number;
    };
    let work: Work | undefined;
    let generation = 0;
    const beginWork = (): Work => {
      const controller = new AbortController();
      work = {
        controller,
        signal: AbortSignal.any([signal, controller.signal]),
        generation: ++generation,
      };
      return work;
    };
    const isCurrent = (current: Work) =>
      work === current &&
      current.generation === generation &&
      !current.signal.aborted;
    const fenceWork = () => {
      clearTimeout(timer);
      ++generation;
      work?.controller.abort();
      work = undefined;
    };
    let pendingStartRecipe: string | undefined;
    // Restored tabs without a saved target can explicitly start the observed command.
    let legacyStartRecipe: string | undefined;
    let cancelled = false;
    let expectedReadyAttempt: string | undefined;
    const releaseIfUnused = () => {
      if (signal.aborted || leases > 0) return;
      fenceWork();
      controller.abort();
      listeners.clear();
      entries.delete(codeProjectPreviewKey(ref));
    };
    const publish = (next: CodePreviewSnapshot) => {
      if (signal.aborted) return;
      state = next;
      for (const listener of listeners) listener();
    };
    const request = async (
      input: CodeProjectLocalInput,
      active: AbortSignal,
    ) => {
      active.throwIfAborted();
      if (!execute) throw new Error('Local project previews are unavailable.');
      const result = await execute(
        ref.workspaceId,
        input,
        crypto.randomUUID(),
        active,
      );
      active.throwIfAborted();
      if (!('project' in result))
        throw new Error('Project response is unavailable.');
      return result;
    };
    const refresh = async (active: AbortSignal) => {
      try {
        const targetRecipe = ref.previewRecipe ?? pendingStartRecipe;
        const observed = await request(
          targetRecipe
            ? {
                action: 'preview_status',
                projectId: ref.id,
                includeRecipe: true,
              }
            : { action: 'get', projectId: ref.id },
          active,
        );
        let { project } = observed;
        let runtime = project.runtime ?? idle();
        const configuredRecipe = project.preview
          ? sha256(project.preview.command)
          : undefined;
        const recipeAvailable = targetRecipe
          ? configuredRecipe === targetRecipe ||
            (!!ref.previewRecipe &&
              'activePreviewRecipe' in observed &&
              observed.restartPreviewRecipe === targetRecipe)
          : configuredRecipe !== undefined;
        const running = ['starting', 'waiting', 'ready'].includes(
          runtime.phase,
        );
        if (expectedReadyAttempt) {
          if (running && runtime.attemptId !== expectedReadyAttempt) {
            legacyStartRecipe = undefined;
            publish({
              ...state,
              canStart: false,
              runtime: {
                ...idle(),
                phase: 'failed',
                error: 'This preview attempt is no longer running.',
              },
            });
            return;
          }
        }
        const otherTarget =
          running &&
          ((targetRecipe &&
            (!('activePreviewRecipe' in observed) ||
              observed.activePreviewRecipe !== targetRecipe)) ||
            (ref.previewAttemptId &&
              ref.previewAttemptId !== runtime.attemptId));
        const canStart =
          recipeAvailable && !ref.previewAttemptId && !otherTarget;
        if (
          otherTarget ||
          (!running && targetRecipe && project.preview && !recipeAvailable)
        ) {
          pendingStartRecipe = undefined;
          legacyStartRecipe = undefined;
          publish({
            ...state,
            canStart: false,
            runtime: {
              ...idle(),
              phase: 'failed',
              error: 'The startup command for this preview tab has changed.',
            },
          });
          return;
        }
        if (runtime.phase === 'ready' && runtime.url)
          expectedReadyAttempt = undefined;
        if (
          pendingStartRecipe &&
          project.status !== 'preparing' &&
          !cancelled
        ) {
          const expectedRecipe = pendingStartRecipe;
          pendingStartRecipe = undefined;
          if (!running) {
            if (!canStart)
              throw new Error(
                'No preview startup command has been saved for this project.',
              );
            ({ project } = await request(
              {
                action: 'start_preview',
                projectId: ref.id,
                expectedRecipe,
              },
              active,
            ));
            runtime = project.runtime ?? idle();
          }
        }
        if (runtime.phase === 'idle' && project.status === 'ready') {
          if (state.runtime.phase === 'failed' && state.runtime.attemptId)
            runtime = state.runtime;
          else if (project.preview || recipeAvailable)
            runtime = { ...runtime, phase: 'stopped' };
          else
            runtime = {
              ...runtime,
              phase: 'failed',
              error:
                'No preview startup command has been saved for this project.',
            };
        }
        legacyStartRecipe =
          !ref.previewRecipe && canStart ? configuredRecipe : undefined;
        publish({
          ...state,
          canStart,
          runtime:
            project.status === 'preparing'
              ? {
                  ...runtime,
                  phase: 'starting',
                  step: 'Preparing project files',
                }
              : runtime,
        });
      } catch (error) {
        if (!active.aborted && !cancelled) {
          legacyStartRecipe = undefined;
          publish({
            ...state,
            canStart: false,
            runtime: {
              ...state.runtime,
              phase: 'failed',
              attemptId: state.runtime.attemptId ?? crypto.randomUUID(),
              error:
                error instanceof Error
                  ? error.message
                  : 'Project could not start.',
            },
          });
        }
      }
    };
    const poll = () => {
      if (work || signal.aborted || leases === 0) return;
      const current = beginWork();
      void refresh(current.signal).finally(() => {
        if (!isCurrent(current)) return;
        work = undefined;
        if (!signal.aborted && leases > 0)
          timer = setTimeout(
            poll,
            state.runtime.phase === 'ready' ? 2000 : 700,
          );
      });
    };
    return {
      ref,
      getSnapshot: () => state,
      subscribe(listener: () => void) {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      /** Explicit opening may start a stopped project; background observations never do. */
      open() {
        if (signal.aborted || !ref.previewRecipe || ref.previewAttemptId)
          return;
        fenceWork();
        pendingStartRecipe = ref.previewRecipe;
        cancelled = false;
        expectedReadyAttempt = undefined;
        poll();
      },
      /** Validate the first live observation before navigating a card's preview. */
      expectReadyAttempt(attemptId: string) {
        if (signal.aborted) return;
        fenceWork();
        pendingStartRecipe = undefined;
        legacyStartRecipe = undefined;
        cancelled = false;
        expectedReadyAttempt = attemptId;
        publish({ ...state, runtime: idle(), canStart: false });
        poll();
      },
      /** The public tool already launched this attempt before asking the UI to open it. */
      opened(project: CodeProject) {
        if (signal.aborted || !project.runtime?.attemptId) return;
        fenceWork();
        pendingStartRecipe = undefined;
        legacyStartRecipe = undefined;
        cancelled = false;
        expectedReadyAttempt = undefined;
        publish({
          runtime: project.runtime,
          refreshRevision: state.refreshRevision + 1,
          canStart: ref.previewRecipe !== undefined && !ref.previewAttemptId,
        });
        poll();
      },
      acquire() {
        signal.throwIfAborted();
        leases++;
        if (leases === 1) poll();
        let released = false;
        return () => {
          if (released) return;
          released = true;
          leases--;
          if (leases === 0) {
            clearTimeout(timer);
            queueMicrotask(releaseIfUnused);
          }
        };
      },
      async retry() {
        const expectedRecipe = ref.previewRecipe ?? legacyStartRecipe;
        if (signal.aborted || !expectedRecipe || ref.previewAttemptId) return;
        cancelled = false;
        expectedReadyAttempt = undefined;
        pendingStartRecipe = expectedRecipe;
        fenceWork();
        publish({ ...state, runtime: { ...idle(), phase: 'starting' } });
        poll();
      },
      async cancel() {
        const attemptId = state.runtime.attemptId;
        if (signal.aborted || !attemptId) return;
        cancelled = true;
        pendingStartRecipe = undefined;
        fenceWork();
        const current = beginWork();
        publish({
          ...state,
          runtime: {
            ...state.runtime,
            phase: 'stopped',
            step: null,
            error: null,
          },
        });
        try {
          const { project } = await request(
            {
              action: 'stop_preview',
              projectId: ref.id,
              expectedAttemptId: attemptId,
              ...(ref.previewRecipe
                ? { expectedRecipe: ref.previewRecipe }
                : {}),
            },
            current.signal,
          );
          if (!isCurrent(current)) return;
          publish({
            ...state,
            runtime: project.runtime ?? { ...state.runtime, phase: 'stopped' },
          });
        } catch (error) {
          if (!isCurrent(current)) return;
          publish({
            ...state,
            runtime: {
              ...state.runtime,
              phase: 'stopped',
              error:
                error instanceof Error
                  ? error.message
                  : 'Could not cancel startup.',
            },
          });
        } finally {
          if (isCurrent(current)) {
            work = undefined;
            poll();
          }
        }
      },
      dispose() {
        controller.abort();
        clearTimeout(timer);
        listeners.clear();
      },
    };
  }
  return {
    entry(ref: CodeProjectReference) {
      const key = codeProjectPreviewKey(ref);
      let entry = entries.get(key);
      if (!entry) {
        entry = createEntry(ref);
        entries.set(key, entry);
      }
      return entry;
    },
    dispose() {
      lifetime.abort();
      for (const entry of entries.values()) entry.dispose();
      entries.clear();
    },
  };
}
export type CodeProjectPreviews = ReturnType<typeof createCodeProjectPreviews>;
export type CodeProjectPreview = ReturnType<CodeProjectPreviews['entry']>;
