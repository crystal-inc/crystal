export type ShapeOrContainerTool =
  | "rectangle"
  | "ellipse"
  | "polygon"
  | "star"
  | "frame"
  | "section"
  | "slice";

export type ShapeOrContainerNodeType =
  | "rect"
  | "ellipse"
  | "polygon"
  | "star"
  | "frame"
  | "section"
  | "slice";

export type ShapeOrContainerToolContract =
  | Readonly<{ tool: "rectangle"; nodeType: "rect" }>
  | Readonly<{ tool: "ellipse"; nodeType: "ellipse" }>
  | Readonly<{ tool: "polygon"; nodeType: "polygon" }>
  | Readonly<{ tool: "star"; nodeType: "star" }>
  | Readonly<{ tool: "frame"; nodeType: "frame" }>
  | Readonly<{ tool: "section"; nodeType: "section" }>
  | Readonly<{ tool: "slice"; nodeType: "slice" }>;

type ShapeOrContainerToolContracts = {
  readonly [Tool in ShapeOrContainerTool]: Extract<
    ShapeOrContainerToolContract,
    { readonly tool: Tool }
  >;
};

export const SHAPE_AND_CONTAINER_TOOL_CONTRACTS = {
  rectangle: { tool: "rectangle", nodeType: "rect" },
  ellipse: { tool: "ellipse", nodeType: "ellipse" },
  polygon: { tool: "polygon", nodeType: "polygon" },
  star: { tool: "star", nodeType: "star" },
  frame: { tool: "frame", nodeType: "frame" },
  section: { tool: "section", nodeType: "section" },
  slice: { tool: "slice", nodeType: "slice" },
} as const satisfies ShapeOrContainerToolContracts;

export type LinearTool = "line" | "arrow";
export type LinearNodeType = LinearTool;

export type LinearToolContract =
  | Readonly<{ tool: "line"; nodeType: "line"; zoom: 0.5 | 2 }>
  | Readonly<{ tool: "arrow"; nodeType: "arrow"; zoom: 0.5 | 2 }>;

export const LINEAR_TOOL_CONTRACTS = [
  { tool: "line", nodeType: "line", zoom: 0.5 },
  { tool: "line", nodeType: "line", zoom: 2 },
  { tool: "arrow", nodeType: "arrow", zoom: 0.5 },
  { tool: "arrow", nodeType: "arrow", zoom: 2 },
] as const satisfies readonly LinearToolContract[];

export type ImageFixturePath =
  | "e2e/fixtures/images/native-32x24.png"
  | "e2e/fixtures/images/native-19x37.png";

export interface NativeImageSize {
  readonly width: number;
  readonly height: number;
  readonly unit: "native-image-pixels";
}

export type ImageFixtureContract =
  | Readonly<{
      path: "e2e/fixtures/images/native-32x24.png";
      nativeSize: Readonly<{
        width: 32;
        height: 24;
        unit: "native-image-pixels";
      }>;
    }>
  | Readonly<{
      path: "e2e/fixtures/images/native-19x37.png";
      nativeSize: Readonly<{
        width: 19;
        height: 37;
        unit: "native-image-pixels";
      }>;
    }>;

export const IMAGE_FIXTURE_CONTRACTS = [
  {
    path: "e2e/fixtures/images/native-32x24.png",
    nativeSize: { width: 32, height: 24, unit: "native-image-pixels" },
  },
  {
    path: "e2e/fixtures/images/native-19x37.png",
    nativeSize: { width: 19, height: 37, unit: "native-image-pixels" },
  },
] as const satisfies readonly ImageFixtureContract[];

export interface ScreenCssPoint {
  readonly x: number;
  readonly y: number;
  readonly unit: "screen-css-pixels";
}

export type MatrixClick =
  | Readonly<{
      kind: "absolute";
      point: ScreenCssPoint;
    }>
  | Readonly<{
      kind: "application-edge-inset";
      edge: "bottom-right";
      inset: ScreenCssPoint;
    }>;

export interface CenterScreenCssTolerance {
  readonly centerScreenCssPx: number;
}

export type MatrixPanelState =
  | Readonly<{ kind: "panels-open" }>
  | Readonly<{ kind: "panels-closed" }>;

