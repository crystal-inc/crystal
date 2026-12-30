import { useState } from 'react';
import { hasComponent } from '@repo/engine/nodes';
import { resolveVariantId, variantValuesFor } from '@repo/engine/scene';
import type { DocumentComponentEntry } from '../components/documentComponents';
import { useComponentThumbnail } from '../queries/useComponentThumbnail';
import { usePageRevision } from './useDocumentComponents';
import { useWorkspaceDoc } from '../workspace/WorkspaceDocContext';

/** Preview a variant locally. Only Insert creates an instance in the document. */
export function useComponentPreview(entry: DocumentComponentEntry) {
  const doc = useWorkspaceDoc();
  const revision = usePageRevision(entry.pageId);
  const [picked, setPicked] = useState<string | null>(null);
  const source = doc.componentRegistry.resolveComponentSet({
    pageId: entry.pageId,
    nodeId: entry.componentSetId,
  });
  const variants = source
    ? doc.componentRegistry.getVariants(source.address)
    : [];
  const axes =
    source && hasComponent(source.node, 'componentSet')
      ? source.node.components.componentSet.variantAxes
      : [];
  const variant =
    variants.find((node) => node.id === picked) ??
    variants.find((node) => node.id === entry.defaultVariantId) ??
    variants[0];
  const variantId = variant?.id;
  const thumbnail = useComponentThumbnail(
    {
      pageId: entry.pageId,
      variantId: variantId ?? entry.defaultVariantId,
      revision,
    },
    Boolean(variant),
  );
  const coords = variant ? variantValuesFor(variant, axes) : {};
  // A sparse set may have only e.g. Small/Primary and Large/Secondary.
  // Honour the axis just chosen, then find the closest remaining coordinates.
  const available = variants.map((node) => ({
    node,
    coords: variantValuesFor(node, axes),
  }));
  const controls = axes.map((axis) => ({
    id: axis.id,
    name: axis.name,
    value: coords[axis.id] ?? axis.defaultValue,
    options: axis.values
      .filter((value) =>
        available.some((candidate) => candidate.coords[axis.id] === value),
      )
      .map((value) => ({ value, label: value })),
    onChange: (value: string) =>
      setPicked(
        resolveVariantId(
          axes,
          { ...coords, [axis.id]: value },
          available
            .filter((candidate) => candidate.coords[axis.id] === value)
            .map((candidate) => candidate.node),
          entry.defaultVariantId,
        ),
      ),
  }));
  if (!axes.length && variants.length > 1 && variantId) {
    return {
      variantId,
      thumbnail,
      controls: [
        {
          id: 'variant',
          name: 'Variant',
          value: variantId,
          options: variants.map((node) => ({
            value: node.id,
            label: node.name,
          })),
          onChange: setPicked,
        },
      ],
    };
  }
  return { variantId, thumbnail, controls };
}
