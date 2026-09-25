import type {
  AppearanceComponent,
  ArrowheadComponent,
  BaseNode,
  ChildrenComponent,
  ConstraintsComponent,
  CornerRadiusComponent,
  CornerSmoothingComponent,
  ExportSettingsComponent,
  ImageComponent,
  LetterSpacingValue,
  LayoutGridComponent,
  LineHeightValue,
  NodeComponents,
  PathComponent,
  PointsComponent,
  RadialShapeComponent,
  TransformComponent,
} from "@repo/engine/nodes";
import {
  buildTextDocFragment,
  createNode,
  MAX_TEXT_LINES,
  textFragmentToPmJson,
} from "@repo/engine/nodes";
import {
  hashNativeSceneResourceEntry,
  parseNativeSceneSnapshot,
} from "@repo/engine/serialization";
import {
  COLLECTION_KEYS,
  type CollectionItem,
  type CollectionKey,
} from "@repo/engine/scene";
import { CORNER_KEYS, SIDE_KEYS } from "@repo/shared";
import type { FlexItemLayout } from "@repo/engine/layout";
import { type BindingTarget, type Token, type TokenTheme, type PropertySourceTarget } from "@repo/engine/tokens";
import type { PlaceCandidateRootOperation } from "./candidatePlacementContracts";
type Fill = CollectionItem<"fills">;
type Stroke = CollectionItem<"strokes">;
type Effect = CollectionItem<"effects">;
type Rgba = NonNullable<Effect["color"]>;

const MAX_STRING_LENGTH = 16_384;
const MAX_ARRAY_LENGTH = 2_048;
const MAX_TEXT_LENGTH = 1_000_000;
const MAX_GEOMETRY_VALUE = 10_000_000;
export const MAX_CANDIDATE_BATCH_BYTES = 8 * 1024 * 1024;
const MAX_CANDIDATE_INPUT_DEPTH = 128;
const MAX_CANDIDATE_CONTAINER_ENTRIES = 10_000;
const UTF8_ENCODER = new TextEncoder();
const VALIDATION_TRANSFORM: TransformComponent = {
  x: 0,
  y: 0,
  width: 1,
  height: 1,
  rotation: 0,
};

function createValidationNodeComponents(type: "frame" | "text") {
  return createNode(type, {
    transform: { ...VALIDATION_TRANSFORM },
  }).components;
}

type CandidateNodeComponents = Pick<
  NodeComponents,
  | "transform"
  | "appearance"
  | "fills"
  | "strokes"
  | "effects"
  | "cornerRadius"
  | "cornerSmoothing"
  | "radialShape"
  | "children"
  | "layoutChild"
  | "constraints"
  | "layoutGrids"
  | "points"
  | "arrowheads"
  | "image"
  | "path"
  | "exportSettings"
>;

export interface CandidateNodeInput {
  readonly id: string;
  readonly type: BaseNode["type"];
  readonly name: string;
  readonly parentId: string | null;
  readonly components: CandidateNodeComponents;
}

export interface CandidateTextSettings {
  readonly autoResize: "fixed" | "auto-height" | "auto-width" | "auto-both";
  readonly verticalAlign: "top" | "middle" | "bottom";
  readonly textTruncation: "none" | "ending";
  readonly maxLines: number | null;
  readonly leadingTrim: "none" | "cap-height";
  readonly hangingPunctuation: boolean;
  readonly hangingList: boolean;
}

type FullComponentPatch<Component extends string, Value> = {
  readonly component: Component;
  readonly value: Value;
};

type CandidateTransformPatch = FullComponentPatch<
  "transform",
  TransformComponent
> & {
  /** Preserve fractional geometry authored by the canonical Flex solver. */
  readonly preserveFractionalTransform?: true;
};

export type CandidateComponentPatch =
  | CandidateTransformPatch
  | FullComponentPatch<"appearance", AppearanceComponent>
  | FullComponentPatch<"children", ChildrenComponent>
  | FullComponentPatch<"layoutChild", FlexItemLayout>
  | FullComponentPatch<"constraints", ConstraintsComponent>
  | FullComponentPatch<"layoutGrids", LayoutGridComponent>
  | FullComponentPatch<"cornerRadius", CornerRadiusComponent>
  | FullComponentPatch<"cornerSmoothing", CornerSmoothingComponent>
  | FullComponentPatch<"radialShape", RadialShapeComponent>
  | FullComponentPatch<"points", PointsComponent>
  | FullComponentPatch<"arrowheads", ArrowheadComponent>
  | FullComponentPatch<"image", ImageComponent>
  | FullComponentPatch<"path", PathComponent>
  | FullComponentPatch<"exportSettings", ExportSettingsComponent>
  | FullComponentPatch<"text", CandidateTextSettings>;

type CandidateCollectionValue<K extends CollectionKey> = {
  readonly collection: K;
  readonly value: CollectionItem<K>;
};

export type CandidateCollectionItem = {
  [K in CollectionKey]: CandidateCollectionValue<K> & { readonly id: string };
}[CollectionKey];

export type CandidateCollectionItemPatch = {
  [K in CollectionKey]: CandidateCollectionValue<K>;
}[CollectionKey];

export interface CandidateTextParagraph {
  readonly id: string;
  readonly text: string;
}

export interface CandidateTextDocument {
  readonly paragraphs: readonly CandidateTextParagraph[];
}

export interface CandidateTextRange {
  readonly paragraphId: string;
  readonly from: number;
  readonly to: number;
}

interface CandidateTextMarkBase {
  readonly tokenRef: string | null;
}

export type CandidateTextMark = CandidateTextMarkBase &
  (
    | { readonly type: "fontSize" | "fontWeight"; readonly value: number }
    | { readonly type: "fontFamily" | "color"; readonly value: string }
    | { readonly type: "fontStyle"; readonly value: "normal" | "italic" }
    | { readonly type: "lineHeight"; readonly value: LineHeightValue }
    | { readonly type: "letterSpacing"; readonly value: LetterSpacingValue }
    | {
        readonly type: "textDecoration";
        readonly value: "none" | "underline" | "strike" | "underline-strike";
      }
    | {
        readonly type: "textCase";
        readonly value: "none" | "upper" | "lower" | "title" | "small-caps";
      }
    | {
        readonly type: "textDecorationStyle";
        readonly value: "solid" | "wavy" | "dotted" | "dashed" | null;
      }
    | {
        readonly type: "textDecorationOffset" | "textDecorationThickness";
        readonly value: number | null;
      }
    | { readonly type: "textDecorationColor"; readonly value: Rgba | null }
    | { readonly type: "textDecorationSkipInk"; readonly value: boolean | null }
    | {
        readonly type: "hyperlink";
        readonly value: {
          readonly type: "url" | "node";
          readonly value: string;
        } | null;
      }
  );

export type CandidateParagraphAttr =
  | {
      readonly type: "textAlign";
      readonly value: "left" | "center" | "right" | "justify";
    }
  | { readonly type: "paragraphSpacing"; readonly value: number }
  | { readonly type: "paragraphIndent"; readonly value: number };

export type CandidateListKind = "none" | "bullet" | "ordered";

export interface CandidateTokenBinding {
  readonly setId: string;
  readonly path: string;
  readonly target: CandidateBindingTarget;
}

