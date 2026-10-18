import { expect } from '@wdio/globals';

import type {
  Point,
  RelativePoint,
} from '../../../../harness/core/input/input.ts';
import {
  observedValue,
  waitUntilValue,
} from '../../../../harness/core/wait.ts';
import { createHarness, type Harness } from '../../../../harness/index.ts';
import {
  createViewportAdapter,
  type ViewportSize,
} from '../../../../harness/core/viewport.ts';
import { TEXT_PROPERTIES_PROBE_SLOTS } from './_textPropertiesProbeSlots.ts';

type LineHeight =
  | Readonly<{ unit: 'auto' }>
  | Readonly<{ unit: 'px' | 'percent'; value: number }>;

type LetterSpacing = Readonly<{
  unit: 'px' | 'percent';
  value: number;
}>;

export interface TextPropertiesExpectation {
  readonly fontFamily: string;
  readonly fontWeight: number;
  readonly fontSize: number;
  readonly lineHeight: LineHeight;
  readonly letterSpacing: LetterSpacing;
  readonly horizontalAlignment: 'left' | 'center' | 'right';
  readonly verticalAlignment: 'top' | 'middle' | 'bottom';
}

export const BASELINE_TEXT_PROPERTIES = {
  fontFamily: 'Inter',
  fontWeight: 400,
  fontSize: 16,
  lineHeight: { unit: 'auto' },
  letterSpacing: { unit: 'percent', value: 0 },
  horizontalAlignment: 'left',
  verticalAlignment: 'top',
} as const satisfies TextPropertiesExpectation;

export const BOLD_30_TEXT_PROPERTIES = {
  fontFamily: 'Inter',
  fontWeight: 700,
  fontSize: 30,
  lineHeight: { unit: 'px', value: 24 },
  letterSpacing: { unit: 'percent', value: 5 },
  horizontalAlignment: 'right',
  verticalAlignment: 'bottom',
} as const satisfies TextPropertiesExpectation;

export const TEXT_FIXTURE = {
  baseline: 'T-BASE16',
  bold30: 'T-BOLD30',
  regular12: 'T-REG12',
  mixedInline: 'T-MIX-INLINE',
  mixedLines: 'T-MIX-LINES',
  mixedLineHeight: 'T-MIX-LINE-HEIGHT',
  same44A: 'T-SAME44-A',
  same44B: 'T-SAME44-B',
  hidden: 'T-HIDDEN',
  locked: 'T-LOCKED',
  inInstance: 'T-IN-INSTANCE',
  token: 'T-TOKEN',
  differentTokensSame50: 'T-DIFFERENT-TOKENS-SAME50',
  tokenAndLiteral50: 'T-TOKEN-AND-LITERAL50',
  unresolvableToken: 'T-UNRESOLVABLE-TOKEN',
  typography: 'T-TYPOGRAPHY',
  excludedProperties: 'T-EXCLUDED-PROPERTIES',
  nonTextRectangle: 'NON-TEXT-RECT',
} as const;

const DEFAULT_TEXT_FIXTURE_ENTRY_POINT = {
  x: 0.12,
  y: 0.15,
} as const satisfies RelativePoint;

const TEXT_FIXTURE_ENTRY_POINTS = new Map<string, RelativePoint>([
  [TEXT_FIXTURE.bold30, { x: 0.88, y: 0.82 }],
  [TEXT_FIXTURE.typography, { x: 0.5, y: 0.5 }],
]);

function textFixtureEntryPoint(name: string): RelativePoint {
  return (
    TEXT_FIXTURE_ENTRY_POINTS.get(name) ?? DEFAULT_TEXT_FIXTURE_ENTRY_POINT
  );
}

export function withFontSize(fontSize: number): TextPropertiesExpectation {
  return { ...BASELINE_TEXT_PROPERTIES, fontSize };
}

export const REGULAR_12_TEXT_PROPERTIES = withFontSize(12);
export const SIZE_18_TEXT_PROPERTIES = withFontSize(18);
export const SIZE_30_TEXT_PROPERTIES = withFontSize(30);
export const SIZE_40_TEXT_PROPERTIES = withFontSize(40);
export const SIZE_44_TEXT_PROPERTIES = withFontSize(44);

export const TEXT_PROBE = {
  click: { x: 220, y: 180 },
  stickyClick: { x: 180, y: 180 },
  stickyDragFrom: { x: 500, y: 300 },
  stickyDragTo: { x: 680, y: 380 },
  capture: { x: 260, y: 220 },
  emptyExit: { x: 20, y: 600 },
} as const;

export { TEXT_PROPERTIES_PROBE_SLOTS };

export type TextProbeSlot = 'primary' | 'secondary' | 'tertiary';

export type TextProbeIsolation = 'in-place' | 'preserve-reset';

export interface TextProbeOptions {
  readonly slot: TextProbeSlot;
  readonly isolation: TextProbeIsolation;
}

function formattedUnit(value: LineHeight | LetterSpacing): string {
  if (value.unit === 'auto') return 'Auto';
  return value.unit === 'percent' ? `${value.value}%` : String(value.value);
}

