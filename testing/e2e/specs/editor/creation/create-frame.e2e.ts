import { expect } from '@wdio/globals';

import type { Point, Rect } from '../../../harness/core/input/input.ts';
import { selectFramePreset } from '../../../harness/editor/creation.ts';
import { createHarness, type Harness } from '../../../harness/index.ts';

const DEFAULT_FRAME_SIZE = { width: 100, height: 100 } as const;
const IPHONE_16_PRESET = {
  name: 'iPhone 16',
  width: 393,
  height: 852,
} as const;

function canvasPoint(bounds: Rect, x: number, y: number): Point {
  return {
    x: Math.round(bounds.x + bounds.width * x),
    y: Math.round(bounds.y + bounds.height * y),
  };
}

async function numericProperty(
  harness: Harness,
  name: 'Width' | 'Height',
): Promise<number> {
  const value = Number(await (await harness.editor.property(name)).value());
  if (!Number.isFinite(value)) {
    throw new Error(`Visible property ${JSON.stringify(name)} must be finite`);
  }
  return value;
}

async function expectSelectedFrameSize(
  harness: Harness,
  expected: Readonly<{ width: number; height: number }>,
  selectedName = 'Frame 1',
): Promise<void> {
  await harness.editor.waitForSelectedNames([selectedName]);
  expect(await numericProperty(harness, 'Width')).toBe(expected.width);
  expect(await numericProperty(harness, 'Height')).toBe(expected.height);
}

async function prepareEmptyFrameCase(harness: Harness): Promise<void> {
  await harness.app.prepareScenario('empty', {
    viewport: { x: 0, y: 0, scale: 1 },
  });
  await harness.editor.setPanels('open');
  expect(await harness.editor.selectedNames()).toEqual([]);
}

describe('editor frame creation', () => {
  const harness = createHarness();

  it('CMN-CREATE-005 — a fresh click creates the baseline 100 × 100 frame', async () => {
    await prepareEmptyFrameCase(harness);

    const click = canvasPoint(await harness.editor.canvas.bounds(), 0.5, 0.5);
    await harness.editor.selectTool('frame');
    await harness.editor.clickCanvas(click);

    await expectSelectedFrameSize(harness, DEFAULT_FRAME_SIZE);
    const bounds = await (await harness.editor.node('Frame 1')).bounds();
    expect(Math.abs(bounds.x + bounds.width / 2 - click.x)).toBeLessThanOrEqual(
      2,
    );
    expect(
      Math.abs(bounds.y + bounds.height / 2 - click.y),
    ).toBeLessThanOrEqual(2);
  });

  it('FRAME-DEF-001 — a preset size survives deselection and becomes the next click-created size', async () => {
    await prepareEmptyFrameCase(harness);

    await harness.editor.selectTool('frame');
    await selectFramePreset(
      harness.target,
      harness.automationProfile,
      harness.input,
      IPHONE_16_PRESET,
    );
    await expectSelectedFrameSize(harness, IPHONE_16_PRESET, 'iPhone 16 1');

    await harness.input.keyboard.press('Escape');
    expect(await harness.editor.selectedNames()).toEqual([]);

    const click = canvasPoint(await harness.editor.canvas.bounds(), 0.6, 0.35);
    await harness.editor.selectTool('frame');
    await harness.editor.clickCanvas(click);

    await expectSelectedFrameSize(harness, IPHONE_16_PRESET);
  });
});
