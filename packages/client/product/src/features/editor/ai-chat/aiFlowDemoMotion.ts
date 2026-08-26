import type { AiFlowCursorPoint } from './aiFlowDemoRun';

export interface AiFlowMotionClock {
  now(): number;
  requestFrame(callback: FrameRequestCallback): number;
  cancelFrame(frameId: number): void;
}

export interface AiFlowMotionInput {
  readonly from: AiFlowCursorPoint;
  readonly to: AiFlowCursorPoint;
  readonly durationMs: number;
  readonly signal: AbortSignal;
  readonly onFrame: (point: AiFlowCursorPoint, progress: number) => void;
  readonly clock?: AiFlowMotionClock;
}

const DEFAULT_CLOCK: AiFlowMotionClock = {
  now: () => performance.now(),
  requestFrame: (callback) => requestAnimationFrame(callback),
  cancelFrame: (frameId) => cancelAnimationFrame(frameId),
};

function abortError(): Error {
  const error = new Error('AI flow motion aborted');
  error.name = 'AbortError';
  return error;
}

function easeInOutCubic(progress: number): number {
  return progress < 0.5
    ? 4 * progress * progress * progress
    : 1 - Math.pow(-2 * progress + 2, 3) / 2;
}

export function aiFlowMotionDuration(
  from: AiFlowCursorPoint,
  to: AiFlowCursorPoint,
): number {
  const distance = Math.hypot(to.x - from.x, to.y - from.y);
  return Math.min(650, Math.max(240, distance * 1.25));
}

export function runAiFlowMotion(input: AiFlowMotionInput): Promise<void> {
  if (input.signal.aborted) return Promise.reject(abortError());
  if (input.durationMs <= 0) {
    input.onFrame(input.to, 1);
    return Promise.resolve();
  }
  const clock = input.clock ?? DEFAULT_CLOCK;
  const startedAt = clock.now();

  return new Promise((resolve, reject) => {
    let frameId: number | null = null;
    let settled = false;
    const finish = (action: () => void) => {
      if (settled) return;
      settled = true;
      input.signal.removeEventListener('abort', onAbort);
      action();
    };
    const onAbort = () => {
      if (frameId !== null) clock.cancelFrame(frameId);
      finish(() => reject(abortError()));
    };
    const tick = (now: number) => {
      if (settled) return;
      const progress = Math.min(1, Math.max(0, (now - startedAt) / input.durationMs));
      const eased = easeInOutCubic(progress);
      try {
        input.onFrame(
          {
            x: input.from.x + (input.to.x - input.from.x) * eased,
            y: input.from.y + (input.to.y - input.from.y) * eased,
          },
          progress,
        );
      } catch (error) {
        finish(() => reject(error));
        return;
      }
      if (progress >= 1) {
        finish(resolve);
        return;
      }
      frameId = clock.requestFrame(tick);
    };

    input.signal.addEventListener('abort', onAbort, { once: true });
    frameId = clock.requestFrame(tick);
  });
}
