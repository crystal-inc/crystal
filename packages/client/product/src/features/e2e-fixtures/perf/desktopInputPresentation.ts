import { percentile } from '@/features/editor/bench/metrics';
import {
  getInputLatencyProbe,
  lastReservedInputSequence,
  type InputLatencySample,
} from '@repo/renderer/render-core/latency';

interface ClockOffset {
  lower: number;
  upper: number;
}

// WKWebView reduces DOMHighResTimeStamp precision. Allow 1 ms on each JS
// observation, including the original input timestamp.
const JS_CLOCK_QUANTUM_MS = 1;

function intersect(a: ClockOffset, b: ClockOffset): ClockOffset | null {
  const lower = Math.max(a.lower, b.lower);
  const upper = Math.min(a.upper, b.upper);
  return lower <= upper ? { lower, upper } : null;
}

async function sampleOffset(
  read: () => Promise<number>,
): Promise<ClockOffset | null> {
  let offset = { lower: -Infinity, upper: Infinity };
  for (let i = 0; i < 5; i++) {
    const before = performance.now();
    const host = await read();
    const after = performance.now();
    if (!Number.isFinite(host) || host <= 0 || after < before) return null;
    const common = intersect(offset, {
      lower: host - after - JS_CLOCK_QUANTUM_MS,
      upper: host - before + JS_CLOCK_QUANTUM_MS,
    });
    if (!common) return null;
    offset = common;
  }
  return offset;
}

/** Collect receipts on the editor canvas. Calibrate before and after input,
 * outside the timing window. A slow IPC reply widens its interval. */
export async function measureDesktopInput(
  read: (() => Promise<number>) | undefined,
) {
  if (!read) return null;
  const canvases = [
    ...document.querySelectorAll<HTMLCanvasElement>(
      '[data-canvas-output] canvas',
    ),
  ].filter((canvas) => getInputLatencyProbe(canvas) !== null);
  if (canvases.length !== 1) return null;
  const canvas = canvases[0]!;
  const probe = getInputLatencyProbe(canvas)!;
  const before = await sampleOffset(read);
  const start = lastReservedInputSequence(probe);
  const outcomes: Record<string, number> = {};
  let mutationStarted: number | undefined;
  let agentWindow: { from: number; to: number } | undefined;
  // A ticket proves one drawable was shown. Untagged drawables have no reply.
  const presented: Extract<
    InputLatencySample,
    { confirmation: 'presented-frame' }
  >[] = [];
  return {
    markAgentWindow(from: number, to: number) {
      agentWindow = { from, to };
    },
    markMutationStart(at: number) {
      mutationStarted ??= at;
    },
    observe(samples: readonly InputLatencySample[]) {
      for (const sample of samples) {
        if (
          sample.kind === 'confirmed' &&
          sample.confirmation === 'presented-frame'
        ) {
          // Even a ticket from before this turn can present after its first input.
          presented.push(sample);
        }
        if ('inputSeq' in sample && sample.inputSeq > start) {
          outcomes[sample.kind] = (outcomes[sample.kind] ?? 0) + 1;
        }
      }
    },
    async finish() {
      const offered =
        getInputLatencyProbe(canvas) === probe
          ? lastReservedInputSequence(probe) - start
          : null;
      const receipts = presented.filter((sample) => sample.inputSeq > start);
      const after = await sampleOffset(read);
      const offset = before && after && intersect(before, after);
      const p95 = (values: number[]) =>
        values.length
          ? percentile(
              values.sort((a, b) => a - b),
              95,
            )
          : null;
      // `raw` keeps per-input bounds for the offline cluster bootstrap by turn.
      const summarize = (samples: typeof receipts, keepRaw = false) => {
        const lower: number[] = [];
        const upper: number[] = [];
        const raw: {
          inputSeq: number;
          frameId: number;
          inputMs: number;
          latestNativeInputMs: number;
          lower: number;
          upper: number;
        }[] = [];
        let inconsistent = 0;
        if (offset) {
          for (const {
            nativePresentedAtMs,
            receiptUpperBoundMs,
            inputSeq,
            frameId,
            inputMs,
          } of samples) {
            const nativeMinusInput = nativePresentedAtMs - inputMs;
            const lo = Math.max(
              0,
              nativeMinusInput - offset.upper - JS_CLOCK_QUANTUM_MS,
            );
            const hi = Math.min(
              receiptUpperBoundMs + 2 * JS_CLOCK_QUANTUM_MS,
              nativeMinusInput - offset.lower + JS_CLOCK_QUANTUM_MS,
            );
            if (lo > hi) inconsistent++;
            else {
              lower.push(lo);
              upper.push(hi);
              if (keepRaw)
                raw.push({
                  inputSeq,
                  frameId,
                  inputMs,
                  lower: lo,
                  upper: hi,
                  latestNativeInputMs:
                    inputMs + offset.upper + JS_CLOCK_QUANTUM_MS,
                });
            }
          }
        }
        const calibrated = !!offset && lower.length > 0 && inconsistent === 0;
        lower.sort((a, b) => a - b);
        upper.sort((a, b) => a - b);
        const boundsAt = (percent: number) =>
          calibrated
            ? {
                lower: percentile(lower, percent),
                upper: percentile(upper, percent),
              }
            : null;
        return {
          displayed: samples.length,
          inconsistent,
          displayedInputP95Ms: boundsAt(95),
          displayedInputMaxMs: boundsAt(100),
          ...(keepRaw ? { raw } : {}),
        };
      };
      const startMs = mutationStarted;
      const resolved = Object.values(outcomes).reduce((a, b) => a + b, 0);
      return {
        offered,
        outcomes,
        presentationCoverage: offered === null ? 'unknown' : 'ticketed',
        presentations: presented.map(
          ({ frameId, nativePresentedAtMs, demand, containedInputSeq }) => ({
            frameId,
            presentedAtMs: nativePresentedAtMs,
            ...(demand === undefined ? {} : { demand }),
            ...(containedInputSeq === undefined ? {} : { containedInputSeq }),
          }),
        ),
        outstanding: offered === null ? null : offered - resolved,
        receiptUpperBoundP95Ms: p95(receipts.map((r) => r.receiptUpperBoundMs)),
        calibrationWidthMs: offset ? offset.upper - offset.lower : null,
        /** Native-clock ms minus JS ms, as an interval: maps inputs onto Metal presentation times. */
        clockOffset: offset || null,
        ...summarize(receipts),
        duringAgent: agentWindow
          ? summarize(
              receipts.filter(
                ({ inputMs }) =>
                  inputMs >= agentWindow!.from && inputMs <= agentWindow!.to,
              ),
              true,
            )
          : null,
        // The manual reproduction showed stalls immediately after a tool write.
        // Select by input time, so a delayed receipt cannot move an event out of its window.
        first700MsAfterMutation:
          startMs === undefined
            ? null
            : summarize(
                receipts.filter(
                  ({ inputMs }) =>
                    inputMs >= startMs && inputMs < startMs + 700,
                ),
              ),
      };
    },
  };
}
