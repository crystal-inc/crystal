import { describe, expect, it, vi } from 'vitest';
import {
  CanvasTraceRecorder,
  CausalContextStore,
  decodeTraceProducerId,
  decodeTraceScopeId,
} from '@repo/renderer/render-core/trace';
import { createNativeProfileRecordingHost } from '../../src/host/profileRecording';

function parseNdjson(ndjson: string): Array<Record<string, unknown>> {
  return ndjson
    .trimEnd()
    .split('\n')
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

describe('createNativeProfileRecordingHost', () => {
  it('exposes terminal persistence health when the final writer append is rejected', async () => {
    const persistenceHealth = {
      degraded: true,
      acceptedBatches: 2,
      acceptedBytes: 91,
      rejectedBatches: 0,
      rejectedBytes: 0,
      writeFailureBatches: 1,
      writeFailureBytes: 0,
      losses: [{ source: 'session-writer', count: 1, reported: 0 }],
    };
    const invoke = vi.fn(async (command: string) => {
      if (command === 'plugin:crystal-dev-profile|finish') {
        throw {
          code: 'profile-io',
          message: 'failed to finalize profile recording',
          persistenceHealth,
        };
      }
    });
    const host = createNativeProfileRecordingHost(invoke);

    await expect(
      host.finish('session-1', {
        finishedAtUnixMs: 2,
        seq: 0,
        reactCommitCount: 0,
        renderFrameCount: 0,
        droppedCount: 0,
      }),
    ).rejects.toMatchObject({
      name: 'NativeProfileRecordingError',
      code: 'profile-io',
      message: 'failed to finalize profile recording',
      persistenceHealth,
    });
  });

  it('persists ordered TS v2 records and enriches native heartbeats from the shared recorder', async () => {
    const invoke = vi.fn(async () => undefined);
    let now = 1;
    const recorder = new CanvasTraceRecorder({
      producerId: decodeTraceProducerId(1),
      nowMonotonicMs: () => now++,
      encodeRecord: (record) =>
        new TextEncoder().encode(JSON.stringify(record)),
    });
    const causalContexts = new CausalContextStore();
    const host = createNativeProfileRecordingHost(invoke, {
      recorder,
      causalContexts,
    });

    await host.startTrace!('session-1', {
      advertisedHeartbeatIntervalMs: 250,
    });
    const token = causalContexts.enter({
      sceneRevision: 4,
      viewportRevision: 5,
      inputSeq: 6,
      gestureSeq: 7,
      scenarioStepSeq: 8,
    });
    await host.heartbeat!('session-1', {
      heartbeatSeq: 1,
      monotonicMs: 250,
    });
    causalContexts.leave(token);

    const appendCalls = invoke.mock.calls.filter(
      ([command]) => command === 'plugin:crystal-dev-profile|append',
    );
    expect(appendCalls).toHaveLength(2);
    const records = appendCalls.flatMap(([, args]) =>
      (args as { ndjson: string }).ndjson
        .trimEnd()
        .split('\n')
        .map((line) => JSON.parse(line)),
    );
    expect(
      records.map(({ kind, producerSeq }) => ({ kind, producerSeq })),
    ).toEqual([
      { kind: 'trace-capabilities', producerSeq: 1 },
      { kind: 'trace-context', producerSeq: 2 },
      { kind: 'profiler-health', producerSeq: 3 },
    ]);
    expect(records.every((record) => record.producerId === 1)).toBe(true);
    const heartbeatCall = invoke.mock.calls.find(
      ([command]) => command === 'profile_trace_heartbeat',
    );
    expect(heartbeatCall?.[1]).toEqual({
      sessionId: 'session-1',
      heartbeat: {
        heartbeatSeq: 1,
        monotonicMs: 250,
        lastTsRef: { producerId: 1, producerSeq: 3 },
        sceneRevision: 4,
        viewportRevision: 5,
        inputSeq: 6,
        gestureSeq: 7,
        scenarioStepSeq: 8,
      },
    });
  });

  it('carries the last admitted committed context after its stack token is released', async () => {
    const invoke = vi.fn(async () => undefined);
    let now = 1;
    const recorder = new CanvasTraceRecorder({
      producerId: decodeTraceProducerId(1),
      nowMonotonicMs: () => now++,
      encodeRecord: (record) =>
        new TextEncoder().encode(JSON.stringify(record)),
    });
    const causalContexts = new CausalContextStore();
    const host = createNativeProfileRecordingHost(invoke, {
      recorder,
      causalContexts,
    });
    await host.startTrace!('session-1', {
      advertisedHeartbeatIntervalMs: 250,
    });
    const token = causalContexts.enter({
      sceneRevision: 41,
      viewportRevision: 42,
      inputSeq: 43,
      gestureSeq: 44,
      scenarioStepSeq: 45,
    });
    expect(causalContexts.commit(recorder)).not.toBeNull();
    causalContexts.leave(token);
    expect(causalContexts.current()).toEqual({});

    await host.heartbeat!('session-1', {
      heartbeatSeq: 1,
      monotonicMs: 250,
    });

    const heartbeatCall = invoke.mock.calls.find(
      ([command]) => command === 'profile_trace_heartbeat',
    );
    expect(heartbeatCall?.[1]).toEqual({
      sessionId: 'session-1',
      heartbeat: {
        heartbeatSeq: 1,
        monotonicMs: 250,
        lastTsRef: { producerId: 1, producerSeq: 4 },
        sceneRevision: 41,
        viewportRevision: 42,
        inputSeq: 43,
        gestureSeq: 44,
        scenarioStepSeq: 45,
      },
    });
  });

  it('retries a pre-native start append exactly and finishes without a native stop', async () => {
    const appendBytes: string[] = [];
    const events: string[] = [];
    const invoke = vi.fn(async (command: string, args?: unknown) => {
      if (command === 'plugin:crystal-dev-profile|append') {
        const ndjson = (args as { ndjson: string }).ndjson;
        appendBytes.push(ndjson);
        events.push(`append-${appendBytes.length}`);
        if (appendBytes.length === 1)
          throw new Error('append before admission');
      }
      if (command === 'profile_trace_stop') events.push('native-stop');
      if (command === 'plugin:crystal-dev-profile|finish') {
        events.push('finish');
        return '/tmp/profile.ndjson';
      }
    });
    const recorder = new CanvasTraceRecorder({
      producerId: decodeTraceProducerId(1),
      nowMonotonicMs: () => 1,
      encodeRecord: (record) =>
        new TextEncoder().encode(JSON.stringify(record)),
    });
    const host = createNativeProfileRecordingHost(invoke, {
      recorder,
      causalContexts: new CausalContextStore(),
    });

    await expect(
      host.startTrace!('session-1', { advertisedHeartbeatIntervalMs: 250 }),
    ).rejects.toThrow('append before admission');
    await host.stopTrace!('session-1');
    await host.finish('session-1', {
      finishedAtUnixMs: 2,
      seq: 0,
      reactCommitCount: 0,
      renderFrameCount: 0,
      droppedCount: 0,
    });

    expect(appendBytes).toHaveLength(3);
    expect(appendBytes[1]).toBe(appendBytes[0]);
    expect(parseNdjson(appendBytes[0]!)[0]).toMatchObject({
      kind: 'trace-capabilities',
      producerSeq: 1,
      sequenceBase: 1,
    });
    expect(parseNdjson(appendBytes[2]!).at(-1)).toMatchObject({
      kind: 'session-stop',
      producerSeq: 3,
      losses: [],
    });
    expect(events).toEqual(['append-1', 'append-2', 'append-3', 'finish']);
  });

  it('treats a rejected native-start transport invoke as cleanup-required', async () => {
    const events: string[] = [];
    const appendBytes: string[] = [];
    const invoke = vi.fn(async (command: string, args?: unknown) => {
      if (command === 'plugin:crystal-dev-profile|append') {
        appendBytes.push((args as { ndjson: string }).ndjson);
        events.push('append');
      }
      if (command === 'profile_trace_start') {
        events.push('native-start');
        throw new Error('native start transport rejected');
      }
      if (command === 'profile_trace_stop') events.push('native-stop');
      if (command === 'plugin:crystal-dev-profile|finish') {
        events.push('finish');
        return '/tmp/profile.ndjson';
      }
    });
    const recorder = new CanvasTraceRecorder({
      producerId: decodeTraceProducerId(1),
      nowMonotonicMs: () => 1,
      encodeRecord: (record) =>
        new TextEncoder().encode(JSON.stringify(record)),
    });
    const host = createNativeProfileRecordingHost(invoke, {
      recorder,
      causalContexts: new CausalContextStore(),
    });

    await expect(
      host.startTrace!('session-1', { advertisedHeartbeatIntervalMs: 250 }),
    ).rejects.toThrow('native start transport rejected');
    await host.stopTrace!('session-1');
    await host.finish('session-1', {
      finishedAtUnixMs: 2,
      seq: 0,
      reactCommitCount: 0,
      renderFrameCount: 0,
      droppedCount: 0,
    });

    expect(appendBytes).toHaveLength(2);
    expect(parseNdjson(appendBytes[0]!)[0]).toMatchObject({
      kind: 'trace-capabilities',
      producerSeq: 1,
      sequenceBase: 1,
    });
    expect(parseNdjson(appendBytes[1]!).at(-1)).toMatchObject({
      kind: 'session-stop',
      producerSeq: 3,
      losses: [],
    });
    expect(events).toEqual([
      'append',
      'native-start',
      'append',
      'native-stop',
      'finish',
    ]);
  });

  it('reconciles a failed periodic v2 head before accepting later v1 bytes', async () => {
    const appendBytes: string[] = [];
    const invoke = vi.fn(async (command: string, args?: unknown) => {
      if (command !== 'plugin:crystal-dev-profile|append') return;
      const ndjson = (args as { ndjson: string }).ndjson;
      appendBytes.push(ndjson);
      if (appendBytes.length === 2) throw new Error('partial persistence');
      if (appendBytes.length === 3 && ndjson !== appendBytes[1]) {
        throw new Error('writer requires identical retry');
      }
    });
    const recorder = new CanvasTraceRecorder({
      producerId: decodeTraceProducerId(1),
      nowMonotonicMs: () => 1,
      encodeRecord: (record) =>
        new TextEncoder().encode(JSON.stringify(record)),
    });
    const host = createNativeProfileRecordingHost(invoke, {
      recorder,
      causalContexts: new CausalContextStore(),
    });
    await host.startTrace!('session-1', {
      advertisedHeartbeatIntervalMs: 250,
    });
    await expect(
      host.heartbeat!('session-1', {
        heartbeatSeq: 1,
        monotonicMs: 250,
      }),
    ).rejects.toThrow('partial persistence');

    const v1 = '{"version":1,"kind":"react-commit"}\n';
    await host.append('session-1', v1);
    expect(appendBytes).toHaveLength(4);
    expect(appendBytes[2]).toBe(appendBytes[1]);
    expect(appendBytes[3]).toBe(v1);
  });

  it('freezes one immutable final trace chunk across append and native stop retries', async () => {
    const appendBytes: string[] = [];
    let stopAttempts = 0;
    let rejectBlockedStop!: (error: Error) => void;
    const blockedStop = new Promise<void>((_resolve, reject) => {
      rejectBlockedStop = reject;
    });
    const invoke = vi.fn(async (command: string, args?: unknown) => {
      if (command === 'plugin:crystal-dev-profile|append') {
        const ndjson = (args as { ndjson: string }).ndjson;
        appendBytes.push(ndjson);
        if (appendBytes.length === 2) throw new Error('final append failed');
      }
      if (command === 'profile_trace_stop') {
        stopAttempts += 1;
        if (stopAttempts === 1) return blockedStop;
      }
    });
    const recorder = new CanvasTraceRecorder({
      producerId: decodeTraceProducerId(1),
      nowMonotonicMs: () => 1,
      encodeRecord: () => new Uint8Array(1),
      lightMaxBytes: 6,
    });
    const host = createNativeProfileRecordingHost(invoke, {
      recorder,
      causalContexts: new CausalContextStore(),
    });
    await host.startTrace!('session-1', {
      advertisedHeartbeatIntervalMs: 250,
    });
    for (let index = 0; index < 6; index += 1) {
      recorder.record({
        kind: 'frame-summary',
        priority: 'performance',
        scopeId: decodeTraceScopeId(2),
      });
    }

    await expect(host.stopTrace!('session-1')).rejects.toThrow(
      'final append failed',
    );
    expect(recorder.mode()).toBe('off');
    const stoppingWithFrozenTrace = host.stopTrace!('session-1');
    await vi.waitFor(() => {
      expect(stopAttempts).toBe(1);
    });
    expect(
      recorder.record({
        kind: 'profiler-health',
        priority: 'health',
        scopeId: decodeTraceScopeId(2),
      }),
    ).toBeNull();
    rejectBlockedStop(new Error('native stop failed'));
    await expect(stoppingWithFrozenTrace).rejects.toThrow('native stop failed');
    await host.stopTrace!('session-1');

    expect(appendBytes[2]).toBe(appendBytes[1]);
    expect(appendBytes).toHaveLength(3);
    const finalKinds = appendBytes[1]!
      .trimEnd()
      .split('\n')
      .map((line) => JSON.parse(line).kind);
    expect(finalKinds).toContain('records-dropped');
    expect(finalKinds).toContain('profiler-health');
    expect(stopAttempts).toBe(2);
  });

  it('maps trace lifecycle operations to exact debug commands without a path', async () => {
    // This catches a bridge that sends heartbeat evidence through the plugin
    // command namespace or leaks the writer-owned filesystem path.
    const invoke = vi.fn(async () => undefined);
    const host = createNativeProfileRecordingHost(invoke);
    const context = { advertisedHeartbeatIntervalMs: 250 };
    const heartbeat = {
      heartbeatSeq: 1,
      monotonicMs: 12,
      lastTsRef: { producerId: 1, producerSeq: 3 },
      sceneRevision: 4,
      viewportRevision: 5,
      inputSeq: 6,
      gestureSeq: 7,
      scenarioStepSeq: 8,
    };

    await host.startTrace?.('session-1', context);
    await host.heartbeat?.('session-1', heartbeat);
    await host.stopTrace?.('session-1');

    expect(invoke.mock.calls).toEqual([
      ['profile_trace_start', { sessionId: 'session-1', context }],
      ['profile_trace_heartbeat', { sessionId: 'session-1', heartbeat }],
      ['profile_trace_stop', { sessionId: 'session-1' }],
    ]);
    expect(JSON.stringify(invoke.mock.calls)).not.toContain('path');
  });

  it('carries native stop losses into the plugin terminal stop payload', async () => {
    const nativeLosses = [{ source: 'native-runtime', count: 4, reported: 1 }];
    const invoke = vi.fn(async (command: string) => {
      if (command === 'profile_trace_stop') return { losses: nativeLosses };
      if (command === 'plugin:crystal-dev-profile|finish') {
        return '/tmp/profile.ndjson';
      }
    });
    const host = createNativeProfileRecordingHost(invoke);

    await host.startTrace?.('session-1', {
      advertisedHeartbeatIntervalMs: 250,
    });
    await host.stopTrace?.('session-1');
    await host.finish('session-1', {
      finishedAtUnixMs: 2,
      seq: 0,
      reactCommitCount: 0,
      renderFrameCount: 0,
      droppedCount: 0,
    });

    expect(invoke).toHaveBeenLastCalledWith(
      'plugin:crystal-dev-profile|finish',
      {
        sessionId: 'session-1',
        stop: expect.objectContaining({ losses: nativeLosses }),
      },
    );
  });

  it('turns the shared recorder off when native trace start rejects', async () => {
    // This catches a half-started TS LIGHT recorder surviving after the native
    // watchdog failed to acquire the same lifecycle.
    const invoke = vi.fn(async (command: string) => {
      if (command === 'profile_trace_start') {
        throw { code: 'native-watchdog-session', message: 'watchdog rejected' };
      }
    });
    const recorder = new CanvasTraceRecorder({
      producerId: decodeTraceProducerId(1),
      nowMonotonicMs: () => 1,
      encodeRecord: (record) =>
        new TextEncoder().encode(JSON.stringify(record)),
    });
    const host = createNativeProfileRecordingHost(invoke, {
      recorder,
      causalContexts: new CausalContextStore(),
    });

    await expect(
      host.startTrace!('session-1', {
        advertisedHeartbeatIntervalMs: 250,
      }),
    ).rejects.toThrow('watchdog rejected');
    expect(recorder.mode()).toBe('off');
  });

  it('maps recording operations to the plugin commands and camel-case payloads', async () => {
    // This catches a host adapter that targets the wrong plugin command or
    // serializes the cross-process profile payload under the wrong key.
    const invoke = vi.fn(async (command: string) => {
      if (command === 'plugin:crystal-dev-profile|begin') {
        return { sessionId: 'session-1', path: '/tmp/crystal-profile.ndjson' };
      }
      if (command === 'plugin:crystal-dev-profile|finish') {
        return '/tmp/crystal-profile.ndjson';
      }
    });

    const host = createNativeProfileRecordingHost(invoke);

    await expect(
      host.begin({
        startedAtUnixMs: 1_700_000_000_000,
        platform: 'macos',
        build: 'dev',
      }),
    ).resolves.toEqual({
      sessionId: 'session-1',
      path: '/tmp/crystal-profile.ndjson',
    });
    await host.append('session-1', '{"kind":"react-commit"}\n');
    await expect(
      host.finish('session-1', {
        finishedAtUnixMs: 1_700_000_000_500,
        seq: 3,
        reactCommitCount: 1,
        renderFrameCount: 1,
        droppedCount: 0,
      }),
    ).resolves.toBe('/tmp/crystal-profile.ndjson');

    expect(invoke).toHaveBeenNthCalledWith(
      1,
      'plugin:crystal-dev-profile|begin',
      {
        start: {
          startedAtUnixMs: 1_700_000_000_000,
          platform: 'macos',
          build: 'dev',
        },
      },
    );
    expect(invoke).toHaveBeenNthCalledWith(
      2,
      'plugin:crystal-dev-profile|append',
      {
        sessionId: 'session-1',
        ndjson: '{"kind":"react-commit"}\n',
      },
    );
    expect(invoke).toHaveBeenNthCalledWith(
      3,
      'plugin:crystal-dev-profile|finish',
      {
        sessionId: 'session-1',
        stop: {
          finishedAtUnixMs: 1_700_000_000_500,
          seq: 3,
          reactCommitCount: 1,
          renderFrameCount: 1,
          droppedCount: 0,
        },
      },
    );
  });
});
