import { useState } from 'react';

/**
 * Text state that follows an external value when the user is NOT actively
 * editing. While editing, the local `text` is independent — external changes
 * are deferred until the next commit so an in-progress edit isn't overwritten.
 *
 * The caller flips `editing` true on the first keystroke and false on commit.
 * The external→local sync is an "adjust state during render" (React's blessed
 * pattern for following a prop): it converges in one render and avoids a ref
 * read during render.
 */
export function useSyncedText(externalText: string): {
  text: string;
  setText: (t: string) => void;
  editing: boolean;
  setEditing: (editing: boolean) => void;
} {
  const [text, setText] = useState(externalText);
  const [editing, setEditing] = useState(false);

  // Not editing → follow the external value. Setting state to a DIFFERENT value
  // during render is allowed and converges (next render: text === externalText).
  if (!editing && text !== externalText) {
    setText(externalText);
  }

  return { text, setText, editing, setEditing };
}
