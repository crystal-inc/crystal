import * as Y from 'yjs';
import { prosemirrorJSONToYXmlFragment, yXmlFragmentToProsemirrorJSON } from 'y-prosemirror';
import type { BaseNode, NodeComponents } from './types';
import type { Paint } from '@repo/paint';
import { textSchema } from './text/schema';

export function clonePaint(paint: Paint): Paint {
  if (paint.type === 'solid') {
    return { type: 'solid', color: { ...paint.color } };
  }
  if (paint.type === 'image') {
    // Image paints are flat handles (imageHash + scaleMode) with no nested
    // color data — a shallow copy is a full clone.
    return { ...paint };
  }
  return {
    ...paint,
    stops: paint.stops.map((s) => ({ ...s, color: { ...s.color } })),
  } as Paint;
}

export function cloneNode(node: BaseNode): BaseNode {
  const c = node.components;
  const components: NodeComponents = {
    transform: { ...c.transform },
    appearance: { ...c.appearance },
  };

  if (c.fills) {
    components.fills = {
      fills: c.fills.fills.map((f) => ({ ...f, paint: clonePaint(f.paint) })),
    };
  }
  if (c.strokes) {
    components.strokes = {
      strokes: c.strokes.strokes.map((s) => ({ ...s, paint: clonePaint(s.paint) })),
    };
  }
  if (c.cornerRadius) {
    const cr = c.cornerRadius.cornerRadius;
    components.cornerRadius = {
      cornerRadius: Array.isArray(cr) ? ([...cr] as [number, number, number, number]) : cr,
    };
  }
  if (c.cornerSmoothing) {
    components.cornerSmoothing = { ...c.cornerSmoothing };
  }
  if (c.children) {
    components.children = { ...c.children };
  }
  if (c.text) {
    // Y.XmlFragment is a Yjs class with internal CRDT refs — it cannot be
    // structuredClone'd (throws DataCloneError) and cannot be shallow-spread
    // (two nodes would share the same fragment ref, which Yjs forbids: a
    // Y type can only have one parent). Round-trip via PM JSON into a fresh
    // fragment in a new temp Y.Doc, mirroring the SceneGraph.writeText pattern.
    const tempDoc = new Y.Doc();
    const newFragment = tempDoc.get('text', Y.XmlFragment);
    const json = yXmlFragmentToProsemirrorJSON(c.text.doc);
    prosemirrorJSONToYXmlFragment(textSchema, json, newFragment);
    components.text = { ...c.text, doc: newFragment };
  }
  if (c.points) {
    components.points = { points: c.points.points.map((p) => [...p] as [number, number]) };
  }
  if (c.arrowheads) {
    components.arrowheads = { ...c.arrowheads };
  }
  if (c.image) {
    components.image = { ...c.image };
  }
  if (c.effects) {
    components.effects = {
      effects: c.effects.effects.map((e) => ({
        ...e,
        color: e.color
          ? typeof e.color === 'string'
            ? e.color
            : { ...e.color }
          : undefined,
        offset: e.offset ? { ...e.offset } : undefined,
      })),
    };
  }
  if (c.path) {
    components.path = {
      subPaths: c.path.subPaths.map((sp) => ({
        ...sp,
        vertices: sp.vertices.map((v) => ({
          ...v,
          handleIn: v.handleIn ? { ...v.handleIn } : null,
          handleOut: v.handleOut ? { ...v.handleOut } : null,
        })),
      })),
      fillRule: c.path.fillRule,
    };
  }
  if (c.booleanOperation) {
    components.booleanOperation = { ...c.booleanOperation };
  }
  if (c.component) {
    components.component = { ...c.component };
  }
  if (c.componentSet) {
    components.componentSet = { ...c.componentSet };
  }
  if (c.instance) {
    components.instance = { ...c.instance };
  }
  if (c.variableBindings) {
    const clonedBindings: Record<string, typeof c.variableBindings.bindings[string]> = {};
    for (const [key, binding] of Object.entries(c.variableBindings.bindings)) {
      clonedBindings[key] = { ...binding };
    }
    components.variableBindings = { bindings: clonedBindings };
  }
  if (c.variableModeOverrides) {
    components.variableModeOverrides = {
      overrides: { ...c.variableModeOverrides.overrides },
    };
  }

  return {
    id: node.id,
    type: node.type,
    name: node.name,
    parentId: node.parentId,
    components,
  };
}
