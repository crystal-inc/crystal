interface ShapeOrContainerNodeTypeByTool {
  readonly rectangle: 'rect';
  readonly ellipse: 'ellipse';
  readonly polygon: 'polygon';
  readonly star: 'star';
  readonly frame: 'frame';
  readonly section: 'section';
  readonly slice: 'slice';
}

export type ShapeOrContainerTool = keyof ShapeOrContainerNodeTypeByTool;
export type ShapeOrContainerNodeType =
  ShapeOrContainerNodeTypeByTool[ShapeOrContainerTool];

export interface ClickBoxSize {
  readonly width: number;
  readonly height: number;
}

export type ShapeOrContainerToolContract = {
  readonly [Tool in ShapeOrContainerTool]: Readonly<{
    tool: Tool;
    nodeType: ShapeOrContainerNodeTypeByTool[Tool];
    maxClickSize: ClickBoxSize;
  }>;
}[ShapeOrContainerTool];

type ShapeOrContainerToolContracts = {
  readonly [Tool in ShapeOrContainerTool]: Extract<
    ShapeOrContainerToolContract,
    { readonly tool: Tool }
  >;
};

export const SHAPE_AND_CONTAINER_TOOL_CONTRACTS = {
  rectangle: {
    tool: 'rectangle',
    nodeType: 'rect',
    maxClickSize: { width: 100, height: 100 },
  },
  ellipse: {
    tool: 'ellipse',
    nodeType: 'ellipse',
    maxClickSize: { width: 100, height: 100 },
  },
  polygon: {
    tool: 'polygon',
    nodeType: 'polygon',
    maxClickSize: { width: 100, height: 100 },
  },
  star: {
    tool: 'star',
    nodeType: 'star',
    maxClickSize: { width: 100, height: 100 },
  },
  frame: {
    tool: 'frame',
    nodeType: 'frame',
    maxClickSize: { width: 100, height: 100 },
  },
  section: {
    tool: 'section',
    nodeType: 'section',
    maxClickSize: { width: 500, height: 500 },
  },
  slice: {
    tool: 'slice',
    nodeType: 'slice',
    maxClickSize: { width: 100, height: 100 },
  },
} as const satisfies ShapeOrContainerToolContracts;

interface LinearNodeTypeByTool {
  readonly line: 'line';
  readonly arrow: 'arrow';
}

export type LinearTool = keyof LinearNodeTypeByTool;
export type LinearNodeType = LinearNodeTypeByTool[LinearTool];

export interface LinearClickContract {
  readonly size: ClickBoxSize;
  readonly direction: 'horizontal';
  readonly rotation: 0;
}

export type LinearToolContract = {
  readonly [Tool in LinearTool]: Readonly<{
    tool: Tool;
    nodeType: LinearNodeTypeByTool[Tool];
    accessibleName: Tool extends 'line' ? 'Line' : 'Arrow';
    click: LinearClickContract;
  }>;
}[LinearTool];

type LinearToolContracts = {
  readonly [Tool in LinearTool]: Extract<
    LinearToolContract,
    { readonly tool: Tool }
  >;
};

export const CANONICAL_LINEAR_CLICK = {
  size: { width: 100, height: 1 },
  direction: 'horizontal',
  rotation: 0,
} as const satisfies LinearClickContract;

export const LINEAR_TOOL_CONTRACTS = {
  line: {
    tool: 'line',
    nodeType: 'line',
    accessibleName: 'Line',
    click: CANONICAL_LINEAR_CLICK,
  },
  arrow: {
    tool: 'arrow',
    nodeType: 'arrow',
    accessibleName: 'Arrow',
    click: CANONICAL_LINEAR_CLICK,
  },
} as const satisfies LinearToolContracts;

export interface LinearClickCase {
  readonly label: string;
  readonly viewport: Readonly<{
    x: number;
    y: number;
    scale: number;
  }>;
  readonly panels: 'open' | 'closed';
  /** Click point relative to the current canvas bounds, in CSS pixels. */
  readonly canvasPoint: Readonly<{ x: number; y: number }>;
  /** Expected clicked point in editor world coordinates. */
  readonly expectedWorldClick: Readonly<{ x: number; y: number }>;
  /** Expected whole-number values displayed by the X/Y inspector inputs. */
  readonly expectedPosition: Readonly<{ x: number; y: number }>;
  /** Expected rendered segment length in CSS pixels. */
  readonly expectedScreenLength: number;
}