async function numericProperty(
  harness: Harness,
  name: 'X' | 'Y' | 'Width' | 'Height',
): Promise<number> {
  const value =
    name === 'X' || name === 'Y'
      ? (await harness.editor.position())[name.toLowerCase() as 'x' | 'y']
      : await (async () => {
          const names = await harness.editor.selectedNames();
          if (names.length !== 1 || names[0] === undefined)
            throw new Error(
              'Text geometry requires exactly one selected Canvas scene node',
            );
          const size = await (await harness.editor.node(names[0])).localSize();
          return name === 'Width' ? size.width : size.height;
        })();
  if (!Number.isFinite(value)) {
    throw new Error(`Observed ${JSON.stringify(name)} must be finite`);
  }
  return value;
}

export async function waitForNumericProperty(
  harness: Harness,
  name: 'X' | 'Y' | 'Width' | 'Height',
  matches: (value: number) => boolean,
  description: string,
): Promise<number> {
  return waitUntilValue(
    async () => observedValue(await numericProperty(harness, name)),
    matches,
    { description },
  );
}

export async function canvasScreenPoint(
  harness: Harness,
  canvasPoint: Point,
): Promise<Point> {
  const bounds = await harness.editor.canvas.bounds();
  if (
    canvasPoint.x <= 0 ||
    canvasPoint.y <= 0 ||
    canvasPoint.x >= bounds.width ||
    canvasPoint.y >= bounds.height
  ) {
    throw new Error(
      `Canvas-relative point ${JSON.stringify(canvasPoint)} must be strictly inside ${JSON.stringify(bounds)}`,
    );
  }
  return {
    x: bounds.x + canvasPoint.x,
    y: bounds.y + canvasPoint.y,
  };
}

export async function expectTextProperties(
  harness: Harness,
  expected: TextPropertiesExpectation,
): Promise<void> {
  const fontFamily = await harness.editor.property('Font family');
  const fontWeight = await harness.editor.property('Font weight');
  const fontSize = await harness.editor.property('Size');
  const lineHeight = await harness.editor.property('Line height');
  const letterSpacing = await harness.editor.property('Letter spacing');
  const horizontalAlignment = await harness.editor.property(
    `Horizontal alignment: ${expected.horizontalAlignment}`,
  );
  const verticalAlignment = await harness.editor.property(
    `Vertical alignment: ${expected.verticalAlignment}`,
  );

  expect(await fontFamily.value()).toBe(expected.fontFamily);
  expect(Number(await fontWeight.value())).toBe(expected.fontWeight);
  expect(Number(await fontSize.value())).toBe(expected.fontSize);
  expect(await lineHeight.value()).toBe(formattedUnit(expected.lineHeight));
  expect(await letterSpacing.value()).toBe(
    formattedUnit(expected.letterSpacing),
  );
  expect(await horizontalAlignment.value()).toBe('selected');
  expect(await verticalAlignment.value()).toBe('selected');
}

export async function prepareBaselineTextSession(
  harness: Harness,
): Promise<void> {
  await harness.app.prepareScenario('empty');
  await harness.editor.setPanels('open');
}

export async function prepareIndependentTextCase(
  harness: Harness,
): Promise<void> {
  await harness.app.prepareScenario('text-properties');
  await harness.editor.setPanels('open');
}

export async function prepareTextPropertiesProbeSurface(
  harness: Harness,
  options: Readonly<{ sessionStorage: 'preserve' }>,
): Promise<void> {
  await harness.app.prepareScenario('text-properties', options);
  await harness.editor.setPanels('open');
}

export async function enterTextFixture(
  harness: Harness,
  name: string,
): Promise<void> {
  const source = await harness.editor.node(name);
  // Fixture frames are intentionally fixed-size. Aim at the rendered text,
  // not the frame center, which can be empty for bottom/right-aligned text.
  await source.doubleClick({ at: textFixtureEntryPoint(name) });
  await harness.editor.text.waitForActive();
  await harness.editor.waitForSelectedNames([name]);
}

export async function createTextAndExpectProperties(
  harness: Harness,
  expected: TextPropertiesExpectation,
  options: TextProbeOptions,
): Promise<void> {
  if (options.isolation === 'preserve-reset') {
    await prepareTextPropertiesProbeSurface(harness, {
      sessionStorage: 'preserve',
    });
  }
  const click = await canvasScreenPoint(
    harness,
    TEXT_PROPERTIES_PROBE_SLOTS[options.slot],
  );
  await harness.editor.selectTool('text');
  await harness.editor.clickCanvas(click);
  await harness.editor.text.waitForActive();
  await expectTextProperties(harness, expected);
}

export async function runTextCreationCase(
  action: (harness: Harness) => Promise<void>,
  options: Readonly<{ webViewport?: ViewportSize }> = {},
): Promise<void> {
  const harness = createHarness();
  try {
    if (options.webViewport && harness.target.os === 'web') {
      await createViewportAdapter(harness.target).withSize(
        options.webViewport,
        () => action(harness),
      );
    } else await action(harness);
  } finally {
    try {
      await harness.input.releaseAll();
    } catch {
      // Preserve the primary test failure if the driver is already unavailable.
    }
  }
}

// TODO(E2E): add resolver-performance coverage for extremely large text
// documents after the ordinary text-properties behavior is fully green.
