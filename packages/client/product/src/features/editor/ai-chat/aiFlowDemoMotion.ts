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
  readonly path?: 'natural' | 'direct';
  readonly signal: AbortSignal;
  readonly onFrame: (
    point: AiFlowCursorPoint,
    progress: number,
    dynamics?: AiFlowMotionDynamics,
  ) => void;
  readonly clock?: AiFlowMotionClock;
}

export interface AiFlowMotionDynamics {
  readonly speed: number;
  readonly tilt: number;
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

const SPRING_STIFFNESS = 200;
const SPRING_DAMPING = 25;
const SPRING_MASS = 1;
const MAX_SPRING_STEP_SECONDS = 1 / 120;
const MAX_FRAME_DELTA_SECONDS = 0.05;
const MAX_CURSOR_TILT_DEGREES = 8;

function pointOnPath(
  from: AiFlowCursorPoint,
  to: AiFlowCursorPoint,
  progress: number,
): AiFlowCursorPoint {
  return {
    x: from.x + (to.x - from.x) * progress,
    y: from.y + (to.y - from.y) * progress,
  };
}

function minimumJerk(progress: number): number {
  return progress ** 3 * (10 + progress * (-15 + progress * 6));
}

function minimumJerkVelocity(
  progress: number,
  durationSeconds: number,
): number {
  if (durationSeconds <= 0) return 0;
  return (30 * progress ** 2 * (progress - 1) ** 2) / durationSeconds;
}

function cursorTilt(deltaX: number, distance: number, speed: number): number {
  if (distance === 0 || speed < 1) return 0;
  const direction = deltaX / distance;
  const speedWeight = Math.min(1, speed / 180);
  return direction * MAX_CURSOR_TILT_DEGREES * speedWeight;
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
    input.onFrame(input.to, 1, { speed: 0, tilt: 0 });
    return Promise.resolve();
  }
  const clock = input.clock ?? DEFAULT_CLOCK;
  const startedAt = clock.now();
  const deltaX = input.to.x - input.from.x;
  const deltaY = input.to.y - input.from.y;
  const distance = Math.hypot(deltaX, deltaY);
  const durationSeconds = input.durationMs / 1_000;

  return new Promise((resolve, reject) => {
    let frameId: number | null = null;
    let settled = false;
    let lastFrameAt = startedAt;
    let springProgress = 0;
    let springVelocity = 0;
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
      const progress = Math.min(
        1,
        Math.max(0, (now - startedAt) / input.durationMs),
      );
      try {
        if (progress >= 1 || distance === 0) {
          input.onFrame(input.to, 1, { speed: 0, tilt: 0 });
        } else if (input.path === 'direct') {
          const pathProgress = minimumJerk(progress);
          const normalizedVelocity = minimumJerkVelocity(
            progress,
            durationSeconds,
          );
          const speed = normalizedVelocity * distance;
          input.onFrame(
            pointOnPath(input.from, input.to, pathProgress),
            progress,
            { speed, tilt: cursorTilt(deltaX, distance, speed) },
          );
        } else {
          let remainingSeconds = Math.min(
            MAX_FRAME_DELTA_SECONDS,
            Math.max(0, (now - lastFrameAt) / 1_000),
          );
          while (remainingSeconds > 0) {
            const stepSeconds = Math.min(
              MAX_SPRING_STEP_SECONDS,
              remainingSeconds,
            );
            const acceleration =
              (SPRING_STIFFNESS * (1 - springProgress) -
                SPRING_DAMPING * springVelocity) /
              SPRING_MASS;
            springVelocity += acceleration * stepSeconds;
            springProgress += springVelocity * stepSeconds;
            remainingSeconds -= stepSeconds;
          }
          const speed = Math.abs(springVelocity) * distance;
          input.onFrame(
            pointOnPath(input.from, input.to, springProgress),
            progress,
            { speed, tilt: cursorTilt(deltaX, distance, speed) },
          );
        }
      } catch (error) {
        finish(() => reject(error));
        return;
      }
      lastFrameAt = now;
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
