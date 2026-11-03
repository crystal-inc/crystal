import type { SceneTarget } from '@repo/engine/scene';
import { TokenEditorPopover } from '@/features/tokens/panel/editor/TokenEditorPopover';
import { TokenPicker } from '@/features/tokens/picker/components/TokenPicker';
import type { PickedToken } from '@/features/tokens/picker/components/TokenPickerBody';
import type { PickerAccepts } from '@/features/tokens/picker/domain/pickerGroups';
import type { BindingSurfaces } from './useBindingSurfaces';

export interface BindingOverlayState extends BindingSurfaces {
  readonly boundPath: string | null;
  readonly pick: (token: PickedToken) => void;
  readonly detach: () => void;
}

interface FieldTokenOverlaysProps {
  readonly binding: BindingOverlayState;
  readonly accepts: PickerAccepts;
  readonly sceneTarget?: SceneTarget;
}

/** The floating picker and the create editor a binding opens, when open. */
export function FieldTokenOverlays({
  binding,
  accepts,
  sceneTarget,
}: FieldTokenOverlaysProps) {
  const { pickerAnchor, closePicker, editor, createFromValue } = binding;
  return (
    <>
      {pickerAnchor ? (
        <TokenPicker
          accepts={accepts}
          sceneTarget={sceneTarget}
          anchorRect={pickerAnchor}
          triggerElement={binding.triggerRef.current}
          currentPath={binding.boundPath}
          onPick={binding.pick}
          onDetach={binding.detach}
          onCreateFromValue={
            createFromValue ? () => createFromValue(pickerAnchor) : undefined
          }
          onClose={closePicker}
        />
      ) : null}
      {editor.target ? (
        <TokenEditorPopover
          key={editor.target.key}
          target={editor.target}
          onClose={() => void editor.close()}
          registerFlush={editor.registerFlush}
        />
      ) : null}
    </>
  );
}
