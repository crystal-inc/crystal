import type { NodeSections } from './collectNodeSections';
import type { DeltaWireRegistry } from './deltaWireRegistry';
import {
  encodeBaseSections,
  measureBaseSections,
} from './encodeBaseSections';
import {
  encodeInstanceOverrides,
  measureInstanceOverrides,
} from './instanceOverrideWire';

export function measureNodeSections(
  sections: NodeSections,
  registry: DeltaWireRegistry,
): number {
  return (
    measureBaseSections(sections, registry) +
    (sections.instanceOverrides === undefined
      ? 0
      : measureInstanceOverrides(sections.instanceOverrides, registry))
  );
}

export function encodeNodeSections(
  view: DataView,
  offset: number,
  sections: NodeSections,
  registry: DeltaWireRegistry,
): number {
  let off = encodeBaseSections(view, offset, sections, registry);
  if (sections.instanceOverrides !== undefined) {
    off = encodeInstanceOverrides(
      view,
      off,
      sections.instanceOverrides,
      registry,
    );
  }
  return off;
}
