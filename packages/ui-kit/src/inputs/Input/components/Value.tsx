import { useState, useRef, useEffect, useCallback, type InputHTMLAttributes } from 'react';
import { useInputContext } from '../context';
import { Popover } from '../../../containers/Popover';

type ValueProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type'>;

/**
 * Three rendering branches — `mixed` wins over `editing`, which wins over the
 * read-only display. Each branch that accepts user input keeps its OWN draft
 * state (`editingDraft` for the typing-into-a-known-value branch, `mixedDraft`
 * for the typing-into-a-MIXED-selection branch). Splitting the drafts is
 * deliberate: when the outside selection flips between MIXED and concrete
 * mid-edit (e.g. the user selects a second node while still focused on the
 * input), the typing buffer for the no-longer-rendered branch must not bleed
 * into the now-rendered branch. A single shared `editValue` would render the
 * stale draft under the next branch's `value` and either hide the "Mixed"
 * placeholder or show the wrong displayValue.
 */
export function Value(props: ValueProps) {
  const { state, actions, meta } = useInputContext();
  const [editingDraft, setEditingDraft] = useState('');
  const [mixedDraft, setMixedDraft] = useState('');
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
  const editingDraftRef = useRef(editingDraft);
  editingDraftRef.current = editingDraft;

  const commitRef = useRef(actions.commitEdit);
  commitRef.current = actions.commitEdit;

  useEffect(() => {
    if (!state.editing) return;
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
    // Cleanup fires on state.editing flipping false AND on unmount. The
    // blur/Enter/Escape handlers below already commit explicitly and then
    // clear `editingDraft`, so when the flip-via-handler path runs the
    // cleanup, the ref is empty and re-committing would be redundant. The
    // unmount-while-editing case still needs to commit whatever the user
    // had typed — gate on a non-empty draft so commit fires from exactly
    // one place per user action.
    return () => {
      if (editingDraftRef.current !== '') {
        commitRef.current(editingDraftRef.current);
      }
    };
  }, [state.editing]);

  if (state.mixed) {
    return (
      <>
        <input
          {...props}
          ref={setInputElRef}
          type="text"
          value={mixedDraft}
          placeholder="Mixed"
          onChange={(e) => setMixedDraft(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            if (mixedDraft !== '') {
              actions.commitEdit(mixedDraft);
              setMixedDraft('');
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              actions.commitEdit(mixedDraft);
              setMixedDraft('');
              (e.currentTarget as HTMLInputElement).blur();
            }
            if (e.key === 'Escape') {
              setMixedDraft('');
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
        value={editingDraft}
        onChange={(e) => setEditingDraft(e.target.value)}
        // Reset the typing draft on commit/cancel so a subsequent re-entry
        // into editing primes from displayValue rather than the stale prior
        // edit. (The mixed-branch leak that motivated this is now also
        // structurally impossible — the mixed branch reads its own
        // `mixedDraft`.)
        onBlur={() => {
          actions.commitEdit(editingDraft);
          setEditingDraft('');
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            actions.commitEdit(editingDraft);
            setEditingDraft('');
          }
          if (e.key === 'Escape') {
            actions.cancelEdit();
            setEditingDraft('');
          }
        }}
        className="flex-1 min-w-0 bg-transparent border-none focus:outline-none text-foreground-secondary text-right text-[11px] tabular-nums"
      />
    );
  }

  const startEditing = () => {
    if (state.readOnly) return;
    setEditingDraft(state.displayValue);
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
