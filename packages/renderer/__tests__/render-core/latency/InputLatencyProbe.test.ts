import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  InputLatencyProbe,
  getInputLatencyProbe,
  getInputLatencyProbeForHost,
  getInputLatencyHostPixelReadbackCapability,
  installInputLatencyProbe,
  markInputLatency,
  registerInputLatencyHostPixelReadbackCapability,
  type InputVisualIdentity,
} from '../../../src/render-core/latency';

const input = (
  inputSeq: number,
  sceneRevision = 12,
  viewportRevision = 3,
): InputVisualIdentity => ({ inputSeq, sceneRevision, viewportRevision });

const canvas = (): HTMLCanvasElement => {
  const value = document.createElement('canvas');
  value.width = 1;
  value.height = 1;
  value.getBoundingClientRect = () => ({
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    right: 1,
    bottom: 1,
    width: 1,
    height: 1,
    toJSON: () => ({}),
  });
  return value;
};

describe('InputLatencyProbe explicit visual identity lifecycle', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('captures changing event identities only on the owning canvas and host', () => {
    const canvasA = canvas();
    const canvasB = canvas();
    const hostA = {};
    const hostB = {};
    const probeA = new InputLatencyProbe({ supportsPresentedFrames: true });
    const probeB = new InputLatencyProbe({ supportsPresentedFrames: true });
    probeA.setEnabled(true);
    probeB.setEnabled(true);
    const uninstallA = installInputLatencyProbe(canvasA, probeA, hostA);
    const uninstallB = installInputLatencyProbe(canvasB, probeB, hostB);
    const event = { timeStamp: performance.now(), clientX: 0, clientY: 0 };

    markInputLatency('drag', event, canvasA, {
      sceneRevision: 12,
      viewport: { x: 1, y: 2, scale: 3 },
    });
    markInputLatency('selection', event, canvasB, {
      sceneRevision: 22,
      viewport: { x: 4, y: 5, scale: 2 },
    });

    expect(getInputLatencyProbe(canvasA)).toBe(probeA);
    expect(getInputLatencyProbe(canvasB)).toBe(probeB);
    expect(getInputLatencyProbeForHost(hostA)).toBe(probeA);
    expect(getInputLatencyProbeForHost(hostB)).toBe(probeB);
    expect(probeA.latestPendingIdentity()).toEqual({
      inputSeq: 1,
      sceneRevision: 12,
      viewportRevision: 1,
    });
    expect(probeB.latestPendingIdentity()).toEqual({
      inputSeq: 1,
      sceneRevision: 22,
      viewportRevision: 1,
    });

    markInputLatency('drag', event, canvasA, {
      sceneRevision: 13,
      viewport: { x: 4, y: 2, scale: 3 },
    });
    expect(probeA.latestPendingIdentity()).toEqual(input(2, 13, 2));
    expect(probeB.latestPendingIdentity()).toEqual(input(1, 22, 1));

    uninstallA();
    expect(getInputLatencyProbe(canvasA)).toBeNull();
    expect(getInputLatencyProbeForHost(hostA)).toBeNull();
    expect(getInputLatencyProbe(canvasB)).toBe(probeB);
    expect(getInputLatencyProbeForHost(hostB)).toBe(probeB);
    uninstallB();
  });

  it('keeps the newest exact-host pixel capability when an older owner disposes', () => {
    const hostA = {};
    const hostB = {};
    const disposeOldA = registerInputLatencyHostPixelReadbackCapability(
      hostA,
      'sync',
    );
    const disposeCurrentA = registerInputLatencyHostPixelReadbackCapability(
      hostA,
      'async',
    );
    const disposeB = registerInputLatencyHostPixelReadbackCapability(
      hostB,
      'async',
    );

    disposeOldA();
    expect(getInputLatencyHostPixelReadbackCapability(hostA)).toBe('async');
    expect(getInputLatencyHostPixelReadbackCapability(hostB)).toBe('async');

    disposeCurrentA();
    expect(getInputLatencyHostPixelReadbackCapability(hostA)).toBe('sync');
    expect(getInputLatencyHostPixelReadbackCapability(hostB)).toBe('async');
    disposeB();
  });

  it('confirms a matching identity by changed sampled pixels, not a fingerprint alone', () => {
    let red = 0;
    const probeClock = [0, 2, 2, 5];
    const probe = new InputLatencyProbe({
      lattice: { gridCols: 1, gridRows: 1, pointerRings: [] },
      now: () => probeClock.shift() ?? 5,
    });
    probe.setPixelSampler(() => ({ r: red, g: 0, b: 0, a: 1 }));
    probe.setEnabled(true);
    const identity = input(7);
    probe.markInput(identity, 10, 0, 0, canvas());

    expect(
      probe.onFrame({
        rendered: true,
        tilesRerastered: 1,
        nowMs: 12,
        visualIdentity: identity,
      }),
    ).toEqual([]);
    red = 1;

    expect(
      probe.onFrame({
        rendered: true,
        tilesRerastered: 1,
        nowMs: 18,
        visualIdentity: identity,
      }),
    ).toEqual([
      {
        kind: 'confirmed',
        confirmation: 'pixel',
        inputSeq: 7,
        sceneRevision: 12,
        viewportRevision: 3,
        inputMs: 10,
        latencyMs: 8,
        changedPoints: 1,
        sampledPoints: 1,
        baselinePrecededInput: false,
        probeMs: 5,
        coalesced: 1,
        renderedFrames: 2,
        tilesRerastered: 1,
      },
    ]);
  });

  it('matches native receipts by identity and reports only valid non-absolute bounds', () => {
    const probe = new InputLatencyProbe({ supportsPresentedFrames: true });
    probe.setEnabled(true);
    const ownedCanvas = canvas();
    probe.markInput(input(7), 100, 0, 0, ownedCanvas);

    expect(
      probe.onPresentedFrame(
        {
          ...input(8),
          frameId: 43,
          presentedAtMs: 6,
        },
        116,
      ),
    ).toEqual([]);
    expect(
      probe.onPresentedFrame(
        {
          ...input(7),
          frameId: 44,
          presentedAtMs: 8,
        },
        118,
      ),
    ).toEqual([
      {
        kind: 'confirmed',
        confirmation: 'presented-frame',
        inputSeq: 7,
        frameId: 44,
        sceneRevision: 12,
        viewportRevision: 3,
        inputMs: 100,
        nativePresentedAtMs: 8,
        receiptUpperBoundMs: 18,
        absoluteLatencyEligible: false,
      },
    ]);
    expect(probe.takeResolvedSamples()).toEqual([
      expect.objectContaining({
        confirmation: 'presented-frame',
        receiptUpperBoundMs: 18,
      }),
    ]);
    expect(probe.takeResolvedSamples()).toEqual([]);

    probe.markInput(input(8), 120, 0, 0, ownedCanvas);
    probe.markInput(input(9), 125, 0, 0, ownedCanvas);
    expect(
      probe.onPresentedFrame(
        { ...input(9), frameId: 45, presentedAtMs: 1 },
        126,
      ),
    ).toEqual([expect.objectContaining({ kind: 'confirmed', inputSeq: 9 })]);
    expect(
      probe.onPresentedFrame(
        { ...input(8), frameId: 46, presentedAtMs: 999 },
        1_000,
      ),
    ).toEqual([expect.objectContaining({ kind: 'confirmed', inputSeq: 8 })]);

    probe.markInput(input(10), 1_010, 0, 0, ownedCanvas);
    expect(
      probe.onPresentedFrame(
        { ...input(10), frameId: 47, presentedAtMs: 8 },
        1_009,
      ),
    ).toEqual([{ kind: 'unsupported', ...input(10) }]);
  });

  it('claims the latest frame identity and supersedes every older coalesced input', () => {
    const probe = new InputLatencyProbe({ supportsPresentedFrames: true });
    probe.setEnabled(true);
    probe.markInput(input(7), 100, 0, 0, canvas());
    probe.markInput(input(8), 101, 0, 0, canvas());
    probe.markInput(input(9), 102, 0, 0, canvas());

    expect(probe.claimLatestPendingIdentity()).toEqual(input(9));
    expect(probe.takeResolvedSamples()).toEqual([
      expect.objectContaining({ kind: 'superseded', inputSeq: 7 }),
      expect.objectContaining({ kind: 'superseded', inputSeq: 8 }),
    ]);
    expect(probe.latestPendingIdentity()).toEqual(input(9));
  });

  it('leaves an in-flight commit identity to its own presentation reply', () => {
    const probe = new InputLatencyProbe({ supportsPresentedFrames: true });
    probe.setEnabled(true);
    probe.markInput(input(7), 100, 0, 0, canvas());
    expect(probe.claimLatestPendingIdentity({ inFlight: true })).toEqual(
      input(7),
    );

    // A later frame with no newer input carries no identity rather than
    // re-claiming the one already committed.
    expect(probe.claimLatestPendingIdentity({ inFlight: true })).toBeNull();

    probe.markInput(input(8), 110, 0, 0, canvas());
    expect(probe.claimLatestPendingIdentity({ inFlight: true })).toEqual(
      input(8),
    );
    expect(probe.takeResolvedSamples()).toEqual([]);

    expect(
      probe.onPresentedFrame(
        { ...input(7), frameId: 44, presentedAtMs: 9 },
        130,
      ),
    ).toEqual([
      expect.objectContaining({
        kind: 'confirmed',
        inputSeq: 7,
        receiptUpperBoundMs: 30,
      }),
    ]);
    expect(probe.onSuperseded(input(8))).toEqual([
      expect.objectContaining({ kind: 'superseded', inputSeq: 8 }),
    ]);
  });

  it('preserves event sequence when asynchronous reservations bind out of order', () => {
    const probe = new InputLatencyProbe({ supportsPresentedFrames: true });
    probe.setEnabled(true);
    const ownedCanvas = canvas();
    const first = probe.reserveInput(7, 100, 0, 0, ownedCanvas, 'drag')!;
    const second = probe.reserveInput(8, 101, 0, 0, ownedCanvas, 'drag')!;

    expect(probe.bindInput(second, input(8, 18, 4))).toBe(true);
    expect(probe.bindInput(first, input(7, 17, 3))).toBe(true);

    expect(probe.latestPendingIdentity()).toEqual(input(8, 18, 4));
    expect(probe.claimLatestPendingIdentity()).toEqual(input(8, 18, 4));
    expect(probe.takeResolvedSamples()).toEqual([
      {
        kind: 'superseded',
        inputSeq: 7,
        sceneRevision: 17,
        viewportRevision: 3,
        gesture: 'drag',
      },
    ]);
  });

  it('supersedes an older unsettled reservation without ever binding revisions', () => {
    const probe = new InputLatencyProbe({ supportsPresentedFrames: true });
    probe.setEnabled(true);
    const ownedCanvas = canvas();
    probe.reserveInput(7, 100, 0, 0, ownedCanvas, 'drag');
    const second = probe.reserveInput(8, 101, 0, 0, ownedCanvas, 'drag')!;
    probe.bindInput(second, input(8, 18, 4));

    expect(probe.claimLatestPendingIdentity()).toEqual(input(8, 18, 4));
    expect(probe.takeResolvedSamples()).toEqual([
      {
        kind: 'superseded',
        inputSeq: 7,
        gesture: 'drag',
      },
    ]);
  });

  it('treats a reply identity mismatch as unsupported without confirming the other input', () => {
    const probe = new InputLatencyProbe({ supportsPresentedFrames: true });
    probe.setEnabled(true);
    probe.markInput(input(7), 100, 0, 0, canvas());
    probe.markInput(input(8), 101, 0, 0, canvas());

    expect(probe.onProtocolMismatch(input(7))).toEqual([
      expect.objectContaining({ kind: 'unsupported', inputSeq: 7 }),
      expect.objectContaining({ kind: 'unsupported', inputSeq: 8 }),
    ]);
    expect(
      probe.onPresentedFrame(
        { ...input(99), frameId: 44, presentedAtMs: 9 },
        120,
      ),
    ).toEqual([]);
    expect(probe.latestPendingIdentity()).toBeNull();
  });

  it('resolves a queue-coalesced older input as superseded', () => {
    const probe = new InputLatencyProbe({ supportsPresentedFrames: true });
    probe.setEnabled(true);
    probe.markInput(input(7), 100, 0, 0, canvas());
    probe.markInput(input(8), 101, 0, 0, canvas());

    expect(probe.onSuperseded(input(7))).toEqual([
      {
        kind: 'superseded',
        inputSeq: 7,
        sceneRevision: 12,
        viewportRevision: 3,
      },
    ]);
  });

  it('resolves direct and asynchronously bound commits with no visual work', () => {
    const probe = new InputLatencyProbe({ supportsPresentedFrames: true });
    probe.setEnabled(true);
    const ownedCanvas = canvas();
    probe.markInput(input(7), 100, 0, 0, ownedCanvas);
    expect(probe.onCommit(input(7), false)).toEqual([
      { kind: 'unpainted', ...input(7) },
    ]);
    expect(probe.latestPendingIdentity()).toBeNull();

    const reservation = probe.reserveInput(8, 110, 0, 0, ownedCanvas, 'drag')!;
    expect(probe.bindInput(reservation, input(8))).toBe(true);
    expect(probe.onCommit(input(8), false)).toEqual([
      { kind: 'unpainted', ...input(8), gesture: 'drag' },
    ]);
    expect(probe.latestPendingIdentity()).toBeNull();
  });

  it('delivers non-numeric timeouts with an idle frame or independently from the timer', () => {
    vi.useFakeTimers();
    const wake = vi.fn();
    const probe = new InputLatencyProbe({
      supportsPresentedFrames: true,
      timeoutMs: 10,
      onResolutionPending: wake,
    });
    probe.setEnabled(true);
    const ownedCanvas = canvas();
    probe.markInput(input(7), 100, 0, 0, ownedCanvas);
    expect(
      probe.onFrame({
        rendered: false,
        tilesRerastered: 0,
        nowMs: 111,
        visualIdentity: null,
      }),
    ).toEqual([{ kind: 'timed-out', ...input(7) }]);
    expect(probe.takeResolvedSamples()).toEqual([]);

    probe.markInput(input(8), 112, 0, 0, ownedCanvas);
    vi.advanceTimersByTime(10);
    expect(wake).toHaveBeenCalledTimes(1);
    expect(probe.takeResolvedSamples()).toEqual([
      { kind: 'timed-out', ...input(8) },
    ]);
    expect(probe.takeResolvedSamples()).toEqual([]);
  });

  it('cancels every pending identity explicitly when its host becomes unavailable', () => {
    const wake = vi.fn();
    const probe = new InputLatencyProbe({
      supportsPresentedFrames: true,
      onResolutionPending: wake,
    });
    probe.setEnabled(true);
    probe.markInput(input(7), 100, 0, 0, canvas());
    probe.markInput(input(8), 101, 0, 0, canvas());

    expect(probe.cancelPending('unsupported')).toEqual([
      expect.objectContaining({ kind: 'unsupported', inputSeq: 7 }),
      expect.objectContaining({ kind: 'unsupported', inputSeq: 8 }),
    ]);
    expect(wake).toHaveBeenCalledTimes(1);
    expect(probe.latestPendingIdentity()).toBeNull();
  });

  it('reports unsupported immediately when neither confirmation capability exists', () => {
    const probe = new InputLatencyProbe();
    probe.setEnabled(true);

    expect(probe.markInput(input(7), 100, 0, 0, canvas())).toEqual([
      {
        kind: 'unsupported',
        inputSeq: 7,
        sceneRevision: 12,
        viewportRevision: 3,
      },
    ]);
  });
});
