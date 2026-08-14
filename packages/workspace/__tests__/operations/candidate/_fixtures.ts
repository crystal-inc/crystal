import type { BaseNode } from "@repo/engine/nodes";
import { createNativeSceneResourceBundle } from "@repo/engine/serialization";
import { createTestNode as createNode } from "@repo/engine/testing";
import type {
  Variable,
  VariableId,
  VariableSet,
} from "@repo/engine/variables";
import { identityKeyedVariableSet } from "../../../src/snapshots/variableSetResourceShape";
import type { CandidateOperation } from "../../../src/operations/candidate/candidateOperation";
import { createCandidateImmutableResourceContext } from "../../../src/operations/candidate/applyCandidateOperations";

/**
 * Build a store-ready `VariableSet` from the path-keyed shape a resource
 * bundle speaks. The store is identity-keyed, so each path gets a derived,
 * deterministic id — the same conversion `createWorkspaceFromNativeSnapshot`
 * performs, with readable ids instead of allocated ones.
 */
export function variableSetFromPaths(
  id: string,
  name: string,
  variablesByPath: Readonly<Record<string, Variable>>,
): VariableSet {
  return identityKeyedVariableSet(
    id,
    name,
    variablesByPath,
    Object.keys(variablesByPath).map((path) => `${id}:${path}` as VariableId),
  );
}

export function candidateNode(
  id: string,
  type: BaseNode["type"] = "rect",
  parentId: string | null = null,
): Extract<CandidateOperation, { kind: "insertNode" }>["node"] {
  const node = createNode(type);
  const {
    text: _text,
    componentSet: _componentSet,
    componentVariant: _componentVariant,
    componentLayer: _componentLayer,
    instance: _instance,
    instanceOverrides: _instanceOverrides,
    componentPropertyDefs: _componentPropertyDefs,
    componentPropertyRefs: _componentPropertyRefs,
    componentProperties: _componentProperties,
    valueSources: _valueSources,
    variableModeOverrides: _variableModeOverrides,
    ...components
  } = node.components;
  return {
    id,
    type,
    name: node.name,
    parentId,
    components: structuredClone(components),
  };
}

export function candidateOperationExamples(): CandidateOperation[] {
  return [
    { kind: "insertNode", node: candidateNode("node-1") },
    {
      kind: "updateComponent",
      nodeId: "node-1",
      patch: {
        component: "transform",
        value: { x: 1, y: 2, width: 30, height: 40, rotation: 5 },
      },
    },
    {
      kind: "insertCollectionItem",
      nodeId: "node-1",
      item: {
        id: "fill-1",
        collection: "fills",
        value: {
          referenceId: "fill-1",
          paint: { type: "solid", color: { r: 1, g: 0, b: 0, a: 1 } },
          opacity: 1,
          visible: true,
        },
      },
    },
    {
      kind: "updateCollectionItem",
      nodeId: "node-1",
      itemId: "fill-1",
      patch: {
        collection: "fills",
        value: {
          referenceId: "fill-1",
          paint: { type: "solid", color: { r: 0, g: 1, b: 0, a: 1 } },
          opacity: 0.5,
          visible: true,
        },
      },
    },
    { kind: "removeCollectionItem", nodeId: "node-1", itemId: "fill-1" },
    {
      kind: "setTextContent",
      nodeId: "node-1",
      document: { paragraphs: [{ id: "p-1", text: "Hello" }] },
    },
    {
      kind: "applyTextMark",
      nodeId: "node-1",
      range: { paragraphId: "p-1", from: 0, to: 5 },
      mark: { type: "fontSize", value: 16, variableRef: null },
    },
    {
      kind: "applyParagraphAttr",
      nodeId: "node-1",
      paragraphId: "p-1",
      attr: { type: "textAlign", value: "center" },
    },
    {
      kind: "applyListKind",
      nodeId: "node-1",
      paragraphIds: ["p-1"],
      listKind: "bullet",
    },
    {
      kind: "createInstance",
      nodeId: "instance-1",
      componentId: "component-1",
    },
    {
      kind: "applyVariable",
      nodeId: "node-1",
      binding: {
        setId: "set-1",
        path: "brand",
        target: { kind: "fill", fillKey: "fill-1", field: "paint" },
      },
    },
    { kind: "createVariableSet", set: { id: "set-1", name: "theme" } },
    {
      kind: "setVariable",
      variable: {
        setId: "set-1",
        path: "brand",
        definition: {
          name: "brand",
          type: "color",
          value: { type: "color", source: "#ff0000" },
        },
      },
    },
    {
      kind: "createVariableCollection",
      collection: { id: "collection-1", name: "Theme" },
    },
    {
      kind: "addVariableMode",
      collectionId: "collection-1",
      mode: {
        id: "mode-1",
        name: "Light",
        group: "theme",
        selectedSets: [{ setId: "set-1", status: "enabled" }],
      },
    },
    {
      kind: "setActiveVariableMode",
      collectionId: "collection-1",
      modeId: "mode-1",
    },
    {
      kind: "placeCandidateRoot",
      nodeId: "node-1",
      parentId: null,
      index: 0,
      position: { x: 10, y: -20 },
    },
  ];
}

export const EMPTY_RESOURCE_BUNDLE = createNativeSceneResourceBundle({
  schemaVersion: 1,
  fonts: [],
  images: [],
  variableSets: [],
  variableModes: [],
  variableCollections: [],
  activeVariableModes: [],
});

export const EMPTY_CONTEXT = createCandidateImmutableResourceContext({
  snapshot: { schemaVersion: 3, nodes: [], rootIds: [] },
  resources: EMPTY_RESOURCE_BUNDLE,
});
