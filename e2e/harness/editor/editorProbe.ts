import { browser } from "@wdio/globals";

import { waitForUniqueByAccessibleName } from "../core/accessibility/element.ts";
import type { PointerInput } from "../core/input/input.ts";
import type { E2ETarget } from "../core/runtime/target.ts";
import type { AutomationProfile } from "../core/runtime/automationProfile.ts";
import {
  observedValue,
  retryableObservation,
  waitUntilValue,
} from "../core/wait.ts";

export type ProbeObservable<Value> =
  | Readonly<{ kind: "value"; value: Value }>
  | Readonly<{ kind: "mixed" }>;

export type ProbeLineHeight =
  | Readonly<{ unit: "auto" }>
  | Readonly<{ unit: "px" | "percent"; value: number }>;

export type ProbeLetterSpacing = Readonly<{
  unit: "px" | "percent";
  value: number;
}>;

export type ProbeStrokeWeight =
  | Readonly<{ kind: "uniform"; value: number }>
  | Readonly<{
      kind: "per-side";
      values: Readonly<{
        top: number;
        right: number;
        bottom: number;
        left: number;
      }>;
    }>;

export interface EditorProbeText {
  readonly autoResize: "fixed" | "auto-height" | "auto-width" | "auto-both";
  readonly plainText: string;
  readonly fontFamily: ProbeObservable<string>;
  readonly fontWeight: ProbeObservable<number>;
  readonly fontSize: ProbeObservable<number>;
  readonly lineHeight: ProbeObservable<ProbeLineHeight>;
  readonly letterSpacing: ProbeObservable<ProbeLetterSpacing>;
  readonly horizontalAlign: ProbeObservable<
    "left" | "center" | "right" | "justify"
  >;
  readonly verticalAlign: ProbeObservable<"top" | "middle" | "bottom">;
}

type EditorProbeNodeType =
  | "frame"
  | "group"
  | "rect"
  | "ellipse"
  | "polygon"
  | "star"
  | "text"
  | "line"
  | "arrow"
  | "image"
  | "path"
  | "slice"
  | "section";

type EditorProbeNonTextNodeType = Exclude<EditorProbeNodeType, "text">;

interface EditorProbeNodeBase {
  readonly id: string;
  readonly name: string;
  readonly parentId: string | null;
  readonly transform: Readonly<{
    x: number;
    y: number;
    width: number;
    height: number;
    rotation: number;
    flipHorizontal: boolean;
  }>;
  readonly points?: readonly (readonly [number, number])[];
  readonly strokeWeight?: ProbeStrokeWeight;
}

export interface EditorProbeTextNode extends EditorProbeNodeBase {
  readonly type: "text";
  readonly text: EditorProbeText;
}

export interface EditorProbeNonTextNode extends EditorProbeNodeBase {
  readonly type: EditorProbeNonTextNodeType;
  readonly text?: never;
}

export type EditorProbeNode = EditorProbeTextNode | EditorProbeNonTextNode;

export interface EditorProbeSnapshot {
  readonly nodeCount: number;
  readonly nodes: readonly EditorProbeNode[];
  readonly selectedIds: readonly string[];
  readonly editingNodeId: string | null;
  readonly viewport: Readonly<{ x: number; y: number; scale: number }>;
  readonly application: Readonly<{
    innerWidth: number;
    innerHeight: number;
  }>;
  readonly stickyTextDefaults: null;
}

export interface EditorProbe {
  refresh(): Promise<EditorProbeSnapshot>;
}

interface EditorProbeEnvelope {
  readonly generation: number;
  readonly snapshot: EditorProbeSnapshot;
}

function malformed(path: string, expectation: string): never {
  throw new Error(`E2E editor probe field ${path} ${expectation}`);
}

function record(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return malformed(path, "must be an object");
  }
  return value as Record<string, unknown>;
}

function stringValue(value: unknown, path: string): string {
  if (typeof value !== "string") return malformed(path, "must be a string");
  return value;
}

function finiteNumber(value: unknown, path: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return malformed(path, "must be a finite number");
  }
  return value;
}

function nonNegativeNumber(value: unknown, path: string): number {
  const result = finiteNumber(value, path);
  if (result < 0) return malformed(path, "must be non-negative");
  return result;
}

