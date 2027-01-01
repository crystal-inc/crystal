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
import { resolveInstanceLayer } from './resolvedInstanceTree';
import {
  resolveSceneTarget,
  textRangeReferenceForTarget,
  type ResolveSceneTargetInput,
} from './resolveSceneTarget';

/** Keep the logical range when text crosses CRDT identities. A clone can
 * already have new layer IDs, so look up its range on the original path. */
export function mapInstanceTextRange(
  context: Pick<ResolveSceneTargetInput, 'graph' | 'components' | 'pageId'>,
  instanceId: string,
  override: InstancePropertyOverride,
  mode: 'anchor' | 'portable',
  sourcePath: ComponentLayerPath = override.layerPath,
): InstancePropertyOverride {
  const property = override.property;
  if (!('range' in property) || !property.range) return override;
  const resolved = sourcePath.length
    ? resolveInstanceLayer({ ...context, instanceId, layerPath: sourcePath })
    : resolveSceneTarget({
        ...context,
        target: { kind: 'node', nodeId: instanceId },
      });
  const reference = resolved && textRangeReferenceForTarget(resolved);
  if (!reference && mode === 'anchor') return override;
  const absolute = storedInstanceTextRange(property.range, reference);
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
