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
/** Explicit user cancellation stops setup; leaving a preview only stops observing it. */
export class PreviewTaskCancellation extends Error {
  constructor() {
    super('Project preview startup was cancelled.');
    this.name = 'PreviewTaskCancellation';
  }
}
export interface CodePreviewSnapshot {
  readonly project: CodeProject | null;
  readonly runtime: CodeProjectPreviewState;
  readonly recovery:
    | 'pending'
    | 'running'
    | 'waiting'
    | 'unavailable'
    | 'failed'
    | undefined;
}
export type PreviewRecoveryStart = (
  project: CodeProjectReference,
  snapshot: CodePreviewSnapshot,
  signal: AbortSignal,
  onStarted: () => void,
) => Promise<boolean>;
export interface PreviewRecovery {
  start: PreviewRecoveryStart;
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

/** Account-owned live preview observations. Leased tabs and active setup tasks retain entries; processes live in the helper. */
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
  const recoveries = new Map<string, PreviewRecovery>();
  function createEntry(ref: CodeProjectReference) {
    const controller = new AbortController();
    const signal = AbortSignal.any([lifetime.signal, controller.signal]);
    const listeners = new Set<() => void>();
    let state: CodePreviewSnapshot = {
      project: null,
      runtime: idle(),
      recovery: undefined,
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
    let recovery: AbortController | undefined;
    let recoveryStarted = false;
    const cancelRecovery = (reason?: Error) => {
      const pending = recovery;
      recovery = undefined;
      recoveryStarted = false;
      pending?.abort(reason);
    };
    let recoveryClaimed = false;
    let initialStart = true;
    let cancelled = false;
    const releaseIfUnused = () => {
      if (signal.aborted || leases > 0 || recoveryStarted) return;
      cancelRecovery();
      fenceWork();
      controller.abort();
      listeners.clear();
      entries.delete(JSON.stringify([ref.workspaceId, ref.id]));
    };
    const publish = (next: CodePreviewSnapshot) => {
      if (signal.aborted) return;
      if (next.runtime.phase !== 'failed') {
        if (!recoveryStarted) cancelRecovery();
        next = { ...next, recovery: undefined };
      } else if (recoveryStarted && next.recovery === undefined) {
        next = { ...next, recovery: 'running' };
      }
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
    const recover = async () => {
      const handler = recoveries.get(ref.workspaceId);
      if (
        recovery ||
        recoveryClaimed ||
        cancelled ||
        !handler ||
        leases === 0 ||
        signal.aborted ||
        state.runtime.phase !== 'failed'
      )
        return;
      const current = new AbortController();
      const active = AbortSignal.any([signal, current.signal]);
      recovery = current;
      const isCurrentRecovery = () => recovery === current && !active.aborted;
      if (state.recovery === undefined)
        publish({ ...state, recovery: 'pending' });
      try {
        active.throwIfAborted();
        const ran = await handler.start(ref, state, active, () => {
          if (!isCurrentRecovery()) return;
          recoveryStarted = true;
          if (state.runtime.phase === 'failed')
            publish({ ...state, recovery: 'running' });
        });
        if (!isCurrentRecovery()) return;
        if (ran) {
          recoveryClaimed = true;
          // The turn can finish between polls. Read its preview result before reporting a failure.
          const project = await request(
            { action: 'get', projectId: ref.id },
            active,
          );
          if (!isCurrentRecovery()) return;
          if (
            project.runtime &&
            ['starting', 'waiting', 'ready'].includes(project.runtime.phase)
          ) {
            publish({ ...state, project, runtime: project.runtime });
            return;
          }
        }
        if (state.runtime.phase === 'failed')
          publish({ ...state, recovery: ran ? 'waiting' : 'unavailable' });
      } catch {
        if (!isCurrentRecovery()) return;
        recoveryClaimed = true;
        if (state.runtime.phase === 'failed')
          publish({ ...state, recovery: 'failed' });
      } finally {
        if (recovery === current) {
          recovery = undefined;
          recoveryStarted = false;
          releaseIfUnused();
        }
      }
    };
    const refresh = async (active: AbortSignal) => {
      let project: CodeProject | null = null;
      try {
        project = await request({ action: 'get', projectId: ref.id }, active);
        let runtime = project.runtime ?? idle();
        publish({ ...state, project });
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
        if (!active.aborted && !cancelled)
          publish({
            ...state,
            project,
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
      if (!active.aborted) void recover();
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
        if (signal.aborted || recovery) return;
        fenceWork();
        initialStart = true;
        cancelled = false;
        recoveryClaimed = false;
        poll();
      },
      /** The public tool already launched this attempt before asking the UI to open it. */
      opened(project: CodeProject) {
        if (signal.aborted || !project.runtime?.attemptId) return;
        fenceWork();
        initialStart = false;
        cancelled = false;
        // The tool's existing agent task owns both startup and its errors.
        recoveryClaimed = true;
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
            queueMicrotask(releaseIfUnused);
          }
        };
      },
      recover,
      async retry() {
        if (signal.aborted) return;
        cancelled = false;
        initialStart = true;
        cancelRecovery(new PreviewTaskCancellation());
        recoveryClaimed = false;
        fenceWork();
        publish({ ...state, runtime: { ...idle(), phase: 'starting' } });
        poll();
      },
      async cancel() {
        if (signal.aborted) return;
        cancelled = true;
        initialStart = false;
        cancelRecovery(new PreviewTaskCancellation());
        recoveryClaimed = false;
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
          publish({
            ...state,
            project,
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
    bindRecovery(workspaceId: string, handler: PreviewRecovery) {
      recoveries.set(workspaceId, handler);
      for (const entry of entries.values())
        if (entry.ref.workspaceId === workspaceId) void entry.recover();
      return () => {
        if (recoveries.get(workspaceId) === handler)
          recoveries.delete(workspaceId);
      };
    },
    retryRecovery(workspaceId: string) {
      for (const entry of entries.values())
        if (entry.ref.workspaceId === workspaceId) void entry.recover();
    },
    dispose() {
      lifetime.abort();
      for (const entry of entries.values()) entry.dispose();
      entries.clear();
      recoveries.clear();
    },
  };
}
export type CodeProjectPreviews = ReturnType<typeof createCodeProjectPreviews>;
export type CodeProjectPreview = ReturnType<CodeProjectPreviews['entry']>;
