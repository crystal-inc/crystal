import { expect } from '@wdio/globals';

import type { Point, Rect } from '../../../harness/core/input/input.ts';
import { createHarness } from '../../../harness/index.ts';
import type {
  LinearClickCase,
  LinearToolContract,
} from './creation.contracts.ts';

const SCREEN_GEOMETRY_TOLERANCE_PX = 2;

function canvasPointInside(bounds: Rect, point: Point): boolean {
  return (
    point.x > 0 &&
    point.x < bounds.width &&
    point.y > 0 &&
    point.y < bounds.height
  );
}

function worldPointFor(
  testCase: LinearClickCase,
): Readonly<{ x: number; y: number }> {
  return {
    x: (testCase.canvasPoint.x - testCase.viewport.x) / testCase.viewport.scale,
    y: (testCase.canvasPoint.y - testCase.viewport.y) / testCase.viewport.scale,
  };
}

async function numericProperty(
  harness: ReturnType<typeof createHarness>,
  name: 'Width' | 'Height' | 'Rotation',
): Promise<number> {
  const value = Number(await (await harness.editor.property(name)).value());
  if (!Number.isFinite(value)) {
    throw new Error(`Visible property ${JSON.stringify(name)} must be finite`);
  }
  return value;
}

export async function runLinearCreationScenario(
  contract: LinearToolContract,
  testCase: LinearClickCase,
): Promise<void> {
  const harness = createHarness();

  expect(worldPointFor(testCase)).toEqual(testCase.expectedWorldClick);
  expect(testCase.expectedPosition).toEqual({
    x: testCase.expectedWorldClick.x - contract.click.size.width / 2,
    y: testCase.expectedWorldClick.y,
  });

  await harness.app.prepareScenario('empty', {
    viewport: testCase.viewport,
  });
  await harness.editor.setPanels(testCase.panels);
  if (testCase.panels === 'closed') {
    // The viewport precondition is canvas-local. Reapply it through the cheap
    // in-app reset after the visible canvas origin changes with the panels.
    await harness.app.prepareScenario('empty', {
      viewport: testCase.viewport,
    });
  }
  expect(await harness.editor.selectedNames()).toEqual([]);

  const canvasBounds = await harness.editor.canvas.bounds();
  if (!canvasPointInside(canvasBounds, testCase.canvasPoint)) {
    throw new Error(
      `Canvas-relative click ${JSON.stringify(testCase.canvasPoint)} must be strictly inside canvas ${JSON.stringify(canvasBounds)}`,
    );
  }
  const click: Point = {
    x: canvasBounds.x + testCase.canvasPoint.x,
    y: canvasBounds.y + testCase.canvasPoint.y,
  };

  await harness.editor.selectTool(contract.tool);
  await harness.editor.clickCanvas(click);
  const nodeName = `${contract.accessibleName} 1`;
  await harness.editor.waitForSelectedNames([nodeName]);

  // Measure against the same canvas layout in which creation happened. Opening
  // the inspector can move the canvas without changing the created geometry.
  const nodeBounds = await (await harness.editor.node(nodeName)).bounds();
  const center = {
    x: nodeBounds.x + nodeBounds.width / 2,
    y: nodeBounds.y + nodeBounds.height / 2,
  };
  expect(Math.abs(center.x - click.x)).toBeLessThanOrEqual(
    SCREEN_GEOMETRY_TOLERANCE_PX,
  );
  expect(Math.abs(center.y - click.y)).toBeLessThanOrEqual(
    SCREEN_GEOMETRY_TOLERANCE_PX,
  );
  expect(
    Math.abs(nodeBounds.width - testCase.expectedScreenLength),
  ).toBeLessThanOrEqual(SCREEN_GEOMETRY_TOLERANCE_PX);

  if (testCase.panels === 'closed') {
    await harness.editor.setPanels('open');
  }

  await harness.editor.waitForPosition(testCase.expectedPosition);
  expect(await harness.editor.position()).toEqual(testCase.expectedPosition);
  expect(await numericProperty(harness, 'Width')).toBe(
    contract.click.size.width,
  );
  expect(await numericProperty(harness, 'Height')).toBe(
    contract.click.size.height,
  );
  expect(await numericProperty(harness, 'Rotation')).toBe(
    contract.click.rotation,
  );
}
