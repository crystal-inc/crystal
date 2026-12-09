import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CanvasTraceRecorder,
  CausalContextStore,
  decodeCompactFrameContextV2,
  decodeTraceProducerId,
  makeTraceRef,
  TRACE_ACTIONS,
  TRACE_REASONS,
  TRACE_RECORD_KINDS,
  TRACE_SUBJECTS,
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
import frameReplies from '../../fixtures/frame-commit-reply-rust-pack.json';
import { inertTextMeasurement } from './_inertTextMeasurement';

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

function terminalReply(outcome: 2 | 3 | 4): Uint8Array {
  const reply = new Uint8Array(52);
  const view = new DataView(reply.buffer);
  view.setUint32(0, FRAME_REPLY_MAGIC, true);
  view.setUint16(4, 1, true);
  view.setUint8(6, outcome);
  view.setInt32(8, 0, true);
  return reply;
}

function pendingReply(ticket: number): Uint8Array {
  const reply = new Uint8Array(52);
  const view = new DataView(reply.buffer);
  view.setUint32(0, FRAME_REPLY_MAGIC, true);
  view.setUint16(4, 1, true);
  view.setUint8(6, 5);
  view.setInt32(8, 0, true);
  view.setBigUint64(12, BigInt(ticket), true);
  return reply;
}

function ownedCanvas(): HTMLCanvasElement {
  return {} as HTMLCanvasElement;
}

