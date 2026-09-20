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
 * Let a just-dispatched terminal event's async commit land before the
 * interpreter moves on.
 *
 * `canvas.dispatchEvent`/`window.dispatchEvent` are synchronous DOM calls —
 * they run every listener's SYNCHRONOUS portion and return, but a handler
 * that finishes a gesture (`NodeDragInteraction.onPointerUp`,
 * `TransformInteraction.onPointerUp`, a keyboard-shortcut delete/undo) is
 * `async`: it commits through `gesture.commit` -> `doc.atomic`, which
 * resolves on a LATER microtask. Nothing about `dispatchEvent` waits for
 * that — the returned Promise is invisible to a plain DOM dispatch, exactly
 * as it would be to a real browser click handler — so a caller that reads
 * scene state or snapshots counters immediately afterward can observe the
 * PRE-commit graph. `@repo/renderer`'s own test suite drains the same hazard
 * with `await Promise.resolve()` after dispatching a terminal pointer event
 * (`SelectionHandler.test.ts`, `InteractionLayer.test.ts`,
 * `RenderCoreCanvasEngine.async.test.ts`, …), so waiting for the commit at
 * all is the established idiom here, not a new one.
 *
 * A FIXED microtask-tick count is not a safe margin for it, though — this
 * was tried first (`for (let i=0;i<4;i++) await Promise.resolve()`) and
 * measured to fail on exactly the case this harness most needs: a SECOND
 * gesture that re-grabs the same handle or body right after the first
 * commits. The re-entrancy gate that blocks a too-early second gesture is
 * SHARED across every interaction, not particular to one: `SelectionHandler`
 * — the handler `InteractionLayer` dispatches every `pointerdown`/`pointerup`
 * through — wraps whatever `Promise` a claimed interaction's `onPointerUp`
 * returns in its own `terminalTask` (`trackTerminalTask`, clearing the field
 * only in that promise's `.finally()`), and its `onPointerDown` bails
 * (`if (this.terminalTask !== null) return;`) as the VERY FIRST thing it
 * does, before any interaction — resize, rotate, or a body drag — is even
 * asked whether it wants the press. `TransformInteraction.onPointerUp` (the
 * resize/rotate path) additionally has its OWN `this.state = null` guard in
 * its `finally` block, redundant behind `terminalTask` since
 * `SelectionHandler` never reaches it while the gate is closed;
 * `NodeDragInteraction` (the body-drag path, `drag-one`/`drag-many`) has NO
 * such guard of its own — `terminalTask` is the ONLY thing blocking its
 * second gesture, which is why the bug reproduced on a plain translate drag
 * too, not only on resize/rotate. Both guards clear only after the same
 * `await gesture.commit(...)` resolves (`gesture.commit` -> `doc.atomic` ->
 * the Yjs transaction plus undo/index bookkeeping — several `await` hops
 * deep), which is exactly why one macrotask tick unblocks either: whichever
 * guard is in play, it is downstream of the identical chain. Four
 * `Promise.resolve()` ticks drain fewer hops than that chain needs: measured
 * on a resize script, a grow-then-shrink-back pair left the SECOND (shrink)
 * drag's `pointerdown` landing while `terminalTask` was still non-null, so
 * `SelectionHandler.onPointerDown` returned before TransformInteraction was
 * ever asked — the shrink silently no-opped and the node stayed at its grown
 * size. Same shape on a rotate script (a +90/-90 pair left the node at +90)
 * and on a translate drag repeated twice in a row (the second drag produced
 * zero delta bytes, blocked by the SAME `terminalTask` gate with no
 * `TransformInteraction`-specific mechanism involved at all). Bumping the
 * tick count higher would only ever be papering over the same race with a
 * bigger constant, because nothing here bounds how many hops any given
 * commit chain needs — a boolean op or an undo/redo could legitimately need
 * more than a resize does.
 *
 * A single macrotask boundary is the actual fix, not a bigger microtask
 * count: the JS microtask queue is drained EXHAUSTIVELY — including every
 * microtask a resolving `.then()`/`await` schedules as it resolves — before
 * a queued macrotask (a `setTimeout` callback) is allowed to run. Waiting
 * for exactly one `setTimeout(…, 0)` therefore guarantees the ENTIRE commit
 * chain has settled, however many hops it has, without guessing a number.
 * `bootEditor`'s doc comment confirms the ephemeral document this harness
 * boots attaches no IndexedDB provider, so there is no REAL async I/O for
 * the commit chain to actually wait on — every hop in it is microtask-based,
 * which is exactly what this one macrotask tick is sufficient to drain.
 * Re-verified against all three cases above (grow/shrink, rotate/unrotate,
 * repeated translate) after the change: every one now lands the SECOND
 * gesture correctly.
 */
async function settleMicrotasks(): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

/**
 * `pointerdown` at `from`, then `steps` interpolated `pointermove`s ending
 * exactly at `to` (the last move IS `to`, not a point approaching it), then
 * `pointerup` at `to`. `flushFrames(1)` after every dispatched event, so a
 * 20-step drag produces 22 frames — one per real input event, the same
 * granularity a real pointer stream drives the engine at.
 *
 * `hover: true` dispatches ONLY the interpolated `pointermove`s — no
 * bracketing down/up — because a real hover never fires either: the browser
 * only emits `pointermove` while no button is held. `InteractionLayer`
 * already has a path for exactly that shape (`dispatch`'s `pointermove`
 * branch, `activeHandler === null` case: every plugin's own hover update
 * runs instead of an active gesture continuing), so this is not a new
 * behavior on the engine side, only a new way to reach an existing one. With
 * no `pointerdown` to carry `from`, the loop visits `from` itself as a real
 * move (`i` starts at 0) so every point on the path — including the first —
 * is a dispatched `pointermove`, matching what a real hover stream would
 * produce arriving at this function's `from`.
 *
 * `pointerup` is followed by `settleMicrotasks()` BEFORE the trailing
 * `flushFrames(1)` — see that function's doc comment for why a completed
 * drag/resize/rotate/creation needs it: the gesture's own commit is async
 * and invisible to a plain synchronous dispatch.
 */
async function runPointer(
  booted: BootedEditor,
  step: Extract<Step, { kind: 'pointer' }>,
): Promise<StepOutcome> {
  const [fromX, fromY] = step.from;
  const [toX, toY] = step.to;
  const hover = step.hover ?? false;
  const heldButtons = hover ? 0 : (step.buttons ?? 1);
  const shift = step.shift ?? false;

  if (!hover) {
    dispatchPointer(booted.canvas, 'pointerdown', fromX, fromY, heldButtons, shift);
    booted.flushFrames(1);
  }

  const moveCount = Math.max(0, step.steps);
  const firstMove = hover ? 0 : 1;
  for (let i = firstMove; i <= moveCount; i += 1) {
    // `moveCount === 0` only reaches this body under `hover` (the non-hover
    // loop starts at 1, so `1 <= 0` never runs it) — the single dispatched
    // point is then `from` itself (`t = 0`), not `to`.
    const t = moveCount === 0 ? 0 : i / moveCount;
    const x = fromX + (toX - fromX) * t;
    const y = fromY + (toY - fromY) * t;
    dispatchPointer(booted.canvas, 'pointermove', x, y, heldButtons, shift);
    booted.flushFrames(1);
  }

  if (!hover) {
    dispatchPointer(booted.canvas, 'pointerup', toX, toY, 0, shift);
    await settleMicrotasks();
    booted.flushFrames(1);
  }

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
 *
 * `keyup` is followed by `settleMicrotasks()` for the same reason a
 * `pointer` step's `pointerup` is: a shortcut that commits (Delete, a
 * boolean op, undo/redo) does so through the same async `gesture.commit` /
 * `doc.atomic` chain, invisible to a synchronous `dispatchEvent`.
 */
async function runKey(booted: BootedEditor, step: Extract<Step, { kind: 'key' }>): Promise<StepOutcome> {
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
  await settleMicrotasks();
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

/**
 * Select `tool` (and optionally `subTool`) through `BootedEditor.setTool` —
 * the same `CanvasStateProvider.setActiveTool`/`setActiveSubTool` seam
 * `useToolShortcuts` writes through, one layer lower (that hook is a React
 * effect `bootEditor` never mounts). One `flushFrames(1)` lets anything the
 * tool change wakes (hover reset, editing exit) run before the next step —
 * the same one-frame settle a `pointer` step gives every dispatched event.
 */
function runTool(booted: BootedEditor, step: Extract<Step, { kind: 'tool' }>): StepOutcome {
  booted.setTool(step.tool, step.subTool);
  booted.flushFrames(1);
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

async function runStep(booted: BootedEditor, step: Step): Promise<StepOutcome> {
  switch (step.kind) {
    case 'pointer':
      return runPointer(booted, step);
    case 'key':
      return runKey(booted, step);
    case 'camera':
      return runCamera(booted, step);
    case 'tool':
      return runTool(booted, step);
    case 'idle':
      return runIdle(booted, step);
    case 'settle':
      return runSettle(booted, step);
    default:
      return runUnsupported(step);
  }
}

/**
 * Execute a `Script`'s steps IN ORDER against a booted editor, one outcome
 * per step. Never throws on a step it cannot execute — see `runUnsupported`.
 *
 * Async (returns `Promise<StepOutcome[]>`) because a `pointer` or `key` step
 * that completes a gesture has to let that gesture's commit settle
 * (`settleMicrotasks`) before the NEXT step runs — a caller awaiting the
 * whole array still gets steps applied strictly in sequence, never
 * concurrently (`for` + `await`, not `Promise.all`).
 */
export async function runScript(booted: BootedEditor, script: Script): Promise<StepOutcome[]> {
  const outcomes: StepOutcome[] = [];
  for (const step of script.steps) outcomes.push(await runStep(booted, step));
  return outcomes;
}
