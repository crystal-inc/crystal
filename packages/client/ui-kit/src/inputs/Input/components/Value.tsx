import {
  useState,
  useRef,
  useEffect,
  useCallback,
  type InputHTMLAttributes,
  type ReactElement,
} from 'react';
import { useInputContext } from '../context';
import { Popover } from '../../../containers/Popover';
import { OverflowFadeText } from '../../../layout/OverflowFadeText';
import { cn } from '../../../utils/cn';

type ValueProps = Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'value' | 'onChange' | 'type'
> & {
  /** Fade overflow in the idle readout while preserving native editing. */
  fadeText?: boolean;
  /** Which edge the value sits on: `start` right after the label. */
  align?: 'start' | 'end';
  /** A unit drawn against the value in the idle readout (needs `fadeText`). */
  unit?: string;
};

/**
 * Three rendering branches: `mixed` wins over `editing`, which wins over the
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
export function Value({
  fadeText = false,
  align = 'end',
  unit = '',
  ...props
}: ValueProps) {
  const alignClass = align === 'start' ? 'text-left' : 'text-right';
  const { state, actions, meta } = useInputContext();
  const [editingDraft, setEditingDraft] = useState('');
  const editingTouchedRef = useRef(false);
  const editingStartedWithOverrideRef = useRef(false);
  // A scrub replaces the typing draft. Discard it before the unmount cleanup
  // can commit the old text over the number produced by the gesture.
  if (state.scrubbing && editingDraft !== '') setEditingDraft('');
  const [mixedDraft, setMixedDraft] = useState('');
  const [focused, setFocused] = useState(false);
  // Mirror the MIXED draft synchronously (in render), because Enter and Escape
  // both leave the field by calling `blur()` in the same tick they clear the
  // draft, and the blur handler's closure was captured before that. Reading
  // the ref is what makes the clearing visible to it: without this, Enter
  // committed twice (the second write is refused downstream as a nested
  // workspace action, surfacing as an unhandled rejection) and Escape, which
  // must abandon the draft, committed it. Same state→ref mirror, read for the
  // same reason, as `editingDraftRef` below.
  const mixedDraftRef = useRef(mixedDraft);
  // eslint-disable-next-line react-hooks/refs
  mixedDraftRef.current = mixedDraft;
  // We track the editing DOM node as state (not a ref) so the focus-transparent
  // Popover can anchor to it without reading a ref during render.
  const [inputEl, setInputEl] = useState<HTMLInputElement | null>(null);
  const setInputElRef = useCallback((el: HTMLInputElement | null) => {
    setInputEl(el);
  }, []);
  // Focus + select on mount via a callback ref instead of an effect: the editing
  // <input> only renders once editing starts, so attaching the ref IS "entered
  // editing". The attached element already supports focus and text selection;
  // deferring them to a frame could overwrite subsequent typing or focus.
  const focusEditingInput = useCallback((el: HTMLInputElement | null) => {
    if (el) {
      el.focus();
      el.select();
    }
  }, []);
  // Leaving editing (Enter/Escape) swaps the same <input> to the read-only
  // display while it still holds focus; release it so canvas shortcuts such as
  // Cmd+Z reach the editor instead of an input that can no longer be typed in.
  const releaseDisplayFocus = useCallback((el: HTMLInputElement | null) => {
    if (el && el === el.ownerDocument.activeElement) el.blur();
  }, []);
  // Mirror the draft + commit fn into refs SYNCHRONOUSLY (in render), so the
  // unmount-only cleanup below reads the CURRENT draft. This must be a render
  // write, not an effect: an effect lags one render, so an input that unmounts
  // in the same tick as the last keystroke would commit a STALE draft (regression
  // covered by Input.editingCommit.dom.test.tsx: "commits the pending draft when
  // the input unmounts mid-edit"). This is a state→ref mirror read only at
  // unmount, NOT a ref read during render, which react-hooks/refs misflags.
  const editingDraftRef = useRef(editingDraft);
  // eslint-disable-next-line react-hooks/refs
  editingDraftRef.current = editingDraft;
  const commitRef = useRef(actions.commitEdit);
  // eslint-disable-next-line react-hooks/refs
  commitRef.current = actions.commitEdit;

  // If the input unmounts MID-EDIT, commit whatever the user had typed; the
  // blur/Enter/Escape handlers already commit + clear on their own, so this is
  // unmount-only (deps []): the commit-transition never double-fires it.
  useEffect(
    () => () => {
      if (
        editingDraftRef.current !== '' &&
        (!editingStartedWithOverrideRef.current || editingTouchedRef.current)
      ) {
        commitRef.current(editingDraftRef.current);
      }
    },
    [],
  );

  function renderValue(input: ReactElement, readout?: string) {
    if (!fadeText) return input;
    return (
      <div className='relative flex min-w-0 flex-1'>
        {input}
        {readout !== undefined && (
          <OverflowFadeText
            aria-hidden='true'
            align={align}
            className='pointer-events-none absolute inset-0 text-foreground-secondary text-control tabular-nums'
          >
            {readout}
          </OverflowFadeText>
        )}
      </div>
    );
  }

  if (state.mixed) {
    return (
      <>
        {renderValue(
          <input
            {...props}
            ref={setInputElRef}
            type='text'
            value={mixedDraft}
            placeholder='Mixed'
            onChange={(e) => setMixedDraft(e.target.value)}
            onFocus={() => setFocused(true)}
            onBlur={() => {
              setFocused(false);
              if (mixedDraftRef.current !== '') {
                actions.commitEdit(mixedDraftRef.current);
                mixedDraftRef.current = '';
                setMixedDraft('');
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                // Same guard as blur, for the same reason: an UNTOUCHED mixed
                // field has nothing to commit, and leaving one handler
                // unconditional means the two answer differently the moment
                // `commitEdit` does anything at all with an empty draft. Today it
                // refuses one downstream, so the asymmetry is invisible, which is
                // exactly how it survived.
                if (mixedDraftRef.current !== '') {
                  actions.commitEdit(mixedDraftRef.current);
                  mixedDraftRef.current = '';
                  setMixedDraft('');
                }
                (e.currentTarget as HTMLInputElement).blur();
              }
              if (e.key === 'Escape') {
                mixedDraftRef.current = '';
                setMixedDraft('');
                (e.currentTarget as HTMLInputElement).blur();
              }
            }}
            className={cn(
              'flex-1 min-w-0 bg-transparent border-none focus:outline-none text-foreground-secondary text-control placeholder:text-foreground-muted',
              alignClass,
            )}
          />,
        )}
        {focused && meta.mixedDetails && inputEl ? (
          <Popover
            anchor={inputEl}
            onClose={() => setFocused(false)}
            focusTransparent
          >
            {meta.mixedDetails}
          </Popover>
        ) : null}
      </>
    );
  }

  if (state.editing) {
    return renderValue(
      <input
        {...props}
        ref={focusEditingInput}
        type='text'
        value={editingDraft}
        onChange={(e) => {
          editingTouchedRef.current = true;
          setEditingDraft(e.target.value);
        }}
        // Reset the typing draft on commit/cancel so a subsequent re-entry
        // into editing primes from displayValue rather than the stale prior
        // edit. (The mixed-branch leak that motivated this is now also
        // structurally impossible: the mixed branch reads its own
        // `mixedDraft`.)
        onBlur={() => {
          if (
            editingStartedWithOverrideRef.current &&
            !editingTouchedRef.current
          ) {
            actions.cancelEdit();
          } else {
            actions.commitEdit(editingDraft);
          }
          editingTouchedRef.current = false;
          setEditingDraft('');
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            if (
              editingStartedWithOverrideRef.current &&
              !editingTouchedRef.current
            ) {
              actions.cancelEdit();
            } else {
              actions.commitEdit(editingDraft);
            }
            editingTouchedRef.current = false;
            setEditingDraft('');
          }
          if (e.key === 'Escape') {
            actions.cancelEdit();
            editingTouchedRef.current = false;
            setEditingDraft('');
          }
        }}
        className={cn(
          'flex-1 min-w-0 bg-transparent border-none focus:outline-none text-foreground-secondary text-control tabular-nums',
          alignClass,
        )}
      />,
    );
  }

  const startEditing = () => {
    if (state.readOnly) return;
    editingTouchedRef.current = false;
    editingStartedWithOverrideRef.current = state.hasDisplayOverride;
    setEditingDraft(state.editValue);
    actions.setEditing(true);
  };

  const idleInput = (
    <input
      {...props}
      ref={releaseDisplayFocus}
      type='text'
      readOnly
      value={state.displayValue}
      onFocus={startEditing}
      onClick={startEditing}
      onChange={() => {
        /* read-only: intercepted into edit-mode via onFocus */
      }}
      className={cn(
        'min-w-0 text-foreground-secondary cursor-text bg-transparent border-none text-control tabular-nums focus:outline-none',
        alignClass,
        fadeText ? 'w-full opacity-0' : 'flex-1 truncate',
      )}
    />
  );

  return renderValue(idleInput, `${state.displayValue}${unit}`);
}
