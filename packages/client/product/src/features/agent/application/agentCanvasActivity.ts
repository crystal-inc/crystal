import {
  isCodeWorkActivityId,
  type AgentSessionEvent,
  type AgentCanvasActivity,
} from '@repo/api-contracts';
import type { Point } from '@repo/engine/geometry';
import type { AgentTimelineEvent } from '../domain/agentTimeline';
import { createCacheScope } from '@repo/shared';

export interface CanvasCommitReceipt {
  readonly generation: number;
  readonly serverSequence: number;
  readonly stateHash: string;
  readonly nodeIds?: readonly string[];
  readonly targets?: readonly { pageId: string; nodeId: string }[];
}
export type CanvasActivityQuad = readonly [Point, Point, Point, Point];
export interface CanvasPreviewCommit {
  readonly sessionId: string;
  readonly turnId: string;
  readonly activityId: string;
  readonly pageId: string;
  readonly nodeId: string;
  readonly before: CanvasActivityQuad | null;
  readonly after: CanvasActivityQuad | null;
}
export interface CanvasRunOptions {
  readonly taskSessionId?: string;
  /** An established canvas scope, rather than selection/context at turn start. */
  readonly frameWork?: boolean;
  /** A Code turn with an explicit canvas target, including filesystem-only work. */
  readonly codeWork?: boolean;
}
export interface AgentCanvasRun {
  readonly taskSessionId?: string;
  readonly key: string;
  readonly turnId: string;
  readonly frameIds: readonly string[];
  /** A worker's full assignment, retained across writes to individual frames. */
  readonly assignedFrameIds?: readonly string[];
  readonly frameWork?: boolean;
  readonly codeWork?: boolean;
  readonly codeWorkTargets?: readonly { pageId: string; nodeId: string }[];
  readonly pageIds: readonly string[];
  readonly frameTargets?: readonly { pageId: string; nodeId: string }[];
}
export interface CanvasActivity extends Omit<AgentCanvasActivity, 'phase'> {
  readonly key: string;
  readonly owner: string;
  readonly phase: 'working' | 'committed';
  readonly animate: boolean;
  readonly targets?: readonly { pageId: string; nodeId: string }[];
  /** Local visual preview only: no canonical receipt or scene mutation. */
  readonly previewGeometry?: Readonly<{
    before: CanvasActivityQuad | null;
    after: CanvasActivityQuad | null;
  }>;
}
export interface AgentCanvasActivitySnapshot {
  readonly revision: number;
  readonly runs: readonly AgentCanvasRun[];
  readonly activities: readonly CanvasActivity[];
  readonly interrupted: readonly string[];
}
export interface AgentCanvasActivityStore {
  getSnapshot(): AgentCanvasActivitySnapshot;
  subscribe(listener: () => void): () => void;
  receive(
    sessionId: string,
    event: AgentSessionEvent | AgentTimelineEvent,
    delivery: 'history' | 'live',
  ): void;
  ready(sessionId: string): void;
  disconnected(sessionId: string): void;
  notePending(
    sessionId: string,
    turnId: string,
    frameIds: readonly string[],
    pageId?: string | null,
    options?: CanvasRunOptions,
  ): void;
  previewCommit(input: CanvasPreviewCommit): void;
  applied(receipt: CanvasCommitReceipt): void;
  consume(key: string): void;
  reset(): void;
  dispose(): void;
}

export const canvasReceiptKey = (r: CanvasCommitReceipt) =>
  `${r.generation}:${r.serverSequence}:${r.stateHash}`;
const LIMIT = 128;
const CANVAS_LIFECYCLE_KINDS = new Set<AgentSessionEvent['payload']['kind']>([
  'turn.queued',
  'turn.started',
  'turn.paused',
  'turn.resumed',
  'turn.completed',
  'turn.failed',
  'turn.cancelled',
  'agent.spawned',
  'agent.completed',
  'tool.completed',
  'tool.failed',
  'canvas.activity',
]);

