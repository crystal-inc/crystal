import type { BootedEditor } from '../boot/bootEditor';
import type { Step, Script, StepOutcome } from './types';

/**
 * Dispatch one real pointer event on the canvas.
 *
 * jsdom implements `MouseEvent` but not `PointerEvent` in every environment
 * this harness runs under; the engine reads only `clientX`/`clientY`,
 * `button`/`buttons`, `shiftKey` and the pointer-identity fields, so a
 * `MouseEvent` carrying those is indistinguishable to it. Same fallback
 * `determinism.test.ts` uses — reused rather than reinvented so there is one
 * pointer-dispatch shape in this package, not two that can drift apart.
 */
function dispatchPointer(
  canvas: HTMLCanvasElement,
  type: 'pointerdown' | 'pointermove' | 'pointerup',
  x: number,
  y: number,
  buttons: number,
  shift: boolean,
): void {
  const Ctor =
    (window as unknown as { PointerEvent?: typeof MouseEvent }).PointerEvent ??
    window.MouseEvent;
  const event = new Ctor(type, {
    clientX: x,
    clientY: y,
    button: 0,
    buttons,
    shiftKey: shift,
    bubbles: true,
    cancelable: true,
  });
  for (const [key, value] of [
    ['pointerId', 1],
    ['isPrimary', true],
    ['pointerType', 'mouse'],
  ] as const) {
    Object.defineProperty(event, key, { value, configurable: true });
  }
  canvas.dispatchEvent(event);
}

/**
 * `pointerdown` at `from`, then `steps` interpolated `pointermove`s ending
 * exactly at `to` (the last move IS `to`, not a point approaching it), then
 * `pointerup` at `to`. `flushFrames(1)` after every dispatched event, so a
 * 20-step drag produces 22 frames — one per real input event, the same
 * granularity a real pointer stream drives the engine at.
 */
function runPointer(
  booted: BootedEditor,
  step: Extract<Step, { kind: 'pointer' }>,
): StepOutcome {
  const [fromX, fromY] = step.from;
  const [toX, toY] = step.to;
  const heldButtons = step.buttons ?? 1;
  const shift = step.shift ?? false;

  dispatchPointer(booted.canvas, 'pointerdown', fromX, fromY, heldButtons, shift);
  booted.flushFrames(1);

  const moveCount = Math.max(0, step.steps);
  for (let i = 1; i <= moveCount; i += 1) {
    const t = i / moveCount;
    const x = fromX + (toX - fromX) * t;
    const y = fromY + (toY - fromY) * t;
    dispatchPointer(booted.canvas, 'pointermove', x, y, heldButtons, shift);
    booted.flushFrames(1);
  }

  dispatchPointer(booted.canvas, 'pointerup', toX, toY, 0, shift);
  booted.flushFrames(1);

  return { phase: step.phase, executed: true };
}

/**
 * `keydown` on `window` — where `KeyboardEmitter` (`@repo/renderer`) listens,
 * the same hub every renderer-level shortcut (Delete, Escape, boolean ops,
 * …) subscribes through, live under headless `bootEditor` because
 * `createRenderCoreEngine` starts it as part of `engine.init`.
 *
 * `repeat` fires that many `keydown`s — the auto-repeat a held key produces —
 * each after its own `flushFrames(1)`, followed by exactly one `keyup`.
 *
 * Known gap: Cmd+D duplicate and arrow-key nudge are wired as REACT hooks
 * (`useDuplicateKeyboard`, mounted by the editor's `Provider.tsx`), not
 * inside the renderer engine `bootEditor` boots. A `key` step reaches every
 * renderer-level shortcut and none of those two — see the package README.
 */
