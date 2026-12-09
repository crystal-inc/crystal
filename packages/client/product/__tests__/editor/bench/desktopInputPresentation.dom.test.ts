import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  InputLatencyProbe,
  installInputLatencyProbe,
  reserveInputLatency,
} from '@repo/renderer/render-core/latency';
import { measureDesktopInput } from '@/features/e2e-fixtures/perf/desktopInputPresentation';

describe('native input presentation measurement', () => {
  afterEach(() => vi.restoreAllMocks());

  async function record(
    endClockShift: number,
    agentOffset = 0,
    delays = [10],
    v2 = false,
  ) {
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
      monitor.markAgentWindow(
        now + agentOffset,
        now + agentOffset + 50 * delays.length,
      );
      const visual = { sceneRevision: 1, viewport: { x: 0, y: 0, scale: 1 } };
      reserve().bind(visual);
      for (const [index, delay] of delays.entries()) {
        reserve().bind(visual);
        const mark = probe.claimLatestPendingIdentity({ inFlight: true })!;
        probe.onPresentedFrame(
          {
            ...mark,
            presentedAtMs: now + nativeOffset + delay,
            frameId: index + 1,
            ...(v2
              ? { containedInputSeq: mark.inputSeq + 1, demand: null }
              : {}),
          },
          now + delay + 10,
        );
        now += delay + 10;
      }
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
    expect(await record(0, 5)).toMatchObject({
      displayed: 1,
      duringAgent: { displayed: 0, displayedInputP95Ms: null },
    });
  });

  it('bounds physical display time and counts inputs without a receipt', async () => {
    expect(await record(0)).toMatchObject({
      offered: 3,
      outcomes: { superseded: 1, confirmed: 1 },
      outstanding: 1,
      displayed: 1,
      receiptUpperBoundP95Ms: 20,
      duringAgent: {
        displayed: 1,
        displayedInputP95Ms: { lower: 7, upper: 13 },
        // Per-input bounds for the cluster bootstrap by turn.
        raw: [{ frameId: 1, lower: 7, upper: 13 }],
      },
      clockOffset: { lower: 398, upper: 402 },
      first700MsAfterMutation: {
        displayed: 1,
        displayedInputP95Ms: { lower: 7, upper: 13 },
      },
      inconsistent: 0,
      calibrationWidthMs: 4,
      displayedInputP95Ms: { lower: 7, upper: 13 },
    });
  });

  it('retains v2 composition outside the agent window and leaves v1 composition unknown', async () => {
    const v2 = await record(0, 5, [10], true);
    expect(v2.duringAgent?.raw).toEqual([]);
    expect(v2.presentationCoverage).toBe('ticketed');
    expect(v2.presentations).toEqual([
      { frameId: 1, presentedAtMs: 520, demand: null, containedInputSeq: 4 },
    ]);
    const v1 = await record(0);
    expect(v1.presentations).toEqual([{ frameId: 1, presentedAtMs: 520 }]);
    expect(v1.duringAgent?.raw?.[0]?.latestNativeInputMs).toBe(513);
  });

  it('withholds absolute latency when clock offsets disagree across the gesture', async () => {
    expect(await record(100)).toMatchObject({
      displayed: 1,
      receiptUpperBoundP95Ms: 20,
      calibrationWidthMs: null,
      displayedInputP95Ms: null,
      displayedInputMaxMs: null,
    });
  });

  it('retains one late Metal presentation during the agent turn when p95 stays low', async () => {
    const delays = [...Array<number>(24).fill(10), 905];
    expect((await record(0, 0, delays)).duringAgent).toMatchObject({
      displayed: 25,
      displayedInputP95Ms: { lower: 7, upper: 13 },
      displayedInputMaxMs: { lower: 902, upper: 908 },
    });
  });
});