type CandidateBindingTarget =
  | Extract<PropertySourceTarget, { kind: "composite" }>
  | Exclude<BindingTarget, { kind: "fill" | "stroke" | "effect" }>
  | Omit<Extract<BindingTarget, { kind: "fill" }>, "itemIndex">
  | Omit<Extract<BindingTarget, { kind: "stroke" }>, "itemIndex">
  | Omit<Extract<BindingTarget, { kind: "effect" }>, "itemIndex">;

export interface CandidateTokenSetInput {
  readonly id: string;
  readonly name: string;
}

export interface CandidateTokenInput {
  readonly setId: string;
  readonly path: string;
  readonly definition: Token;
}

export interface CandidateTokenThemeGroupInput {
  readonly id: string;
  readonly name: string;
}

export type CandidateTokenThemeInput = TokenTheme;

export type CandidateOperation =
  | { readonly kind: "insertNode"; readonly node: CandidateNodeInput }
  | PlaceCandidateRootOperation
  | {
      readonly kind: "updateComponent";
      readonly nodeId: string;
      readonly patch: CandidateComponentPatch;
    }
  | {
      readonly kind: "insertCollectionItem";
      readonly nodeId: string;
      readonly item: CandidateCollectionItem;
    }
  | {
      readonly kind: "updateCollectionItem";
      readonly nodeId: string;
      readonly itemId: string;
      readonly patch: CandidateCollectionItemPatch;
    }
  | {
      readonly kind: "removeCollectionItem";
      readonly nodeId: string;
      readonly itemId: string;
    }
  | {
      readonly kind: "setTextContent";
      readonly nodeId: string;
      readonly document: CandidateTextDocument;
    }
  | {
      readonly kind: "applyTextMark";
      readonly nodeId: string;
      readonly range: CandidateTextRange;
      readonly mark: CandidateTextMark;
    }
  | {
      readonly kind: "applyParagraphAttr";
      readonly nodeId: string;
      readonly paragraphId: string;
      readonly attr: CandidateParagraphAttr;
    }
  | {
      readonly kind: "applyListKind";
      readonly nodeId: string;
      readonly paragraphIds: readonly string[];
      readonly listKind: CandidateListKind;
    }
  | {
      readonly kind: "createInstance";
      readonly nodeId: string;
      readonly componentId: string;
    }
  | {
      readonly kind: "applyToken";
      readonly nodeId: string;
      readonly binding: CandidateTokenBinding;
    }
  | {
      readonly kind: "createTokenSet";
      readonly set: CandidateTokenSetInput;
    }
  | { readonly kind: "setToken"; readonly token: CandidateTokenInput }
  | {
      readonly kind: "createThemeGroup";
      readonly themeGroup: CandidateTokenThemeGroupInput;
    }
  | {
      readonly kind: "addTheme";
      readonly themeGroupId: string;
      readonly theme: CandidateTokenThemeInput;
    }
  | {
      readonly kind: "setActiveTheme";
      readonly themeGroupId: string;
      readonly themeId: string;
    };

export const CANDIDATE_OPERATION_KINDS = Object.freeze([
  "insertNode",
  "updateComponent",
  "insertCollectionItem",
  "updateCollectionItem",
  "removeCollectionItem",
  "setTextContent",
  "applyTextMark",
  "applyParagraphAttr",
  "applyListKind",
  "createInstance",
  "applyToken",
  "createTokenSet",
  "setToken",
  "createThemeGroup",
  "addTheme",
  "setActiveTheme",
  "placeCandidateRoot",
] as const);

const CANDIDATE_KIND_SET = new Set<string>(CANDIDATE_OPERATION_KINDS);
const NODE_COMPONENT_KEYS = new Set([
  "transform",
  "appearance",
  "fills",
  "strokes",
  "effects",
  "cornerRadius",
  "cornerSmoothing",
  "radialShape",
  "children",
  "layoutChild",
  "constraints",
  "layoutGrids",
  "points",
  "arrowheads",
  "image",
  "path",
  "exportSettings",
]);

/**
 * A cheap, shallow read of one entry: its kind plus the node ids it declares
 * or references. Body parsing is expensive per item (a `Y.Doc` round-trip for a
 * text mark, a full snapshot parse for a node or collection value), so callers
 * run their structural reference/ordering checks over the envelopes FIRST and
 * only pay the body cost for a batch that can still be legal.
 *
 * Deliberately lenient about id SHAPE: a field that is not a usable string is
 * reported as `null` so the body parse still produces the canonical message for
 * it. Only `kind` is read strictly, because the envelope's meaning depends on
 * it.
 */
export interface CandidateOperationEnvelope {
  readonly index: number;
  readonly kind: CandidateOperation["kind"];
  /** Node id this entry brings into existence. */
  readonly declaresNodeId: string | null;
  /** Existing node id this entry mutates. */
  readonly targetNodeId: string | null;
  /** Parent this entry places its declared node under. */
  readonly parentNodeId: string | null;
}

export function parseCandidateOperations(
  input: unknown,
): readonly CandidateOperation[] {
  const entries = readCandidateOperationEntries(input);
  readCandidateOperationEnvelopes(entries);
  return parseCandidateOperationBodies(entries);
}

/** Budget + shape gate over the raw batch. O(bytes), no per-item parsing. */
export function readCandidateOperationEntries(
  input: unknown,
): readonly unknown[] {
  if (!Array.isArray(input))
    throw new Error("Candidate operations must be an array");
  if (input.length > 10_000)
    throw new Error("Candidate operation batch is too large");
  assertCanonicalCandidateInput(input);
  return input;
}

export function readCandidateOperationEnvelopes(
  entries: readonly unknown[],
): readonly CandidateOperationEnvelope[] {
  return entries.map((entry, index) => readEnvelope(entry, index));
}

export function parseCandidateOperationBodies(
  entries: readonly unknown[],
): readonly CandidateOperation[] {
  return deepFreeze(
    entries.map((candidate, index) => parseOperation(candidate, index)),
  );
}

function readEnvelope(
  input: unknown,
  index: number,
): CandidateOperationEnvelope {
  const label = `operations[${index}]`;
  const value = object(input, label);
  string(value.kind, `${label}.kind`);
  if (!CANDIDATE_KIND_SET.has(value.kind)) {
    throw new Error(`${label} has unknown operation kind "${value.kind}"`);
  }
  const kind = value.kind as CandidateOperation["kind"];
  const base = {
    index,
    kind,
    declaresNodeId: null,
    targetNodeId: null,
    parentNodeId: null,
  } as const;
  switch (kind) {
    case "insertNode": {
      const node = optionalIdBearingObject(value.node);
      return {
        ...base,
        declaresNodeId: optionalId(node?.id),
        parentNodeId: optionalId(node?.parentId),
      };
    }
    case "placeCandidateRoot":
      return {
        ...base,
        targetNodeId: optionalId(value.nodeId),
        parentNodeId: optionalId(value.parentId),
      };
    case "createInstance":
      return { ...base, declaresNodeId: optionalId(value.nodeId) };
    case "updateComponent":
    case "insertCollectionItem":
    case "updateCollectionItem":
    case "removeCollectionItem":
    case "setTextContent":
    case "applyTextMark":
    case "applyParagraphAttr":
    case "applyListKind":
    case "applyToken":
      return { ...base, targetNodeId: optionalId(value.nodeId) };
    default:
      return base;
  }
}