export type MatrixWindowState =
  | Readonly<{ kind: "current-window" }>
  | Readonly<{
      kind: "resized-window";
      width: number;
      height: number;
      unit: "screen-css-pixels";
    }>;

export type MatrixPanState =
  | Readonly<{ kind: "origin" }>
  | Readonly<{
      kind: "panned";
      x: number;
      y: number;
      unit: "screen-css-pixels";
    }>;

/**
 * The consumer derives zoom from the observed application inner size:
 *
 * `zoom = min(innerWidth, innerHeight) * numerator / denominator`
 *
 * Keeping the fraction in the contract avoids assuming that a requested outer
 * window size is the application inner size.
 */
export type ShapeMatrixZoom =
  | Readonly<{
      kind: "upper-clamp";
      shortestSideNumerator: 1;
      shortestSideDenominator: 400;
    }>
  | Readonly<{
      kind: "upper-threshold";
      shortestSideNumerator: 1;
      shortestSideDenominator: 200;
    }>
  | Readonly<{
      // A tiny epsilon still rounds to 100. One percent is the smallest clear,
      // stable matrix point that yields 99 and observably leaves the clamp.
      kind: "immediately-above-upper-threshold";
      shortestSideNumerator: 101;
      shortestSideDenominator: 20_000;
    }>
  | Readonly<{
      kind: "middle-range";
      shortestSideNumerator: 1;
      shortestSideDenominator: 80 | 32 | 16;
    }>
  | Readonly<{
      kind: "lower-threshold";
      shortestSideNumerator: 1;
      shortestSideDenominator: 8;
    }>
  | Readonly<{
      kind: "lower-clamp";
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

export const SHAPE_MATRIX_CASES = [
  {
    label: "low zoom uses the 100 world-unit upper clamp",
    zoom: {
      kind: "upper-clamp",
      shortestSideNumerator: 1,
      shortestSideDenominator: 400,
    },
    panels: { kind: "panels-open" },
    window: { kind: "current-window" },
    pan: { kind: "origin" },
    click: {
      kind: "absolute",
      point: { x: 640, y: 360, unit: "screen-css-pixels" },
    },
    centerTolerance: { centerScreenCssPx: 2 },
  },
  {
    label: "zoom exactly S/200 is the upper-clamp threshold",
    zoom: {
      kind: "upper-threshold",
      shortestSideNumerator: 1,
      shortestSideDenominator: 200,
    },
    panels: { kind: "panels-open" },
    window: { kind: "current-window" },
    pan: { kind: "origin" },
    click: {
      kind: "absolute",
      point: { x: 640, y: 360, unit: "screen-css-pixels" },
    },
    centerTolerance: { centerScreenCssPx: 2 },
  },
  {
    label: "zoom immediately above S/200 leaves the upper clamp",
    zoom: {
      kind: "immediately-above-upper-threshold",
      shortestSideNumerator: 101,
      shortestSideDenominator: 20_000,
    },
    panels: { kind: "panels-open" },
    window: { kind: "current-window" },
    pan: { kind: "origin" },
    click: {
      kind: "absolute",
      point: { x: 640, y: 360, unit: "screen-css-pixels" },
    },
    centerTolerance: { centerScreenCssPx: 2 },
  },
  {
    label: "middle-range zoom S/80 scales without clamping",
    zoom: {
      kind: "middle-range",
      shortestSideNumerator: 1,
      shortestSideDenominator: 80,
    },
    panels: { kind: "panels-open" },
    window: { kind: "current-window" },
    pan: { kind: "origin" },
    click: {
      kind: "absolute",
      point: { x: 640, y: 360, unit: "screen-css-pixels" },
    },
    centerTolerance: { centerScreenCssPx: 2 },
  },
  {
    label: "middle-range zoom S/16 scales without clamping",
    zoom: {
      kind: "middle-range",
      shortestSideNumerator: 1,
      shortestSideDenominator: 16,
    },
    panels: { kind: "panels-open" },
    window: { kind: "current-window" },
    pan: { kind: "origin" },
    click: {
      kind: "absolute",
      point: { x: 640, y: 360, unit: "screen-css-pixels" },
    },
    centerTolerance: { centerScreenCssPx: 2 },
  },
  {
    label: "zoom exactly S/8 is the lower-clamp threshold",
    zoom: {
      kind: "lower-threshold",
      shortestSideNumerator: 1,
      shortestSideDenominator: 8,
    },
    panels: { kind: "panels-open" },
    window: { kind: "current-window" },
    pan: { kind: "origin" },
    click: {
      kind: "absolute",
      point: { x: 640, y: 360, unit: "screen-css-pixels" },
    },
    centerTolerance: { centerScreenCssPx: 2 },
  },
  {
    label: "zoom above S/8 uses the 4 world-unit lower clamp",
    zoom: {
      kind: "lower-clamp",
      shortestSideNumerator: 1,
      shortestSideDenominator: 4,
    },
    panels: { kind: "panels-open" },
    window: { kind: "current-window" },
    pan: { kind: "origin" },
    click: {
      kind: "absolute",
      point: { x: 640, y: 360, unit: "screen-css-pixels" },
    },
    centerTolerance: { centerScreenCssPx: 2 },
  },
  {
    label: "panned viewport preserves click-created screen size",
    zoom: {
      kind: "middle-range",
      shortestSideNumerator: 1,
      shortestSideDenominator: 32,
    },
    panels: { kind: "panels-open" },
    window: { kind: "current-window" },
    pan: { kind: "panned", x: 275, y: -140, unit: "screen-css-pixels" },
    click: {
      kind: "absolute",
      point: { x: 640, y: 360, unit: "screen-css-pixels" },
    },
    centerTolerance: { centerScreenCssPx: 2 },
  },
  {
    label: "click near the application-window edge preserves created size",
    zoom: {
      kind: "middle-range",
      shortestSideNumerator: 1,
      shortestSideDenominator: 32,
    },
    panels: { kind: "panels-closed" },
    window: { kind: "current-window" },
    pan: { kind: "origin" },
    click: {
      kind: "application-edge-inset",
      edge: "bottom-right",
      inset: { x: 12, y: 12, unit: "screen-css-pixels" },
    },
    centerTolerance: { centerScreenCssPx: 2 },
  },
  {
    label:
      "requested 1600×400 wide-short window uses the observed application short side",
    zoom: {
      kind: "middle-range",
      shortestSideNumerator: 1,
      shortestSideDenominator: 32,
    },
    panels: { kind: "panels-closed" },
    window: {
      kind: "resized-window",
      width: 1600,
      height: 400,
      unit: "screen-css-pixels",
    },
    pan: { kind: "origin" },
    click: {
      kind: "absolute",
      point: { x: 800, y: 120, unit: "screen-css-pixels" },
    },
    centerTolerance: { centerScreenCssPx: 2 },
  },
  {
    label: "open panels do not change click-created size",
    zoom: {
      kind: "middle-range",
      shortestSideNumerator: 1,
      shortestSideDenominator: 32,
    },
    panels: { kind: "panels-open" },
    window: { kind: "current-window" },
    pan: { kind: "origin" },
    click: {
      kind: "absolute",
      point: { x: 640, y: 360, unit: "screen-css-pixels" },
    },
    centerTolerance: { centerScreenCssPx: 2 },
  },
  {
    label: "closed panels do not change click-created size",
    zoom: {
      kind: "middle-range",
      shortestSideNumerator: 1,
      shortestSideDenominator: 32,
    },
    panels: { kind: "panels-closed" },
    window: { kind: "current-window" },
    pan: { kind: "origin" },
    click: {
      kind: "absolute",
      point: { x: 640, y: 360, unit: "screen-css-pixels" },
    },
    centerTolerance: { centerScreenCssPx: 2 },
  },
] as const satisfies readonly ShapeMatrixCase[];

export function expectedClickSquareSize(
  windowSize: { width: number; height: number },
  zoom: number,
): number {
  const shortestSide = Math.min(windowSize.width, windowSize.height);
  const unclamped = (0.5 * shortestSide) / zoom;
  return Math.round(Math.min(100, Math.max(4, unclamped)));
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
      ].join("\n"),
    );
  }
}
