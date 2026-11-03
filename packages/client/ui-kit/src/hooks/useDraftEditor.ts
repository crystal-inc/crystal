/**
 * Generic "draft + commit-on-blur/Enter + cancel-on-Escape + parse error"
 * controller for text inputs that need to validate their content before
 * committing.
 *
 * Usage:
 *
 *   const { display, error, bindings } = useDraftEditor({
 *     external: color,
 *     parse: (s) => /^#[0-9a-f]{6}$/i.test(s)
 *       ? { ok: true, value: s }
 *       : { ok: false, error: 'Invalid hex color' },
 *     onCommit: setColor,
 *   });
 *
 *   <input
 *     {...bindings}
 *     aria-invalid={error !== null || undefined}
 *     title={error ?? 'helpful hint'}
 *     className={error ? 'ring-red' : 'ring-default'}
 *   />
 *
 * Behaviour:
 *
 *  - While editing, `display === draft` (mirrors the user's keystrokes).
 *  - On blur or Enter, the draft runs through `parse`. On `{ ok }`, we call
 *    `onCommit` and clear the draft; on error, we KEEP the draft so the
 *    user can fix the typo and surface `error` for the host to render.
 *  - On Escape, we discard the draft and clear any error WITHOUT
 *    committing — the input snaps back to `format(external)`.
 *  - Re-typing after an error clears the error indicator (the next
 *    commit will re-validate).
 *  - When the input is idle (no draft), `display === format(external)` —
 *    external value updates flow straight through.
 *
 * Why the ref dance: `cancel()` queues a setState (draft = null), then we
 * synchronously call `.blur()` to commit the cancellation visually. The
 * resulting onBlur fires BEFORE React's batched state update applies, so
 * a naive `commit()` would still see the old `draft` from closure and
 * re-commit the discarded value. `skipNextCommitRef` short-circuits that
 * one synchronous blur.
 */
import { useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react';

import { useDraftFieldValidation } from './draftValidation';

export type ParseResult<TParsed> =
  | { ok: true; value: TParsed }
  | { ok: false; error: string };

export interface DraftEditorConfig<TExternal, TParsed = string> {
  /** The committed value the input mirrors when idle. */
  external: TExternal;
  /** Convert the external value to the string the input displays. Defaults
   *  to `String(external)`, which works when the field is itself a string. */
  format?: (external: TExternal) => string;
  /** Parse the user's draft. Return `{ ok }` to commit or `{ error }` to
   *  surface a validation message and keep the draft.
   *
   *  Defaults to identity — passes the string straight through. Useful for
   *  plain text fields ("rename node", "rename page"). Supply a custom
   *  parser when the field expects a structured value (number, CSS shorthand). */
  parse?: (input: string) => ParseResult<TParsed>;
  /** Called on a successful commit. */
  onCommit: (parsed: TParsed) => void;
  /**
   * Called when Escape abandons the edit.
   *
   * Renaming needs nothing here — the field reverts and the row goes on showing
   * what it showed. CREATING does: there is no value to revert to, and the row
   * only exists for the edit, so whoever put it there has to take it away.
   */
  onCancel?: () => void;
}

export interface DraftEditorBindings {
  value: string;
  onChange: (event: ChangeEvent<HTMLInputElement>) => void;
  onBlur: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
}

export interface DraftEditorState {
  /** What the input renders — draft while editing, formatted external otherwise. */
  display: string;
  /** Parse error from the last commit attempt, or `null`. */
  error: string | null;
  /** True while the user has unsaved changes. */
  isDirty: boolean;
  /** Spread onto the `<input>` element. */
  bindings: DraftEditorBindings;
}

export function useDraftEditor<TExternal, TParsed = string>(
  config: DraftEditorConfig<TExternal, TParsed>,
): DraftEditorState {
  const { external, format, parse, onCommit, onCancel } = config;
  const onValidationChange = useDraftFieldValidation();
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const skipNextCommitRef = useRef(false);

  const display = draft ?? (format ? format(external) : String(external));

  const commit = () => {
    if (skipNextCommitRef.current) {
      skipNextCommitRef.current = false;
      return;
    }
    if (draft === null) return;
    const result = parse
      ? parse(draft)
      : // Default parser for the `TParsed = string` case — passes the draft through.
        ({
          ok: true,
          value: draft as unknown as TParsed,
        } as ParseResult<TParsed>);
    onValidationChange?.(result.ok ? null : result.error);
    if (result.ok) {
      onCommit(result.value);
      setDraft(null);
      setError(null);
      return;
    }
    setError(result.error);
  };

  const cancel = () => {
    skipNextCommitRef.current = true;
    onValidationChange?.(null);
    setDraft(null);
    setError(null);
  };

  return {
    display,
    error,
    isDirty: draft !== null,
    bindings: {
      value: display,
      onChange: (e) => {
        setDraft(e.target.value);
        if (onValidationChange) {
          const result = parse?.(e.target.value);
          onValidationChange(result && !result.ok ? result.error : null);
        }
        if (error) setError(null);
      },
      onBlur: commit,
      onKeyDown: (e) => {
        if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur();
        if (e.key === 'Escape') {
          cancel();
          onCancel?.();
          (e.currentTarget as HTMLInputElement).blur();
        }
      },
    },
  };
}
