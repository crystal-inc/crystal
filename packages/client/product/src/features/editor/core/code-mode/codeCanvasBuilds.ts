import type { AgentEditorContext } from '@repo/api-contracts';
import type { AgentSessionService } from '@/features/agent/application/agentSessionService';
import { waitForAgentTurnEnd } from '@/features/agent/application/waitForAgentTurnEnd';
import type { AgentTurnPhase } from '@/features/agent/domain/agentTimeline';

export type CodeCanvasBuildPhase = AgentTurnPhase | 'starting' | 'unknown';

export function isCodeCanvasBuildInProgress(phase?: CodeCanvasBuildPhase) {
  return (
    phase === 'starting' ||
    phase === 'queued' ||
    phase === 'running' ||
    phase === 'paused'
  );
}

export interface CodeCanvasBuild {
  readonly documentKey: string;
  readonly pageId: string;
  readonly frameIds: readonly string[];
  readonly sessionId: string | null;
  readonly phase: CodeCanvasBuildPhase;
}

export interface CodeCanvasBuildTarget {
  readonly projectId: string;
  readonly directory: string;
}

type Launch = (
  text: string,
  context: AgentEditorContext,
  onSessionCreated: (sessionId: string) => void,
) => Promise<{ sessionId: string; turnId: string } | null>;

const recentBuildLimit = 64;
const empty: readonly CodeCanvasBuild[] = [];

function codeCanvasBuildMessage(target: CodeCanvasBuildTarget | null) {
  return target
    ? `Implement the selected canvas frames in the connected project with ID ${target.projectId}. Preserve the existing project structure.`
    : 'Create a new project and implement the selected canvas frames.';
}

export function createCodeCanvasBuilds(
  timelines: AgentSessionService['timelines'],
  signal?: AbortSignal,
) {
  // The session-service lifetime owns these live jobs, independently of any canvas or chat view.
  const active = new Map<
    string,
    {
      target: string;
      documentKey: string;
      pageId: string;
      frameIds: readonly string[];
      createsProject: boolean;
    }
  >();
  const listeners = new Set<() => void>();
  let builds: readonly CodeCanvasBuild[] = empty;

  const publish = (next: readonly CodeCanvasBuild[]) => {
    builds = next;
    for (const listener of listeners) listener();
  };

  return {
    getSnapshot: () => builds,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async start(
      input: {
        documentKey: string;
        pageId: string;
        frameIds: readonly string[];
        target: CodeCanvasBuildTarget | null;
      },
      launch: Launch,
    ): Promise<'started' | 'busy' | 'failed'> {
      const target = input.target?.directory ?? `new:${input.documentKey}`;
      if (
        [...active.values()].some(
          (run) =>
            run.target === target ||
            (run.documentKey === input.documentKey &&
              (!input.target ||
                run.createsProject ||
                (run.pageId === input.pageId &&
                  input.frameIds.some((id) => run.frameIds.includes(id))))),
        )
      )
        return 'busy';

      const id = crypto.randomUUID();
      active.set(id, {
        target,
        documentKey: input.documentKey,
        pageId: input.pageId,
        frameIds: [...input.frameIds],
        createsProject: !input.target,
      });
      let run: CodeCanvasBuild = {
        documentKey: input.documentKey,
        pageId: input.pageId,
        frameIds: [...input.frameIds],
        sessionId: null,
        phase: 'starting',
      };
      const update = (
        phase: CodeCanvasBuildPhase,
        sessionId = run.sessionId,
      ) => {
        if (phase === run.phase && sessionId === run.sessionId) return;
        const previous = run;
        run = { ...previous, phase, sessionId };
        publish(builds.map((item) => (item === previous ? run : item)));
      };
      const work = async (): Promise<'started' | 'failed'> => {
        signal?.throwIfAborted();
        publish([
          ...builds
            .filter(
              (item) =>
                item.documentKey !== run.documentKey ||
                item.pageId !== run.pageId ||
                item.sessionId !== null ||
                item.phase !== 'failed',
            )
            .slice(1 - recentBuildLimit),
          run,
        ]);
        const started = await launch(
          codeCanvasBuildMessage(input.target),
          { mode: 'code', pageId: run.pageId, selectedIds: [...run.frameIds] },
          (sessionId) => update('starting', sessionId),
        );
        if (!started) {
          update('failed');
          return 'failed';
        }
        const { sessionId, turnId } = started;
        signal?.throwIfAborted();
        update('queued', sessionId);
        const syncStatus = () => {
          const turn = timelines
            .getSnapshot(sessionId)
            .timeline.turns.find((item) => item.turnId === turnId);
          if (turn) update(turn.phase);
        };
        const unsubscribe = timelines.subscribe(sessionId, syncStatus);
        try {
          syncStatus();
          const ended = await waitForAgentTurnEnd(
            timelines,
            sessionId,
            turnId,
            signal ? { signal } : undefined,
          );
          update(ended.kind === 'ended' ? ended.turn.phase : 'unknown');
        } finally {
          unsubscribe();
        }
        return 'started';
      };

      try {
        const locks = globalThis.navigator?.locks;
        return locks
          ? await locks.request(
              `crystal:code-build:${target}`,
              { ifAvailable: true },
              (lock) => (lock ? work() : 'busy'),
            )
          : await work();
      } catch {
        update(run.sessionId ? 'unknown' : 'failed');
        return 'failed';
      } finally {
        active.delete(id);
      }
    },
  };
}

const owners = new WeakMap<
  AgentSessionService,
  ReturnType<typeof createCodeCanvasBuilds>
>();
export function codeCanvasBuildsFor(service: AgentSessionService) {
  let owner = owners.get(service);
  if (!owner) {
    owner = createCodeCanvasBuilds(service.timelines, service.lifetimeSignal);
    owners.set(service, owner);
  }
  return owner;
}

export const emptyCodeCanvasBuilds = () => empty;
