import { expect } from "@wdio/globals";

import {
  createViewportAdapter,
  type ApplicationViewportSize,
} from "../../../harness/core/viewport.ts";
import type { Point, Rect } from "../../../harness/core/input/input.ts";
import { createHarness } from "../../../harness/index.ts";
import {
  expectedClickSquareSize,
  runCaseMatrix,
  SHAPE_AND_CONTAINER_TOOL_CONTRACTS,
  SHAPE_MATRIX_CASES,
  type MatrixClick,
  type ShapeMatrixCase,
  type ShapeOrContainerToolContract,
} from "./creation.contracts.ts";

function zoomForCase(
  testCase: ShapeMatrixCase,
  application: ApplicationViewportSize,
): number {
  const shortestSide = Math.min(
    application.innerWidth,
    application.innerHeight,
  );
  return (
    (shortestSide * testCase.zoom.shortestSideNumerator) /
    testCase.zoom.shortestSideDenominator
  );
}

function pointInside(bounds: Rect, point: Point): boolean {
  return (
    point.x > bounds.x &&
    point.x < bounds.x + bounds.width &&
    point.y > bounds.y &&
    point.y < bounds.y + bounds.height
  );
}

function resolveClick(
  click: MatrixClick,
  application: ApplicationViewportSize,
): Point {
  if (click.kind === "absolute") return click.point;
  return {
    x: Math.round(application.innerWidth - click.inset.x),
    y: Math.round(application.innerHeight - click.inset.y),
  };
}

function accessibleNodeName(contract: ShapeOrContainerToolContract): string {
  if (contract.nodeType === "rect") return "Rectangle";
  return contract.nodeType[0]?.toUpperCase() + contract.nodeType.slice(1);
}

async function numericProperty(
  harness: ReturnType<typeof createHarness>,
  name: "W" | "H",
): Promise<number> {
  const value = Number(await (await harness.editor.property(name)).value());
  if (!Number.isFinite(value)) {
    throw new Error(`Visible property ${JSON.stringify(name)} must be finite`);
  }
  return value;
}

async function runShapeScenario(
  contract: ShapeOrContainerToolContract,
): Promise<void> {
  const harness = createHarness();
  const viewportAdapter = createViewportAdapter(harness.target);

  await runCaseMatrix(
    SHAPE_MATRIX_CASES,
    (testCase) => testCase.label,
    async (testCase) => {
      const runPreparedCase = async (
        application: ApplicationViewportSize,
      ): Promise<void> => {
        const zoom = zoomForCase(testCase, application);
        const viewport = {
          x: testCase.pan.kind === "panned" ? testCase.pan.x : 0,
          y: testCase.pan.kind === "panned" ? testCase.pan.y : 0,
          scale: zoom,
        };

        await harness.app.prepareScenario("empty", { viewport });
        await harness.editor.setPanels(
          testCase.panels.kind === "panels-open" ? "open" : "closed",
        );

        expect(await harness.editor.selectedNames()).toEqual([]);

        const canvasBounds = await harness.editor.canvas.bounds();
        const click = resolveClick(testCase.click, application);
        if (!pointInside(canvasBounds, click)) {
          throw new Error(
            `Resolved click ${JSON.stringify(click)} must be strictly inside canvas ${JSON.stringify(canvasBounds)}`,
          );
        }

        const expectedSize = expectedClickSquareSize(
          {
            width: application.innerWidth,
            height: application.innerHeight,
          },
          zoom,
        );

        await harness.editor.selectTool(contract.tool);
        await harness.editor.clickCanvas(click);

        const nodeName = accessibleNodeName(contract);
        await harness.editor.waitForSelectedNames([nodeName]);
        const nodeBounds = await (
          await harness.editor.node(nodeName)
        ).bounds();
        if (testCase.panels.kind === "panels-closed") {
          // Creation is complete; reopen the real inspector only for the
          // visible X/Y/W/H observations below.
          await harness.editor.setPanels("open");
        }
        // Tauri's embedded WebDriver transport handles one command at a time.
        // Keeping these observations sequential also prevents an early locator
        // failure from leaving unobserved commands running into the next case.
        const position = await harness.editor.position();
        const width = await numericProperty(harness, "W");
        const height = await numericProperty(harness, "H");
        expect(Number.isFinite(position.x)).toBe(true);
        expect(Number.isFinite(position.y)).toBe(true);
        expect(width).toBe(expectedSize);
        expect(height).toBe(expectedSize);
        expect(
          Math.abs(nodeBounds.width - expectedSize * viewport.scale),
        ).toBeLessThanOrEqual(2);
        expect(
          Math.abs(nodeBounds.height - expectedSize * viewport.scale),
        ).toBeLessThanOrEqual(2);

        const centerScreen = {
          x: nodeBounds.x + nodeBounds.width / 2,
          y: nodeBounds.y + nodeBounds.height / 2,
        };
        expect(Math.abs(centerScreen.x - click.x)).toBeLessThanOrEqual(
          testCase.centerTolerance.centerScreenCssPx,
        );
        expect(Math.abs(centerScreen.y - click.y)).toBeLessThanOrEqual(
          testCase.centerTolerance.centerScreenCssPx,
        );
      };

      if (testCase.window.kind === "resized-window") {
        await viewportAdapter.withSize(
          {
            width: testCase.window.width,
            height: testCase.window.height,
          },
          runPreparedCase,
        );
      } else {
        await runPreparedCase(await viewportAdapter.size());
      }
    },
  );
}

describe("editor shape and container click creation", () => {
  it("CMN-CREATE-001 — Rectangle", async () => {
    await runShapeScenario(SHAPE_AND_CONTAINER_TOOL_CONTRACTS[0]);
  });

  it("CMN-CREATE-002 — Ellipse", async () => {
    await runShapeScenario(SHAPE_AND_CONTAINER_TOOL_CONTRACTS[1]);
  });

  it("CMN-CREATE-003 — Polygon", async () => {
    await runShapeScenario(SHAPE_AND_CONTAINER_TOOL_CONTRACTS[2]);
  });

  it("CMN-CREATE-004 — Star", async () => {
    await runShapeScenario(SHAPE_AND_CONTAINER_TOOL_CONTRACTS[3]);
  });

  it("CMN-CREATE-005 — Frame", async () => {
    await runShapeScenario(SHAPE_AND_CONTAINER_TOOL_CONTRACTS[4]);
  });

  it("CMN-CREATE-006 — Section", async () => {
    await runShapeScenario(SHAPE_AND_CONTAINER_TOOL_CONTRACTS[5]);
  });

  it("CMN-CREATE-007 — Slice", async () => {
    await runShapeScenario(SHAPE_AND_CONTAINER_TOOL_CONTRACTS[6]);
  });
});
