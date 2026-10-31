import { asPureReference, type BindingTarget } from '@repo/engine/tokens';
import type { SceneTarget } from '@repo/engine/scene';
import { useValueSource } from '@/features/editor/core/values/hooks/useValueSource';
import {
  TokenPickerBody,
  type TokenPickerBodyProps,
} from '@/features/tokens/picker/components/TokenPickerBody';

/** A gradient's selected color belongs to its stop, not to the whole paint. */
export function colorPickerBindingTarget(
  target: BindingTarget | undefined,
  stopId?: string,
): BindingTarget | undefined {
  if (!target || stopId === undefined) return target;
  return (target.kind === 'fill' || target.kind === 'stroke') &&
    target.field === 'paint'
    ? { ...target, stopId }
    : undefined;
}

type ColorPickerTokenListProps = Omit<
  TokenPickerBodyProps,
  'accepts' | 'currentPath' | 'sceneTarget'
> & {
  readonly target: BindingTarget;
  readonly sceneTarget: SceneTarget;
};

/** The existing token list, observing the exact color Property being edited. */
export function ColorPickerTokenList({
  target,
  sceneTarget,
  ...actions
}: ColorPickerTokenListProps) {
  const nodeId =
    sceneTarget.kind === 'node' ? sceneTarget.nodeId : sceneTarget.instanceId;
  const source = useValueSource(nodeId, target, sceneTarget);
  return (
    <TokenPickerBody
      {...actions}
      accepts={{ kind: 'binding', target }}
      sceneTarget={sceneTarget}
      currentPath={source ? asPureReference(source.source) : null}
    />
  );
}
