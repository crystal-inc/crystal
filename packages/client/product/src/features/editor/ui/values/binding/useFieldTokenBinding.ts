import type { ValueSource } from '@repo/engine/nodes';
import type { SceneTarget } from '@repo/engine/scene';
import { asPureReference, type BindingTarget, type TokenValue } from '@repo/engine/tokens';
import { useTokenPicker } from '@/features/editor/core/values/hooks';
import type { PickedToken } from '@/features/tokens/picker/components/TokenPickerBody';
import { useBindingSurfaces, type BindingSurfaces } from './useBindingSurfaces';

export interface FieldTokenBindingInput {
  readonly nodeId: string | undefined;
  readonly target: BindingTarget | undefined;
  readonly sceneTarget?: SceneTarget;
  /** The field's value as a Token value; null when it has none to offer (mixed, a gradient). */
  readonly currentValue: TokenValue | null;
}

export interface FieldTokenBinding extends BindingSurfaces {
  /** Whether the field has a node and a Property to bind at all. */
  readonly available: boolean;
  /** The bound Token's path, or null (a literal or expression source is not a binding). */
  readonly boundPath: string | null;
  /** The binding is one part of a composite style rather than a Token of its own. */
  readonly fromComposite: boolean;
  readonly binding: ValueSource | undefined;
  readonly pick: (token: PickedToken) => void;
  readonly setSource: (source: string) => Promise<unknown>;
  readonly detach: () => void;
}

/** One atomic Property's binding and every surface that edits it. */
export function useFieldTokenBinding({
  nodeId,
  target,
  sceneTarget,
  currentValue,
}: FieldTokenBindingInput): FieldTokenBinding {
  const picker = useTokenPicker(nodeId, target, sceneTarget);
  const available = !!nodeId && target !== undefined;
  const bindToken = picker.bind;
  const surfaces = useBindingSurfaces({
    currentValue: available ? currentValue : null,
    bind: (token) => void bindToken(token),
  });
  const { closePicker } = surfaces;
  const binding = picker.binding;
  return {
    ...surfaces,
    available,
    boundPath: binding ? asPureReference(binding.source) : null,
    fromComposite: binding?.subField !== undefined,
    binding,
    pick: (token) => {
      void bindToken(token).then((result) => {
        if (result.ok) closePicker();
      });
    },
    setSource: async (source) => {
      const result = await picker.setSource(source);
      if (result.ok) closePicker();
      return result;
    },
    detach: () => {
      picker.detach();
      closePicker();
    },
  };
}