function optionalIdBearingObject(
  input: unknown,
): Record<string, unknown> | null {
  return input !== null && typeof input === "object" && !Array.isArray(input)
    ? (input as Record<string, unknown>)
    : null;
}

function optionalId(input: unknown): string | null {
  return typeof input === "string" && input.length > 0 ? input : null;
}

function assertCanonicalCandidateInput(input: unknown): void {
  const visited = new WeakSet<object>();
  let encodedBytes = 0;
  const addBytes = (count: number): void => {
    encodedBytes += count;
    if (encodedBytes > MAX_CANDIDATE_BATCH_BYTES) {
      throw new Error(
        `Candidate operation batch exceeds the ${MAX_CANDIDATE_BATCH_BYTES}-byte budget`,
      );
    }
  };
  const addJsonStringBytes = (value: string): void => {
    addBytes(UTF8_ENCODER.encode(JSON.stringify(value)).byteLength);
  };

  const visit = (value: unknown, label: string, depth: number): void => {
    if (depth > MAX_CANDIDATE_INPUT_DEPTH) {
      throw new Error(`${label} exceeds the maximum input depth`);
    }
    if (value === null) {
      addBytes(4);
      return;
    }
    switch (typeof value) {
      case "string":
        addJsonStringBytes(value);
        return;
      case "number":
        if (!Number.isFinite(value))
          throw new Error(`${label} must be a finite JSON number`);
        addBytes(String(value).length);
        return;
      case "boolean":
        addBytes(value ? 4 : 5);
        return;
      case "object":
        break;
      default:
        throw new Error(`${label} must contain plain JSON data`);
    }

    if (visited.has(value))
      throw new Error(`${label} contains a cyclic reference`);
    visited.add(value);

    if (Array.isArray(value)) {
      if (Object.getPrototypeOf(value) !== Array.prototype)
        throw new Error(`${label} must be a plain array`);
      if (value.length > MAX_CANDIDATE_CONTAINER_ENTRIES)
        throw new Error(`${label} is too large`);
      const ownKeys = Reflect.ownKeys(value);
      if (ownKeys.some((key) => typeof key !== "string"))
        throw new Error(`${label} must contain plain JSON data`);
      const dataKeys = ownKeys.filter((key) => key !== "length") as string[];
      if (
        dataKeys.length !== value.length ||
        dataKeys.some((key, index) => key !== String(index))
      ) {
        throw new Error(`${label} must be a dense array without extra fields`);
      }
      addBytes(2 + Math.max(0, value.length - 1));
      for (let index = 0; index < value.length; index += 1) {
        const descriptor = Object.getOwnPropertyDescriptor(
          value,
          String(index),
        );
        if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) {
          throw new Error(`${label}[${index}] must be a plain data property`);
        }
        visit(descriptor.value, `${label}[${index}]`, depth + 1);
      }
      return;
    }

    if (Object.getPrototypeOf(value) !== Object.prototype)
      throw new Error(`${label} must be a plain object`);
    const keys = Reflect.ownKeys(value);
    if (
      keys.length > MAX_CANDIDATE_CONTAINER_ENTRIES ||
      keys.some((key) => typeof key !== "string")
    ) {
      throw new Error(`${label} must contain plain JSON data`);
    }
    addBytes(2 + Math.max(0, keys.length - 1));
    for (const key of keys as string[]) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) {
        throw new Error(`${label}.${key} must be a plain data property`);
      }
      addJsonStringBytes(key);
      addBytes(1);
      visit(descriptor.value, `${label}.${key}`, depth + 1);
    }
  };

  visit(input, "operations", 0);
}

function parseOperation(input: unknown, index: number): CandidateOperation {
  const label = `operations[${index}]`;
  const value = object(input, label);
  string(value.kind, `${label}.kind`);
  if (!CANDIDATE_KIND_SET.has(value.kind)) {
    throw new Error(`${label} has unknown operation kind "${value.kind}"`);
  }
  switch (value.kind) {
    case "insertNode":
      exact(value, ["kind", "node"], label);
      return { kind: value.kind, node: parseNode(value.node, `${label}.node`) };
    case "placeCandidateRoot":
      exact(value, ["kind", "nodeId", "parentId", "index", "position"], label);
      return {
        kind: value.kind,
        nodeId: declaredId(value.nodeId, `${label}.nodeId`),
        parentId:
          value.parentId === null
            ? null
            : declaredId(value.parentId, `${label}.parentId`),
        index: integer(
          value.index,
          `${label}.index`,
          0,
          Number.MAX_SAFE_INTEGER,
        ),
        position: parsePlacementPosition(value.position, `${label}.position`),
      };
    case "updateComponent":
      exact(value, ["kind", "nodeId", "patch"], label);
      return {
        kind: value.kind,
        nodeId: declaredId(value.nodeId, `${label}.nodeId`),
        patch: parseComponentPatch(value.patch, `${label}.patch`),
      };
    case "insertCollectionItem":
      exact(value, ["kind", "nodeId", "item"], label);
      return {
        kind: value.kind,
        nodeId: declaredId(value.nodeId, `${label}.nodeId`),
        item: parseCollectionItem(value.item, `${label}.item`),
      };
    case "updateCollectionItem":
      exact(value, ["kind", "nodeId", "itemId", "patch"], label);
      return {
        kind: value.kind,
        nodeId: declaredId(value.nodeId, `${label}.nodeId`),
        itemId: declaredId(value.itemId, `${label}.itemId`),
        patch: parseCollectionPatch(value.patch, `${label}.patch`),
      };
    case "removeCollectionItem":
      exact(value, ["kind", "nodeId", "itemId"], label);
      return {
        kind: value.kind,
        nodeId: declaredId(value.nodeId, `${label}.nodeId`),
        itemId: declaredId(value.itemId, `${label}.itemId`),
      };
    case "setTextContent":
      exact(value, ["kind", "nodeId", "document"], label);
      return {
        kind: value.kind,
        nodeId: declaredId(value.nodeId, `${label}.nodeId`),
        document: parseTextDocument(value.document, `${label}.document`),
      };
    case "applyTextMark":
      exact(value, ["kind", "nodeId", "range", "mark"], label);
      return {
        kind: value.kind,
        nodeId: declaredId(value.nodeId, `${label}.nodeId`),
        range: parseTextRange(value.range, `${label}.range`),
        mark: parseTextMark(value.mark, `${label}.mark`),
      };
    case "applyParagraphAttr":
      exact(value, ["kind", "nodeId", "paragraphId", "attr"], label);
      return {
        kind: value.kind,
        nodeId: declaredId(value.nodeId, `${label}.nodeId`),
        paragraphId: nonEmpty(value.paragraphId, `${label}.paragraphId`),
        attr: parseParagraphAttr(value.attr, `${label}.attr`),
      };
    case "applyListKind":
      exact(value, ["kind", "nodeId", "paragraphIds", "listKind"], label);
      return {
        kind: value.kind,
        nodeId: declaredId(value.nodeId, `${label}.nodeId`),
        paragraphIds: uniqueStringArray(
          value.paragraphIds,
          `${label}.paragraphIds`,
          false,
        ),
        listKind: enumeration(
          value.listKind,
          ["none", "bullet", "ordered"],
          `${label}.listKind`,
        ),
      };
    case "createInstance":
      exact(value, ["kind", "nodeId", "componentId"], label);
      return {
        kind: value.kind,
        nodeId: declaredId(value.nodeId, `${label}.nodeId`),
        componentId: declaredId(value.componentId, `${label}.componentId`),
      };
    case "applyToken":
      exact(value, ["kind", "nodeId", "binding"], label);
      return {
        kind: value.kind,
        nodeId: declaredId(value.nodeId, `${label}.nodeId`),
        binding: parseTokenBinding(value.binding, `${label}.binding`),
      };
    case "createTokenSet":
      exact(value, ["kind", "set"], label);
      return { kind: value.kind, set: parseNamedId(value.set, `${label}.set`) };
    case "setToken":
      exact(value, ["kind", "token"], label);
      return {
        kind: value.kind,
        token: parseToken(value.token, `${label}.token`),
      };
    case "createThemeGroup":
      exact(value, ["kind", "themeGroup"], label);
      return {
        kind: value.kind,
        themeGroup: parseNamedId(value.themeGroup, `${label}.themeGroup`),
      };
    case "addTheme":
      exact(value, ["kind", "themeGroupId", "theme"], label);
      return {
        kind: value.kind,
        themeGroupId: declaredId(value.themeGroupId, `${label}.themeGroupId`),
        theme: parseTokenTheme(value.theme, `${label}.theme`),
      };
    case "setActiveTheme":
      exact(value, ["kind", "themeGroupId", "themeId"], label);
      return {
        kind: value.kind,
        themeGroupId: declaredId(value.themeGroupId, `${label}.themeGroupId`),
        themeId: declaredId(value.themeId, `${label}.themeId`),
      };
    default:
      throw new Error(`${label} has unknown operation kind`);
  }
}

