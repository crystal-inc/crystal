/** A bounded physical-input receipt, reading only the public Main canvas DOM. */
export interface CanvasPointerStep {
  readonly phase: 'pointerdown' | 'pointerup';
  readonly button: number;
  readonly x: number;
  readonly y: number;
}
export type CanvasPointerReceiptRequest =
  | Readonly<{
      phase: 'begin';
      durationMs: number;
      screenRect: Readonly<{
        x: number;
        y: number;
        width: number;
        height: number;
      }>;
      steps: readonly CanvasPointerStep[];
    }>
  | Readonly<{ phase: 'wait' | 'cancel'; token: string }>;
export interface CanvasPointerReceiptResult {
  readonly kind: 'canvas-pointer-receipt';
  readonly status: 'skipped' | 'armed' | 'complete' | 'cancelled';
  readonly token: string | null;
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Invalid canvas pointer receipt object');
  return value as Record<string, unknown>;
}
function exact(value: Record<string, unknown>, keys: readonly string[]): void {
  if (
    Object.keys(value).length !== keys.length ||
    keys.some((key) => !Object.hasOwn(value, key))
  )
    throw new Error('Invalid canvas pointer receipt fields');
}
function finite(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value))
    throw new Error('Invalid canvas pointer receipt coordinate');
  return value;
}
export function parseCanvasPointerReceiptRequest(
  value: unknown,
): CanvasPointerReceiptRequest {
  const v = object(value);
  if (v.phase === 'begin') {
    exact(v, ['phase', 'durationMs', 'screenRect', 'steps']);
    if (
      !Number.isSafeInteger(v.durationMs) ||
      Number(v.durationMs) < 0 ||
      Number(v.durationMs) > 300000
    )
      throw new Error('Invalid canvas pointer receipt duration');
    const r = object(v.screenRect);
    exact(r, ['x', 'y', 'width', 'height']);
    const rect = {
      x: finite(r.x),
      y: finite(r.y),
      width: finite(r.width),
      height: finite(r.height),
    };
    if (rect.width <= 0 || rect.height <= 0)
      throw new Error('Invalid canvas pointer receipt rectangle');
    if (!Array.isArray(v.steps) || v.steps.length < 2 || v.steps.length > 512)
      throw new Error('Invalid canvas pointer receipt steps');
    const steps = v.steps.map((raw): CanvasPointerStep => {
      const step = object(raw);
      exact(step, ['phase', 'button', 'x', 'y']);
      if (step.phase !== 'pointerdown' && step.phase !== 'pointerup')
        throw new Error('Invalid canvas pointer receipt event');
      if (
        !Number.isInteger(step.button) ||
        Number(step.button) < 0 ||
        Number(step.button) > 2
      )
        throw new Error('Invalid canvas pointer receipt button');
      return {
        phase: step.phase,
        button: Number(step.button),
        x: finite(step.x),
        y: finite(step.y),
      };
    });
    if (
      steps[0]?.phase !== 'pointerdown' ||
      steps.at(-1)?.phase !== 'pointerup'
    )
      throw new Error(
        'Canvas pointer receipt requires a complete button gesture',
      );
    return {
      phase: 'begin',
      durationMs: Number(v.durationMs),
      screenRect: rect,
      steps,
    };
  }
  exact(v, ['phase', 'token']);
  if (
    (v.phase !== 'wait' && v.phase !== 'cancel') ||
    typeof v.token !== 'string' ||
    !v.token
  )
    throw new Error('Invalid canvas pointer receipt lease');
  return { phase: v.phase, token: v.token };
}
export function parseCanvasPointerReceiptResult(
  value: unknown,
): CanvasPointerReceiptResult {
  const v = object(value);
  exact(v, ['kind', 'status', 'token']);
  if (
    v.kind !== 'canvas-pointer-receipt' ||
    !['skipped', 'armed', 'complete', 'cancelled'].includes(String(v.status))
  )
    throw new Error('Invalid canvas pointer receipt result');
  if (
    v.status === 'skipped'
      ? v.token !== null
      : typeof v.token !== 'string' || !v.token
  )
    throw new Error('Invalid canvas pointer receipt result identity');
  return {
    kind: 'canvas-pointer-receipt',
    status:
      v.status === 'armed'
        ? 'armed'
        : v.status === 'complete'
          ? 'complete'
          : v.status === 'cancelled'
            ? 'cancelled'
            : 'skipped',
    token: typeof v.token === 'string' ? v.token : null,
  };
}

