import { findUniqueByAccessibleName } from "../core/element.js";
import { matchCanvasVisual } from "./visual.js";

const CANVAS_NAME = "Canvas";

export async function resolveCanvasRoot(): Promise<WebdriverIO.Element> {
  return findUniqueByAccessibleName(CANVAS_NAME);
}

export interface EditorCanvas {
  matchVisual(tag: string): Promise<void>;
}

export function createEditorCanvas(): EditorCanvas {
  return Object.freeze({
    async matchVisual(tag: string): Promise<void> {
      await matchCanvasVisual(await resolveCanvasRoot(), tag);
    },
  });
}
