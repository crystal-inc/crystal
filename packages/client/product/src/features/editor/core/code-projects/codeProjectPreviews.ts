import type {
  CodeProject,
  CodeProjectLocalInput,
  CodeProjectPreviewState,
  CodeProjectResult,
} from '@repo/api-contracts';

export interface CodeProjectReference {
  readonly id: string;
  readonly name: string;
  readonly workspaceId: string;
}
export interface CodePreviewSnapshot {
  readonly project: CodeProject | null;
  readonly runtime: CodeProjectPreviewState;
  readonly recoverySessionId: string | null;
  readonly recovery:
    | 'pending'
    | 'running'
    | 'unavailable'
    | 'failed'
    | undefined;
}
export type PreviewRecoveryStart = (
  project: CodeProjectReference,
  snapshot: CodePreviewSnapshot,
  signal: AbortSignal,
) => Promise<string | null>;
export interface PreviewRecovery {
  start: PreviewRecoveryStart;
  open(sessionId: string): void;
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

/** Account-owned live preview observations. Only leased tabs retain entries; processes live in the helper. */
export function createCodeProjectPreviews(
  execute?: (
    workspaceId: string,
    input: CodeProjectLocalInput,
    operationId: string,
    signal?: AbortSignal,
  ) => Promise<CodeProjectResult>,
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
      recoverySessionId: null,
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
    const cancelRecovery = () => {
      const pending = recovery;
      recovery = undefined;
      pending?.abort();
    };
    let recoveryClaimed = false;
    let initialStart = true;
    let cancelled = false;
    const publish = (next: CodePreviewSnapshot) => {
      if (signal.aborted) return;
      if (
        next.runtime.phase !== 'failed' ||
        next.runtime.attemptId !== state.runtime.attemptId
      ) {
        cancelRecovery();
        if (!recoveryClaimed)
          next = { ...next, recovery: undefined, recoverySessionId: null };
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
      const attemptId = state.runtime.attemptId;
      recovery = current;
      const isCurrentRecovery = () =>
        recovery === current &&
        !active.aborted &&
        state.runtime.attemptId === attemptId &&
        state.runtime.phase === 'failed';
      if (state.recovery === undefined)
        publish({ ...state, recovery: 'pending' });
      try {
        active.throwIfAborted();
        const sessionId = await handler.start(ref, state, active);
        if (!isCurrentRecovery()) return;
        if (sessionId) recoveryClaimed = true;
        if (sessionId || state.recovery !== 'unavailable')
          publish({
            ...state,
            recovery: sessionId ? 'running' : 'unavailable',
            recoverySessionId: sessionId,
          });
      } catch {
        if (!isCurrentRecovery()) return;
        recoveryClaimed = true;
        publish({ ...state, recovery: 'failed' });
      } finally {
        if (recovery === current) recovery = undefined;
      }
    };
    const refresh = async (active: AbortSignal) => {
      try {
        let project = await request(
          { action: 'get', projectId: ref.id },
          active,
        );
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
        cancelRecovery();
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
        publish({ ...state, project, runtime: project.runtime });
        poll();
        void recover();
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
      recover,
      openRecovery() {
        const handler = recoveries.get(ref.workspaceId);
        if (handler && state.recoverySessionId)
          handler.open(state.recoverySessionId);
      },
      async retry() {
        if (signal.aborted) return;
        cancelled = false;
        initialStart = true;
        // One recovery chat per opened project. Agent-controlled retries stay in that chat.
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
