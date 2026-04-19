import { useState, useRef, type RefObject } from 'react';

/**
 * Text state that syncs with an external value when the input is not focused.
 * While focused, the local `text` state is independent — external changes are
 * deferred until blur so the user's in-progress edit isn't overwritten.
 */
export function useSyncedText(externalText: string): {
  text: string;
  setText: (t: string) => void;
  focusedRef: RefObject<boolean>;
} {
  const [text, setText] = useState(externalText);
  const focusedRef = useRef(false);

  if (!focusedRef.current && text !== externalText) {
    setText(externalText);
  }

  return { text, setText, focusedRef };
}