function oneOf<const Value extends string>(
  value: unknown,
  allowed: readonly Value[],
  path: string,
): Value {
  if (
    typeof value !== "string" ||
    !(allowed as readonly string[]).includes(value)
  ) {
    return malformed(
      path,
      `must be one of ${allowed.map((item) => JSON.stringify(item)).join(", ")}`,
    );
  }
  return value as Value;
}

function nullableString(value: unknown, path: string): string | null {
  if (value === null) return null;
  return stringValue(value, path);
}

function observable<Value>(
  value: unknown,
  path: string,
  parseValue: (candidate: unknown, valuePath: string) => Value,
): ProbeObservable<Value> {
  const candidate = record(value, path);
  if (candidate.kind === "mixed") {
    if (Object.keys(candidate).length !== 1) {
      return malformed(path, 'with kind "mixed" must contain no value');
    }
    return { kind: "mixed" };
  }
  if (candidate.kind !== "value") {
    return malformed(path, 'kind must be "value" or "mixed"');
  }
  if (!Object.hasOwn(candidate, "value")) {
    return malformed(`${path}.value`, "is missing");
  }
  return {
    kind: "value",
    value: parseValue(candidate.value, `${path}.value`),
  };
}

function parseLineHeight(value: unknown, path: string): ProbeLineHeight {
  const candidate = record(value, path);
  const unit = oneOf(candidate.unit, ["auto", "px", "percent"], `${path}.unit`);
  if (unit === "auto") {
    if (Object.hasOwn(candidate, "value")) {
      return malformed(path, 'with unit "auto" must contain no value');
    }
    return { unit };
  }
  return {
    unit,
    value: finiteNumber(candidate.value, `${path}.value`),
  };
}

function parseLetterSpacing(value: unknown, path: string): ProbeLetterSpacing {
  const candidate = record(value, path);
  return {
    unit: oneOf(candidate.unit, ["px", "percent"], `${path}.unit`),
    value: finiteNumber(candidate.value, `${path}.value`),
  };
}

function parseStrokeWeight(value: unknown, path: string): ProbeStrokeWeight {
  const candidate = record(value, path);
  if (candidate.kind === "uniform") {
    return {
      kind: "uniform",
      value: nonNegativeNumber(candidate.value, `${path}.value`),
    };
  }
  if (candidate.kind !== "per-side") {
    return malformed(path, 'kind must be "uniform" or "per-side"');
  }
  const values = record(candidate.values, `${path}.values`);
  return {
    kind: "per-side",
    values: {
      top: nonNegativeNumber(values.top, `${path}.values.top`),
      right: nonNegativeNumber(values.right, `${path}.values.right`),
      bottom: nonNegativeNumber(values.bottom, `${path}.values.bottom`),
      left: nonNegativeNumber(values.left, `${path}.values.left`),
    },
  };
}

function parseText(value: unknown, path: string): EditorProbeText {
  const candidate = record(value, path);
  return {
    autoResize: oneOf(
      candidate.autoResize,
      ["fixed", "auto-height", "auto-width", "auto-both"],
      `${path}.autoResize`,
    ),
    plainText: stringValue(candidate.plainText, `${path}.plainText`),
    fontFamily: observable(
      candidate.fontFamily,
      `${path}.fontFamily`,
      stringValue,
    ),
    fontWeight: observable(
      candidate.fontWeight,
      `${path}.fontWeight`,
      finiteNumber,
    ),
    fontSize: observable(candidate.fontSize, `${path}.fontSize`, finiteNumber),
    lineHeight: observable(
      candidate.lineHeight,
      `${path}.lineHeight`,
      parseLineHeight,
    ),
    letterSpacing: observable(
      candidate.letterSpacing,
      `${path}.letterSpacing`,
      parseLetterSpacing,
    ),
    horizontalAlign: observable(
      candidate.horizontalAlign,
      `${path}.horizontalAlign`,
      (align, alignPath) =>
        oneOf(align, ["left", "center", "right", "justify"], alignPath),
    ),
    verticalAlign: observable(
      candidate.verticalAlign,
      `${path}.verticalAlign`,
      (align, alignPath) =>
        oneOf(align, ["top", "middle", "bottom"], alignPath),
    ),
  };
}

