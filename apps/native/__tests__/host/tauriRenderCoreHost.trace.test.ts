import { describe, expect, it, vi } from 'vitest';
import {
  CanvasTraceRecorder,
  CausalContextStore,
  decodeCompactFrameContextV2,
  decodeTraceProducerId,
  makeTraceRef,
  type TraceRecordV2,
} from '@repo/renderer/render-core/trace';
import {
  createTauriRenderCoreHost,
  type TauriInvoke,
} from '../../src/host/tauriRenderCoreHost';

const flush = (): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, 0));

function traceHarness() {
  let now = 1;
  const recorder = new CanvasTraceRecorder({
    producerId: decodeTraceProducerId(1),
    nowMonotonicMs: () => now++,
    encodeRecord: (record) => new TextEncoder().encode(JSON.stringify(record)),
  });
  recorder.startLight({ sessionId: 'native-host-trace-test' });
  return { recorder, contexts: new CausalContextStore() };
}

function frameContext(call: readonly unknown[]) {
  const bytes = call[1] as Uint8Array;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const contextLength = view.getUint32(8, true);
  return {
    version: view.getUint16(4, true),
    context: decodeCompactFrameContextV2(
      bytes.subarray(12, 12 + contextLength),
    ),
  };
}

describe('createTauriRenderCoreHost causal frame tracing', () => {
  it('admits a commit breadcrumb and schedule record before sending v2', async () => {
    const invoke = vi.fn<TauriInvoke>().mockResolvedValue(0);
    const { recorder, contexts } = traceHarness();
    const token = contexts.enter({
      causeRef: makeTraceRef(5, 91),
      sceneRevision: 11,
      viewportRevision: 12,
      inputSeq: 13,
      gestureSeq: 14,
      scenarioStepSeq: 15,
    });
    const host = createTauriRenderCoreHost({
      invoke,
      traceRecorder: recorder,
      causalContexts: contexts,
    });

    host.setViewport(1, 2, 3, 400, 300, 2);
    host.render(0, 16);
    await flush();
    contexts.leave(token);

    const frameCall = invoke.mock.calls.find(
      ([command]) => command === 'frame_commit',
    );
    expect(frameCall).toBeDefined();
    const decoded = frameContext(frameCall!);
    expect(decoded).toMatchObject({
      version: 2,
      context: {
        causeRef: { producerId: 5, producerSeq: 91 },
        sceneRevision: 11,
        viewportRevision: 12,
        inputSeq: 13,
        gestureSeq: 14,
        scenarioStepSeq: 15,
      },
    });
    const records = recorder.stop().records;
    expect(
      records.map(({ kind, action, siteId }) => ({ kind, action, siteId })),
    ).toEqual([
      { kind: 'trace-context', action: 'submit', siteId: 3 },
      { kind: 'canvas-event', action: 'schedule', siteId: 11 },
    ]);
    expect(records[1]!.causeRef).toEqual(decoded.context.commitRef);
    host.teardown();
  });

  it('allocates no trace identity for an empty settled frame', () => {
    const invoke = vi.fn<TauriInvoke>().mockResolvedValue(0);
    const { recorder, contexts } = traceHarness();
    const host = createTauriRenderCoreHost({
      invoke,
      traceRecorder: recorder,
      causalContexts: contexts,
    });

    host.render(0, 16);

    expect(recorder.stop().records).toEqual([]);
    expect(invoke).not.toHaveBeenCalledWith('frame_commit', expect.anything());
    host.teardown();
  });

  it('records bounded superseded refs and sends only the surviving viewport commit', async () => {
    let releaseBarrier!: (value: unknown) => void;
    const barrier = new Promise((resolve) => {
      releaseBarrier = resolve;
    });
    const invoke = vi.fn<TauriInvoke>((command) =>
      command === 'register_asset' ? barrier : Promise.resolve(0),
    );
    const { recorder, contexts } = traceHarness();
    const host = createTauriRenderCoreHost({
      invoke,
      traceRecorder: recorder,
      causalContexts: contexts,
    });
    host.registerAsset(1, new Uint8Array([1]));

    for (let revision = 1; revision <= 3; revision += 1) {
      const token = contexts.enter({ viewportRevision: revision });
      host.setViewport(revision, 0, 1, 100, 100, 1);
      host.render(0, 16);
      contexts.leave(token);
    }
    releaseBarrier(0);
    await flush();
    await flush();

    const frameCalls = invoke.mock.calls.filter(
      ([command]) => command === 'frame_commit',
    );
    expect(frameCalls).toHaveLength(1);
    expect(frameContext(frameCalls[0]!).context.viewportRevision).toBe(3);
    const records = recorder.stop().records;
    const commits = records.filter((record) => record.kind === 'trace-context');
    const coalesced = records.find(
      (record) => record.siteId === 4 && record.reason === 'queue-coalesced',
    ) as TraceRecordV2;
    expect(coalesced.causeRef).toEqual(
      commits[2] && {
        producerId: commits[2].producerId,
        producerSeq: commits[2].producerSeq,
      },
    );
    expect(coalesced.payload).toMatchObject({
      kind: 'metrics',
      facts: [
        {
          kind: 'ref',
          value: {
            producerId: commits[0]!.producerId,
            producerSeq: commits[0]!.producerSeq,
          },
        },
        {
          kind: 'ref',
          value: {
            producerId: commits[1]!.producerId,
            producerSeq: commits[1]!.producerSeq,
          },
        },
        { kind: 'number', value: 2 },
        { kind: 'number' },
      ],
    });
    host.teardown();
  });

  it('keeps untraced callers on v1 bytes', async () => {
    const invoke = vi.fn<TauriInvoke>().mockResolvedValue(0);
    const { recorder } = traceHarness();
    const host = createTauriRenderCoreHost({ invoke, traceRecorder: recorder });
    host.setViewport(0, 0, 1, 100, 100, 1);
    host.render(0, 16);
    await flush();

    const bytes = invoke.mock.calls.find(
      ([command]) => command === 'frame_commit',
    )![1] as Uint8Array;
    expect(
      new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint16(
        4,
        true,
      ),
    ).toBe(1);
    expect(recorder.stop().records).toEqual([]);
    host.teardown();
  });
});
