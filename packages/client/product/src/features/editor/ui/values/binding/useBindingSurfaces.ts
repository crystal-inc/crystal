import { useCanAuthorTokens } from '@/features/editor/core/hooks/useCanAuthorTokens';
import { useCallback, useRef, useState, type RefObject } from 'react';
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
  /**
   * The field's binding control — its Token trigger while unbound, the pill's
   * open button once bound. Focus returns HERE when the create editor
   * closes — not to the field's text input, which would open in edit mode on
   * the raw `{path}` source instead of showing the new binding's pill.
   */
  readonly triggerRef: RefObject<HTMLButtonElement | null>;
  /** Opens the editor holding the current value and binds what it creates; null without a value. */
  readonly createFromValue: ((anchor: DOMRect) => void) | null;
}

/** What every binding surface shares: a picker anchor and create-from-value. */
export function useBindingSurfaces(input: {
  readonly currentValue: TokenValue | null;
  readonly bind: (token: PickedToken) => void | Promise<unknown>;
}): BindingSurfaces {
  const canAuthor = useCanAuthorTokens();
  const [pickerAnchor, setPickerAnchor] = useState<DOMRect | null>(null);
  const editor = useTokenEditor();
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const closePicker = useCallback(() => setPickerAnchor(null), []);
  const { currentValue, bind } = input;
  const createFromValue =
    currentValue === null || !canAuthor
      ? null
      : (anchor: DOMRect) => {
          setPickerAnchor(null);
          void editor.openCreate({
            type: currentValue.type,
            prefix: null,
            anchor,
            trigger: triggerRef.current,
            value: currentValue,
            onCreated: bind,
            // A caller that wired no trigger keeps the default return.
            returnFocus: triggerRef.current ? triggerRef : null,
          });
        };
  return {
    pickerAnchor,
    openPicker: (anchor) => setPickerAnchor((current) => current ?? anchor),
    closePicker,
    editor,
    triggerRef,
    createFromValue,
  };
}
