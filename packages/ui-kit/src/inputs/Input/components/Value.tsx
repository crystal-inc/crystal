import { useState, useRef, useEffect, useCallback, type InputHTMLAttributes } from 'react';
import { useInputContext } from '../context';
import { Popover } from '../../../containers/Popover';

type ValueProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type'>;

export function Value(props: ValueProps) {
  const { state, actions, meta } = useInputContext();
  const [editValue, setEditValue] = useState('');
  const [focused, setFocused] = useState(false);
  // We track the DOM node both as a ref (for legacy focus/select calls below) and
  // as state (so the focus-transparent Popover can anchor to it without reading
  // a ref during render).
  const inputRef = useRef<HTMLInputElement>(null);
  const [inputEl, setInputEl] = useState<HTMLInputElement | null>(null);
  const setInputElRef = useCallback((el: HTMLInputElement | null) => {
    inputRef.current = el;
    setInputEl(el);
  }, []);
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

  if (state.mixed) {
    return (
      <>
        <input
          {...props}
          ref={setInputElRef}
          type="text"
          value={editValue}
          placeholder="Mixed"
          onChange={(e) => setEditValue(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            if (editValue !== '') {
              actions.commitEdit(editValue);
              setEditValue('');
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              actions.commitEdit(editValue);
              setEditValue('');
              (e.currentTarget as HTMLInputElement).blur();
            }
            if (e.key === 'Escape') {
              setEditValue('');
              (e.currentTarget as HTMLInputElement).blur();
            }
          }}
          className="flex-1 min-w-0 bg-transparent border-none focus:outline-none text-foreground-secondary text-right text-[11px] placeholder:text-foreground-muted"
        />
        {focused && meta.mixedDetails && inputEl ? (
          <Popover anchor={inputEl} onClose={() => setFocused(false)} focusTransparent>
            {meta.mixedDetails}
          </Popover>
        ) : null}
      </>
    );
  }

  if (state.editing) {
    return (
      <input
        {...props}
        ref={inputRef}
        type="text"
        value={editValue}
        onChange={(e) => setEditValue(e.target.value)}
        // Always reset the typing draft on commit/cancel — mirrors the mixed
        // branch. Without this the draft survives into a later mixed render
        // (mixed branch reads `value={editValue}`) and the previous edit
        // shows under the "Mixed" placeholder.
        onBlur={() => {
          actions.commitEdit(editValue);
          setEditValue('');
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            actions.commitEdit(editValue);
            setEditValue('');
          }
          if (e.key === 'Escape') {
            actions.cancelEdit();
            setEditValue('');
          }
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
    <input
      {...props}
      type="text"
      readOnly
      value={state.displayValue}
      onFocus={startEditing}
      onClick={startEditing}
      onChange={() => {
        /* read-only — intercepted into edit-mode via onFocus */
      }}
      className="flex-1 min-w-0 text-right text-foreground-secondary cursor-text truncate bg-transparent border-none text-[11px] tabular-nums focus:outline-none"
    />
  );
}
