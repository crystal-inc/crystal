import { browser } from "@wdio/globals";

import type { ExecutionContext } from "../../config/executionProfile.ts";
import {
  findAllByAccessibleName,
  isRetryableElementLookupError,
} from "../core/accessibility/element.ts";
import type { E2ETarget } from "../core/runtime/target.ts";
import type { AutomationProfile } from "../core/runtime/automationProfile.ts";
import type { Point, PointerInput } from "../core/input/input.ts";
import {
  observedValue,
  retryableObservation,
  waitUntilValue,
  type WaitObservation,
} from "../core/wait.ts";
import { createEditorCanvas, type CanvasHarness } from "./canvas.ts";
import { createCreationActions, type CreationActions } from "./creation.ts";
import { createEditorHandle, type EditorHandle } from "./handles.ts";
import { createEditorNode, type EditorNode } from "./node.ts";
import { createPropertyControl, type PropertyControl } from "./properties.ts";
import { readSelectedNames } from "./selection.ts";
import { createEditorProbe, type EditorProbe } from "./editorProbe.ts";
import { createCreationSetup, type CreationSetup } from "./creationSetup.ts";

export interface EditorHarness extends CreationActions {
  readonly canvas: CanvasHarness;
  readonly probe: EditorProbe;
  readonly creationSetup: CreationSetup;
  node(name: string): Promise<EditorNode>;
  handle(name: string): Promise<EditorHandle>;
  property(name: string): Promise<PropertyControl>;
  selectedNames(): Promise<readonly string[]>;
  position(): Promise<Point>;
  waitForPosition(expected: Point): Promise<void>;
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
  automationProfile: Readonly<AutomationProfile>,
): Promise<WaitObservation<Point>> {
  let xInputs: readonly WebdriverIO.Element[];
  let yInputs: readonly WebdriverIO.Element[];
  try {
    [xInputs, yInputs] = await Promise.all([
      findAllByAccessibleName(target, automationProfile, "X", browser),
      findAllByAccessibleName(target, automationProfile, "Y", browser),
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

async function readPosition(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
): Promise<Point> {
  const observation = await observePosition(target, automationProfile);
  if (observation.kind === "retryable") throw observation.error;
  return observation.value;
}

export function createEditor(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  input: PointerInput,
  execution: ExecutionContext,
): EditorHarness {
  const canvas = createEditorCanvas(
    target,
    automationProfile,
    input,
    execution,
  );
  return Object.freeze({
    canvas,
    probe: createEditorProbe(target, automationProfile, input),
    creationSetup: createCreationSetup(target, automationProfile, input),
    ...createCreationActions(target, automationProfile, input, canvas),
    node: (name: string) =>
      createEditorNode(target, automationProfile, input, name),
    handle: (name: string) =>
      createEditorHandle(target, automationProfile, input, name),
    property: (name: string) =>
      createPropertyControl(target, automationProfile, name),
    selectedNames: () => readSelectedNames(target, automationProfile),
    position: () => readPosition(target, automationProfile),
    async waitForPosition(expected: Point): Promise<void> {
      if (!Number.isFinite(expected.x) || !Number.isFinite(expected.y)) {
        throw new Error("Expected editor position must be finite");
      }
      await waitUntilValue(
        () => observePosition(target, automationProfile),
        (position) => position.x === expected.x && position.y === expected.y,
        { description: `position ${JSON.stringify(expected)}` },
      );
    },
  });
}
