import {
  captureTextRange,
  resolveTextRange,
  textRangeIdentity,
} from '../nodes/text/textRange';
import type {
  ComponentLayerPath,
  InstancePropertyOverride,
} from './componentIdentity';
import { storedInstanceTextRange } from './instanceOverrideStorage';
import { createInstanceLayerLookup } from './resolvedInstanceTree';
import {
  resolveSceneTarget,
  textRangeReferenceForTarget,
  type ResolveSceneTargetInput,
} from './resolveSceneTarget';

type TextRangeContext = Pick<
  ResolveSceneTargetInput,
  'graph' | 'components' | 'pageId'
>;

/** The text each layer of one instance anchors its ranges on, for several
 * reads of the same scene state: one index of the instance, one text per layer. */
export function createInstanceTextReferences(
  context: TextRangeContext,
  instanceId: string,
) {
  const contents = new Map<string, InstancePropertyOverride>();
  for (const override of context.graph.getNode(instanceId)?.components
    .instanceOverrides?.properties ?? [])
    if (
      override.property.kind === 'text-field' &&
      override.property.field === 'content'
    )
      contents.set(JSON.stringify(override.layerPath), override);
  const find = createInstanceLayerLookup({ ...context, instanceId });
  const references = new Map<
    string,
    ReturnType<typeof textRangeReferenceForTarget>
  >();
  return (layerPath: ComponentLayerPath) => {
    const key = JSON.stringify(layerPath);
    if (!references.has(key)) {
      const resolved = layerPath.length
        ? find(layerPath)
        : resolveSceneTarget({
            ...context,
            target: { kind: 'node', nodeId: instanceId },
          });
      const content = contents.get(key);
      references.set(
        key,
        resolved &&
          textRangeReferenceForTarget(resolved, content ? [content] : []),
      );
    }
    return references.get(key);
  };
}

/** Keep the logical range when text crosses CRDT identities. A clone can
 * already have new layer IDs, so look up its range on the original path. */
export function mapInstanceTextRange(
  context: TextRangeContext,
  instanceId: string,
  override: InstancePropertyOverride,
  mode: 'anchor' | 'portable',
  sourcePath: ComponentLayerPath = override.layerPath,
  referenceOf?: ReturnType<typeof createInstanceTextReferences>,
): InstancePropertyOverride | undefined {
  const property = override.property;
  if (!('range' in property) || !property.range) return override;
  const reference = (
    referenceOf ?? createInstanceTextReferences(context, instanceId)
  )(sourcePath);
  if (!reference && mode === 'anchor') return override;
  const absolute = storedInstanceTextRange(property.range, reference);
  // A deleted span has no characters to carry into a different document.
  if (absolute.from === absolute.to) return undefined;
  if (reference && mode === 'anchor') {
    // A shorter inherited label may hide part or all of this range.
    const shown = resolveTextRange(reference, absolute);
    if (shown.from !== absolute.from || shown.to !== absolute.to)
      return override;
  }
  const range = {
    ...(reference && mode === 'anchor'
      ? captureTextRange(reference, absolute)
      : absolute),
    id: textRangeIdentity(property.range),
  };
  // Only the range changes. The property and serialized value still correspond.
  return {
    ...override,
    property: { ...property, range },
  } as InstancePropertyOverride;
}
