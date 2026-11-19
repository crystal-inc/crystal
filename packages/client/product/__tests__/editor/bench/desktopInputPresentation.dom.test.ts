import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  InputLatencyProbe,
  installInputLatencyProbe,
  reserveInputLatency,
} from '@repo/renderer/render-core/latency';
import { measureDesktopInput } from '@/features/e2e-fixtures/perf/desktopInputPresentation';

describe('native input presentation measurement', () => {
  afterEach(() => vi.restoreAllMocks());

  async function record(endClockShift: number, agentOffset = 0) {
    const output = document.createElement('div');
    output.dataset.canvasOutput = 'main';
    const canvas = output.appendChild(document.createElement('canvas'));
    document.body.appendChild(output);
    const probe = new InputLatencyProbe();
    probe.setEnabled(true);
    probe.setPresentedFrameSupported(true);
    const uninstall = installInputLatencyProbe(canvas, probe);
    let now = 100;
    let nativeOffset = 400;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const reserve = () =>
      reserveInputLatency(
        'camera',
        {
          timeStamp: now,
          clientX: 0,
          clientY: 0,
        },
        canvas,
      )!;
    try {
      reserve().cancel();
      const monitor = (await measureDesktopInput(async () => {
        const host = now + 1 + nativeOffset;
        now += 2;
        return host;
      }))!;
      monitor.markMutationStart(now);
      monitor.markAgentWindow(now + agentOffset, now + agentOffset + 50);
      const visual = { sceneRevision: 1, viewport: { x: 0, y: 0, scale: 1 } };
      reserve().bind(visual);
      reserve().bind(visual);
      const mark = probe.claimLatestPendingIdentity({ inFlight: true })!;
      probe.onPresentedFrame(
        { ...mark, presentedAtMs: now + 410, frameId: 1 },
        now + 20,
      );
      reserve();
      monitor.observe(probe.takeResolvedSamples());
      nativeOffset += endClockShift;
      return await monitor.finish();
    } finally {
      probe.setEnabled(false);
      uninstall();
      output.remove();
    }
  }

  it('excludes a gesture input generated before agent start even when Metal acknowledges it during the turn', async () => {
    expect(await record(0, 5)).toMatchObject({ displayed: 1, duringAgent: { displayed: 0, displayedInputP95Ms: null } });
  });

  it('bounds physical display time and counts inputs without a receipt', async () => {
    expect(await record(0)).toMatchObject({
      offered: 3,
      outcomes: { superseded: 1, confirmed: 1 },
      outstanding: 1,
      displayed: 1,
      receiptUpperBoundP95Ms: 20,
      duringAgent: { displayed: 1, displayedInputP95Ms: { lower: 7, upper: 13 } },
      first700MsAfterMutation: { displayed: 1, displayedInputP95Ms: { lower: 7, upper: 13 } },
      inconsistent: 0,
      calibrationWidthMs: 4,
      displayedInputP95Ms: { lower: 7, upper: 13 },
    });
  });

  it('withholds absolute latency when clock offsets disagree across the gesture', async () => {
    expect(await record(100)).toMatchObject({
      displayed: 1,
      receiptUpperBoundP95Ms: 20,
      calibrationWidthMs: null,
      displayedInputP95Ms: null,
    });
  });
});
