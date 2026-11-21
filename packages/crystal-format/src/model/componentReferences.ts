import {
  ComponentSwapDependencies,
  componentOwnerLookup,
} from '@repo/engine/scene';
import type { CrystalNode } from './types';

function record(value: unknown): value is Readonly<Record<string, unknown>> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function componentSet(node: CrystalNode | undefined): boolean {
  return (
    !!node &&
    (node.attrs.axes !== undefined || node.attrs.defaultVariant !== undefined)
  );
}

export function componentReferenceCollector(
  readNode: (id: string) => CrystalNode | undefined,
  include: (id: string) => void,
): (node: CrystalNode) => void {
  const swaps = new ComponentSwapDependencies((id) => {
    if (!componentSet(readNode(id))) return;
    include(id);
    return id;
  });

  const ownerOf = componentOwnerLookup((id) => {
    const node = readNode(id);
    return node && { parent: node.parentId, set: componentSet(node) };
  });
  return (node) => {
    const { attrs } = node;
    for (const def of Array.isArray(attrs.propDefs) ? attrs.propDefs : []) {
      if (!record(def) || typeof def.id !== 'string') continue;
      if (def.type === 'instanceSwap') swaps.declare(node.id, def.id);
      if (typeof def.defaultValue === 'string')
        swaps.assign(node.id, def.id, def.defaultValue);
    }
    if (typeof attrs.ofSet !== 'string' && typeof attrs.of !== 'string') return;
    if (typeof attrs.of === 'string') include(attrs.of);
    const owner =
      typeof attrs.ofSet === 'string'
        ? attrs.ofSet
        : typeof attrs.of === 'string'
          ? readNode(attrs.of)?.parentId
          : undefined;
    if (!owner) return;
    include(owner);
    const layerId = typeof attrs.layer === 'string' ? attrs.layer : undefined;
    const ref = record(attrs.propRefs)
      ? attrs.propRefs.mainComponent
      : undefined;
    const parent =
      layerId !== undefined || typeof ref === 'string'
        ? ownerOf(node.parentId)
        : undefined;
    const properties = record(attrs.props) ? Object.entries(attrs.props) : [];
    const overrides = Array.isArray(attrs.overrides) ? attrs.overrides : [];
    const readInputs = (source: string | undefined) => {
      if (!source) return;
      const assign = (
        key: string,
        value: unknown,
        path?: readonly string[],
      ) => {
        if (typeof value !== 'string') return;
        if (path?.length)
          swaps.atLayer(source, path, (_parent, _layer, target) =>
            swaps.assign(target, key, value),
          );
        else swaps.assign(source, key, value);
      };
      for (const [key, value] of properties) assign(key, value);

      for (const entry of overrides) {
        if (!record(entry) || !record(entry.property) || !record(entry.value))
          continue;
        const { property, value } = entry;
        if (
          property.kind !== 'component-field' ||
          value.kind !== 'value' ||
          !Array.isArray(property.path)
        )
          continue;
        const [field, id] = property.path;
        const path =
          Array.isArray(entry.layerPath) &&
          entry.layerPath.every((id) => typeof id === 'string')
            ? (entry.layerPath as string[])
            : undefined;
        if (
          property.component === 'instance' &&
          (field === 'componentSetId' || field === 'variantId')
        ) {
          if (typeof value.value === 'string') {
            include(value.value);
            const target = value.value;
            if (path?.length && field === 'componentSetId')
              swaps.atLayer(source, path, (parent, layer) =>
                swaps.layerSource(parent, layer, target),
              );
          }
        } else if (
          property.component === 'componentProperties' &&
          field === 'values'
        ) {
          if (typeof id === 'string') assign(id, value.value, path);
          else if (record(value.value))
            for (const [key, target] of Object.entries(value.value))
              assign(key, target, path);
        }
      }
    };
    swaps.instanceSources(
      owner,
      parent,
      layerId,
      typeof ref === 'string' ? ref : undefined,
      properties.length || overrides.length ? readInputs : undefined,
    );
  };
}