export const LINEAR_CLICK_CASES = [
  {
    label: 'zoom 1 at origin with panels open',
    viewport: { x: 0, y: 0, scale: 1 },
    panels: 'open',
    canvasPoint: { x: 240, y: 180 },
    expectedWorldClick: { x: 240, y: 180 },
    expectedPosition: { x: 190, y: 180 },
    expectedScreenLength: 100,
  },
  {
    label: 'zoom 0.5 with a panned viewport and panels open',
    viewport: { x: 40, y: 20, scale: 0.5 },
    panels: 'open',
    canvasPoint: { x: 200, y: 160 },
    expectedWorldClick: { x: 320, y: 280 },
    expectedPosition: { x: 270, y: 280 },
    expectedScreenLength: 50,
  },
  {
    label: 'zoom 2 at origin with panels closed during creation',
    viewport: { x: 0, y: 0, scale: 2 },
    panels: 'closed',
    canvasPoint: { x: 300, y: 200 },
    expectedWorldClick: { x: 150, y: 100 },
    expectedPosition: { x: 100, y: 100 },
    expectedScreenLength: 200,
  },
] as const satisfies readonly LinearClickCase[];

export type ImageFixturePath =
  | 'testing/e2e/fixtures/images/native-32x24.png'
  | 'testing/e2e/fixtures/images/native-19x37.png';

export interface NativeImageSize {
  readonly width: number;
  readonly height: number;
  readonly unit: 'native-image-pixels';
}

export type ImageFixtureContract =
  | Readonly<{
      path: 'testing/e2e/fixtures/images/native-32x24.png';
      nativeSize: Readonly<{
        width: 32;
        height: 24;
        unit: 'native-image-pixels';
      }>;
    }>
  | Readonly<{
      path: 'testing/e2e/fixtures/images/native-19x37.png';
      nativeSize: Readonly<{
        width: 19;
        height: 37;
        unit: 'native-image-pixels';
      }>;
    }>;

export const IMAGE_FIXTURE_CONTRACTS = [
  {
    path: 'testing/e2e/fixtures/images/native-32x24.png',
    nativeSize: { width: 32, height: 24, unit: 'native-image-pixels' },
  },
  {
    path: 'testing/e2e/fixtures/images/native-19x37.png',
    nativeSize: { width: 19, height: 37, unit: 'native-image-pixels' },
  },
] as const satisfies readonly ImageFixtureContract[];

export interface ScreenCssPoint {
  readonly x: number;
  readonly y: number;
  readonly unit: 'screen-css-pixels';
}

export type MatrixClick =
  | Readonly<{
      kind: 'absolute';
      point: ScreenCssPoint;
    }>
  | Readonly<{
      kind: 'application-edge-inset';
      edge: 'bottom-right';
      inset: ScreenCssPoint;
    }>;

export interface CenterScreenCssTolerance {
  readonly centerScreenCssPx: number;
}

export type MatrixPanelState =
  | Readonly<{ kind: 'panels-open' }>
  | Readonly<{ kind: 'panels-closed' }>;

export type MatrixWindowState =
  | Readonly<{ kind: 'current-window' }>
  | Readonly<{
      kind: 'resized-window';
      width: number;
      height: number;
      unit: 'screen-css-pixels';
    }>;

export type MatrixPanState =
  | Readonly<{ kind: 'origin' }>
  | Readonly<{
      kind: 'panned';
      x: number;
      y: number;
      unit: 'screen-css-pixels';
    }>;

/**
 * Upper-boundary cases derive their zoom from the node contract. Remaining
 * cases keep a fraction of the observed application inner size so a requested
 * outer window size is never mistaken for the application inner size.
 */
export type ShapeMatrixZoom =
  | Readonly<{
      kind: 'upper-clamp';
    }>
  | Readonly<{
      kind: 'upper-threshold';
    }>
  | Readonly<{
      kind: 'immediately-above-upper-threshold';
    }>
  | Readonly<{
      kind: 'middle-range';
      shortestSideNumerator: 1;
      shortestSideDenominator: 80 | 32 | 16;
    }>
  | Readonly<{
      kind: 'lower-threshold';
      shortestSideNumerator: 1;
      shortestSideDenominator: 8;
    }>
  | Readonly<{
      kind: 'lower-clamp';
      shortestSideNumerator: 1;
      shortestSideDenominator: 4;
    }>;