function parsePlacementPosition(
  input: unknown,
  label: string,
): PlaceCandidateRootOperation["position"] {
  if (input === null) return null;
  const value = object(input, label);
  exact(value, ["x", "y"], label);
  return {
    x: bounded(value.x, `${label}.x`, -MAX_GEOMETRY_VALUE, MAX_GEOMETRY_VALUE),
    y: bounded(value.y, `${label}.y`, -MAX_GEOMETRY_VALUE, MAX_GEOMETRY_VALUE),
  };
}

function parseNode(input: unknown, label: string): CandidateNodeInput {
  const value = object(input, label);
  exact(value, ["id", "type", "name", "parentId", "components"], label);
  const id = declaredId(value.id, `${label}.id`);
  const name = plainString(value.name, `${label}.name`);
  if (value.parentId !== null) declaredId(value.parentId, `${label}.parentId`);
  const components = object(value.components, `${label}.components`);
  for (const key of Object.keys(components)) {
    if (!NODE_COMPONENT_KEYS.has(key)) {
      throw new Error(`${label}.components contains unknown field "${key}"`);
    }
  }
  if (
    !Object.hasOwn(components, "transform") ||
    !Object.hasOwn(components, "appearance")
  ) {
    throw new Error(`${label}.components requires transform and appearance`);
  }
  const parsed = parseNativeSceneSnapshot({
    schemaVersion: 4,
    nodes: [{ id, type: value.type, name, parentId: null, components }],
    rootIds: [id],
  });
  validateCandidateComponentBounds(
    parsed.nodes[0]!.components as CandidateNodeComponents,
    `${label}.components`,
  );
  return {
    id,
    type: parsed.nodes[0]!.type,
    name,
    parentId: value.parentId as string | null,
    components: parsed.nodes[0]!.components as CandidateNodeComponents,
  };
}

function parseComponentPatch(
  input: unknown,
  label: string,
): CandidateComponentPatch {
  const value = object(input, label);
  const component = enumeration(
    value.component,
    [
      "transform",
      "appearance",
      "children",
      "layoutChild",
      "constraints",
      "layoutGrids",
      "cornerRadius",
      "cornerSmoothing",
      "radialShape",
      "points",
      "arrowheads",
      "image",
      "path",
      "exportSettings",
      "text",
    ],
    `${label}.component`,
  );
  const preservesFractionalTransform = Object.hasOwn(
    value,
    "preserveFractionalTransform",
  );
  exact(
    value,
    preservesFractionalTransform
      ? ["component", "value", "preserveFractionalTransform"]
      : ["component", "value"],
    label,
  );
  if (
    preservesFractionalTransform &&
    (component !== "transform" || value.preserveFractionalTransform !== true)
  ) {
    throw new Error(
      `${label}.preserveFractionalTransform is only valid as true for transform patches`,
    );
  }
  if (component === "text") {
    return {
      component,
      value: parseTextSettings(value.value, `${label}.value`),
    };
  }
  const defaults = createValidationNodeComponents("frame");
  const parsed = parseNativeSceneSnapshot({
    schemaVersion: 4,
    nodes: [
      {
        id: "candidate-component-validation",
        type: "frame",
        name: "Validation",
        parentId: null,
        components: {
          transform: defaults.transform,
          appearance: defaults.appearance,
          [component]: value.value,
        },
      },
    ],
    rootIds: ["candidate-component-validation"],
  });
  validateCandidateComponentBounds(
    { [component]: parsed.nodes[0]!.components[component] },
    `${label}.value`,
  );
  if (component === "transform" && preservesFractionalTransform) {
    return {
      component: "transform",
      value: parsed.nodes[0]!.components.transform,
      preserveFractionalTransform: true,
    };
  }
  return {
    component,
    value: parsed.nodes[0]!.components[component] as never,
  } as CandidateComponentPatch;
}

function parseTextSettings(
  input: unknown,
  label: string,
): CandidateTextSettings {
  const value = object(input, label);
  exact(
    value,
    [
      "autoResize",
      "verticalAlign",
      "textTruncation",
      "maxLines",
      "leadingTrim",
      "hangingPunctuation",
      "hangingList",
    ],
    label,
  );
  const maxLines = value.maxLines;
  if (maxLines !== null)
    integer(maxLines, `${label}.maxLines`, 1, MAX_TEXT_LINES);
  return {
    autoResize: enumeration(
      value.autoResize,
      ["fixed", "auto-height", "auto-width", "auto-both"],
      `${label}.autoResize`,
    ),
    verticalAlign: enumeration(
      value.verticalAlign,
      ["top", "middle", "bottom"],
      `${label}.verticalAlign`,
    ),
    textTruncation: enumeration(
      value.textTruncation,
      ["none", "ending"],
      `${label}.textTruncation`,
    ),
    maxLines: maxLines as number | null,
    leadingTrim: enumeration(
      value.leadingTrim,
      ["none", "cap-height"],
      `${label}.leadingTrim`,
    ),
    hangingPunctuation: boolean(
      value.hangingPunctuation,
      `${label}.hangingPunctuation`,
    ),
    hangingList: boolean(value.hangingList, `${label}.hangingList`),
  };
}

function parseCollectionItem(
  input: unknown,
  label: string,
): CandidateCollectionItem {
  const value = object(input, label);
  exact(value, ["id", "collection", "value"], label);
  const id = declaredId(value.id, `${label}.id`);
  const collection = enumeration(
    value.collection,
    COLLECTION_KEYS,
    `${label}.collection`,
  );
  switch (collection) {
    case "fills":
      return parseCollectionItemFor(id, collection, value.value, label);
    case "strokes":
      return parseCollectionItemFor(id, collection, value.value, label);
    case "effects":
      return parseCollectionItemFor(id, collection, value.value, label);
    default:
      return assertNeverCollection(collection);
  }
}

