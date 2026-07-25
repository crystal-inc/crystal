import { expect } from "@wdio/globals";

import { createWindowAdapter } from "../../../harness/core/window.ts";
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
  application: { innerWidth: number; innerHeight: number },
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
  application: { innerWidth: number; innerHeight: number },
): Point {
  if (click.kind === "absolute") return click.point;
  return {
    x: Math.round(application.innerWidth - click.inset.x),
    y: Math.round(application.innerHeight - click.inset.y),
  };
}

function expectViewportUnchanged(
  actual: { x: number; y: number; scale: number },
  expected: { x: number; y: number; scale: number },
): void {
  expect(actual.x).toBe(expected.x);
  expect(actual.y).toBe(expected.y);
  expect(actual.scale).toBe(expected.scale);
}

async function runShapeScenario(
  contract: ShapeOrContainerToolContract,
): Promise<void> {
  const harness = createHarness();
  const windowAdapter = createWindowAdapter(
    harness.target,
    harness.editor.probe,
  );

  await runCaseMatrix(
    SHAPE_MATRIX_CASES,
    (testCase) => testCase.label,
    async (testCase) => {
      await harness.app.openFixture("empty-canvas");

      const runPreparedCase = async (): Promise<void> => {
        const initial = await harness.editor.probe.refresh();
        const zoom = zoomForCase(testCase, initial.application);
        const viewport = {
          x: testCase.pan.kind === "panned" ? testCase.pan.x : 0,
          y: testCase.pan.kind === "panned" ? testCase.pan.y : 0,
          scale: zoom,
        };

        await harness.editor.creationSetup.setViewport(viewport);
        await harness.editor.setPanels(
          testCase.panels.kind === "panels-open" ? "open" : "closed",
        );

        const before = await harness.editor.probe.refresh();
        expect(before.nodeCount).toBe(0);
        expect(before.nodes).toHaveLength(0);
        expect(before.selectedIds).toHaveLength(0);
        expectViewportUnchanged(before.viewport, viewport);

        const canvasBounds = await harness.editor.canvas.bounds();
        const click = resolveClick(testCase.click, before.application);
        if (!pointInside(canvasBounds, click)) {
          throw new Error(
            `Resolved click ${JSON.stringify(click)} must be strictly inside canvas ${JSON.stringify(canvasBounds)}`,
          );
        }

        const expectedSize = expectedClickSquareSize(
          {
            width: before.application.innerWidth,
            height: before.application.innerHeight,
          },
          zoom,
        );

        await harness.editor.selectTool(contract.tool);
        await harness.editor.clickCanvas(click);

        const after = await harness.editor.probe.refresh();
        expect(after.nodeCount).toBe(1);
        expect(after.nodes).toHaveLength(1);
        const node = after.nodes[0]!;
        expect(node.type).toBe(contract.nodeType);
        expect(after.selectedIds).toEqual([node.id]);
        expectViewportUnchanged(after.viewport, before.viewport);
        expect(node.transform.width).toBe(expectedSize);
        expect(node.transform.height).toBe(expectedSize);

        const centerScreen = {
          x:
            canvasBounds.x +
            (node.transform.x + node.transform.width / 2) *
              after.viewport.scale +
            after.viewport.x,
          y:
            canvasBounds.y +
            (node.transform.y + node.transform.height / 2) *
              after.viewport.scale +
            after.viewport.y,
        };
        expect(Math.abs(centerScreen.x - click.x)).toBeLessThanOrEqual(
          testCase.centerTolerance.centerScreenCssPx,
        );
        expect(Math.abs(centerScreen.y - click.y)).toBeLessThanOrEqual(
          testCase.centerTolerance.centerScreenCssPx,
        );
      };

      if (testCase.window.kind === "resized-window") {
        await windowAdapter.withSize(
          {
            width: testCase.window.width,
            height: testCase.window.height,
          },
          runPreparedCase,
        );
      } else {
        await runPreparedCase();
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
