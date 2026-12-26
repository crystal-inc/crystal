import type { BootedEditor } from '../boot/bootEditor';
import type { Step, Script, StepOutcome } from './types';

export interface RunScriptOptions {
  onPointerRelease?: (step: Extract<Step, { kind: 'pointer' }>) => void;
}

/**
 * jsdom doesn't implement `PointerEvent` everywhere; falls back to `MouseEvent` since the
 * engine only reads clientX/clientY, button/buttons, shiftKey and pointer-identity fields.
 * Same fallback shape `determinism.test.ts` uses.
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
 * One macrotask tick (`setTimeout(…, 0)`), not a fixed microtask count: a gesture's commit
 * (`doc.atomic`) resolves several microtask hops after `dispatchEvent` returns synchronously.
 * A fixed `Promise.resolve()` count under-drained it: a second gesture's `pointerdown` landed
 * while `SelectionHandler.terminalTask` was still set and silently no-opped (shrink-after-grow,
 * rotate-back, repeated translate all reproduced it). The ephemeral doc has no real async I/O,
 * so one macrotask tick is enough to exhaust whatever the commit chain still has pending.
 */
async function settleMicrotasks(): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

/**
 * `pointerdown` at `from`, `steps` interpolated `pointermove`s ending exactly at `to`, then
 * `pointerup`: `flushFrames(1)` after each. `hover: true` sends only the interpolated moves
 * (no down/up bracket), matching how a real hover stream never fires with a button held.
 */
async function runPointer(
  booted: BootedEditor,
  step: Extract<Step, { kind: 'pointer' }>,
  options: RunScriptOptions,
): Promise<StepOutcome> {
  const [fromX, fromY] = step.from;
  const [toX, toY] = step.to;
  const hover = step.hover ?? false;
  const heldButtons = hover ? 0 : (step.buttons ?? 1);
  const shift = step.shift ?? false;

  if (!hover) {
    dispatchPointer(
      booted.canvas,
      'pointerdown',
      fromX,
      fromY,
      heldButtons,
      shift,
    );
    booted.flushFrames(1);
  }

  const moveCount = Math.max(0, step.steps);
  const firstMove = hover ? 0 : 1;
  for (let i = firstMove; i <= moveCount; i += 1) {
    // moveCount === 0 only happens under hover; the single point is `from` (t = 0).
    const t = moveCount === 0 ? 0 : i / moveCount;
    const x = fromX + (toX - fromX) * t;
    const y = fromY + (toY - fromY) * t;
    dispatchPointer(booted.canvas, 'pointermove', x, y, heldButtons, shift);
    booted.flushFrames(1);
  }

  if (!hover) {
    options.onPointerRelease?.(step);
    dispatchPointer(booted.canvas, 'pointerup', toX, toY, 0, shift);
    await settleMicrotasks();
    booted.flushFrames(1);
  }

  return { phase: step.phase, executed: true };
}

/**
 * `keydown` on `window`, where `KeyboardEmitter` listens (live under `bootEditor` via
 * `engine.init`). Known gap: Cmd+D duplicate and arrow-key nudge are React hooks
 * (Cmd+D lives in `useToolShortcuts`) this interpreter cannot reach; see the package README.
 */
