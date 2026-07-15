import { findUniqueByAccessibleName } from "../core/element.js";
import { waitUntilValue } from "../core/wait.js";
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

async function readPosition(): Promise<Position> {
  const [xInput, yInput] = await Promise.all([
    findUniqueByAccessibleName("X"),
    findUniqueByAccessibleName("Y"),
  ]);
  const [xValue, yValue] = await Promise.all([
    xInput.getValue(),
    yInput.getValue(),
  ]);
  return Object.freeze({
    x: parseVisiblePositionValue("X", xValue),
    y: parseVisiblePositionValue("Y", yValue),
  });
}

export function createEditor(): EditorHarness {
  const canvas = createEditorCanvas();
  return Object.freeze({
    canvas,
    node: createEditorNode,
    position: readPosition,
    async waitForPosition(expected: Position): Promise<Position> {
      if (!Number.isFinite(expected.x) || !Number.isFinite(expected.y)) {
        throw new Error("Expected editor position must be finite");
      }
      return waitUntilValue(
        readPosition,
        (position) => position.x === expected.x && position.y === expected.y,
        { description: `position ${JSON.stringify(expected)}` },
      );
    },
  });
}