function parseNode(value: unknown, path: string): EditorProbeNode {
  const candidate = record(value, path);
  const transform = record(candidate.transform, `${path}.transform`);
  const type = oneOf(
    candidate.type,
    [
      "frame",
      "group",
      "rect",
      "ellipse",
      "polygon",
      "star",
      "text",
      "line",
      "arrow",
      "image",
      "path",
      "slice",
      "section",
    ],
    `${path}.type`,
  );
  const common = {
    id: stringValue(candidate.id, `${path}.id`),
    name: stringValue(candidate.name, `${path}.name`),
    parentId: nullableString(candidate.parentId, `${path}.parentId`),
    transform: {
      x: finiteNumber(transform.x, `${path}.transform.x`),
      y: finiteNumber(transform.y, `${path}.transform.y`),
      width: finiteNumber(transform.width, `${path}.transform.width`),
      height: finiteNumber(transform.height, `${path}.transform.height`),
      rotation: finiteNumber(transform.rotation, `${path}.transform.rotation`),
      flipHorizontal:
        typeof transform.flipHorizontal === "boolean"
          ? transform.flipHorizontal
          : malformed(`${path}.transform.flipHorizontal`, "must be a boolean"),
    },
    ...(Object.hasOwn(candidate, "points")
      ? {
          points: parsePoints(candidate.points, `${path}.points`),
        }
      : {}),
    ...(Object.hasOwn(candidate, "strokeWeight")
      ? {
          strokeWeight: parseStrokeWeight(
            candidate.strokeWeight,
            `${path}.strokeWeight`,
          ),
        }
      : {}),
  };
  if (type === "text") {
    if (!Object.hasOwn(candidate, "text")) {
      return malformed(`${path}.text`, "is missing for text node");
    }
    return {
      ...common,
      type,
      text: parseText(candidate.text, `${path}.text`),
    };
  }
  if (Object.hasOwn(candidate, "text")) {
    return malformed(`${path}.text`, `is not allowed for ${type} node`);
  }
  return { ...common, type };
}

function parsePoints(
  value: unknown,
  path: string,
): readonly (readonly [number, number])[] {
  if (!Array.isArray(value)) return malformed(path, "must be an array");
  return value.map((point, index) => {
    const pointPath = `${path}[${index}]`;
    if (!Array.isArray(point) || point.length !== 2) {
      return malformed(pointPath, "must be a two-number tuple");
    }
    return [
      finiteNumber(point[0], `${pointPath}[0]`),
      finiteNumber(point[1], `${pointPath}[1]`),
    ] as const;
  });
}

function sortedStrings(value: unknown, path: string): readonly string[] {
  if (!Array.isArray(value)) return malformed(path, "must be an array");
  const result = value.map((item, index) =>
    stringValue(item, `${path}[${index}]`),
  );
  for (let index = 1; index < result.length; index += 1) {
    if (result[index - 1]! > result[index]!) {
      return malformed(path, "must be sorted deterministically");
    }
  }
  return result;
}

export function parseEditorProbeSnapshot(
  serialized: string,
): EditorProbeSnapshot {
  let parsed: unknown;
  try {
    parsed = JSON.parse(serialized) as unknown;
  } catch (error: unknown) {
    throw new Error("E2E editor probe output must be valid JSON", {
      cause: error,
    });
  }
  const candidate = record(parsed, "$");
  const nodeCount = finiteNumber(candidate.nodeCount, "$.nodeCount");
  if (!Number.isInteger(nodeCount) || nodeCount < 0) {
    return malformed("$.nodeCount", "must be a non-negative integer");
  }
  if (!Array.isArray(candidate.nodes)) {
    return malformed("$.nodes", "must be an array");
  }
  const nodes = candidate.nodes.map((node, index) =>
    parseNode(node, `$.nodes[${index}]`),
  );
  if (nodes.length !== nodeCount) {
    return malformed(
      "$.nodeCount",
      `must equal $.nodes.length (${nodes.length})`,
    );
  }
  for (let index = 1; index < nodes.length; index += 1) {
    if (nodes[index - 1]!.id > nodes[index]!.id) {
      return malformed("$.nodes", "must be sorted by id");
    }
  }
  const viewport = record(candidate.viewport, "$.viewport");
  const scale = finiteNumber(viewport.scale, "$.viewport.scale");
  if (scale <= 0) return malformed("$.viewport.scale", "must be positive");
  const application = record(candidate.application, "$.application");
  const innerWidth = finiteNumber(
    application.innerWidth,
    "$.application.innerWidth",
  );
  const innerHeight = finiteNumber(
    application.innerHeight,
    "$.application.innerHeight",
  );
  if (innerWidth <= 0 || innerHeight <= 0) {
    return malformed("$.application", "inner dimensions must be positive");
  }
  if (candidate.stickyTextDefaults !== null) {
    return malformed(
      "$.stickyTextDefaults",
      "must be null until typed storage is available",
    );
  }

  return {
    nodeCount,
    nodes,
    selectedIds: sortedStrings(candidate.selectedIds, "$.selectedIds"),
    editingNodeId: nullableString(candidate.editingNodeId, "$.editingNodeId"),
    viewport: {
      x: finiteNumber(viewport.x, "$.viewport.x"),
      y: finiteNumber(viewport.y, "$.viewport.y"),
      scale,
    },
    application: { innerWidth, innerHeight },
    stickyTextDefaults: null,
  };
}

