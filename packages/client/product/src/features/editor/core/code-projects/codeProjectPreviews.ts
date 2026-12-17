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
export interface CodePreviewSnapshot {
  readonly project: CodeProject | null;
  readonly runtime: CodeProjectPreviewState;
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

/** Account-owned live preview observations. Only leased openings retain entries; processes live in the helper. */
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
    let state: CodePreviewSnapshot = { project: null, runtime: idle() };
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
    const publish = (next: CodePreviewSnapshot) => {
      if (signal.aborted) return;
      state = next;
      for (const listener of listeners) listener();
    };
    const request = async (
      input: CodeProjectLocalInput,
      active: AbortSignal = signal,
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
        let runtime = project.runtime ?? idle();
        publish({ ...state, project });
        if (initialStart && project.status !== 'preparing') {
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
          project,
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
        if (!active.aborted)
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
      /** Aborts when the entry or the account's previews are disposed. */
      signal,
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
        poll();
      },
      /** The public tool already launched this attempt before asking the UI to open it. */
      opened(project: CodeProject) {
        if (signal.aborted || !project.runtime?.attemptId) return;
        fenceWork();
        initialStart = false;
        publish({ ...state, project, runtime: project.runtime });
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
            queueMicrotask(() => {
              if (leases > 0) return;
              controller.abort();
              listeners.clear();
              entries.delete(JSON.stringify([ref.workspaceId, ref.id]));
            });
          }
        };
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