function parseCollectionItemFor<K extends CollectionKey>(
  id: string,
  collection: K,
  input: unknown,
  label: string,
): {
  readonly id: string;
  readonly collection: K;
  readonly value: CollectionItem<K>;
} {
  const parsedValue = validateCollectionValue(collection, input, label);
  if (parsedValue.referenceId !== id) {
    throw new Error(`${label}.value.referenceId must equal item id`);
  }
  return { id, collection, value: parsedValue };
}

function parseCollectionPatch(
  input: unknown,
  label: string,
): CandidateCollectionItemPatch {
  const value = object(input, label);
  exact(value, ["collection", "value"], label);
  const collection = enumeration(
    value.collection,
    COLLECTION_KEYS,
    `${label}.collection`,
  );
  switch (collection) {
    case "fills":
      return parseCollectionPatchFor(collection, value.value, label);
    case "strokes":
      return parseCollectionPatchFor(collection, value.value, label);
    case "effects":
      return parseCollectionPatchFor(collection, value.value, label);
    default:
      return assertNeverCollection(collection);
  }
}

function parseCollectionPatchFor<K extends CollectionKey>(
  collection: K,
  input: unknown,
  label: string,
): CandidateCollectionValue<K> {
  return {
    collection,
    value: validateCollectionValue(collection, input, label),
  };
}

function assertNeverCollection(collection: never): never {
  throw new Error(`Unhandled collection: ${String(collection)}`);
}

function validateCollectionValue<K extends CollectionKey>(
  collection: K,
  input: unknown,
  label: string,
): CollectionItem<K> {
  const defaults = createValidationNodeComponents("frame");
  const parsed = parseNativeSceneSnapshot({
    schemaVersion: 4,
    nodes: [
      {
        id: "candidate-collection-validation",
        type: "frame",
        name: "Validation",
        parentId: null,
        components: {
          transform: defaults.transform,
          appearance: defaults.appearance,
          [collection]: { [collection]: [input] },
        },
      },
    ],
    rootIds: ["candidate-collection-validation"],
  });
  const component = parsed.nodes[0]!.components[collection];
  const parsedValue = (
    component as unknown as Record<K, readonly CollectionItem<K>[]>
  )[collection][0]!;
  validateCollectionBounds(collection, parsedValue, `${label}.value`);
  return parsedValue;
}

function parseTextDocument(
  input: unknown,
  label: string,
): CandidateTextDocument {
  const value = object(input, label);
  exact(value, ["paragraphs"], label);
  if (!Array.isArray(value.paragraphs) || value.paragraphs.length === 0) {
    throw new Error(`${label}.paragraphs must be a non-empty array`);
  }
  if (value.paragraphs.length > MAX_ARRAY_LENGTH)
    throw new Error(`${label}.paragraphs is too large`);
  let total = 0;
  const seen = new Set<string>();
  const paragraphs = value.paragraphs.map((entry, index) => {
    const paragraphLabel = `${label}.paragraphs[${index}]`;
    const paragraph = object(entry, paragraphLabel);
    exact(paragraph, ["id", "text"], paragraphLabel);
    const id = nonEmpty(paragraph.id, `${paragraphLabel}.id`);
    assertCanonicalParagraphId(id, index, `${paragraphLabel}.id`);
    if (seen.has(id))
      throw new Error(`${label} has duplicate paragraph id "${id}"`);
    seen.add(id);
    const text = plainString(
      paragraph.text,
      `${paragraphLabel}.text`,
      MAX_TEXT_LENGTH,
    );
    total += text.length;
    if (total > MAX_TEXT_LENGTH) throw new Error(`${label} text is too large`);
    return { id, text };
  });
  return { paragraphs };
}

function parseTextRange(input: unknown, label: string): CandidateTextRange {
  const value = object(input, label);
  exact(value, ["paragraphId", "from", "to"], label);
  const from = integer(value.from, `${label}.from`, 0, MAX_TEXT_LENGTH);
  const to = integer(value.to, `${label}.to`, 0, MAX_TEXT_LENGTH);
  if (to < from)
    throw new Error(`${label}.to must be greater than or equal to from`);
  return {
    paragraphId: nonEmpty(value.paragraphId, `${label}.paragraphId`),
    from,
    to,
  };
}

function parseTextMark(input: unknown, label: string): CandidateTextMark {
  const value = object(input, label);
  exact(value, ["type", "value", "tokenRef"], label);
  const type = enumeration(
    value.type,
    [
      "fontSize",
      "fontFamily",
      "fontWeight",
      "fontStyle",
      "color",
      "lineHeight",
      "letterSpacing",
      "textDecoration",
      "textCase",
      "textDecorationStyle",
      "textDecorationOffset",
      "textDecorationThickness",
      "textDecorationColor",
      "textDecorationSkipInk",
      "hyperlink",
    ],
    `${label}.type`,
  );
  if (value.tokenRef !== null)
    nonEmpty(value.tokenRef, `${label}.tokenRef`);
  validateMarkViaNativeText(
    type,
    value.value,
    value.tokenRef as string | null,
    label,
  );
  validateTextMarkBounds(type, value.value, `${label}.value`);
  return {
    type,
    value: cloneJson(value.value),
    tokenRef: value.tokenRef as string | null,
  } as CandidateTextMark;
}

function validateMarkViaNativeText(
  type: CandidateTextMark["type"],
  value: unknown,
  tokenRef: string | null,
  label: string,
): void {
  const defaults = createValidationNodeComponents("text");
  let doc: ReturnType<typeof textFragmentToPmJson>;
  try {
    doc = textFragmentToPmJson(
      buildTextDocFragment([
        {
          runs: [
            { text: "x", marks: [{ type, attrs: { value, tokenRef } }] },
          ],
        },
      ]),
    );
  } catch (cause) {
    throw new Error(`${label}.value is invalid for ${type}`, { cause });
  }
  parseNativeSceneSnapshot({
    schemaVersion: 4,
    nodes: [
      {
        id: "candidate-mark-validation",
        type: "text",
        name: "Validation",
        parentId: null,
        components: {
          transform: defaults.transform,
          appearance: defaults.appearance,
          text: {
            autoResize: "fixed",
            verticalAlign: "top",
            textTruncation: "none",
            maxLines: null,
            leadingTrim: "none",
            hangingPunctuation: false,
            hangingList: false,
            doc,
          },
        },
      },
    ],
    rootIds: ["candidate-mark-validation"],
  });
  void label;
}

function parseParagraphAttr(
  input: unknown,
  label: string,
): CandidateParagraphAttr {
  const value = object(input, label);
  exact(value, ["type", "value"], label);
  const type = enumeration(
    value.type,
    ["textAlign", "paragraphSpacing", "paragraphIndent"],
    `${label}.type`,
  );
  if (type === "textAlign") {
    return {
      type,
      value: enumeration(
        value.value,
        ["left", "center", "right", "justify"],
        `${label}.value`,
      ),
    };
  }
  return {
    type,
    value: bounded(
      value.value,
      `${label}.value`,
      type === "paragraphIndent" ? -MAX_GEOMETRY_VALUE : 0,
      MAX_GEOMETRY_VALUE,
    ),
  };
}

function parseTokenBinding(
  input: unknown,
  label: string,
): CandidateTokenBinding {
  const value = object(input, label);
  exact(value, ["setId", "path", "target"], label);
  return {
    setId: declaredId(value.setId, `${label}.setId`),
    path: nonEmpty(value.path, `${label}.path`),
    target: parseBindingTarget(value.target, `${label}.target`),
  };
}