export interface ShapeMatrixCase {
  readonly label: string;
  readonly zoom: ShapeMatrixZoom;
  readonly panels: MatrixPanelState;
  readonly window: MatrixWindowState;
  readonly pan: MatrixPanState;
  readonly click: MatrixClick;
  readonly centerTolerance: CenterScreenCssTolerance;
}

export const SHAPE_MATRIX_CASE = {
  upperClamp: {
    label: 'low zoom uses the per-node upper clamp',
    zoom: { kind: 'upper-clamp' },
    panels: { kind: 'panels-open' },
    window: { kind: 'current-window' },
    pan: { kind: 'origin' },
    click: {
      kind: 'absolute',
      point: { x: 640, y: 360, unit: 'screen-css-pixels' },
    },
    centerTolerance: { centerScreenCssPx: 2 },
  },
  upperThreshold: {
    label: 'zoom exactly at the per-node upper-clamp threshold',
    zoom: { kind: 'upper-threshold' },
    panels: { kind: 'panels-open' },
    window: { kind: 'current-window' },
    pan: { kind: 'origin' },
    click: {
      kind: 'absolute',
      point: { x: 640, y: 360, unit: 'screen-css-pixels' },
    },
    centerTolerance: { centerScreenCssPx: 2 },
  },
  immediatelyAboveUpperThreshold: {
    label:
      'zoom immediately above the per-node upper-clamp threshold leaves the clamp',
    zoom: { kind: 'immediately-above-upper-threshold' },
    panels: { kind: 'panels-open' },
    window: { kind: 'current-window' },
    pan: { kind: 'origin' },
    click: {
      kind: 'absolute',
      point: { x: 640, y: 360, unit: 'screen-css-pixels' },
    },
    centerTolerance: { centerScreenCssPx: 2 },
  },
  middleRangeS80: {
    label: 'middle-range zoom S/80 scales without clamping',
    zoom: {
      kind: 'middle-range',
      shortestSideNumerator: 1,
      shortestSideDenominator: 80,
    },
    panels: { kind: 'panels-open' },
    window: { kind: 'current-window' },
    pan: { kind: 'origin' },
    click: {
      kind: 'absolute',
      point: { x: 640, y: 360, unit: 'screen-css-pixels' },
    },
    centerTolerance: { centerScreenCssPx: 2 },
  },
  middleRangeS16: {
    label: 'middle-range zoom S/16 scales without clamping',
    zoom: {
      kind: 'middle-range',
      shortestSideNumerator: 1,
      shortestSideDenominator: 16,
    },
    panels: { kind: 'panels-open' },
    window: { kind: 'current-window' },
    pan: { kind: 'origin' },
    click: {
      kind: 'absolute',
      point: { x: 640, y: 360, unit: 'screen-css-pixels' },
    },
    centerTolerance: { centerScreenCssPx: 2 },
  },
  lowerThreshold: {
    label: 'zoom exactly S/8 is the lower-clamp threshold',
    zoom: {
      kind: 'lower-threshold',
      shortestSideNumerator: 1,
      shortestSideDenominator: 8,
    },
    panels: { kind: 'panels-open' },
    window: { kind: 'current-window' },
    pan: { kind: 'origin' },
    click: {
      kind: 'absolute',
      point: { x: 640, y: 360, unit: 'screen-css-pixels' },
    },
    centerTolerance: { centerScreenCssPx: 2 },
  },
  lowerClamp: {
    label: 'zoom above S/8 uses the 4 world-unit lower clamp',
    zoom: {
      kind: 'lower-clamp',
      shortestSideNumerator: 1,
      shortestSideDenominator: 4,
    },
    panels: { kind: 'panels-open' },
    window: { kind: 'current-window' },
    pan: { kind: 'origin' },
    click: {
      kind: 'absolute',
      point: { x: 640, y: 360, unit: 'screen-css-pixels' },
    },
    centerTolerance: { centerScreenCssPx: 2 },
  },
  pannedViewport: {
    label: 'panned viewport preserves click-created screen size',
    zoom: {
      kind: 'middle-range',
      shortestSideNumerator: 1,
      shortestSideDenominator: 32,
    },
    panels: { kind: 'panels-open' },
    window: { kind: 'current-window' },
    pan: { kind: 'panned', x: 275, y: -140, unit: 'screen-css-pixels' },
    click: {
      kind: 'absolute',
      point: { x: 640, y: 360, unit: 'screen-css-pixels' },
    },
    centerTolerance: { centerScreenCssPx: 2 },
  },
  applicationEdge: {
    label: 'click near the application-window edge preserves created size',
    zoom: {
      kind: 'middle-range',
      shortestSideNumerator: 1,
      shortestSideDenominator: 32,
    },
    panels: { kind: 'panels-closed' },
    window: { kind: 'current-window' },
    pan: { kind: 'origin' },
    click: {
      kind: 'application-edge-inset',
      edge: 'bottom-right',
      inset: { x: 12, y: 12, unit: 'screen-css-pixels' },
    },
    centerTolerance: { centerScreenCssPx: 2 },
  },
  wideShortWindow: {
    label:
      'requested 1600×400 wide-short window uses the observed application short side',
    zoom: {
      kind: 'middle-range',
      shortestSideNumerator: 1,
      shortestSideDenominator: 32,
    },
    panels: { kind: 'panels-closed' },
    window: {
      kind: 'resized-window',
      width: 1600,
      height: 400,
      unit: 'screen-css-pixels',
    },
    pan: { kind: 'origin' },
    click: {
      kind: 'absolute',
      point: { x: 800, y: 120, unit: 'screen-css-pixels' },
    },
    centerTolerance: { centerScreenCssPx: 2 },
  },
  panelsOpen: {
    label: 'open panels do not change click-created size',
    zoom: {
      kind: 'middle-range',
      shortestSideNumerator: 1,
      shortestSideDenominator: 32,
    },
    panels: { kind: 'panels-open' },
    window: { kind: 'current-window' },
    pan: { kind: 'origin' },
    click: {
      kind: 'absolute',
      point: { x: 640, y: 360, unit: 'screen-css-pixels' },
    },
    centerTolerance: { centerScreenCssPx: 2 },
  },
  panelsClosed: {
    label: 'closed panels do not change click-created size',
    zoom: {
      kind: 'middle-range',
      shortestSideNumerator: 1,
      shortestSideDenominator: 32,
    },
    panels: { kind: 'panels-closed' },
    window: { kind: 'current-window' },
    pan: { kind: 'origin' },
    click: {
      kind: 'absolute',
      point: { x: 640, y: 360, unit: 'screen-css-pixels' },
    },
    centerTolerance: { centerScreenCssPx: 2 },
  },
} as const satisfies Record<string, ShapeMatrixCase>;