function expectMandatoryTraceEnvelope(records: readonly TraceRecordV2[]): void {
  expect(
    records.map(({ kind, producerSeq, action, subject, reason }) => ({
      kind,
      producerSeq,
      action,
      subject,
      reason,
    })),
  ).toEqual([
    {
      kind: 'trace-capabilities',
      producerSeq: 1,
      action: 'signal',
      subject: 'session',
      reason: 'manual',
    },
    {
      kind: 'session-stop',
      producerSeq: 2,
      action: 'submit',
      subject: 'session',
      reason: 'manual',
    },
  ]);
  const capability = records[0];
  expect(capability?.kind).toBe('trace-capabilities');
  if (capability?.kind === 'trace-capabilities') {
    expect(capability.sequenceBase).toBe(1);
    expect(capability.recordKinds).toEqual(Object.keys(TRACE_RECORD_KINDS));
    expect(capability.actions).toEqual(Object.keys(TRACE_ACTIONS));
    expect(capability.subjects).toEqual(Object.keys(TRACE_SUBJECTS));
    expect(capability.reasons).toEqual(Object.keys(TRACE_REASONS));
  }
  const terminal = records[1];
  expect(terminal?.kind).toBe('session-stop');
  if (terminal?.kind === 'session-stop') expect(terminal.losses).toEqual([]);
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('createTauriRenderCoreHost causal frame tracing', () => {
  it('does not attribute an earlier session acknowledgement to a restarted recording', async () => {
    const { recorder, contexts } = traceHarness();
    let acknowledge!: (value: number) => void;
    const first = new Promise<number>((resolve) => {
      acknowledge = resolve;
    });
    const invoke = vi
      .fn<TauriInvoke>()
      .mockReturnValueOnce(first)
      .mockResolvedValue(0);
    const host = createTauriRenderCoreHost({
      textMeasurement: inertTextMeasurement(),
      invoke,
      traceRecorder: recorder,
      causalContexts: contexts,
    });
    host.resizeSurface(800, 600);
    host.resizeSurface(850, 650);
    recorder.stop();
    recorder.startLight({ sessionId: 'session-b' });
    acknowledge(0);
    await flush();
    host.resizeSurface(900, 700);
    await flush();
    const events = recorder
      .stop()
      .records.filter((record) => record.siteId === 18);
    expect(events).toHaveLength(2);
    expect(events.map((record) => record.payload)).toEqual([
      expect.objectContaining({
        facts: expect.arrayContaining([
          { kind: 'number', metricId: 1, value: 1 },
        ]),
      }),
      expect.objectContaining({
        facts: expect.arrayContaining([
          { kind: 'number', metricId: 1, value: 2 },
        ]),
      }),
    ]);
    host.teardown();
  });

  it('exports queue dispatch and acknowledgement metrics through the existing trace recorder', async () => {
    vi.spyOn(performance, 'now').mockReturnValue(100);
    const { recorder, contexts } = traceHarness();
    const host = createTauriRenderCoreHost({
      textMeasurement: inertTextMeasurement(),
      invoke: vi.fn<TauriInvoke>().mockResolvedValue(0),
      traceRecorder: recorder,
      causalContexts: contexts,
    });
    host.resizeSurface(800, 600);
    await flush();
    const events = recorder
      .stop()
      .records.filter((record) => record.siteId === 18);
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({
      action: 'process',
      subject: 'queue',
      payload: {
        kind: 'metrics',
        facts: expect.arrayContaining([
          { kind: 'number', metricId: 1, value: 1 },
          { kind: 'number', metricId: 9, value: 2 },
        ]),
      },
    });
    expect(events[0]?.payload).toMatchObject({
      facts: expect.not.arrayContaining([
        expect.objectContaining({ metricId: 4 }),
      ]),
    });
    expect(events[1]).toMatchObject({
      payload: {
        kind: 'metrics',
        facts: expect.arrayContaining([
          { kind: 'number', metricId: 1, value: 2 },
          { kind: 'number', metricId: 4, value: 0 },
        ]),
      },
    });
    host.teardown();
  });

  it('registers its exact host as async pixel readback until teardown', () => {
    const host = createTauriRenderCoreHost({
      textMeasurement: inertTextMeasurement(),
      invoke: vi.fn<TauriInvoke>().mockResolvedValue(0),
    });

    expect(getInputLatencyHostPixelReadbackCapability(host)).toBe('async');
    host.teardown();
    expect(getInputLatencyHostPixelReadbackCapability(host)).toBe('sync');
  });

  it('keeps the canvas alive when recording starts on an unchanged loaded scene', async () => {
    const { recorder, contexts } = traceHarness();
    const probe = new InputLatencyProbe();
    const onHostDead = vi.fn();
    // Exact native reply captured from the failed 10k scene: scene revision 0
    // is the loaded graph's initial revision, not an absent identity.
    const reply = Uint8Array.from([
      78, 70, 80, 49, 1, 0, 1, 0, 0, 0, 0, 0, 142, 9, 0, 0, 0, 0, 0, 0, 1, 0, 0,
      0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 19, 211,
      133, 156, 193, 30, 76, 65,
    ]);
    const invoke = vi.fn<TauriInvoke>().mockResolvedValue(reply);
    const host = createTauriRenderCoreHost({
      textMeasurement: inertTextMeasurement(),
      invoke,
      traceRecorder: recorder,
      causalContexts: contexts,
      inputLatencyProbe: probe,
      onHostDead,
    });
    probe.setEnabled(true);
    probe.markInput(
      { inputSeq: 1, sceneRevision: 0, viewportRevision: 1 },
      performance.now(),
      0,
      0,
      ownedCanvas(),
    );
    host.setViewport(1, 2, 0.02, 400, 300, 2);
    host.render(0, 16);
    await flush();
    expect(onHostDead).not.toHaveBeenCalled();
    expect(probe.takeResolvedSamples()).toEqual([
      expect.objectContaining({
        kind: 'confirmed',
        confirmation: 'presented-frame',
        inputSeq: 1,
        sceneRevision: 0,
        viewportRevision: 1,
        frameId: 2446,
      }),
    ]);
    host.teardown();
  });

  it.each(['trace', 'e2e'] as const)(
    'binds a settled input to the exact native present in %s',
    async (mode) => {
      vi.stubEnv('VITE_E2E', mode === 'e2e' ? 'true' : 'false');
      vi.spyOn(performance, 'now').mockReturnValue(118);
      const packed = frameReplies.cases.find(
        (entry) => entry.name === 'presented-safe-max',
      )!;
      const reply = Uint8Array.from(packed.hex.match(/../g)!, (byte) =>
        Number.parseInt(byte, 16),
      );
      const invoke = vi.fn<TauriInvoke>().mockResolvedValue(reply);
      const { recorder, contexts } = traceHarness();
      const probe = new InputLatencyProbe();
      const host = createTauriRenderCoreHost({
        textMeasurement: inertTextMeasurement(),
        invoke,
        ...(mode === 'trace'
          ? { traceRecorder: recorder, causalContexts: contexts }
          : {}),
        inputLatencyProbe: probe,
      });
      probe.setEnabled(true);
      const reservation = probe.reserveInput(
        7,
        100,
        0,
        0,
        {} as HTMLCanvasElement,
      );
      expect(reservation).not.toBeNull();
      expect(probe.latestPendingIdentity()).toBeNull();
      expect(
        probe.bindInput(reservation!, {
          inputSeq: 7,
          sceneRevision: 12,
          viewportRevision: 3,
        }),
      ).toBe(true);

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
          frameId: Number.MAX_SAFE_INTEGER,
          containedInputSeq: 9,
          demand: 'fresh',
          sceneRevision: 12,
          viewportRevision: 3,
          inputMs: 100,
          nativePresentedAtMs: 118,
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
    },
  );

  it('ships the next frame before an applied frame is presented, then resolves its present', async () => {
    let now = 100;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    let nextTicket = 9;
    const presentations = new Map<number, (reply: Uint8Array) => void>();
    const invoke = vi.fn<TauriInvoke>(async (command, args) => {
      if (command === 'frame_commit') return pendingReply(nextTicket++);
      if (command === 'frame_presentation') {
        const { ticket } = args as { ticket: number };
        return new Promise<Uint8Array>((resolve) => {
          presentations.set(ticket, resolve);
        });
      }
      return undefined;
    });
    const { recorder, contexts } = traceHarness();
    const probe = new InputLatencyProbe();
    const host = createTauriRenderCoreHost({
      textMeasurement: inertTextMeasurement(),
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
    await flush();

    probe.markInput(
      { inputSeq: 8, sceneRevision: 12, viewportRevision: 4 },
      110,
      0,
      0,
      {} as HTMLCanvasElement,
    );
    host.setViewport(2, 2, 3, 400, 300, 2);
    host.render(0, 16);
    await flush();

    const commits = invoke.mock.calls.filter(
      ([command]) => command === 'frame_commit',
    );
    expect(commits).toHaveLength(2);
    expect([...presentations.keys()]).toEqual([9, 10]);
    expect(probe.takeResolvedSamples()).toEqual([]);

    now = 130;
    presentations.get(9)!(presentedReply(7, 12, 3));
    presentations.get(10)!(presentedReply(8, 12, 4, 45));
    await flush();
    expect(probe.takeResolvedSamples()).toEqual([
      expect.objectContaining({
        kind: 'confirmed',
        inputSeq: 7,
        frameId: 44,
        receiptUpperBoundMs: 30,
      }),
      expect.objectContaining({
        kind: 'confirmed',
        inputSeq: 8,
        frameId: 45,
        receiptUpperBoundMs: 20,
      }),
    ]);
    host.teardown();
  });

  it('terminalizes an exact native commit with no visual work as unpainted', async () => {
    const probe = new InputLatencyProbe({ supportsPresentedFrames: true });
    probe.setEnabled(true);
    const { recorder, contexts } = traceHarness();
    const host = createTauriRenderCoreHost({
      textMeasurement: inertTextMeasurement(),
      invoke: vi.fn<TauriInvoke>().mockResolvedValue(terminalReply(3)),
      traceRecorder: recorder,
      causalContexts: contexts,
      inputLatencyProbe: probe,
    });
    const reservation = probe.reserveInput(7, 100, 0, 0, ownedCanvas());
    expect(reservation).not.toBeNull();
    expect(
      probe.bindInput(reservation!, {
        inputSeq: 7,
        sceneRevision: 12,
        viewportRevision: 3,
      }),
    ).toBe(true);

    host.setViewport(1, 2, 3, 400, 300, 2);
    host.render(0, 16);
    await flush();

    expect(probe.takeResolvedSamples()).toEqual([
      {
        kind: 'unpainted',
        inputSeq: 7,
        sceneRevision: 12,
        viewportRevision: 3,
      },
    ]);
    expect(probe.latestPendingIdentity()).toBeNull();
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
      textMeasurement: inertTextMeasurement(),
      invoke: vi.fn<TauriInvoke>().mockResolvedValue(presentedReply(7, 11, 1)),
      traceRecorder: traceA.recorder,
      causalContexts: traceA.contexts,
    });
    const hostB = createTauriRenderCoreHost({
      textMeasurement: inertTextMeasurement(),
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
      textMeasurement: inertTextMeasurement(),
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
      textMeasurement: inertTextMeasurement(),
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
      textMeasurement: inertTextMeasurement(),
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
      textMeasurement: inertTextMeasurement(),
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
      textMeasurement: inertTextMeasurement(),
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
      records.map(({ kind, producerSeq, action, siteId }) => ({
        kind,
        producerSeq,
        action,
        siteId,
      })),
    ).toEqual([
      {
        kind: 'trace-capabilities',
        producerSeq: 1,
        action: 'signal',
        siteId: undefined,
      },
      {
        kind: 'trace-context',
        producerSeq: 2,
        action: 'submit',
        siteId: 3,
      },
      {
        kind: 'canvas-event',
        producerSeq: 3,
        action: 'schedule',
        siteId: 11,
      },
      { kind: 'canvas-event', producerSeq: 4, action: 'process', siteId: 18 },
      { kind: 'canvas-event', producerSeq: 5, action: 'process', siteId: 18 },
      {
        kind: 'session-stop',
        producerSeq: 6,
        action: 'submit',
        siteId: undefined,
      },
    ]);
    const capability = records[0];
    expect(capability?.kind).toBe('trace-capabilities');
    if (capability?.kind === 'trace-capabilities') {
      expect(capability.sequenceBase).toBe(1);
      expect(capability.recordKinds).toEqual(Object.keys(TRACE_RECORD_KINDS));
      expect(capability.actions).toEqual(Object.keys(TRACE_ACTIONS));
      expect(capability.subjects).toEqual(Object.keys(TRACE_SUBJECTS));
      expect(capability.reasons).toEqual(Object.keys(TRACE_REASONS));
    }
    expect(records[2]!.causeRef).toEqual(decoded.context.commitRef);
    const terminal = records[5];
    expect(terminal?.kind).toBe('session-stop');
    if (terminal?.kind === 'session-stop') expect(terminal.losses).toEqual([]);
    host.teardown();
  });

  it('allocates no trace identity for an empty settled frame', () => {
    const invoke = vi.fn<TauriInvoke>().mockResolvedValue(0);
    const { recorder, contexts } = traceHarness();
    const host = createTauriRenderCoreHost({
      textMeasurement: inertTextMeasurement(),
      invoke,
      traceRecorder: recorder,
      causalContexts: contexts,
    });

    host.render(0, 16);

    expectMandatoryTraceEnvelope(recorder.stop().records);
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
      textMeasurement: inertTextMeasurement(),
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
    const host = createTauriRenderCoreHost({
      textMeasurement: inertTextMeasurement(),
      invoke,
      traceRecorder: recorder,
    });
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
    expectMandatoryTraceEnvelope(recorder.stop().records);
    host.teardown();
  });
});