function parseBindingTarget(
  input: unknown,
  label: string,
): PropertySourceTarget {
  const value = object(input, label);
  const kind = enumeration(
    value.kind,
    [
      "transform",
      "appearance",
      "appearance-visibility",
      "fill",
      "stroke",
      "effect",
      "cornerRadius",
      "text",
      "layout",
      "borderSide",
      "composite",
    ],
    `${label}.kind`,
  );
  switch (kind) {
    case "composite":
      exact(value, ["kind", "property"], label);
      return {
        kind,
        property: enumeration(
          value.property,
          ["text.typography", "effect.boxShadow", "border.all"],
          `${label}.property`,
        ),
      };
    case "transform":
      exact(value, ["kind", "field"], label);
      return {
        kind,
        field: enumeration(
          value.field,
          [
            "width",
            "height",
            "x",
            "y",
            "rotation",
            "minWidth",
            "maxWidth",
            "minHeight",
            "maxHeight",
          ],
          `${label}.field`,
        ),
      };
    case "appearance":
      exact(value, ["kind", "field"], label);
      return {
        kind,
        field: enumeration(value.field, ["opacity"], `${label}.field`),
      };
    case "appearance-visibility":
      exact(value, ["kind"], label);
      return { kind };
    case "fill":
      exact(value, ["kind", "fillKey", "field"], label);
      return {
        kind,
        fillKey: nonEmpty(value.fillKey, `${label}.fillKey`),
        field: enumeration(value.field, ["paint", "opacity"], `${label}.field`),
      };
    case "stroke":
      exact(value, ["kind", "strokeKey", "field"], label);
      return {
        kind,
        strokeKey: nonEmpty(value.strokeKey, `${label}.strokeKey`),
        field: enumeration(
          value.field,
          ["paint", "opacity", "width", "style"],
          `${label}.field`,
        ),
      };
    case "effect":
      exact(value, ["kind", "effectKey", "field"], label);
      return {
        kind,
        effectKey: nonEmpty(value.effectKey, `${label}.effectKey`),
        field: enumeration(
          value.field,
          [
            "type",
            "color",
            "radius",
            "offsetX",
            "offsetY",
            "spread",
            "blendMode",
          ],
          `${label}.field`,
        ),
      };
    case "cornerRadius":
      exact(value, ["kind", "field"], label);
      return {
        kind,
        field: enumeration(
          value.field,
          ["all", "topLeft", "topRight", "bottomRight", "bottomLeft"],
          `${label}.field`,
        ),
      };
    case "text":
      exact(value, ["kind", "field"], label);
      return {
        kind,
        field: enumeration(
          value.field,
          [
            "fontFamily",
            "fontSize",
            "fontWeight",
            "lineHeight",
            "letterSpacing",
            "textCase",
            "textDecoration",
            "paragraphSpacing",
            "paragraphIndent",
            "content",
          ],
          `${label}.field`,
        ),
      };
    case "layout":
      exact(value, ["kind", "field"], label);
      return {
        kind,
        field: enumeration(
          value.field,
          ["paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "gap", "counterAxisSpacing"],
          `${label}.field`,
        ),
      };
    case "borderSide":
      exact(value, ["kind", "side", "aspect"], label);
      return {
        kind,
        side: enumeration(
          value.side,
          ["top", "right", "bottom", "left"],
          `${label}.side`,
        ),
        aspect: enumeration(
          value.aspect,
          ["color", "width"],
          `${label}.aspect`,
        ),
      };
  }
}

function parseNamedId(
  input: unknown,
  label: string,
): CandidateTokenSetInput {
  const value = object(input, label);
  exact(value, ["id", "name"], label);
  return {
    id: declaredId(value.id, `${label}.id`),
    name: nonEmpty(value.name, `${label}.name`),
  };
}

function parseToken(input: unknown, label: string): CandidateTokenInput {
  const value = object(input, label);
  exact(value, ["setId", "path", "definition"], label);
  const setId = declaredId(value.setId, `${label}.setId`);
  const path = nonEmpty(value.path, `${label}.path`);
  const definition = object(value.definition, `${label}.definition`);
  hashNativeSceneResourceEntry("token-set", {
    id: "candidate-token-validation",
    name: "validation",
    tokens: { [path]: definition },
  });
  return {
    setId,
    path,
    definition: cloneJson(definition) as unknown as Token,
  };
}

function parseTokenTheme(
  input: unknown,
  label: string,
): CandidateTokenThemeInput {
  const value = object(input, label);
  exact(value, ["id", "name", "groupId", "sets"], label);
  declaredId(value.id, `${label}.id`);
  hashNativeSceneResourceEntry("theme", {
    id: value.id,
    name: value.name,
    themeGroupId: value.groupId,
    tokenSetStatuses: Array.isArray(value.sets)
      ? value.sets.map((selected) => {
          const entry = object(selected, `${label}.sets`);
          exact(entry, ['setId', 'status'], `${label}.sets`);
          return {
            tokenSetId: entry.setId,
            status: entry.status === "source" ? "reference-only" : entry.status,
          };
        })
      : value.sets,
  });
  return cloneJson(value) as unknown as CandidateTokenThemeInput;
}

function validateCandidateComponentBounds(
  components: Partial<CandidateNodeComponents>,
  label: string,
): void {
  const transform = components.transform;
  if (transform) {
    bounded(transform.width, `${label}.transform.width`, 0, MAX_GEOMETRY_VALUE);
    bounded(
      transform.height,
      `${label}.transform.height`,
      0,
      MAX_GEOMETRY_VALUE,
    );
    bounded(
      transform.x,
      `${label}.transform.x`,
      -MAX_GEOMETRY_VALUE,
      MAX_GEOMETRY_VALUE,
    );
    bounded(
      transform.y,
      `${label}.transform.y`,
      -MAX_GEOMETRY_VALUE,
      MAX_GEOMETRY_VALUE,
    );
    bounded(
      transform.rotation,
      `${label}.transform.rotation`,
      -MAX_GEOMETRY_VALUE,
      MAX_GEOMETRY_VALUE,
    );
  }
  if (components.appearance) {
    bounded(components.appearance.opacity, `${label}.appearance.opacity`, 0, 1);
  }
  components.fills?.fills.forEach((value, index) =>
    validateCollectionBounds("fills", value, `${label}.fills.fills[${index}]`),
  );
  components.strokes?.strokes.forEach((value, index) =>
    validateCollectionBounds(
      "strokes",
      value,
      `${label}.strokes.strokes[${index}]`,
    ),
  );
  components.effects?.effects.forEach((value, index) =>
    validateCollectionBounds(
      "effects",
      value,
      `${label}.effects.effects[${index}]`,
    ),
  );
  const layout = components.children?.flexLayout;
  if (layout) {
    bounded(
      layout.distribution.gap,
      `${label}.children.flexLayout.distribution.gap`,
      -MAX_GEOMETRY_VALUE,
      MAX_GEOMETRY_VALUE,
    );
    if (layout.counterAxis.gap !== undefined) {
      bounded(
        layout.counterAxis.gap,
        `${label}.children.flexLayout.counterAxis.gap`,
        -MAX_GEOMETRY_VALUE,
        MAX_GEOMETRY_VALUE,
      );
    }
    for (const field of ["top", "right", "bottom", "left"] as const) {
      bounded(
        layout.padding[field],
        `${label}.children.flexLayout.padding.${field}`,
        0,
        MAX_GEOMETRY_VALUE,
      );
    }
  }
  const layoutChild = components.layoutChild;
  if (layoutChild) {
    for (const axis of ["horizontal", "vertical"] as const) {
      const bounds = layoutChild.bounds[axis];
      if (bounds.min !== undefined)
        bounded(
          bounds.min,
          `${label}.layoutChild.bounds.${axis}.min`,
          0,
          MAX_GEOMETRY_VALUE,
        );
      if (bounds.max !== undefined)
        bounded(
          bounds.max,
          `${label}.layoutChild.bounds.${axis}.max`,
          0,
          MAX_GEOMETRY_VALUE,
        );
      if (
        bounds.min !== undefined &&
        bounds.max !== undefined &&
        bounds.min > bounds.max
      ) {
        throw new Error(
          `${label}.layoutChild.bounds.${axis} min must not exceed max`,
        );
      }
    }
  }
  components.layoutGrids?.grids.forEach((grid, index) => {
    const gridLabel = `${label}.layoutGrids.grids[${index}]`;
    integer(grid.count, `${gridLabel}.count`, 1, MAX_ARRAY_LENGTH);
    for (const field of ["size", "gutter", "margin"] as const) {
      bounded(grid[field], `${gridLabel}.${field}`, 0, MAX_GEOMETRY_VALUE);
    }
  });
  if (components.cornerRadius) {
    // A corner radius is uniform or per-corner; bound every corner it carries
    // rather than a single scalar radius.
    const radius = components.cornerRadius.cornerRadius;
    if (radius.kind === "uniform") {
      bounded(
        radius.value,
        `${label}.cornerRadius.cornerRadius.value`,
        0,
        MAX_GEOMETRY_VALUE,
      );
    } else {
      for (const corner of CORNER_KEYS) {
        bounded(
          radius.values[corner],
          `${label}.cornerRadius.cornerRadius.values.${corner}`,
          0,
          MAX_GEOMETRY_VALUE,
        );
      }
    }
  }
  if (components.cornerSmoothing) {
    bounded(
      components.cornerSmoothing.cornerSmoothing,
      `${label}.cornerSmoothing.cornerSmoothing`,
      0,
      1,
    );
  }
  if (components.image?.tileScale !== undefined) {
    bounded(
      components.image.tileScale,
      `${label}.image.tileScale`,
      Number.MIN_VALUE,
      MAX_GEOMETRY_VALUE,
    );
  }
  components.image?.cropTransform?.forEach((value, index) =>
    bounded(
      value,
      `${label}.image.cropTransform[${index}]`,
      -MAX_GEOMETRY_VALUE,
      MAX_GEOMETRY_VALUE,
    ),
  );
  components.points?.points.forEach((point, pointIndex) =>
    point.forEach((value, coordinateIndex) =>
      bounded(
        value,
        `${label}.points.points[${pointIndex}][${coordinateIndex}]`,
        -MAX_GEOMETRY_VALUE,
        MAX_GEOMETRY_VALUE,
      ),
    ),
  );
  components.path?.subPaths.forEach((subPath, subPathIndex) =>
    subPath.vertices.forEach((vertex, vertexIndex) => {
      const vertexLabel = `${label}.path.subPaths[${subPathIndex}].vertices[${vertexIndex}]`;
      bounded(
        vertex.x,
        `${vertexLabel}.x`,
        -MAX_GEOMETRY_VALUE,
        MAX_GEOMETRY_VALUE,
      );
      bounded(
        vertex.y,
        `${vertexLabel}.y`,
        -MAX_GEOMETRY_VALUE,
        MAX_GEOMETRY_VALUE,
      );
      for (const [handleName, handle] of [
        ["handleIn", vertex.handleIn],
        ["handleOut", vertex.handleOut],
      ] as const) {
        if (!handle) continue;
        bounded(
          handle.x,
          `${vertexLabel}.${handleName}.x`,
          -MAX_GEOMETRY_VALUE,
          MAX_GEOMETRY_VALUE,
        );
        bounded(
          handle.y,
          `${vertexLabel}.${handleName}.y`,
          -MAX_GEOMETRY_VALUE,
          MAX_GEOMETRY_VALUE,
        );
      }
    }),
  );
  components.exportSettings?.settings.forEach((setting, index) => {
    const settingLabel = `${label}.exportSettings.settings[${index}]`;
    bounded(
      setting.scale,
      `${settingLabel}.scale`,
      Number.MIN_VALUE,
      MAX_GEOMETRY_VALUE,
    );
    // Resource ceilings are counts (bytes / device pixels / milliseconds), not
    // geometry, so they carry the safe-integer ceiling rather than the geometry
    // one. An absurdly large ceiling is inert — equivalent to the default — so
    // the constraint that matters is finite and non-negative.
    for (const limit of ["maxBytes", "maxPixels", "maxMs"] as const) {
      const value = setting.limits?.[limit];
      if (value !== undefined) {
        bounded(
          value,
          `${settingLabel}.limits.${limit}`,
          0,
          Number.MAX_SAFE_INTEGER,
        );
      }
    }
  });
}

type CollectionBoundsValidators = {
  [K in CollectionKey]: (value: CollectionItem<K>, label: string) => void;
};

const COLLECTION_BOUNDS_VALIDATORS = {
  fills: validateFillBounds,
  strokes: validateStrokeBounds,
  effects: validateEffectBounds,
} satisfies CollectionBoundsValidators;

function validateCollectionBounds<K extends CollectionKey>(
  collection: K,
  value: CollectionItem<K>,
  label: string,
): void {
  const validate = COLLECTION_BOUNDS_VALIDATORS[collection] as (
    value: CollectionItem<K>,
    label: string,
  ) => void;
  validate(value, label);
}

function validateFillBounds(fill: Fill, label: string): void {
  bounded(fill.opacity, `${label}.opacity`, 0, 1);
  validatePaintBounds(fill.paint, `${label}.paint`);
}

function validateStrokeBounds(stroke: Stroke, label: string): void {
  bounded(stroke.opacity, `${label}.opacity`, 0, 1);
  // A stroke weight is uniform or per-side; bound every side it carries
  // rather than a single scalar width.
  const weight = stroke.weight;
  if (weight.kind === "uniform") {
    bounded(weight.value, `${label}.weight.value`, 0, MAX_GEOMETRY_VALUE);
  } else {
    for (const side of SIDE_KEYS) {
      bounded(
        weight.values[side],
        `${label}.weight.values.${side}`,
        0,
        MAX_GEOMETRY_VALUE,
      );
    }
  }
  stroke.dashPattern?.forEach((entry, index) =>
    bounded(entry, `${label}.dashPattern[${index}]`, 0, MAX_GEOMETRY_VALUE),
  );
  if (stroke.dashOffset !== undefined) {
    bounded(
      stroke.dashOffset,
      `${label}.dashOffset`,
      -MAX_GEOMETRY_VALUE,
      MAX_GEOMETRY_VALUE,
    );
  }
  validatePaintBounds(stroke.paint, `${label}.paint`);
}

function validateEffectBounds(effect: Effect, label: string): void {
  bounded(effect.radius, `${label}.radius`, 0, MAX_GEOMETRY_VALUE);
  if (effect.spread !== undefined) {
    bounded(
      effect.spread,
      `${label}.spread`,
      -MAX_GEOMETRY_VALUE,
      MAX_GEOMETRY_VALUE,
    );
  }
  if (effect.offset) {
    bounded(
      effect.offset.x,
      `${label}.offset.x`,
      -MAX_GEOMETRY_VALUE,
      MAX_GEOMETRY_VALUE,
    );
    bounded(
      effect.offset.y,
      `${label}.offset.y`,
      -MAX_GEOMETRY_VALUE,
      MAX_GEOMETRY_VALUE,
    );
  }
}

function validatePaintBounds(paint: Fill["paint"], label: string): void {
  if (paint.type === "solid") return;
  if (paint.type === "image") {
    // The snapshot codec already pins the SHAPE and the knobs whose range the
    // type states (`adjustments` ∈ [-1, 1], `tileScale` > 0). What it cannot
    // state is a ceiling, so the geometry bound is applied here — the same
    // treatment a gradient's transform gets below.
    if (paint.tileScale !== undefined) {
      bounded(
        paint.tileScale,
        `${label}.tileScale`,
        Number.MIN_VALUE,
        MAX_GEOMETRY_VALUE,
      );
    }
    paint.cropTransform?.forEach((value, index) =>
      bounded(
        value,
        `${label}.cropTransform[${index}]`,
        -MAX_GEOMETRY_VALUE,
        MAX_GEOMETRY_VALUE,
      ),
    );
    return;
  }
  if ("angle" in paint) bounded(paint.angle, `${label}.angle`, 0, 360);
  if ("center" in paint) {
    bounded(paint.center.x, `${label}.center.x`, 0, 1);
    bounded(paint.center.y, `${label}.center.y`, 0, 1);
  }
  if ("radius" in paint) {
    bounded(paint.radius.x, `${label}.radius.x`, 0, MAX_GEOMETRY_VALUE);
    bounded(paint.radius.y, `${label}.radius.y`, 0, MAX_GEOMETRY_VALUE);
  }
  paint.transform?.forEach((value, index) =>
    bounded(
      value,
      `${label}.transform[${index}]`,
      -MAX_GEOMETRY_VALUE,
      MAX_GEOMETRY_VALUE,
    ),
  );
}

function validateTextMarkBounds(
  type: CandidateTextMark["type"],
  value: unknown,
  label: string,
): void {
  if (type === "fontSize") {
    bounded(value, label, Number.MIN_VALUE, MAX_TEXT_LENGTH);
    return;
  }
  if (type === "fontWeight") {
    bounded(value, label, 1, 1_000);
    return;
  }
  if (type === "lineHeight" || type === "letterSpacing") {
    const metric = value as { readonly unit: string; readonly value?: number };
    if (metric.unit !== "auto") {
      bounded(
        metric.value,
        `${label}.value`,
        type === "letterSpacing" ? -MAX_TEXT_LENGTH : 0,
        MAX_TEXT_LENGTH,
      );
    }
    return;
  }
  if (type === "textDecorationOffset" && value !== null) {
    bounded(value, label, -MAX_TEXT_LENGTH, MAX_TEXT_LENGTH);
    return;
  }
  if (type === "textDecorationThickness" && value !== null) {
    bounded(value, label, 0, MAX_TEXT_LENGTH);
  }
}

function assertCanonicalParagraphId(
  id: string,
  index: number,
  label: string,
): void {
  const compact = /^p-([1-9]\d*)$/.exec(id);
  if (compact && Number(compact[1]) === index + 1) return;
  const scoped = /:paragraph:(\d+)$/.exec(id);
  if (scoped && Number(scoped[1]) === index) return;
  throw new Error(`${label} must be canonical for paragraph index ${index}`);
}

function object(input: unknown, label: string): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error(`${label} must be an object`);
  }
  return input as Record<string, unknown>;
}