export const CANVAS_POINTER_RECEIPT_BODY = String.raw`
if (__operation === "canvas-pointer-receipt") {
  const key = Symbol.for("crystal.e2e.canvas-pointer-receipt");
  const request = __payload;
  if (request.phase === "begin") {
    if (window[key]) throw new Error("A canvas pointer delivery is already pending");
    const mirrors = document.querySelectorAll('[data-canvas-view="main-canvas"] [data-canvas-accessibility-root][role="main"][aria-label="Canvas"]');
    const skipped = { kind: "canvas-pointer-receipt", status: "skipped", token: null };
    if (mirrors.length !== 1) return skipped;
    const rect = mirrors[0].getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0 || Math.abs(rect.width - request.screenRect.width) > 1 || Math.abs(rect.height - request.screenRect.height) > 1) return skipped;
    const steps = request.steps.map(step => ({ phase: step.phase, button: step.button,
      x: step.x - request.screenRect.x + rect.left, y: step.y - request.screenRect.y + rect.top }));
    const first = steps[0];
    const hit = document.elementFromPoint(first.x, first.y);
    // Native menus/chrome, inspector fields and other DOM controls do not arm a canvas receipt.
    if (!(hit instanceof HTMLCanvasElement) || !hit.closest('[data-canvas-view="main-canvas"]')) return skipped;
    const token = window.crypto.randomUUID();
    const started = window.performance.now();
    let index = 0, timer, settle;
    const promise = new Promise(resolve => { settle = resolve; });
    const stop = (error) => {
      window.removeEventListener("pointerdown", observe, true);
      window.removeEventListener("pointerup", observe, true);
      window.removeEventListener("pagehide", pagehide, true);
      settle(error);
    };
    const pagehide = () => { stop("Canvas document retired during pointer delivery"); window.clearTimeout(timer); delete window[key]; };
    const observe = event => {
      const expected = steps[index];
      if (!expected || !event.isTrusted || event.timeStamp < started || event.type !== expected.phase || event.button !== expected.button ||
          Math.abs(event.clientX - expected.x) > 1 || Math.abs(event.clientY - expected.y) > 1) return;
      index += 1;
      if (index === steps.length) queueMicrotask(() => stop(null));
    };
    const lease = { token, promise, stop, timer: null };
    window[key] = lease;
    timer = window.setTimeout(() => { stop("Canvas physical pointer delivery timed out"); delete window[key]; }, request.durationMs + 10000);
    lease.timer = timer;
    window.addEventListener("pointerdown", observe, { capture: true, passive: true });
    window.addEventListener("pointerup", observe, { capture: true, passive: true });
    window.addEventListener("pagehide", pagehide, { capture: true, passive: true });
    return { kind: "canvas-pointer-receipt", status: "armed", token };
  }
  const lease = window[key];
  if (!lease || lease.token !== request.token) throw new Error("Canvas pointer delivery lease is no longer current");
  if (request.phase === "cancel") {
    lease.stop("Canvas pointer delivery cancelled");
    window.clearTimeout(lease.timer);
    delete window[key];
    return { kind: "canvas-pointer-receipt", status: "cancelled", token: request.token };
  }
  if (request.phase !== "wait") throw new Error("Unknown canvas pointer receipt phase");
  return lease.promise.then(error => {
    if (error) throw new Error(error);
    return { kind: "canvas-pointer-receipt", status: "complete", token: request.token };
  }).finally(() => {
    window.clearTimeout(lease.timer);
    if (window[key] === lease) delete window[key];
  });
}
`;
