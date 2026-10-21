import { expect } from '@wdio/globals';

import {
  createViewportAdapter,
  type ApplicationViewportSize,
} from '../../../harness/core/viewport.ts';
import type { Point, Rect } from '../../../harness/core/input/input.ts';
import { createHarness } from '../../../harness/index.ts';
import {
  expectedClickBoxSize,
  resolveShapeMatrixZoom,
  runCaseMatrix,
  type MatrixClick,
  type ShapeMatrixCase,
  type ShapeOrContainerToolContract,
} from './creation.contracts.ts';

function zoomForCase(
  testCase: ShapeMatrixCase,
  application: ApplicationViewportSize,
  contract: ShapeOrContainerToolContract,
): number {
  return resolveShapeMatrixZoom(
    testCase.zoom,
    {
      width: application.innerWidth,
      height: application.innerHeight,
    },
    contract.maxClickSize,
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

export function resolveShapeCreationClick(
  click: MatrixClick,
  application: ApplicationViewportSize,
  canvasBounds: Rect,
): Point {
  // Window chrome can occupy the requested edge pixel. For this edge case
  // only, use the nearest whole CSS pixel inside the observed canvas opening.
  // Absolute cases retain their exact requested point and strict validation.
  const point =
    click.kind === 'absolute'
      ? click.point
      : {
          x: Math.min(
            Math.round(application.innerWidth - click.inset.x),
            Math.ceil(canvasBounds.x + canvasBounds.width) - 1,
          ),
          y: Math.min(
            Math.round(application.innerHeight - click.inset.y),
            Math.ceil(canvasBounds.y + canvasBounds.height) - 1,
          ),
        };
  if (!pointInside(canvasBounds, point)) {
    throw new Error(
      `Resolved click ${JSON.stringify(point)} must be strictly inside canvas ${JSON.stringify(canvasBounds)}`,
    );
  }
  return point;
}

function accessibleNodeName(contract: ShapeOrContainerToolContract): string {
  if (contract.nodeType === 'rect') return 'Rectangle 1';
  return (
    contract.nodeType[0]?.toUpperCase() + contract.nodeType.slice(1) + ' 1'
  );
}

async function numericProperty(
  harness: ReturnType<typeof createHarness>,
  name: 'Width' | 'Height',
): Promise<number> {
  const value = Number(await (await harness.editor.property(name)).value());
  if (!Number.isFinite(value)) {
    throw new Error(`Visible property ${JSON.stringify(name)} must be finite`);
  }
  return value;
}

export async function runShapeCreationScenario(
  contract: ShapeOrContainerToolContract,
  cases: readonly ShapeMatrixCase[],
): Promise<void> {
  const harness = createHarness();
  const viewportAdapter = createViewportAdapter(harness.target);

  await runCaseMatrix(
    cases,
    (testCase) => testCase.label,
    async (testCase) => {
      const runPreparedCase = async (
        application: ApplicationViewportSize,
      ): Promise<void> => {
        const zoom = zoomForCase(testCase, application, contract);
        const viewport = {
          x: testCase.pan.kind === 'panned' ? testCase.pan.x : 0,
          y: testCase.pan.kind === 'panned' ? testCase.pan.y : 0,
          scale: zoom,
        };

        await harness.app.prepareScenario('empty', { viewport });
        await harness.editor.setPanels(
          testCase.panels.kind === 'panels-open' ? 'open' : 'closed',
        );
        if (testCase.panels.kind === 'panels-closed') {
          // Reapply the canvas-local viewport through the in-app reset after
          // closing the panels changes the visible canvas origin.
          await harness.app.prepareScenario('empty', { viewport });
        }

        expect(await harness.editor.selectedNames()).toEqual([]);

        const canvasBounds = await harness.editor.canvas.bounds();
        const click = resolveShapeCreationClick(
          testCase.click,
          application,
          canvasBounds,
        );

        const expectedSize = expectedClickBoxSize(
          {
            width: application.innerWidth,
            height: application.innerHeight,
          },
          zoom,
          contract.maxClickSize,
        );

        await harness.editor.selectTool(contract.tool);
        await harness.editor.clickCanvas(click);

        const nodeName = accessibleNodeName(contract);
        await harness.editor.waitForSelectedNames([nodeName]);
        const nodeBounds = await (await harness.editor.node(nodeName)).bounds();
        if (testCase.panels.kind === 'panels-closed') {
          // Creation is complete; reopen the real inspector only for the
          // visible X/Y/W/H observations below.
          await harness.editor.setPanels('open');
        }
        // Tauri's embedded WebDriver transport handles one command at a time.
        // Keeping these observations sequential also prevents an early locator
        // failure from leaving unobserved commands running into the next case.
        const position = await harness.editor.position();
        const width = await numericProperty(harness, 'Width');
        const height = await numericProperty(harness, 'Height');
        expect(Number.isFinite(position.x)).toBe(true);
        expect(Number.isFinite(position.y)).toBe(true);
        expect(width).toBe(expectedSize.width);
        expect(height).toBe(expectedSize.height);
        expect(
          Math.abs(nodeBounds.width - expectedSize.width * viewport.scale),
        ).toBeLessThanOrEqual(2);
        expect(
          Math.abs(nodeBounds.height - expectedSize.height * viewport.scale),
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

      if (testCase.window.kind === 'resized-window') {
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