function exact(
  input: Record<string, unknown>,
  keys: readonly string[],
  label: string,
): void {
  const allowed = new Set(keys);
  for (const key of Object.keys(input)) {
    if (!allowed.has(key))
      throw new Error(`${label} contains unknown field "${key}"`);
  }
  for (const key of keys) {
    if (!Object.hasOwn(input, key))
      throw new Error(`${label}.${key} is required`);
  }
}

function string(input: unknown, label: string): asserts input is string {
  if (typeof input !== "string") throw new Error(`${label} must be a string`);
}

function plainString(
  input: unknown,
  label: string,
  max = MAX_STRING_LENGTH,
): string {
  string(input, label);
  if (input.length > max) throw new Error(`${label} is too long`);
  return input;
}

function nonEmpty(input: unknown, label: string): string {
  const value = plainString(input, label);
  if (value.length === 0) throw new Error(`${label} must be non-empty`);
  return value;
}

/**
 * Identifiers a candidate DECLARES or REFERENCES. Beyond `nonEmpty`, these
 * reject the object-prototype key names: consumers legitimately index the
 * batch's id maps by candidate id (`result.candidateToNativeId[id]`), and an id
 * that collides with a prototype member turns such a lookup into an inherited
 * value rather than a missing entry. The maps are also built prototype-less, so
 * this is defence in depth on a boundary that hands ids back to callers.
 */
