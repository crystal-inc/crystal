import { useState, useRef, useEffect } from 'react';
import { useInputContext } from '../context';

export function Value() {
  const { state, actions } = useInputContext();
  const [editValue, setEditValue] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const editValueRef = useRef(editValue);
  editValueRef.current = editValue;

  const commitRef = useRef(actions.commitEdit);
  commitRef.current = actions.commitEdit;

  useEffect(() => {
    if (!state.editing) return;
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
    return () => commitRef.current(editValueRef.current);
  }, [state.editing]);

  if (state.editing) {
    return (
      <input
        ref={inputRef}
        type="text"
        value={editValue}
        onChange={(e) => setEditValue(e.target.value)}
        onBlur={() => actions.commitEdit(editValue)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') actions.commitEdit(editValue);
          if (e.key === 'Escape') actions.cancelEdit();
        }}
        className="flex-1 min-w-0 bg-transparent border-none focus:outline-none text-foreground-secondary text-right text-[11px] tabular-nums"
      />
    );
  }

  const startEditing = () => {
    if (state.readOnly) return;
    setEditValue(state.displayValue);
    actions.setEditing(true);
  };

  return (
    <button
      type="button"
      onClick={startEditing}
      className="flex-1 min-w-0 text-right text-foreground-secondary cursor-text truncate bg-transparent border-none text-[11px] tabular-nums"
    >
      {state.displayValue}
    </button>
  );
}
