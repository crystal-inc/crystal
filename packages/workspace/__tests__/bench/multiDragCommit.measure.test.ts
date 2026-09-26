import { performance } from 'node:perf_hooks';

import { createNode } from '@repo/engine/nodes';
import { WorkspaceTesting } from '../../src/testing';
import { describe, expect, it } from 'vitest';

const ENABLED = process.env.CRYSTAL_MEASURE_DRAG_PIPELINE === '1';
const COUNTS = [100, 1_000, 10_000] as const;
const WARMUP_MOVES = 5;
const MEASURED_MOVES = 30;
const MOVE_COUNT = WARMUP_MOVES + MEASURED_MOVES;
const RESULT_PREFIX = 'DRAG_COMMIT_PIPELINE_RESULT ';

function distribution(values: readonly number[]) {
  const sorted = [...values].sort((left, right) => left - right);
  const pick = (quantile: number) =>
    sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * quantile))] ??
    0;
  return {
    p50: pick(0.5),
    p90: pick(0.9),
    p95: pick(0.95),
    max: sorted.at(-1) ?? 0,
    mean: values.reduce((sum, value) => sum + value, 0) / values.length,
  };
}

type ObserverPhase =
  | 'applyShadow'
  | 'invalidateCaches'
  | 'fireHooks'
  | 'fanOut';

type TimedMethod = (...args: never[]) => unknown;

function instrumentObserverPhases(graph: object) {
  const phaseTotals: Record<ObserverPhase, number> = {
    applyShadow: 0,
    invalidateCaches: 0,
    fireHooks: 0,
    fanOut: 0,
  };
  const graphInternals = graph as Record<string, unknown>;
  const subscriptions = graphInternals.subscriptions as Record<string, unknown>;
  const restores: Array<() => void> = [];

  const wrap = (
    target: Record<string, unknown>,
    method: string,
    phase: ObserverPhase,
  ) => {
    const original = target[method] as TimedMethod;
    target[method] = function (this: unknown, ...args: never[]) {
      const startedAt = performance.now();
      try {
        return original.apply(this, args);
      } finally {
        phaseTotals[phase] += performance.now() - startedAt;
      }
    };
    restores.push(() => {
      delete target[method];
    });
  };

  wrap(graphInternals, 'applyShadowChanges', 'applyShadow');
  wrap(graphInternals, 'invalidateCaches', 'invalidateCaches');
  wrap(graphInternals, 'fireHooks', 'fireHooks');
  wrap(subscriptions, 'fanOut', 'fanOut');

  return {
    reset() {
      for (const phase of Object.keys(phaseTotals) as ObserverPhase[]) {
        phaseTotals[phase] = 0;
      }
    },
    snapshot() {
      return { ...phaseTotals };
    },
    restore() {
      for (const restore of restores.reverse()) restore();
    },
  };
}

