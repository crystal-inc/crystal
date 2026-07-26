import {
  performAndReleaseInputActions,
  type InputProgramTransport,
  type InputReleaseFailureAttempt,
} from "./lifecycle.ts";
import {
  encodeW3cInputProgram,
  type W3cInputSource,
  type W3cPauseAction,
  type W3cPointerInputSource,
} from "../encoding/w3c.ts";
import type { InputAction, InputProgram, InputTick } from "../program.ts";

const MAC2_WDA_POINTER_PRIMING_DURATION_MS = 10;

interface SourceCursor {
  readonly source: W3cInputSource;
  index: number;
}

interface Mac2InputStep {
  readonly sources: readonly W3cInputSource[];
  readonly waitDurationMs: number;
}

interface Mac2PointerPosition {
  readonly x: number;
  readonly y: number;
}

interface Mac2PointerState {
  position: Mac2PointerPosition | null;
}

function sourceDevice(source: W3cInputSource): InputAction["device"] {
  switch (source.type) {
    case "key":
      return "key";
    case "pointer":
      return "pointer";
    case "wheel":
      return "wheel";
  }
}

function isPause(action: Readonly<{ type: string }>): action is W3cPauseAction {
  return action.type === "pause";
}

function actionForTick(
  cursor: SourceCursor,
  tick: InputTick,
): W3cInputSource | null {
  const action = cursor.source.actions[cursor.index];
  cursor.index += 1;
  if (action === undefined) {
    throw new Error("Canonical W3C source ended before the input program");
  }

  const hasRealAction = tick.actions.some(
    (candidate) => candidate.device === sourceDevice(cursor.source),
  );
  if (!hasRealAction) return null;
  if (isPause(action)) {
    throw new Error("Canonical W3C source padded a real Mac2 input action");
  }

  switch (cursor.source.type) {
    case "key":
      if (action.type !== "keyDown" && action.type !== "keyUp") {
        throw new Error("Canonical key source contains a non-key action");
      }
      return { ...cursor.source, actions: [action] };
    case "pointer":
      if (
        action.type !== "pointerMove" &&
        action.type !== "pointerDown" &&
        action.type !== "pointerUp"
      ) {
        throw new Error(
          "Canonical pointer source contains a non-pointer action",
        );
      }
      return { ...cursor.source, actions: [action] };
    case "wheel":
      if (action.type !== "scroll") {
        throw new Error("Canonical wheel source contains a non-wheel action");
      }
      return { ...cursor.source, actions: [action] };
  }
}

function hasDurationBearingAction(tick: InputTick): boolean {
  return tick.actions.some(
    (action) =>
      action.device === "wheel" ||
      (action.device === "pointer" && action.type === "pointerMove"),
  );
}

function consumeCanonicalDurationPadding(
  cursors: readonly SourceCursor[],
  durationMs: number,
): void {
  for (const cursor of cursors) {
    const action = cursor.source.actions[cursor.index];
    cursor.index += 1;
    if (
      action === undefined ||
      !isPause(action) ||
      action.duration !== durationMs
    ) {
      throw new Error("Canonical W3C duration padding is inconsistent");
    }
  }
}

function primePointerButtonSource(
  source: W3cPointerInputSource,
  pointerState: Mac2PointerState,
): W3cPointerInputSource {
  const [action] = source.actions;
  if (action === undefined || source.actions.length !== 1) {
    throw new Error("A lowered Mac2 pointer source must contain one action");
  }
  if (action.type === "pointerMove") {
    pointerState.position = { x: action.x, y: action.y };
    return source;
  }
  if (action.type === "pause") {
    throw new Error("Mac2 pointer source cannot contain padding pause");
  }

  const position = pointerState.position;
  if (position === null) {
    throw new Error(
      `Mac2 pointer button ${action.type} requires a prior pointerMove position`,
    );
  }
  return {
    ...source,
    actions: [
      {
        type: "pointerMove",
        origin: "viewport",
        x: position.x,
        y: position.y,
        duration: MAC2_WDA_POINTER_PRIMING_DURATION_MS,
      },
      action,
    ],
  };
}

function primePointerButtonActions(
  sources: readonly W3cInputSource[],
  pointerState: Mac2PointerState,
): readonly W3cInputSource[] {
  return sources.map((source) =>
    source.type === "pointer"
      ? primePointerButtonSource(source, pointerState)
      : source,
  );
}

/**
 * Mac2/WDA rejects pointer sources whose tick alignment starts with `pause`.
 * Keep the canonical encoding as the source of action values, then submit only
 * real actions for each tick while retaining the same source ids across calls.
 */
export function lowerMac2InputProgram(
  program: InputProgram,
): readonly Mac2InputStep[] {
  const cursors: SourceCursor[] = encodeW3cInputProgram(program).map(
    (source) => ({ source, index: 0 }),
  );
  const pointerState: Mac2PointerState = { position: null };
  const steps: Mac2InputStep[] = [];

  for (const tick of program.ticks) {
    const sources = cursors.flatMap((cursor) => {
      const source = actionForTick(cursor, tick);
      return source === null ? [] : [source];
    });
    const immediateDuration =
      tick.actions.length > 0 &&
      tick.durationMs > 0 &&
      !hasDurationBearingAction(tick);
    if (immediateDuration) {
      consumeCanonicalDurationPadding(cursors, tick.durationMs);
    }
    steps.push({
      sources: primePointerButtonActions(sources, pointerState),
      waitDurationMs:
        tick.actions.length === 0 || immediateDuration ? tick.durationMs : 0,
    });
  }

  for (const cursor of cursors) {
    if (cursor.index !== cursor.source.actions.length) {
      throw new Error("Canonical W3C source has unconsumed Mac2 actions");
    }
  }
  return steps;
}

function requireMac2InputCommands(driver: WebdriverIO.Browser): void {
  if (typeof driver.performActions !== "function") {
    throw new Error("Mac2 input driver is missing performActions");
  }
  if (typeof driver.pause !== "function") {
    throw new Error("Mac2 input driver is missing pause");
  }
  if (typeof driver.releaseActions !== "function") {
    throw new Error("Mac2 input driver is missing releaseActions");
  }
}

export function createMac2InputTransport(
  driver: WebdriverIO.Browser,
): InputProgramTransport {
  return {
    key: "macos-w3c",
    async perform(
      program: InputProgram,
      attempt?: InputReleaseFailureAttempt,
    ): Promise<void> {
      requireMac2InputCommands(driver);
      const steps = lowerMac2InputProgram(program);
      await performAndReleaseInputActions(
        async () => {
          for (const step of steps) {
            if (step.sources.length > 0) {
              await driver.performActions([...step.sources]);
            }
            if (step.waitDurationMs > 0) {
              await driver.pause(step.waitDurationMs);
            }
          }
        },
        async () => {
          await driver.releaseActions();
        },
        attempt,
      );
    },
  };
}
