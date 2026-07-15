import { browser } from "@wdio/globals";

import {
  findAllByAccessibleName,
  isRetryableElementLookupError,
} from "../core/element.js";
import type { E2ETarget } from "../core/target.js";
import type { PointerInput } from "../core/input.js";
import {
  observedValue,
  retryableObservation,
  waitUntilValue,
  type WaitObservation,
} from "../core/wait.js";
import { createEditorCanvas, type EditorCanvas } from "./canvas.js";
import { createEditorNode, type EditorNode } from "./node.js";

export interface Position {
  readonly x: number;
  readonly y: number;
}

export interface EditorHarness {
  readonly canvas: EditorCanvas;
  node(name: string): Promise<EditorNode>;
  position(): Promise<Position>;
  waitForPosition(expected: Position): Promise<Position>;
}

export function parseVisiblePositionValue(
  axis: "X" | "Y",
  value: string,
): number {
  if (value.trim().length === 0) {
    throw new Error(`Visible ${axis} position value is empty`);
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    throw new Error(
      `Visible ${axis} position value must be finite; received ${JSON.stringify(value)}`,
    );
  }
  return parsed;
}

async function observePosition(
  target: Readonly<E2ETarget>,
): Promise<WaitObservation<Position>> {
  let xInputs: readonly WebdriverIO.Element[];
  let yInputs: readonly WebdriverIO.Element[];
  try {
    [xInputs, yInputs] = await Promise.all([
      findAllByAccessibleName(target, "X", browser),
      findAllByAccessibleName(target, "Y", browser),
    ]);
  } catch (error: unknown) {
    if (isRetryableElementLookupError(error))
      return retryableObservation(error);
    throw error;
  }

  if (xInputs.length > 1 || yInputs.length > 1) {
    throw new Error(
      `Expected one visible position input per axis; found X=${xInputs.length}, Y=${yInputs.length}`,
    );
  }
  const xInput = xInputs[0];
  const yInput = yInputs[0];
  if (xInput === undefined || yInput === undefined) {
    return retryableObservation(
      new Error(
        `Visible position inputs are not materialized; found X=${xInputs.length}, Y=${yInputs.length}`,
      ),
    );
  }

  try {
    const [xValue, yValue] = await Promise.all([
      xInput.getValue(),
      yInput.getValue(),
    ]);
    return observedValue(
      Object.freeze({
        x: parseVisiblePositionValue("X", xValue),
        y: parseVisiblePositionValue("Y", yValue),
      }),
    );
  } catch (error: unknown) {
    if (isRetryableElementLookupError(error))
      return retryableObservation(error);
    throw error;
  }
}

async function readPosition(target: Readonly<E2ETarget>): Promise<Position> {
  const observation = await observePosition(target);
  if (observation.kind === "retryable") throw observation.error;
  return observation.value;
}

export function createEditor(
  target: Readonly<E2ETarget>,
  input: PointerInput,
): EditorHarness {
  const canvas = createEditorCanvas(target);
  return Object.freeze({
    canvas,
    node: (name: string) => createEditorNode(target, input, name),
    position: () => readPosition(target),
    async waitForPosition(expected: Position): Promise<Position> {
      if (!Number.isFinite(expected.x) || !Number.isFinite(expected.y)) {
        throw new Error("Expected editor position must be finite");
      }
      return waitUntilValue(
        () => observePosition(target),
        (position) => position.x === expected.x && position.y === expected.y,
        { description: `position ${JSON.stringify(expected)}` },
      );
    },
  });
}
