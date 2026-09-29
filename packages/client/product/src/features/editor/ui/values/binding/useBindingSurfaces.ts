import { useCallback, useState } from 'react';
import type { TokenValue } from '@repo/engine/tokens';
import {
  useTokenEditor,
  type TokenEditorController,
} from '@/features/tokens/panel/editor/useTokenEditor';
import type { PickedToken } from '@/features/tokens/picker/components/TokenPickerBody';

export interface BindingSurfaces {
  /** Where the open picker hangs, or null when it is closed. */
  readonly pickerAnchor: DOMRect | null;
  readonly openPicker: (anchor: DOMRect) => void;
  readonly closePicker: () => void;
  /** The stage-1 Token editor, used here in create mode only. */
  readonly editor: TokenEditorController;
  /** Opens the editor holding the current value and binds what it creates; null without a value. */
  readonly createFromValue: ((anchor: DOMRect) => void) | null;
}

/** What every binding surface shares: a picker anchor and create-from-value. */
export function useBindingSurfaces(input: {
  readonly currentValue: TokenValue | null;
  readonly bind: (token: PickedToken) => void;
}): BindingSurfaces {
  const [pickerAnchor, setPickerAnchor] = useState<DOMRect | null>(null);
  const editor = useTokenEditor();
  const closePicker = useCallback(() => setPickerAnchor(null), []);
  const { currentValue, bind } = input;
  const createFromValue =
    currentValue === null
      ? null
      : (anchor: DOMRect) => {
          setPickerAnchor(null);
          void editor.openCreate({
            type: currentValue.type,
            prefix: null,
            anchor,
            value: currentValue,
            onCreated: bind,
          });
        };
  return {
    pickerAnchor,
    openPicker: setPickerAnchor,
    closePicker,
    editor,
    createFromValue,
  };
}
