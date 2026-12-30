import {
  carriedList,
  encodeComponentProps,
  encodeEffect,
  encodeFill,
  encodeImageRef,
  encodePath,
  encodePoints,
  encodeRadial,
  encodeStroke,
  encodeText,
  measureComponentProps,
  measureEffect,
  measureFill,
  measureImageRef,
  measurePath,
  measurePoints,
  measureRadial,
  measureStroke,
  measureText,
} from './encodeSections';
import type { NodeSections } from './collectNodeSections';
import type { DeltaWireRegistry } from './deltaWireRegistry';

export function measureBaseSections(
  sections: NodeSections,
  registry: DeltaWireRegistry,
): number {
  let size = 0;
  if (sections.fills !== undefined) {
    size += 2;
    for (const fill of carriedList(sections.fills, 'fills'))
      size += measureFill(fill, registry);
  }
  if (sections.strokes !== undefined) {
    size += 2;
    for (const stroke of carriedList(sections.strokes, 'strokes'))
      size += measureStroke(stroke, registry);
  }
  if (sections.effects !== undefined) {
    size += 2;
    for (const effect of carriedList(sections.effects, 'effects'))
      size += measureEffect(effect, registry);
  }
  if (sections.points !== undefined) size += measurePoints(sections.points);
  if (sections.path !== undefined) size += measurePath(sections.path);
  if (sections.image !== undefined) size += measureImageRef(sections.image);
  if (sections.text !== undefined) size += measureText(sections.text, registry);
  if (sections.componentProps !== undefined)
    size += measureComponentProps(sections.componentProps);
  if (sections.radial !== undefined) size += measureRadial(sections.radial);
  return size;
}

export function encodeBaseSections(
  view: DataView,
  offset: number,
  sections: NodeSections,
  registry: DeltaWireRegistry,
): number {
  let off = offset;
  if (sections.fills !== undefined) {
    const fills = carriedList(sections.fills, 'fills');
    view.setUint16(off, fills.length, true);
    off += 2;
    for (const fill of fills) off = encodeFill(view, off, fill, registry);
  }
  if (sections.strokes !== undefined) {
    const strokes = carriedList(sections.strokes, 'strokes');
    view.setUint16(off, strokes.length, true);
    off += 2;
    for (const stroke of strokes)
      off = encodeStroke(view, off, stroke, registry);
  }
  if (sections.effects !== undefined) {
    const effects = carriedList(sections.effects, 'effects');
    view.setUint16(off, effects.length, true);
    off += 2;
    for (const effect of effects)
      off = encodeEffect(view, off, effect, registry);
  }
  if (sections.points !== undefined)
    off = encodePoints(view, off, sections.points, sections.endpoints);
  if (sections.path !== undefined) off = encodePath(view, off, sections.path);
  if (sections.image !== undefined)
    off = encodeImageRef(
      view,
      off,
      registry.assetIdFor(sections.image.src),
      sections.image,
    );
  if (sections.text !== undefined)
    off = encodeText(view, off, sections.text, registry);
  if (sections.componentProps !== undefined)
    off = encodeComponentProps(view, off, sections.componentProps);
  if (sections.radial !== undefined)
    off = encodeRadial(view, off, sections.radial);
  return off;
}
