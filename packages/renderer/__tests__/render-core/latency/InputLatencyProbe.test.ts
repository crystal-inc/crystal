import { describe, expect, it } from 'vitest';

import {
  InputLatencyProbe,
  installInputLatencyProbe,
  markInputLatency,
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
  it('assigns input identity from the scene and viewport state at the event boundary', () => {
    const probe = new InputLatencyProbe({ supportsPresentedFrames: true });
    probe.setEnabled(true);
    const uninstall = installInputLatencyProbe(probe);
    const event = { timeStamp: performance.now(), clientX: 0, clientY: 0 };

    markInputLatency('drag', event, canvas(), {
      sceneRevision: 12,
      viewport: { x: 1, y: 2, scale: 3 },
    });
    expect(probe.latestPendingIdentity()).toEqual({
      inputSeq: 1,
      sceneRevision: 12,
      viewportRevision: 1,
    });

    markInputLatency('drag', event, canvas(), {
      sceneRevision: 13,
      viewport: { x: 4, y: 2, scale: 3 },
    });
    expect(probe.latestPendingIdentity()).toEqual({
      inputSeq: 2,
      sceneRevision: 13,
      viewportRevision: 2,
    });
    uninstall();
  });

  it('confirms a matching identity by changed sampled pixels, not a fingerprint alone', () => {
    let red = 0;
    const probe = new InputLatencyProbe({
      lattice: { gridCols: 1, gridRows: 1, pointerRings: [] },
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
        latencyMs: 8,
        changedPoints: 1,
        sampledPoints: 1,
      },
    ]);
  });

  it('confirms only the exact native identity presented after end_frame', () => {
    const probe = new InputLatencyProbe({ supportsPresentedFrames: true });
    probe.setEnabled(true);
    probe.markInput(input(7), 100, 0, 0, canvas());

    expect(
      probe.onPresentedFrame({
        ...input(8),
        frameId: 43,
        presentedAtMs: 116,
      }),
    ).toEqual([]);
    expect(
      probe.onPresentedFrame({
        ...input(7),
        frameId: 44,
        presentedAtMs: 118,
      }),
    ).toEqual([
      {
        kind: 'confirmed',
        confirmation: 'presented-frame',
        inputSeq: 7,
        frameId: 44,
        sceneRevision: 12,
        viewportRevision: 3,
        latencyMs: 18,
      },
    ]);
  });

  it('cannot select an input by changing only timestamps', () => {
    const probe = new InputLatencyProbe({ supportsPresentedFrames: true });
    probe.setEnabled(true);
    probe.markInput(input(7), 100, 0, 0, canvas());
    probe.markInput(input(8), 105, 0, 0, canvas());

    expect(
      probe.onPresentedFrame({
        ...input(8),
        frameId: 45,
        presentedAtMs: 101,
      }),
    ).toEqual([
      expect.objectContaining({ kind: 'confirmed', inputSeq: 8 }),
    ]);
    expect(
      probe.onPresentedFrame({
        ...input(7),
        frameId: 46,
        presentedAtMs: 999,
      }),
    ).toEqual([
      expect.objectContaining({ kind: 'confirmed', inputSeq: 7 }),
    ]);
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

  it('resolves a matching commit with no visual work as unpainted', () => {
    const probe = new InputLatencyProbe({ supportsPresentedFrames: true });
    probe.setEnabled(true);
    probe.markInput(input(7), 100, 0, 0, canvas());

    expect(probe.onCommit(input(7), false)).toEqual([
      {
        kind: 'unpainted',
        inputSeq: 7,
        sceneRevision: 12,
        viewportRevision: 3,
      },
    ]);
  });

  it('times out without attaching a numeric latency', () => {
    const probe = new InputLatencyProbe({
      supportsPresentedFrames: true,
      timeoutMs: 10,
    });
    probe.setEnabled(true);
    probe.markInput(input(7), 100, 0, 0, canvas());

    expect(
      probe.onFrame({ rendered: false, tilesRerastered: 0, nowMs: 111 }),
    ).toEqual([
      {
        kind: 'timed-out',
        inputSeq: 7,
        sceneRevision: 12,
        viewportRevision: 3,
      },
    ]);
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
