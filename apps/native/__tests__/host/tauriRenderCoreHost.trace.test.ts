import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CanvasTraceRecorder,
  CausalContextStore,
  decodeCompactFrameContextV2,
  decodeTraceProducerId,
  makeTraceRef,
  type TraceRecordV2,
} from '@repo/renderer/render-core/trace';
import {
  getInputLatencyHostPixelReadbackCapability,
  InputLatencyProbe,
  installInputLatencyProbe,
} from '@repo/renderer/render-core/latency';
import { FRAME_REPLY_MAGIC } from '../../src/host/render-core/nativeFrameCodec';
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

function presentedReply(
  inputSeq: number,
  sceneRevision: number,
  viewportRevision: number,
  frameId = 44,
): Uint8Array {
  const reply = new Uint8Array(52);
  const view = new DataView(reply.buffer);
  view.setUint32(0, FRAME_REPLY_MAGIC, true);
  view.setUint16(4, 1, true);
  view.setUint8(6, 1);
  view.setInt32(8, 0, true);
  view.setBigUint64(12, BigInt(frameId), true);
  view.setBigUint64(20, BigInt(inputSeq), true);
  view.setBigUint64(28, BigInt(sceneRevision), true);
  view.setBigUint64(36, BigInt(viewportRevision), true);
  view.setFloat64(44, 6, true);
  return reply;
}

function ownedCanvas(): HTMLCanvasElement {
  return {} as HTMLCanvasElement;
}

afterEach(() => vi.restoreAllMocks());

