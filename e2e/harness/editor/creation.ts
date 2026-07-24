import { browser } from "@wdio/globals";

import {
  findAllByAccessibleName,
  isRetryableElementLookupError,
  waitForUniqueByAccessibleName,
} from "../core/accessibility/element.ts";
import type {
  Point,
  PointerInput,
  Rect,
  RelativePoint,
} from "../core/input/input.ts";
import type { E2ETarget } from "../core/runtime/target.ts";
import {
  observedValue,
  retryableObservation,
  waitUntilValue,
  type WaitObservation,
} from "../core/wait.ts";
import type { CanvasHarness } from "./canvas.ts";

export type CreationTool =
  | "rectangle"
  | "ellipse"
  | "polygon"
  | "star"
  | "frame"
  | "section"
  | "slice"
  | "line"
  | "arrow"
  | "text"
  | "image";

interface MenuToolSelection {
  readonly menu: "Frame" | "Shapes";
  readonly item: string;
}

type ToolSelection =
  | MenuToolSelection
  | Readonly<{ control: string; menu?: never; item?: never }>;

const TOOL_SELECTIONS = {
  rectangle: { menu: "Shapes", item: "Rectangle" },
  ellipse: { menu: "Shapes", item: "Ellipse" },
  polygon: { menu: "Shapes", item: "Polygon" },
  star: { menu: "Shapes", item: "Star" },
  frame: { menu: "Frame", item: "Frame" },
  section: { menu: "Frame", item: "Section" },
  slice: { menu: "Frame", item: "Slice" },
  line: { menu: "Shapes", item: "Line" },
  arrow: { menu: "Shapes", item: "Arrow" },
  text: { control: "Text" },
  image: { menu: "Shapes", item: "Image" },
} satisfies Record<CreationTool, ToolSelection>;

export interface CreationActions {
  selectTool(tool: CreationTool): Promise<void>;
  clickCanvas(point: Point): Promise<void>;
  dragCanvas(from: Point, to: Point): Promise<void>;
}

function relativeCanvasPoint(bounds: Rect, point: Point): RelativePoint {
  return {
    x: (point.x - bounds.x) / bounds.width,
    y: (point.y - bounds.y) / bounds.height,
  };
}

async function observeNewAccessibleControl(
  target: Readonly<E2ETarget>,
  name: string,
  existingElementIds: ReadonlySet<string>,
): Promise<WaitObservation<WebdriverIO.Element>> {
  let matches: readonly WebdriverIO.Element[];
  try {
    matches = await findAllByAccessibleName(target, name, browser);
  } catch (error: unknown) {
    if (isRetryableElementLookupError(error)) {
      return retryableObservation(error);
    }
    throw error;
  }

  const newMatches = matches.filter(
    (element) => !existingElementIds.has(element.elementId),
  );
  if (newMatches.length > 1) {
    throw new Error(
      `Expected one newly opened accessible name ${JSON.stringify(name)}, found ${newMatches.length}`,
    );
  }
  const match = newMatches[0];
  if (match === undefined) {
    return retryableObservation(
      new Error(
        `Accessible menu item ${JSON.stringify(name)} is not materialized`,
      ),
    );
  }
  return observedValue(match);
}

async function openAndSelectMenuTool(
  target: Readonly<E2ETarget>,
  input: PointerInput,
  selection: MenuToolSelection,
): Promise<void> {
  const menuButton = await waitForUniqueByAccessibleName(
    target,
    `${selection.menu} menu`,
  );
  const existingMatches = await findAllByAccessibleName(
    target,
    selection.item,
    browser,
  );
  const existingElementIds = new Set(
    existingMatches.map((element) => element.elementId),
  );

  await input.clickControl(menuButton);
  const item = await waitUntilValue(
    () =>
      observeNewAccessibleControl(target, selection.item, existingElementIds),
    () => true,
    {
      description: `new accessible menu item ${JSON.stringify(selection.item)}`,
    },
  );
  await input.clickControl(item);
}

export function createCreationActions(
  target: Readonly<E2ETarget>,
  input: PointerInput,
  canvas: CanvasHarness,
): CreationActions {
  return {
    async selectTool(tool: CreationTool): Promise<void> {
      const selection = TOOL_SELECTIONS[tool];
      if ("menu" in selection) {
        await openAndSelectMenuTool(target, input, selection);
        return;
      }
      await input.clickControl(
        await waitForUniqueByAccessibleName(target, selection.control),
      );
    },
    async clickCanvas(point: Point): Promise<void> {
      const bounds = await canvas.bounds();
      await canvas.click({ at: relativeCanvasPoint(bounds, point) });
    },
    async dragCanvas(from: Point, to: Point): Promise<void> {
      const bounds = await canvas.bounds();
      await canvas.drag({
        from: relativeCanvasPoint(bounds, from),
        to: relativeCanvasPoint(bounds, to),
      });
    },
  };
}