async function runKey(
  booted: BootedEditor,
  step: Extract<Step, { kind: 'key' }>,
): Promise<StepOutcome> {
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
 * Lands the camera at an EXACT `x`/`y`/`scale` via `BootedEditor.setViewport`, rather than
 * synthesizing the wheel deltas that would be needed to approximate a precise target.
 */
function runCamera(
  booted: BootedEditor,
  step: Extract<Step, { kind: 'camera' }>,
): StepOutcome {
  booted.setViewport({ x: step.x, y: step.y, scale: step.scale });
  booted.flushFrames(step.frames);
  return { phase: step.phase, executed: true };
}

/**
 * Selects `tool` via `BootedEditor.setTool`: the same seam `useToolShortcuts` writes
 * through, one layer below the React effect `bootEditor` never mounts.
 */
function runTool(
  booted: BootedEditor,
  step: Extract<Step, { kind: 'tool' }>,
): StepOutcome {
  booted.setTool(step.tool, step.subTool);
  booted.flushFrames(1);
  return { phase: step.phase, executed: true };
}

/**
 * Removes a subtree the way a parted remote write does: inside one departure,
 * children before parents, `nodesPerPart` nodes and one frame per part, the
 * root last, then the departure ends.
 */
function runDepartRemove(
  booted: BootedEditor,
  step: Extract<Step, { kind: 'depart-remove' }>,
): StepOutcome {
  const page = booted.doc.getPages()[0]!;
  const graph = page.sceneGraph;
  if (graph.getNode(step.rootId) === undefined)
    throw new Error(`depart-remove: no node ${step.rootId}`);
  const order: string[] = [];
  const visit = (id: string) => {
    for (const child of graph.getChildIds(id)) visit(child);
    order.push(id);
  };
  visit(step.rootId);
  const departure = booted.landings.beginDeparture({
    pageId: page.id,
    rootIds: [step.rootId],
  });
  booted.flushFrames(1);
  for (let start = 0; start < order.length; start += step.nodesPerPart) {
    graph.batchUpdate(() => {
      for (const id of order.slice(start, start + step.nodesPerPart))
        graph.removeNodeOnly(id);
    });
    booted.flushFrames(1);
  }
  departure.end();
  booted.flushFrames(1);
  return { phase: step.phase, executed: true };
}

/** Frames an undo may wait for before it counts as stuck. */
const MAX_HISTORY_FRAMES = 600;

/**
 * Undo or redo through the editor's own operation. It waits for frames of its own (a large
 * move is shown before it is written), so frames run until it is done, then once more for
 * what it wrote.
 */
async function runHistory(
  booted: BootedEditor,
  step: Extract<Step, { kind: 'history' }>,
): Promise<StepOutcome> {
  let done = false;
  const history = booted.history(step.action).finally(() => {
    done = true;
  });
  for (let frame = 0; !done; frame += 1) {
    if (frame === MAX_HISTORY_FRAMES)
      throw new Error(`history: ${step.action} did not finish`);
    await settleMicrotasks();
    if (!done) booted.flushFrames(1);
  }
  await history;
  booted.flushFrames(1);
  return { phase: step.phase, executed: true };
}

/** `flushFrames(frames)` with no input: silence, on purpose. */
function runIdle(
  booted: BootedEditor,
  step: Extract<Step, { kind: 'idle' }>,
): StepOutcome {
  booted.flushFrames(step.frames);
  return { phase: step.phase, executed: true };
}

/**
 * Flushes frames until `pending()` hits zero or `maxFrames` is reached, and reports which:
 * a capped run still has queued work behind it and must not read as a fast quiesced one.
 */
function runSettle(
  booted: BootedEditor,
  step: Extract<Step, { kind: 'settle' }>,
): StepOutcome {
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
 * A `kind` this interpreter has no handler for. Recorded as an explicit skip rather than
 * silently doing nothing: a silent skip emits a SMALLER count that reads as an improvement.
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

async function runStep(
  booted: BootedEditor,
  step: Step,
  options: RunScriptOptions,
): Promise<StepOutcome> {
  switch (step.kind) {
    case 'pointer':
      return runPointer(booted, step, options);
    case 'key':
      return runKey(booted, step);
    case 'camera':
      return runCamera(booted, step);
    case 'tool':
      return runTool(booted, step);
    case 'resize-node': {
      const graph = booted.doc.getPages()[0]!.sceneGraph;
      const transform = graph.getNode(step.nodeId)?.components.transform;
      if (!transform || transform.width === step.width)
        throw new Error(
          `resize-node: expected a width change on ${step.nodeId}`,
        );
      graph.updateComponent(step.nodeId, 'transform', {
        ...transform,
        width: step.width,
      });
      booted.flushFrames(1);
      return { phase: step.phase, executed: true };
    }
    case 'depart-remove':
      return runDepartRemove(booted, step);
    case 'history':
      return runHistory(booted, step);
    case 'idle':
      return runIdle(booted, step);
    case 'settle':
      return runSettle(booted, step);
    default:
      return runUnsupported(step);
  }
}

/**
 * Executes a `Script`'s steps IN ORDER, one outcome per step, never throwing (see
 * `runUnsupported`). Steps run sequentially (`for` + `await`), never via `Promise.all`.
 */
export async function runScript(
  booted: BootedEditor,
  script: Script,
  actualScene = script.scene,
  options: RunScriptOptions = {},
): Promise<StepOutcome[]> {
  const outcomes: StepOutcome[] = [];
  for (const step of script.steps) {
    const outcome = await runStep(booted, step, options);
    if (
      outcome.executed &&
      actualScene === script.scene &&
      step.expectSelectionCount !== undefined
    ) {
      const actual = booted.selectionCount();
      if (actual !== step.expectSelectionCount) {
        throw new Error(
          `scenario ${script.id} phase ${step.phase}: expected ${step.expectSelectionCount} selected targets, got ${actual}`,
        );
      }
    }
    outcomes.push(outcome);
  }
  return outcomes;
}