/** Document-owned live work, independent of chat visibility. No design or history writes. */
export function createAgentCanvasActivityStore(): AgentCanvasActivityStore {
  const runs = new Map<string, AgentCanvasRun>();
  const pausedCodeRuns = new Map<string, AgentCanvasRun>();
  // Turn-owned delegation facts survive late receipt joins and reconnects.
  const delegatedFrames = new Map<string, Set<string>>();
  const activities = new Map<string, CanvasActivity>();
  const pending = new Map<string, CanvasActivity>();
  const connected = new Set<string>();
  const locallyPending = new Set<string>();
  const acceptedTurns = new Set<string>();
  const lastSeq = new Map<string, number>();
  const terminal = new Set<string>();
  // Bounded negative lifecycle facts, owned and cleared by this document store.
  const interrupted = new Set<string>();
  const listeners = new Set<() => void>();
  // Applied receipts are derived join data. Owner: this document acquisition;
  // validity: generation+seq+hash; capacity: last 128; teardown: dispose.
  const cache = createCacheScope();
  const applied = cache.boundedMap<string, CanvasCommitReceipt>(LIMIT);
  let disposed = false;
  let latestReceipt: CanvasCommitReceipt | null = null;
  const superseded = (receipt: CanvasCommitReceipt) =>
    latestReceipt !== null &&
    (receipt.generation < latestReceipt.generation ||
      (receipt.generation === latestReceipt.generation &&
        receipt.serverSequence < latestReceipt.serverSequence));
  let publishing = false;
  const consumed = new Set<string>();
  let snapshot: AgentCanvasActivitySnapshot = {
    revision: 0,
    runs: [],
    activities: [],
    interrupted: [],
  };
  const rootOf = (owner: string) => owner.slice(0, owner.indexOf(':'));
  const publish = () => {
    if (disposed) return;
    snapshot = {
      revision: snapshot.revision + 1,
      interrupted: [...interrupted],
      runs: [...runs.values()].filter(
        (r) => connected.has(rootOf(r.key)) || locallyPending.has(r.key),
      ),
      activities: [...activities.values()].filter((a) =>
        connected.has(rootOf(a.owner)),
      ),
    };
    publishing = true;
    try {
      for (const l of [...listeners]) l();
    } finally {
      publishing = false;
      if (consumed.size > 0) {
        for (const key of consumed) {
          activities.delete(key);
          pending.delete(key);
        }
        consumed.clear();
        publish();
      }
    }
  };
  const cap = <T>(records: Map<string, T>) => {
    while (records.size > LIMIT) records.delete(records.keys().next().value!);
  };
  // Active work is canonical state: trim only disconnected records, never live owners.
  const capRuns = () => {
    for (const [key] of runs) {
      if (runs.size <= LIMIT) break;
      if (!connected.has(rootOf(key)) && !locallyPending.has(key)) {
        runs.delete(key);
        delegatedFrames.delete(key);
      }
    }
  };
  const retireWorking = (owner: string, activityId?: string) => {
    for (const [key, activity] of activities) {
      if (
        activity.owner === owner &&
        activity.phase === 'working' &&
        (activityId === undefined || activity.activityId === activityId)
      )
        activities.delete(key);
    }
  };
  // Receipt joins may enrich targets after a handoff, but cannot reclaim them.
  const setRun = (run: AgentCanvasRun) => {
    const delegated = delegatedFrames.get(run.key);
    if (!delegated?.size) {
      runs.set(run.key, run);
      return;
    }
    const frameIds = run.frameIds.filter((id) => !delegated.has(id));
    const frameTargets = run.frameTargets?.filter(
      (target) => !delegated.has(target.nodeId),
    );
    const codeWorkTargets = run.codeWorkTargets?.filter(
      (target) => !delegated.has(target.nodeId),
    );
    runs.set(run.key, {
      ...run,
      frameIds,
      frameTargets,
      codeWorkTargets,
      assignedFrameIds: run.assignedFrameIds?.filter(
        (id) => !delegated.has(id),
      ),
      frameWork:
        run.frameWork &&
        ((run.frameIds.length === 0 && !run.frameTargets?.length) ||
          frameIds.length > 0 ||
          !!frameTargets?.length),
    });
  };
  return {
    getSnapshot: () => snapshot,
    subscribe(l) {
      if (disposed) return () => {};
      listeners.add(l);
      return () => listeners.delete(l);
    },
    ready(s) {
      if (disposed) return;
      connected.add(s);
      interrupted.delete(s);
      for (const key of locallyPending)
        if (rootOf(key) === s) locallyPending.delete(key);
      publish();
    },
    disconnected(s) {
      if (disposed) return;
      connected.delete(s);
      interrupted.add(s);
      while (interrupted.size > LIMIT)
        interrupted.delete(interrupted.values().next().value!);
      for (const key of locallyPending)
        if (rootOf(key) === s) locallyPending.delete(key);
      publish();
    },
    notePending(s, turnId, frameIds, pageId, options) {
      if (disposed || terminal.has(`${s}:${turnId}`)) return;
      setRun({
        key: `${s}:${turnId}`,
        taskSessionId: options?.taskSessionId ?? s,
        frameWork: options?.frameWork || runs.get(`${s}:${turnId}`)?.frameWork,
        ...(options?.codeWork && { codeWork: true }),
        turnId,
        frameIds,
        pageIds: pageId ? [pageId] : [],
        frameTargets: pageId
          ? frameIds.map((nodeId) => ({ pageId, nodeId }))
          : undefined,
      });
      locallyPending.add(`${s}:${turnId}`);
      acceptedTurns.add(`${s}:${turnId}`);
      while (interrupted.size > LIMIT)
        interrupted.delete(interrupted.values().next().value!);
      capRuns();
      publish();
    },
    receive(s, event, delivery) {
      if (disposed || event.seq <= (lastSeq.get(s) ?? 0)) return;
      lastSeq.set(s, event.seq);
      cap(lastSeq);
      const owner = `${s}:${event.turnId ?? 'session'}`;
      const payload = event.payload;
      if (!CANVAS_LIFECYCLE_KINDS.has(payload.kind)) return;
      const fresh = delivery === 'live' || acceptedTurns.has(owner);
      if (
        payload.kind === 'turn.queued' ||
        payload.kind === 'turn.started' ||
        payload.kind === 'turn.resumed'
      ) {
        const previous = runs.get(owner) ?? pausedCodeRuns.get(owner);
        if (payload.kind === 'turn.resumed') pausedCodeRuns.delete(owner);
        if (!terminal.has(owner))
          setRun({
            key: owner,
            taskSessionId: previous?.taskSessionId ?? s,
            turnId: event.turnId ?? '',
            frameIds: previous?.frameIds ?? [],
            assignedFrameIds: previous?.assignedFrameIds,
            pageIds: previous?.pageIds ?? [],
            frameTargets: previous?.frameTargets,
            frameWork: previous?.frameWork,
            ...(previous?.codeWork && { codeWork: true }),
            codeWorkTargets: previous?.codeWorkTargets,
          });
      } else if (
        payload.kind === 'turn.completed' ||
        payload.kind === 'turn.failed' ||
        payload.kind === 'turn.cancelled' ||
        payload.kind === 'turn.paused'
      ) {
        const run = runs.get(owner);
        if (payload.kind === 'turn.paused') {
          if (run?.codeWork) {
            pausedCodeRuns.set(owner, run);
            cap(pausedCodeRuns);
          }
        } else pausedCodeRuns.delete(owner);
        runs.delete(owner);
        delegatedFrames.delete(owner);
        locallyPending.delete(owner);
        acceptedTurns.delete(owner);
        if (payload.kind !== 'turn.paused') terminal.add(owner);
        if (payload.kind !== 'turn.completed' && payload.kind !== 'turn.paused')
          interrupted.add(owner);
        retireWorking(owner);
        while (acceptedTurns.size > LIMIT)
          acceptedTurns.delete(acceptedTurns.values().next().value!);
        while (terminal.size > LIMIT)
          terminal.delete(terminal.values().next().value!);
      } else if (payload.kind === 'agent.spawned') {
        const childOwner = `${s}:${payload.childTurnId}`;
        const frameIds =
          payload.frameIds ??
          (payload.frameId === null ? [] : [payload.frameId]);
        const parent = runs.get(owner);
        if (parent && frameIds.length) {
          const delegated = delegatedFrames.get(owner) ?? new Set<string>();
          for (const id of frameIds) delegated.add(id);
          delegatedFrames.set(owner, delegated);
          setRun(parent);
        }
        if (fresh) acceptedTurns.add(childOwner);
        setRun({
          key: childOwner,
          taskSessionId: parent?.taskSessionId ?? s,
          turnId: payload.childTurnId,
          frameIds,
          assignedFrameIds: frameIds,
          frameWork: frameIds.length > 0,
          pageIds: parent?.pageIds ?? [],
          ...(parent?.codeWork && { codeWork: true }),
        });
      } else if (payload.kind === 'agent.completed') {
        const childOwner = `${s}:${payload.childTurnId}`;
        runs.delete(childOwner);
        delegatedFrames.delete(childOwner);
        acceptedTurns.delete(childOwner);
        terminal.add(childOwner);
        retireWorking(childOwner);
      } else if (
        payload.kind === 'tool.completed' ||
        payload.kind === 'tool.failed'
      ) {
        if (payload.kind === 'tool.failed')
          interrupted.add(`${owner}:${payload.toolCallId}`);
        retireWorking(owner, payload.toolCallId);
      } else if (payload.kind === 'canvas.activity') {
        const run = runs.get(owner);
        if (isCodeWorkActivityId(payload.activityId)) {
          const pageId = payload.pageId;
          if (run && payload.phase === 'started') {
            setRun({
              ...run,
              codeWork: true,
              codeWorkTargets: pageId
                ? payload.nodeIds.map((nodeId) => ({ pageId, nodeId }))
                : [],
            });
            publish();
          }
          return;
        }
        const establishesWork =
          payload.operation !== 'read' && payload.phase !== 'completed';
        if (establishesWork && payload.operation === 'edit') {
          const delegated = delegatedFrames.get(owner);
          for (const id of payload.nodeIds) delegated?.delete(id);
          if (delegated?.size === 0) delegatedFrames.delete(owner);
        }
        if (run) {
          setRun({
            ...run,
            pageIds: payload.pageId
              ? [...new Set([...run.pageIds, payload.pageId])]
              : run.pageIds,
            frameWork: establishesWork || run.frameWork,
            frameIds: run.assignedFrameIds?.length
              ? run.assignedFrameIds
              : establishesWork && payload.nodeIds.length
                ? payload.nodeIds
                : run.frameIds,
            frameTargets: run.assignedFrameIds?.length
              ? undefined
              : establishesWork && payload.pageId
                ? payload.nodeIds.map((nodeId) => ({
                    pageId: payload.pageId!,
                    nodeId,
                  }))
                : run.frameTargets,
          });
        }
        const key = `${owner}:${payload.activityId}`;
        if (payload.phase === 'completed')
          retireWorking(owner, payload.activityId);
        else if (payload.phase === 'started') {
          if (!terminal.has(owner))
            activities.set(key, {
              ...payload,
              key,
              owner,
              phase: 'working',
              animate: fresh,
            });
        } else if (fresh && payload.receipt && !superseded(payload.receipt)) {
          const effect: CanvasActivity = {
            ...payload,
            key: `${key}:${payload.receipt.serverSequence}`,
            owner,
            phase: 'committed',
            animate: true,
          };
          retireWorking(owner, payload.activityId);
          if (applied.has(canvasReceiptKey(payload.receipt)))
            activities.set(effect.key, {
              ...effect,
              targets: applied.get(canvasReceiptKey(payload.receipt))?.targets,
              nodeIds: [
                ...new Set([
                  ...effect.nodeIds,
                  ...(applied.get(canvasReceiptKey(payload.receipt))?.nodeIds ?? []),
                ]),
              ].slice(0, 4096),
            });
          else pending.set(effect.key, effect);
          const joined = activities.get(effect.key);
          const running = runs.get(owner);
          if (joined && running && joined.operation !== 'read')
            setRun({
              ...running,
              frameWork: true,
              frameIds: running.assignedFrameIds?.length
                ? running.assignedFrameIds
                : joined.nodeIds,
              frameTargets: running.assignedFrameIds?.length
                ? undefined
                : (joined.targets ?? running.frameTargets),
              pageIds: [
                ...new Set([
                  ...running.pageIds,
                  ...(joined.targets ?? []).map((t) => t.pageId),
                ]),
              ],
            });
        }
      }
      while (acceptedTurns.size > LIMIT)
        acceptedTurns.delete(acceptedTurns.values().next().value!);
      while (terminal.size > LIMIT)
        terminal.delete(terminal.values().next().value!);
      capRuns();
      cap(activities);
      cap(pending);
      publish();
    },
    applied(receipt) {
      if (disposed) return;
      if (superseded(receipt)) return;
      latestReceipt = receipt;
      applied.set(canvasReceiptKey(receipt), receipt);
      for (const [key, effect] of pending) {
        if (effect.receipt && superseded(effect.receipt)) {
          pending.delete(key);
          continue;
        }
        if (
          effect.receipt &&
          canvasReceiptKey(effect.receipt) === canvasReceiptKey(receipt)
        ) {
          pending.delete(key);
          const run = runs.get(effect.owner);
          if (run && effect.operation !== 'read')
            setRun({
              ...run,
              frameWork: true,
              frameTargets: run.assignedFrameIds?.length
                ? undefined
                : (receipt.targets ?? run.frameTargets),
              frameIds: run.assignedFrameIds?.length
                ? run.assignedFrameIds
                : [...new Set([...effect.nodeIds, ...(receipt.nodeIds ?? [])])],
              pageIds: [
                ...new Set([
                  ...run.pageIds,
                  ...(receipt.targets ?? []).map((t) => t.pageId),
                ]),
              ],
            });
          activities.set(key, {
            ...effect,
            targets: receipt.targets,
            nodeIds: [
              ...new Set([...effect.nodeIds, ...(receipt.nodeIds ?? [])]),
            ].slice(0, 4096),
          });
        }
      }
      cap(activities);
      publish();
    },
    previewCommit(input) {
      const owner = `${input.sessionId}:${input.turnId}`;
      if (disposed || terminal.has(owner) || !connected.has(input.sessionId))
        return;
      const key = `${owner}:${input.activityId}`;
      const run = runs.get(owner);
      if (run && !delegatedFrames.get(owner)?.has(input.nodeId))
        setRun({ ...run, frameWork: true });
      activities.set(key, {
        key,
        owner,
        kind: 'canvas.activity',
        activityId: input.activityId,
        operation: 'edit',
        phase: 'committed',
        animate: true,
        pageId: input.pageId,
        nodeIds: [input.nodeId],
        removedIds: input.after === null ? [input.nodeId] : [],
        previewGeometry: { before: input.before, after: input.after },
      });
      cap(activities);
      publish();
    },
    consume(key) {
      if (disposed) return;
      if (publishing) {
        consumed.add(key);
        return;
      }
      if (activities.delete(key) || pending.delete(key)) publish();
    },
    reset() {
      if (disposed) return;
      consumed.clear();
      runs.clear();
      pausedCodeRuns.clear();
      activities.clear();
      pending.clear();
      connected.clear();
      locallyPending.clear();
      acceptedTurns.clear();
      lastSeq.clear();
      terminal.clear();
      interrupted.clear();
      cache.clear();
      latestReceipt = null;
      publish();
    },
    dispose() {
      disposed = true;
      consumed.clear();
      listeners.clear();
      runs.clear();
      pausedCodeRuns.clear();
      delegatedFrames.clear();
      activities.clear();
      pending.clear();
      connected.clear();
      locallyPending.clear();
      acceptedTurns.clear();
      lastSeq.clear();
      terminal.clear();
      interrupted.clear();
      cache.dispose();
      snapshot = {
        revision: snapshot.revision + 1,
        runs: [],
        activities: [],
        interrupted: [],
      };
    },
  };
}