async function measure(count: number) {
  const doc = await WorkspaceTesting.open({
    workspaceId: `measure-multi-drag-commit-${count}`,
  });
  try {
    const graph = doc.getPages()[0]!.sceneGraph;
    const ids = Array.from(
      { length: count },
      (_, index) => `node-${index + 1}`,
    );
    await doc.atomic('Seed', () => {
      graph.batchUpdate(() => {
        for (let index = 0; index < ids.length; index += 1) {
          graph.addNode({
            ...createNode('rect', {
              transform: {
                x: index * 2,
                y: index * 2,
                width: 100,
                height: 80,
                rotation: 0,
              },
            }),
            id: ids[index]!,
          });
        }
      });
    });

    const commitMs: number[] = [];
    const batchUpdateMs: number[] = [];
    const mutationAdmissionMs: number[] = [];
    const observerMs: number[] = [];
    const observerScanAndDispatchMs: number[] = [];
    const observerApplyShadowMs: number[] = [];
    const observerInvalidateCachesMs: number[] = [];
    const observerFireHooksMs: number[] = [];
    const observerFanOutMs: number[] = [];
    const updateEncodeMs: number[] = [];
    const updateBytes: number[] = [];
    let pendingUpdateBytes = 0;
    let updateEvents = 0;
    let beforeObserversAt = 0;
    let afterTransactionAt = 0;
    let updateAt = 0;
    const onBeforeObserverCalls = () => {
      beforeObserversAt = performance.now();
    };
    const onAfterTransaction = () => {
      afterTransactionAt = performance.now();
    };
    const onUpdate = (update: Uint8Array) => {
      pendingUpdateBytes += update.byteLength;
      updateEvents += 1;
      updateAt = performance.now();
    };
    doc.ydoc.on('beforeObserverCalls', onBeforeObserverCalls);
    doc.ydoc.on('afterTransaction', onAfterTransaction);
    doc.ydoc.on('update', onUpdate);
    const observerInstrumentation = instrumentObserverPhases(graph);

    for (let move = 1; move <= MOVE_COUNT; move += 1) {
      observerInstrumentation.reset();
      pendingUpdateBytes = 0;
      beforeObserversAt = 0;
      afterTransactionAt = 0;
      updateAt = 0;
      const eventsBefore = updateEvents;
      const startedAt = performance.now();
      let writesStartedAt = 0;
      await doc.atomic('Move', () => {
        writesStartedAt = performance.now();
        graph.batchUpdate(() => {
          for (const id of ids) {
            graph.updateComponent(id, 'transform', { x: move, y: move });
          }
        });
        if (move > WARMUP_MOVES) {
          batchUpdateMs.push(performance.now() - writesStartedAt);
        }
      });
      if (move > WARMUP_MOVES) {
        const phases = observerInstrumentation.snapshot();
        const measuredObserverMs = afterTransactionAt - beforeObserversAt;
        commitMs.push(performance.now() - startedAt);
        mutationAdmissionMs.push(beforeObserversAt - writesStartedAt);
        observerMs.push(measuredObserverMs);
        observerApplyShadowMs.push(phases.applyShadow);
        observerInvalidateCachesMs.push(phases.invalidateCaches);
        observerFireHooksMs.push(phases.fireHooks);
        observerFanOutMs.push(phases.fanOut);
        observerScanAndDispatchMs.push(
          measuredObserverMs -
            phases.applyShadow -
            phases.invalidateCaches -
            phases.fireHooks -
            phases.fanOut,
        );
        updateEncodeMs.push(updateAt - afterTransactionAt);
        updateBytes.push(pendingUpdateBytes);
      }
      expect(updateEvents - eventsBefore).toBe(1);
      expect(beforeObserversAt).toBeGreaterThan(0);
      expect(afterTransactionAt).toBeGreaterThanOrEqual(beforeObserversAt);
      expect(updateAt).toBeGreaterThanOrEqual(afterTransactionAt);
    }

    for (const id of ids) {
      const transform = graph.getNode(id)?.components.transform;
      expect(transform?.x).toBe(MOVE_COUNT);
      expect(transform?.y).toBe(MOVE_COUNT);
    }
    doc.ydoc.off('beforeObserverCalls', onBeforeObserverCalls);
    doc.ydoc.off('afterTransaction', onAfterTransaction);
    doc.ydoc.off('update', onUpdate);
    observerInstrumentation.restore();
    return {
      selectedElements: count,
      warmupCommits: WARMUP_MOVES,
      measuredCommits: MEASURED_MOVES,
      atomicCommitMs: distribution(commitMs),
      batchUpdateMs: distribution(batchUpdateMs),
      mutationAdmissionMs: distribution(mutationAdmissionMs),
      observerMs: distribution(observerMs),
      observerBreakdownMs: {
        scanAndDispatch: distribution(observerScanAndDispatchMs),
        applyShadow: distribution(observerApplyShadowMs),
        invalidateCaches: distribution(observerInvalidateCachesMs),
        fireHooks: distribution(observerFireHooksMs),
        fanOut: distribution(observerFanOutMs),
      },
      updateEncodeMs: distribution(updateEncodeMs),
      encodedUpdateBytes: distribution(updateBytes),
      yjsUpdateEventsPerCommit: 1,
    };
  } finally {
    await doc.destroy();
  }
}

describe.runIf(ENABLED)('multi-selection drag commit measurement', () => {
  it('measures the exact WorkspaceDoc.atomic + SceneGraph.batchUpdate release path', async () => {
    const observations = [];
    for (const count of COUNTS) observations.push(await measure(count));
    console.log(
      `${RESULT_PREFIX}${JSON.stringify({
        schema: 'crystal.drag-commit-pipeline.v1',
        operation:
          'WorkspaceDoc.atomic > SceneGraph.batchUpdate > updateComponent(transform)',
        observations,
      })}`,
    );
    expect(observations).toHaveLength(COUNTS.length);
  }, 120_000);
});