const RESERVED_ID_NAMES = new Set(["__proto__", "constructor", "prototype"]);

function declaredId(input: unknown, label: string): string {
  const value = nonEmpty(input, label);
  if (RESERVED_ID_NAMES.has(value)) {
    throw new Error(`${label} must not be the reserved name "${value}"`);
  }
  return value;
}

function finite(input: unknown, label: string): number {
  if (typeof input !== "number" || !Number.isFinite(input)) {
    throw new Error(`${label} must be a finite number`);
  }
  return input;
}

function bounded(
  input: unknown,
  label: string,
  min: number,
  max: number,
): number {
  const value = finite(input, label);
  if (value < min || value > max) {
    throw new Error(`${label} must be in range [${min}, ${max}]`);
  }
  return value;
}

function integer(
  input: unknown,
  label: string,
  min: number,
  max: number,
): number {
  const value = finite(input, label);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${label} must be an integer in range [${min}, ${max}]`);
  }
  return value;
}

function boolean(input: unknown, label: string): boolean {
  if (typeof input !== "boolean") throw new Error(`${label} must be a boolean`);
  return input;
}

function enumeration<const Value extends string>(
  input: unknown,
  values: readonly Value[],
  label: string,
): Value {
  if (typeof input !== "string" || !values.includes(input as Value)) {
    throw new Error(`${label} is invalid`);
  }
  return input as Value;
}

function uniqueStringArray(
  input: unknown,
  label: string,
  allowEmpty: boolean,
): readonly string[] {
  if (!Array.isArray(input) || (!allowEmpty && input.length === 0)) {
    throw new Error(`${label} must be a non-empty array`);
  }
  if (input.length > MAX_ARRAY_LENGTH) throw new Error(`${label} is too large`);
  const seen = new Set<string>();
  return input.map((entry, index) => {
    const value = nonEmpty(entry, `${label}[${index}]`);
    if (seen.has(value))
      throw new Error(`${label} contains duplicate "${value}"`);
    seen.add(value);
    return value;
  });
}

function cloneJson<T>(value: T): T {
  return structuredClone(value);
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>))
      deepFreeze(child);
  }
  return value;
}
