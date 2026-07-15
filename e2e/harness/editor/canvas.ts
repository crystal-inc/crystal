import { browser } from "@wdio/globals";

import { findUniqueByAccessibleName } from "../core/element.js";
import type { E2ETarget } from "../core/target.js";
import { matchCanvasVisual } from "./visual.js";

const CANVAS_NAME = "Canvas";

export async function resolveCanvasRoot(
  target: Readonly<E2ETarget>,
): Promise<WebdriverIO.Element> {
  return findUniqueByAccessibleName(target, CANVAS_NAME, browser);
}

export interface EditorCanvas {
  matchVisual(tag: string): Promise<void>;
}

export function createEditorCanvas(target: Readonly<E2ETarget>): EditorCanvas {
  return Object.freeze({
    async matchVisual(tag: string): Promise<void> {
      await matchCanvasVisual(target, await resolveCanvasRoot(target), tag);
    },
  });
}