describe('createTauriRenderCoreHost causal frame tracing', () => {
  it('registers its exact host as async pixel readback until teardown', () => {
    const host = createTauriRenderCoreHost({
      invoke: vi.fn<TauriInvoke>().mockResolvedValue(0),
    });

    expect(getInputLatencyHostPixelReadbackCapability(host)).toBe('async');
    host.teardown();
    expect(getInputLatencyHostPixelReadbackCapability(host)).toBe('sync');
  });

  it('carries input identity through frame_commit and resolves the decoded native present', async () => {
    vi.spyOn(performance, 'now').mockReturnValue(118);
    const reply = presentedReply(7, 12, 3);
    const invoke = vi.fn<TauriInvoke>().mockResolvedValue(reply);
    const { recorder, contexts } = traceHarness();
    const probe = new InputLatencyProbe();
    const host = createTauriRenderCoreHost({
      invoke,
      traceRecorder: recorder,
      causalContexts: contexts,
      inputLatencyProbe: probe,
    });
    probe.setEnabled(true);
    probe.markInput(
      { inputSeq: 7, sceneRevision: 12, viewportRevision: 3 },
      100,
      0,
      0,
      {} as HTMLCanvasElement,
    );

    host.setViewport(1, 2, 3, 400, 300, 2);
    host.render(0, 16);
    // This later input is temporally closer to the reply, but it was not the
    // visual identity committed into this frame and therefore cannot resolve.
    probe.markInput(
      { inputSeq: 8, sceneRevision: 13, viewportRevision: 4 },
      105,
      0,
      0,
      {} as HTMLCanvasElement,
    );
    await flush();

    const frameCall = invoke.mock.calls.find(
      ([command]) => command === 'frame_commit',
    );
    expect(frameContext(frameCall!).context).toMatchObject({
      inputSeq: 7,
      sceneRevision: 12,
      viewportRevision: 3,
    });
    expect(probe.takeResolvedSamples()).toEqual([
      {
        kind: 'confirmed',
        confirmation: 'presented-frame',
        inputSeq: 7,
        frameId: 44,
        sceneRevision: 12,
        viewportRevision: 3,
        nativePresentedAtMs: 6,
        receiptUpperBoundMs: 18,
        absoluteLatencyEligible: false,
      },
    ]);
    expect(probe.latestPendingIdentity()).toEqual({
      inputSeq: 8,
      sceneRevision: 13,
      viewportRevision: 4,
    });
    host.teardown();
  });

  it('binds each native host to only the probe owned by its canvas', async () => {
    vi.spyOn(performance, 'now').mockReturnValue(120);
    const canvasA = ownedCanvas();
    const canvasB = ownedCanvas();
    const probeA = new InputLatencyProbe({ supportsPresentedFrames: true });
    const probeB = new InputLatencyProbe({ supportsPresentedFrames: true });
    probeA.setEnabled(true);
    probeB.setEnabled(true);
    const traceA = traceHarness();
    const traceB = traceHarness();
    const hostA = createTauriRenderCoreHost({
      invoke: vi.fn<TauriInvoke>().mockResolvedValue(presentedReply(7, 11, 1)),
      traceRecorder: traceA.recorder,
      causalContexts: traceA.contexts,
    });
    const hostB = createTauriRenderCoreHost({
      invoke: vi.fn<TauriInvoke>().mockResolvedValue(presentedReply(8, 22, 1)),
      traceRecorder: traceB.recorder,
      causalContexts: traceB.contexts,
    });
    const removeA = installInputLatencyProbe(canvasA, probeA, hostA);
    const removeB = installInputLatencyProbe(canvasB, probeB, hostB);
    probeA.markInput(
      { inputSeq: 7, sceneRevision: 11, viewportRevision: 1 },
      100,
      0,
      0,
      canvasA,
    );
    probeB.markInput(
      { inputSeq: 8, sceneRevision: 22, viewportRevision: 1 },
      101,
      0,
      0,
      canvasB,
    );

    hostA.setViewport(1, 0, 1, 100, 100, 1);
    hostA.render(0, 16);
    hostB.setViewport(2, 0, 1, 100, 100, 1);
    hostB.render(0, 16);
    await flush();

    expect(probeA.takeResolvedSamples()).toEqual([
      expect.objectContaining({ kind: 'confirmed', inputSeq: 7 }),
    ]);
    expect(probeB.takeResolvedSamples()).toEqual([
      expect.objectContaining({ kind: 'confirmed', inputSeq: 8 }),
    ]);
    hostA.teardown();
    hostB.teardown();
    removeA();
    removeB();
  });

  it('supersedes every earlier input claimed by one visual frame', async () => {
    vi.spyOn(performance, 'now').mockReturnValue(120);
    const invoke = vi
      .fn<TauriInvoke>()
      .mockResolvedValue(presentedReply(9, 14, 3));
    const { recorder, contexts } = traceHarness();
    const probe = new InputLatencyProbe({ supportsPresentedFrames: true });
    probe.setEnabled(true);
    const host = createTauriRenderCoreHost({
      invoke,
      traceRecorder: recorder,
      causalContexts: contexts,
      inputLatencyProbe: probe,
    });
    for (const inputSeq of [7, 8, 9]) {
      probe.markInput(
        { inputSeq, sceneRevision: inputSeq + 5, viewportRevision: 3 },
        90 + inputSeq,
        0,
        0,
        ownedCanvas(),
      );
    }

    host.setViewport(1, 0, 1, 100, 100, 1);
    host.render(0, 16);
    await flush();

    expect(probe.takeResolvedSamples()).toEqual([
      expect.objectContaining({ kind: 'superseded', inputSeq: 7 }),
      expect.objectContaining({ kind: 'superseded', inputSeq: 8 }),
      expect.objectContaining({ kind: 'confirmed', inputSeq: 9 }),
    ]);
    host.teardown();
  });

  it('rejects a mismatched reply without confirming its different pending identity', async () => {
    vi.spyOn(performance, 'now').mockReturnValue(120);
    const { recorder, contexts } = traceHarness();
    const probe = new InputLatencyProbe({ supportsPresentedFrames: true });
    probe.setEnabled(true);
    const host = createTauriRenderCoreHost({
      invoke: vi.fn<TauriInvoke>().mockResolvedValue(presentedReply(8, 13, 4)),
      traceRecorder: recorder,
      causalContexts: contexts,
      inputLatencyProbe: probe,
    });
    probe.markInput(
      { inputSeq: 7, sceneRevision: 12, viewportRevision: 3 },
      100,
      0,
      0,
      ownedCanvas(),
    );

    host.setViewport(1, 0, 1, 100, 100, 1);
    host.render(0, 16);
    probe.markInput(
      { inputSeq: 8, sceneRevision: 13, viewportRevision: 4 },
      105,
      0,
      0,
      ownedCanvas(),
    );
    await flush();

    expect(probe.takeResolvedSamples()).toEqual([
      expect.objectContaining({ kind: 'unsupported', inputSeq: 7 }),
      expect.objectContaining({ kind: 'unsupported', inputSeq: 8 }),
    ]);
    expect(probe.latestPendingIdentity()).toBeNull();
    host.teardown();
  });

  it('cancels the owned pending identity when the host dies or tears down', async () => {
    const deadProbe = new InputLatencyProbe({ supportsPresentedFrames: true });
    deadProbe.setEnabled(true);
    const deadTrace = traceHarness();
    const deadHost = createTauriRenderCoreHost({
      invoke: vi.fn<TauriInvoke>().mockRejectedValue(new Error('dead')),
      inputLatencyProbe: deadProbe,
      traceRecorder: deadTrace.recorder,
      causalContexts: deadTrace.contexts,
    });
    deadProbe.markInput(
      { inputSeq: 7, sceneRevision: 12, viewportRevision: 3 },
      100,
      0,
      0,
      ownedCanvas(),
    );
    deadHost.setViewport(1, 0, 1, 100, 100, 1);
    deadHost.render(0, 16);
    await flush();
    expect(deadProbe.takeResolvedSamples()).toEqual([
      expect.objectContaining({ kind: 'unsupported', inputSeq: 7 }),
    ]);

    const tornProbe = new InputLatencyProbe({ supportsPresentedFrames: true });
    tornProbe.setEnabled(true);
    const tornTrace = traceHarness();
    const tornHost = createTauriRenderCoreHost({
      invoke: vi.fn<TauriInvoke>().mockResolvedValue(0),
      inputLatencyProbe: tornProbe,
      traceRecorder: tornTrace.recorder,
      causalContexts: tornTrace.contexts,
    });
    tornProbe.markInput(
      { inputSeq: 8, sceneRevision: 13, viewportRevision: 4 },
      101,
      0,
      0,
      ownedCanvas(),
    );
    tornHost.teardown();
    expect(tornProbe.takeResolvedSamples()).toEqual([
      expect.objectContaining({ kind: 'unsupported', inputSeq: 8 }),
    ]);
  });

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
