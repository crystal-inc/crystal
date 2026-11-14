import type {
  CodeProject,
  CodeProjectLocalInput,
  CodeProjectPreviewState,
  CodeProjectLocalResult,
} from '@repo/api-contracts';

export interface CodeProjectReference {
  readonly id: string;
  readonly name: string;
  readonly workspaceId: string;
}
interface CodePreviewSnapshot {
  readonly runtime: CodeProjectPreviewState;
  readonly refreshRevision: number;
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
    let initialStart = true;
    let cancelled = false;
    const releaseIfUnused = () => {
      if (signal.aborted || leases > 0) return;
      fenceWork();
      controller.abort();
      listeners.clear();
      entries.delete(JSON.stringify([ref.workspaceId, ref.id]));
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
      return result.project;
    };
    const refresh = async (active: AbortSignal) => {
      try {
        let project = await request(
          { action: 'get', projectId: ref.id },
          active,
        );
        active.throwIfAborted();
        let runtime = project.runtime ?? idle();
        if (initialStart && project.status !== 'preparing' && !cancelled) {
          initialStart = false;
          if (!['starting', 'waiting', 'ready'].includes(runtime.phase)) {
            if (!project.preview)
              throw new Error(
                'No preview startup command has been saved for this project.',
              );
            project = await request(
              {
                action: 'start_preview',
                projectId: ref.id,
              },
              active,
            );
            active.throwIfAborted();
            runtime = project.runtime ?? idle();
          }
        }
        if (
          runtime.phase === 'idle' &&
          state.runtime.phase === 'failed' &&
          !initialStart
        )
          runtime = state.runtime;
        publish({
          ...state,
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
        if (!active.aborted && !cancelled)
          publish({
            ...state,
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
        if (signal.aborted) return;
        fenceWork();
        initialStart = true;
        cancelled = false;
        poll();
      },
      /** The public tool already launched this attempt before asking the UI to open it. */
      opened(project: CodeProject) {
        if (signal.aborted || !project.runtime?.attemptId) return;
        fenceWork();
        initialStart = false;
        cancelled = false;
        publish({
          runtime: project.runtime,
          refreshRevision: state.refreshRevision + 1,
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
        if (signal.aborted) return;
        cancelled = false;
        initialStart = true;
        fenceWork();
        publish({ ...state, runtime: { ...idle(), phase: 'starting' } });
        poll();
      },
      async cancel() {
        if (signal.aborted) return;
        cancelled = true;
        initialStart = false;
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
          const project = await request(
            {
              action: 'stop_preview',
              projectId: ref.id,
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
      const key = JSON.stringify([ref.workspaceId, ref.id]);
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