function parseEditorProbeEnvelope(serialized: string): EditorProbeEnvelope {
  let parsed: unknown;
  try {
    parsed = JSON.parse(serialized) as unknown;
  } catch (error: unknown) {
    throw new Error("E2E editor probe output must be valid JSON", {
      cause: error,
    });
  }
  const candidate = record(parsed, "$");
  const generation = finiteNumber(candidate.generation, "$.generation");
  if (!Number.isInteger(generation) || generation < 0) {
    return malformed("$.generation", "must be a non-negative integer");
  }
  if (!Object.hasOwn(candidate, "snapshot")) {
    return malformed("$.snapshot", "is missing");
  }
  return {
    generation,
    snapshot: parseEditorProbeSnapshot(JSON.stringify(candidate.snapshot)),
  };
}

async function readEditorProbeEnvelope(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
): Promise<EditorProbeEnvelope> {
  const output = await waitForUniqueByAccessibleName(
    target,
    automationProfile,
    "E2E editor probe",
  );
  const candidates: unknown[] = [];
  for (const read of [
    () => output.getAttribute("aria-valuetext"),
    () => output.getAttribute("value"),
    () => output.getText(),
  ]) {
    try {
      candidates.push(await read());
    } catch {
      // Driver accessibility trees expose different subsets of attributes.
    }
  }
  let newestCandidate: EditorProbeEnvelope | null = null;
  let malformedCandidate: Error | null = null;
  for (const candidate of candidates) {
    if (typeof candidate !== "string" || candidate.length === 0) continue;
    try {
      const parsed = parseEditorProbeEnvelope(candidate);
      if (
        newestCandidate === null ||
        parsed.generation > newestCandidate.generation
      ) {
        newestCandidate = parsed;
      }
    } catch (error: unknown) {
      malformedCandidate =
        error instanceof Error ? error : new Error(String(error));
    }
  }
  if (newestCandidate !== null) return newestCandidate;
  if (malformedCandidate !== null) {
    throw new Error(
      `E2E editor probe has no valid serialized value: ${malformedCandidate.message}`,
      { cause: malformedCandidate },
    );
  }
  throw new Error(
    "E2E editor probe has no readable non-empty serialized value",
  );
}

export function createEditorProbe(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  input: PointerInput,
): EditorProbe {
  return {
    async refresh(): Promise<EditorProbeSnapshot> {
      const previous = await readEditorProbeEnvelope(target, automationProfile);
      await input.clickControl(
        await waitForUniqueByAccessibleName(
          target,
          automationProfile,
          "Refresh E2E editor probe",
        ),
      );
      const refreshed = await waitUntilValue(
        async () => {
          try {
            return observedValue(
              await readEditorProbeEnvelope(target, automationProfile),
            );
          } catch (error: unknown) {
            return retryableObservation(error);
          }
        },
        (candidate) => candidate.generation > previous.generation,
        {
          description: `E2E editor probe generation newer than ${previous.generation}`,
        },
      );
      return refreshed.snapshot;
    },
  };
}
