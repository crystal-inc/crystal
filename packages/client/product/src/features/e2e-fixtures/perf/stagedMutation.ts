import { createLocalAgentEditorRequestHandler } from '@/features/agent/local/editor-requests/handleLocalAgentEditorRequest';
import { inputTimestamp } from '@repo/renderer/render-core/latency';
import { subscribeFrameMetrics } from '@/features/editor/devtools/tabs/performance/frameMetricsBus';
import { recordAgentFunctions } from './agentFunctionTimings';
import { startPerfAgentRun } from './agentCanvasRun';
import type { AgentSessionService } from '@/features/agent/application/agentSessionService';
import { solidFill } from '@repo/paint';
import { createNode } from '@repo/engine/nodes';
import { WorkspaceDoc } from '@repo/workspace';
import * as Y from 'yjs';
import { fromWorkspaceRenderScope, print } from '@repo/crystal-format';
import { LOCAL_AGENT_ORIGIN } from '@/features/agent/local/localAgentDocumentBridge';
import { observeWorkspaceCanonicalApply } from '@/features/editor/core/workspace/workspaceCanonicalActivity';

export const STAGED_WRITE_CAPACITY = 48;

/** Four cards with four children each, distributed across three existing boards. */
export async function armStagedMutation(
  doc: WorkspaceDoc,
  agent: AgentSessionService,
  input: 'wheel' | 'pointerdown',
  operation: 'insert' | 'edit',
  sequence: number,
  finishAfterTravel: number,
) {
  const page = doc.getPages()[0];
  if (!page) throw new Error('Staged canvas mutation needs an open scene');
  const graph = page.sceneGraph;
  const groups = Array.from({ length: 4 }, (_, group) => {
    const parent = 'modern-board-' + (group % 3);
    if (!graph.getNode(parent))
      throw new Error('Staged canvas mutation needs three modern boards');
    const card = createNode('frame', {
      transform: {
        x: 120 + (group === 3 ? 320 : 0),
        y: 560,
        width: 240,
        height: 220,
      },
      fills: { fills: [solidFill({ r: 1, g: 0, b: 1, a: 1 })] },
    });
    const children = Array.from({ length: 4 }, (_, index) => ({
      parent: card.id,
      node: createNode('rect', {
        transform: {
          x: 20 + 100 * (index % 2),
          y: 20 + 85 * Math.floor(index / 2),
          width: 80,
          height: 64,
        },
        fills: { fills: [solidFill({ r: 0, g: 1, b: 1, a: 1 })] },
      }),
    }));
    return [{ parent, node: card }, ...children];
  });
  const nodes = groups.flat();
  const receipt = {
    generation: 1,
    serverSequence: sequence,
    stateHash: nodes[0]!.node.id,
  };
  // The local helper prepares this payload in another process. Prepare it before
  // input so the measured editor work starts at the same boundary as a real edit.
  const boards = [...new Set(groups.map((group) => group[0]!.parent))];
  const removeFixtures = () =>
    doc.ephemeralLive(() =>
      graph.batchUpdate(() => {
        for (const group of groups) graph.removeNode(group[0]!.node.id);
      }),
    );
  if (operation === 'edit') {
    // Give the edit a real previous shape and paint at the same screen points.
    doc.ephemeralLive(() =>
      graph.batchUpdate(() => {
        for (const { node, parent } of nodes) {
          const { components } = node;
          graph.addNode(
            {
              ...node,
              components: {
                ...components,
                transform: {
                  ...components.transform,
                  width: components.transform.width - 8,
                  height: components.transform.height - 8,
                },
                fills: { fills: [solidFill({ r: 1, g: 0.5, b: 0, a: 1 })] },
              },
            },
            parent,
          );
        }
      }),
    );
  }
  // Generate the same update bytes a helper replica would send. All preparation
  // takes place before the timed gesture. Only application and the geometry
  // follow-up run on the editor's input path.
  type Pixel = { x: number; y: number; rgb: number[] };
  const updates: {
    bytes: Uint8Array;
    crystal: string;
    roots: string[];
    ids: string[];
    created: boolean;
    pixel?: Pixel;
  }[] = [];
  try {
    const replica = await WorkspaceDoc.createEphemeralFromSnapshot(
      doc.captureSnapshot(),
    );
    try {
      const remote = replica
        .getPages()
        .find((p) => p.id === page.id)!.sceneGraph;
      const transaction: Uint8Array[] = [];
      replica.ydoc.on('update', (bytes: Uint8Array) => transaction.push(bytes));
      // More updates than the native input program can request. Each input either
      // delivers the next helper write or arrives while its geometry is still running.
      for (let step = 0; step < STAGED_WRITE_CAPACITY; step++) {
        const group = step % groups.length;
        const board = group % 3;
        const roots =
          step === 0 || operation === 'edit' ? boards : [boards[board]!];
        const ids: string[] = [];
        let pixel: Pixel | undefined;
        remote.batchUpdate(() => {
          if (operation === 'insert' && step > 0) {
            const x = 10 + 14 * Math.floor((step - 1) / groups.length);
            const color = { r: 0, g: 1, b: 0, a: 1 };
            const accent = createNode('rect', {
              transform: { x, y: 174, width: 12, height: 15 },
              fills: { fills: [solidFill(color)] },
            });
            remote.addNode(accent, groups[group]![0]!.node.id);
            ids.push(accent.id);
            pixel = {
              x: board * 1480 + 120 + (group === 3 ? 320 : 0) + x + 6,
              y: 560 + 181,
              rgb: [0, 255, 0],
            };
            return;
          }
          for (const { node, parent } of nodes) {
            ids.push(node.id);
            if (operation === 'insert') {
              remote.addNode(node, parent);
              continue;
            }
            const alternate = step % 2 === 1;
            const { width, height } = node.components.transform;
            remote.updateComponent(node.id, 'transform', {
              width: width - (alternate ? 4 : 0),
              height: height - (alternate ? 4 : 0),
            });
            const fillId = remote.ensureCollectionItemId(node.id, 'fills', 0);
            if (!fillId) throw new Error('Missing fill on the staged element');
            remote.updateCollectionItem(node.id, 'fills', fillId, {
              paint: alternate
                ? solidFill({ r: 1, g: 1, b: 0, a: 1 }).paint
                : node.components.fills!.fills[0]!.paint,
            });
          }
        });
        if (!transaction.length)
          throw new Error('The scripted edit produced no Yjs update');
        updates.push({
          bytes:
            transaction.length === 1
              ? transaction[0]!
              : Y.mergeUpdates(transaction),
          crystal: print(fromWorkspaceRenderScope(replica, { rootIds: roots })),
          roots,
          ids,
          created: operation === 'insert',
          pixel,
        });
        transaction.length = 0;
      }
    } finally {
      await replica.destroy();
    }
  } catch (error) {
    if (operation === 'edit') removeFixtures();
    throw error;
  }
  const handle = createLocalAgentEditorRequestHandler((id) =>
    id === doc.id ? doc : undefined,
  );
  let run: ReturnType<typeof startPerfAgentRun> | undefined;
  let stopFunctions: ReturnType<typeof recordAgentFunctions> | undefined;
  let functionTimings:
    | ReturnType<ReturnType<typeof recordAgentFunctions>>
    | undefined;
  let firstInputAt: number | undefined;
  let firstPresentedAt: number | undefined;
  let agentStartedAt: number | undefined;
  let firstWriteAt: number | undefined;
  let lastWriteAt: number | undefined;
  let agentFinishedAt: number | undefined;
  let lastInputAt: number | undefined;
  let before = 0,
    after = 0,
    travel = 0;
  const gesture = input === 'wheel' ? 'camera' : 'drag';
  let postTurnPresentedAt: number | undefined;
  let notifyPresentation: (() => void) | undefined;
  const unsubscribe = subscribeFrameMetrics((frame) => {
    for (const sample of frame.latency ?? []) {
      if (
        sample.kind !== 'confirmed' ||
        sample.confirmation !== 'presented-frame' ||
        sample.gesture !== gesture ||
        firstInputAt === undefined ||
        sample.inputMs < firstInputAt
      )
        continue;
      firstPresentedAt ??= performance.now();
      if (
        agentFinishedAt !== undefined &&
        sample.inputMs > agentFinishedAt &&
        lastInputAt !== undefined &&
        sample.inputMs <= lastInputAt
      ) {
        postTurnPresentedAt ??= performance.now();
        notifyPresentation?.();
      }
    }
  });
  const controller = new AbortController();
  let inFlight: Promise<void> | undefined;
  let failed: unknown;
  let commits = 0;
  let inputs = 0;
  let duringGeometry = 0;
  let started = false;
  let stopped = false;
  const pixels: Pixel[] = [];
  const apply = async () => {
    if (!run) {
      agentStartedAt = performance.now();
      stopFunctions = recordAgentFunctions();
      run = startPerfAgentRun(agent, doc, page.id, boards);
    }
    const next = updates[commits];
    if (!next) {
      failed = new Error('Gesture outlasted the prepared agent writes');
      return;
    }
    const row = {
      ...receipt,
      serverSequence: sequence + commits,
      stateHash: receipt.stateHash + '-' + commits,
    };
    const edit = {
      kind: 'canvas.activity',
      activityId: 'edit-' + commits,
      operation: 'edit',
      pageId: page.id,
    } as const;
    const previous = next.created ? next.roots : next.ids;
    run.send({ ...edit, phase: 'started', nodeIds: previous });
    observeWorkspaceCanonicalApply(
      doc,
      {
        ...row,
        author: { kind: 'agent', runId: run.turnId, onBehalfOf: 'bench' },
      },
      () => Y.applyUpdate(doc.ydoc, next.bytes, LOCAL_AGENT_ORIGIN),
    );
    run.send({
      ...edit,
      phase: 'committed',
      nodeIds: next.ids,
      createdIds: next.created ? next.ids : [],
      removedIds: [],
      receipt: row,
    });
    run.send({ ...edit, phase: 'completed', nodeIds: previous });
    const review = {
      kind: 'canvas.activity',
      activityId: 'review-' + commits,
      operation: 'review',
      pageId: page.id,
      nodeIds: next.roots,
    } as const;
    run.send({ ...review, phase: 'started' });
    lastWriteAt = performance.now();
    firstWriteAt ??= lastWriteAt;
    commits++;
    if (next.pixel) pixels.push(next.pixel);
    await handle(
      {
        op: 'geometry',
        documentId: doc.id,
        rootIds: next.roots,
        crystal: next.crystal,
      },
      controller.signal,
    ).then((result) => {
      if (result.op !== 'geometry') throw new Error('Expected agent geometry');
      const boxes = new Set(result.boxes.map(([id]) => id));
      if (!next.ids.every((id) => boxes.has(id)))
        throw new Error('Geometry omitted changed elements');
    });
    run.send({ ...review, phase: 'completed' });
    if (travel >= finishAfterTravel && commits >= 3) {
      run.finish();
      run = undefined;
      agentFinishedAt = performance.now();
      functionTimings = stopFunctions?.();
      stopFunctions = undefined;
    }
  };
  // A helper response enters the webview in its own task. Applying Yjs from a
  // pointer listener would charge every write directly to event dispatch.
  const activity = new MessageChannel();
  let pendingDelivery = false;
  let resolveDelivery: (() => void) | undefined;
  activity.port1.onmessage = () => {
    pendingDelivery = false;
    void apply()
      .catch((error) => {
        failed = error;
      })
      .finally(() => {
        resolveDelivery?.();
        resolveDelivery = undefined;
        inFlight = undefined;
      });
  };
  let duringDelivery = 0;
  let lastX = 0;
  const onInput = (event: Event) => {
    if (stopped) return;
    inputs++;
    const timestamp = inputTimestamp(event.timeStamp);
    firstInputAt ??= timestamp;
    lastInputAt = timestamp;
    if (event instanceof WheelEvent)
      travel += Math.abs(event.deltaX || event.deltaY);
    else {
      const x = (event as PointerEvent).clientX;
      travel += Math.abs(x - lastX);
      lastX = x;
    }
    if (agentFinishedAt !== undefined) {
      if (timestamp > agentFinishedAt) after++;
      return;
    }
    if (firstPresentedAt === undefined || timestamp <= firstPresentedAt) {
      before++;
      return;
    }
    if (inFlight) {
      if (pendingDelivery) duringDelivery++;
      else duringGeometry++;
      return;
    }
    if (failed) return;
    pendingDelivery = true;
    inFlight = new Promise<void>((resolve) => {
      resolveDelivery = resolve;
    });
    activity.port2.postMessage(null);
  };
  const motion = (event: Event) => {
    if (
      input === 'pointerdown' &&
      (!started || !(event as PointerEvent).buttons)
    )
      return;
    onInput(event);
  };
  const begin = (event: PointerEvent) => {
    started = true;
    lastX = event.clientX;
  };
  const motionType = input === 'wheel' ? 'wheel' : 'pointermove';
  const options = { capture: true, passive: true };
  if (input === 'pointerdown')
    window.addEventListener('pointerdown', begin, { ...options, once: true });
  window.addEventListener(motionType, motion, options);
  const stop = () => {
    stopped = true;
    window.removeEventListener('pointerdown', begin, true);
    window.removeEventListener(motionType, motion, true);
  };
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    stop();
    activity.port1.close();
    activity.port2.close();
    resolveDelivery?.();
    controller.abort();
    unsubscribe();
    run?.finish();
    stopFunctions?.();
    observeWorkspaceCanonicalApply(
      doc,
      { ...receipt, serverSequence: sequence + updates.length },
      removeFixtures,
    );
  };
  return {
    dispose,
    async endInput() {
      stop();
      await inFlight;
      if (failed) throw failed;
      const timeline = {
        firstInputAt,
        firstPresentedAt,
        agentStartedAt,
        firstWriteAt,
        lastWriteAt,
        agentFinishedAt,
        lastInputAt,
      };
      if (
        !before ||
        after < 2 ||
        commits < 3 ||
        firstInputAt === undefined ||
        firstPresentedAt === undefined ||
        agentStartedAt === undefined ||
        firstWriteAt === undefined ||
        lastWriteAt === undefined ||
        agentFinishedAt === undefined ||
        lastInputAt === undefined ||
        !(
          firstInputAt < firstPresentedAt &&
          firstPresentedAt < agentStartedAt &&
          agentStartedAt <= firstWriteAt &&
          firstWriteAt < lastWriteAt &&
          lastWriteAt <= agentFinishedAt &&
          agentFinishedAt < lastInputAt
        )
      ) {
        throw new Error(
          'Gesture did not enclose the complete agent turn: ' +
            JSON.stringify({
              timeline,
              before,
              commits,
              after,
              inputs,
              travel,
              finishAfterTravel,
            }),
        );
      }
      if (postTurnPresentedAt === undefined) {
        await new Promise<void>((resolve, reject) => {
          const timeout = setTimeout(
            () =>
              reject(
                new Error(
                  'No Metal receipt for motion after the agent finished: ' +
                    JSON.stringify(timeline),
                ),
              ),
            8000,
          );
          notifyPresentation = () => {
            clearTimeout(timeout);
            resolve();
          };
        });
      }
      return {
        timeline: {
          ...timeline,
          agentStartedAt,
          agentFinishedAt,
          postTurnPresentedAt,
        },
        before,
        after,
        functionTimings,
        commits,
        inputs,
        duringGeometry,
        duringDelivery,
        pixels,
        yellow: operation === 'edit' && commits % 2 === 0,
      };
    },
  };
}
