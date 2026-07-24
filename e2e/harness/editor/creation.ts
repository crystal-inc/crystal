import { browser } from "@wdio/globals";

import {
  findAllByAccessibleName,
  findUniqueByAccessibleName,
  waitForUniqueByAccessibleName,
} from "../core/accessibility/element.ts";
import type {
  Point,
  PointerInput,
  Rect,
  RelativePoint,
} from "../core/input/input.ts";
import type { E2ETarget } from "../core/runtime/target.ts";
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

async function ensureMenuOpen(
  target: Readonly<E2ETarget>,
  input: PointerInput,
  label: MenuToolSelection["menu"],
): Promise<WebdriverIO.Element> {
  const popupName = `${label} options`;
  const openPopups = await findAllByAccessibleName(target, popupName, browser);
  if (openPopups.length > 1) {
    throw new Error(
      `Expected at most one accessible name ${JSON.stringify(popupName)}, found ${openPopups.length}`,
    );
  }
  const openPopup = openPopups[0];
  if (openPopup !== undefined) return openPopup;

  await input.clickControl(
    await waitForUniqueByAccessibleName(target, `${label} menu`),
  );
  return waitForUniqueByAccessibleName(target, popupName);
}

async function selectMenuTool(
  target: Readonly<E2ETarget>,
  input: PointerInput,
  selection: MenuToolSelection,
): Promise<void> {
  const popup = await ensureMenuOpen(target, input, selection.menu);
  await input.clickControl(
    await findUniqueByAccessibleName(target, selection.item, popup),
  );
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
        await selectMenuTool(target, input, selection);
        return;
      }
      await input.clickControl(
        await waitForUniqueByAccessibleName(target, selection.control),
      );
    },
    async clickCanvas(point: Point): Promise<void> {
      const pointSnapshot = { x: point.x, y: point.y };
      const bounds = await canvas.bounds();
      await input.clickBounds(bounds, {
        at: relativeCanvasPoint(bounds, pointSnapshot),
      });
    },
    async dragCanvas(from: Point, to: Point): Promise<void> {
      const fromSnapshot = { x: from.x, y: from.y };
      const toSnapshot = { x: to.x, y: to.y };
      const bounds = await canvas.bounds();
      await input.dragBounds({
        bounds,
        from: relativeCanvasPoint(bounds, fromSnapshot),
        to: relativeCanvasPoint(bounds, toSnapshot),
      });
    },
  };
}