function runKey(booted: BootedEditor, step: Extract<Step, { kind: 'key' }>): StepOutcome {
  const ctrl = step.ctrl ?? false;
  const shift = step.shift ?? false;
  const repeatCount = Math.max(1, step.repeat ?? 1);

  for (let i = 0; i < repeatCount; i += 1) {
    window.dispatchEvent(
      new window.KeyboardEvent('keydown', {
        key: step.key,
        ctrlKey: ctrl,
        shiftKey: shift,
        repeat: i > 0,
        bubbles: true,
        cancelable: true,
      }),
    );
    booted.flushFrames(1);
  }

  window.dispatchEvent(
    new window.KeyboardEvent('keyup', {
      key: step.key,
      ctrlKey: ctrl,
      shiftKey: shift,
      bubbles: true,
      cancelable: true,
    }),
  );
  booted.flushFrames(1);

  return { phase: step.phase, executed: true };
}

/**
 * Move the camera to an EXACT `x`/`y`/`scale` through `BootedEditor.setViewport`
 * — the same `CanvasStateProvider.setViewport` a real wheel/pinch gesture
 * calls, invoked directly rather than synthesizing the wheel deltas that
 * would be needed to land on a precise target (fragile, and not what a
 * `camera` step's absolute schema asks for — see the docstring on
 * `BootedEditor.setViewport`). `frames` then lets `ViewportManager` and
 * anything the move wakes run for that many frames, the same shape as an
 * `idle` step.
 */
function runCamera(booted: BootedEditor, step: Extract<Step, { kind: 'camera' }>): StepOutcome {
  booted.setViewport({ x: step.x, y: step.y, scale: step.scale });
  booted.flushFrames(step.frames);
  return { phase: step.phase, executed: true };
}

/** `flushFrames(frames)` with no input — silence, on purpose. */
function runIdle(booted: BootedEditor, step: Extract<Step, { kind: 'idle' }>): StepOutcome {
  booted.flushFrames(step.frames);
  return { phase: step.phase, executed: true };
}

/**
 * Flush frames until `pending()` reports zero (the loop went back to sleep on
 * its own) or `maxFrames` is reached, whichever comes first — then say WHICH
 * of those two it was. A settle that hit its cap is a different fact from one
 * that quiesced: the first still has queued work behind it, the second
 * doesn't, and a caller measuring "time to quiescence" needs to know it never
 * got there rather than read a capped run as a fast one.
 */
function runSettle(booted: BootedEditor, step: Extract<Step, { kind: 'settle' }>): StepOutcome {
  let framesRun = 0;
  while (booted.pending() > 0 && framesRun < step.maxFrames) {
    booted.flushFrames(1);
    framesRun += 1;
  }

  const stillPending = booted.pending();
  const note =
    stillPending === 0
      ? `settled after ${framesRun} frame${framesRun === 1 ? '' : 's'}`
      : `hit maxFrames cap (${step.maxFrames}) without settling; ${stillPending} callback(s) still pending`;

  return { phase: step.phase, executed: true, note };
}

/**
 * A step this runner does not know how to execute — either a `kind` outside
 * the `Step` union entirely (a future/foreign target's step, reached only by
 * a caller bypassing the type system, as the negative-control test does with
 * `as never`), or one this interpreter has no handler branch for. Recorded as
 * an explicit, honest skip rather than silently doing nothing: a target that
 * silently skipped work would emit a SMALLER count that reads as an
 * improvement, which is the one failure mode this harness exists to catch.
 */
function runUnsupported(step: Step): StepOutcome {
  const record = step as { kind?: unknown; phase?: unknown };
  const phase = typeof record.phase === 'string' ? record.phase : 'unknown';
  return {
    phase,
    executed: false,
    skipReason: `unsupported step kind: ${String(record.kind)}`,
  };
}

function runStep(booted: BootedEditor, step: Step): StepOutcome {
  switch (step.kind) {
    case 'pointer':
      return runPointer(booted, step);
    case 'key':
      return runKey(booted, step);
    case 'camera':
      return runCamera(booted, step);
    case 'idle':
      return runIdle(booted, step);
    case 'settle':
      return runSettle(booted, step);
    default:
      return runUnsupported(step);
  }
}

/** Execute a `Script`'s steps in order against a booted editor, one outcome
 *  per step. Never throws on a step it cannot execute — see `runUnsupported`. */
export function runScript(booted: BootedEditor, script: Script): StepOutcome[] {
  return script.steps.map((step) => runStep(booted, step));
}