export const SHAPE_MATRIX_CASES: readonly ShapeMatrixCase[] =
  Object.values(SHAPE_MATRIX_CASE);

export function expectedClickBoxSize(
  windowSize: { width: number; height: number },
  zoom: number,
  maxSize: ClickBoxSize,
): ClickBoxSize {
  const shortestSide = Math.min(windowSize.width, windowSize.height);
  const responsiveSize = Math.max(4, (0.5 * shortestSide) / zoom);
  return {
    width: Math.round(Math.min(maxSize.width, responsiveSize)),
    height: Math.round(Math.min(maxSize.height, responsiveSize)),
  };
}

export function resolveShapeMatrixZoom(
  zoom: ShapeMatrixZoom,
  windowSize: { width: number; height: number },
  maxSize: ClickBoxSize,
): number {
  const shortestSide = Math.min(windowSize.width, windowSize.height);
  const upperClampSize = Math.max(maxSize.width, maxSize.height);

  if (zoom.kind === 'upper-clamp') {
    return shortestSide / (4 * upperClampSize);
  }
  if (zoom.kind === 'upper-threshold') {
    return shortestSide / (2 * upperClampSize);
  }
  if (zoom.kind === 'immediately-above-upper-threshold') {
    return (1.01 * shortestSide) / (2 * upperClampSize);
  }
  return (
    (shortestSide * zoom.shortestSideNumerator) / zoom.shortestSideDenominator
  );
}

export async function runCaseMatrix<T>(
  cases: readonly T[],
  label: (value: T) => string,
  run: (value: T) => Promise<void>,
): Promise<void> {
  const failures: Error[] = [];
  for (const testCase of cases) {
    try {
      await run(testCase);
    } catch (error: unknown) {
      const cause = error instanceof Error ? error : new Error(String(error));
      failures.push(
        new Error(`${label(testCase)}: ${cause.message}`, { cause }),
      );
    }
  }
  if (failures.length > 0) {
    throw new AggregateError(
      failures,
      [
        `${failures.length} matrix case(s) failed`,
        ...failures.map((failure) => `- ${failure.message}`),
      ].join('\n'),
    );
  }
}
