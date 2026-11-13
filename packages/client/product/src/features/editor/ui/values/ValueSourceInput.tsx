import { useState, useRef, useMemo, type AriaAttributes } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import { OverlayPortal, useOverlay } from '@repo/ui-kit/overlays';
import { useDebouncedCallback } from '@repo/shared/react';
import { useParticipatingTokenSets } from '@/features/editor/core/tokens';
import type { SceneTarget } from '@repo/engine/scene';
import { useTokenResolutionSnapshot } from '@/features/editor/core/tokens/useTokenResolutionSnapshot';
import {
  asTokenResolutionContext,
  type TokenType,
  type TokenSourceGrammar,
  type Token,
} from '@repo/engine/tokens';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { filterTokens } from '@/features/editor/core/values/autocomplete/filterTokens';
import { resolveRawTextToDisplay } from '@/features/editor/core/values/resolve/resolveSourceForDisplay';
import { extractPartialRef } from '@/features/editor/core/values/autocomplete/extractPartialRef';
import { insertTokenReference } from '@/features/editor/core/values/autocomplete/insertTokenReference';

export const MAX_AUTOCOMPLETE_SUGGESTIONS = 5;
const EMPTY_CONTEXT: ReadonlyMap<string, Token> = new Map();
const EMPTY_PATHS: ReadonlySet<string> = new Set();

interface ValueSourceInputProps extends Pick<
  AriaAttributes,
  'aria-describedby' | 'aria-invalid'
> {
  /** Native input id used by an external label. */
  id?: string;
  /** Current text value of the input */
  text: string;
  /** Omitted for token authoring; Properties sources follow this exact occurrence. */
  sceneTarget?: SceneTarget;
  /** Called on every keystroke */
  onTextChange: (text: string) => void;
  /** Called when user commits (Enter/blur) */
  onCommit: (text: string) => void;
  /** Filter suggestions to these types. Undefined = show all. */
  compatibleTypes?: readonly TokenType[];
  /** Restrict suggestions to Tokens eligible for direct Property binding. */
  directBindingOnly?: boolean;
  /** Token type for parsing and resolving. Used for the preview hint. */
  tokenType?: TokenSourceGrammar;
  /** Compact rows already show the authored source and reserve no hint line. */
  showResolvedHint?: boolean;
  /** Path of the token being edited — excluded from suggestions to prevent self-reference. */
  excludePath?: string;
  className?: string;
  /** Classes for the wrapping element (the `relative` positioning context that
   * hosts the input + the absolute hint/suggestions). The input itself only
   * fills this wrapper, so a flex-row host (the property panel) must size the
   * wrapper here — e.g. `flex-1 min-w-0` — or the input overflows its cell. */
  containerClassName?: string;
  placeholder?: string;
  /** Accessible name for the input — forwarded to the `<input aria-label>`. */
  ariaLabel?: string;
  /** Fired when the input gains focus (after the dropdown bookkeeping). Lets a
   * parent seed the editable draft on focus (e.g. swap a displayed px number
   * for its source string). */
  onFocus?: () => void;
  /**
   * The host's cancel. When given, Escape first closes any open suggestions
   * (keeping focus), and with none open calls this INSTEAD of blurring — so the
   * blur-commit never fires behind a cancel. Omitted, Escape blurs and commits
   * as before.
   */
  onCancel?: () => void;
}

/**
 * Text input with inline token autocomplete and resolved value preview.
 *
 * Typing `{` opens a suggestion dropdown. Supports:
 * - Pure references: `{spacing.base}` → kind: 'reference'
 * - Expressions: `{spacing.base} + 2` → kind: 'expression'
 * - Multiple refs: `{a} * {b}` → kind: 'expression'
 * - Raw values: `16` → kind: 'raw'
 *
 * When the value contains references or expressions, a hint shows the resolved result.
 */
export function ValueSourceInput({
  id,
  text,
  sceneTarget,
  onTextChange,
  onCommit,
  compatibleTypes,
  directBindingOnly = false,
  tokenType = 'keyword',
  showResolvedHint = true,
  excludePath,
  className,
  containerClassName,
  placeholder,
  ariaLabel,
  'aria-describedby': describedBy,
  'aria-invalid': invalid,
  onFocus,
  onCancel,
}: ValueSourceInputProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [inputEl, setInputEl] = useState<HTMLInputElement | null>(null);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const doc = useWorkspaceDoc();
  const snapshot = useTokenResolutionSnapshot(sceneTarget);
  const sets = useParticipatingTokenSets(
    snapshot?.flatContext ?? EMPTY_CONTEXT,
  );
  const enabledPaths = snapshot?.enabledPaths ?? EMPTY_PATHS;

  // An Enter (or suggestion-select) commit already fires `onCommit` and then
  // blurs the input. The blur path schedules its OWN debounced commit, which
  // would re-commit the (now resolved-px) `text` and silently wipe the just-
  // stored source entry. This ref lets the blur path know a commit already
  // happened so it can close the dropdown without re-committing.
  const committedExplicitly = useRef(false);

  // Closing the dropdown via blur is delayed so the user can click a
  // suggestion (mousedown on a suggestion fires before blur completes).
  // Re-focusing within the window cancels the close.
  const closeAfterBlur = useDebouncedCallback(() => {
    setShowSuggestions(false);
    onCommit(text);
  }, 150);

  const partialRef = showSuggestions ? extractPartialRef(text) : null;

  const suggestions = useMemo(() => {
    if (partialRef === null) return [];
    return filterTokens(sets, {
      query: partialRef.partial,
      compatibleTypes,
      ...(directBindingOnly ? { allowedPaths: enabledPaths } : {}),
      excludePath,
      limit: MAX_AUTOCOMPLETE_SUGGESTIONS,
    });
  }, [
    partialRef,
    sets,
    compatibleTypes,
    directBindingOnly,
    enabledPaths,
    excludePath,
  ]);

  const dropdownOpen = suggestions.length > 0;

  // Positioning-only overlay for the suggestion dropdown: anchor to the input,
  // `flip()` opens it upward near the screen bottom, `size` caps its height.
  // Dismiss is left to the component's own blur/key logic (outsidePress +
  // escapeKey disabled) so the delicate explicit-commit path stays intact.
  const { nodeId, setFloating, floatingStyles, getFloatingProps } = useOverlay({
    open: dropdownOpen,
    onOpenChange: (o) => {
      if (!o) setShowSuggestions(false);
    },
    anchor: inputEl,
    placement: 'bottom-start',
    role: 'listbox',
    dismiss: { outsidePress: false, escapeKey: false },
  });

  // Resolve the current text to show a preview hint
  const resolvedHint = useMemo(() => {
    if (!showResolvedHint || !snapshot) return null;
    return resolveRawTextToDisplay(
      text,
      tokenType,
      asTokenResolutionContext(
        snapshot.flatContext,
        doc.tokenStore.getBaseFontSize(),
      ),
    );
  }, [text, tokenType, snapshot, doc, showResolvedHint]);

  function handleSelect(path: string) {
    if (partialRef === null) return;
    // Cut the partial ref the user was typing, replace with the completed
    // reference. Preserve the original prefix (`{` or `$`) so users that
    // started typing in one syntax don't get switched to the other.
    const completed = insertTokenReference(text, path);
    onTextChange(completed);
    // Cancel any pending blur-commit and mark this as an explicit commit so the
    // refocus-then-blur cycle below doesn't re-commit the resolved px.
    closeAfterBlur.cancel();
    committedExplicitly.current = true;
    onCommit(completed);
    setShowSuggestions(false);
    inputRef.current?.focus();
  }

  function handleFocus() {
    closeAfterBlur.cancel();
    committedExplicitly.current = false;
    setShowSuggestions(extractPartialRef(text) !== null);
    onFocus?.();
  }

  function handleBlur() {
    // If a commit already fired (Enter / suggestion-select), don't schedule a
    // second one — that would re-commit the now-resolved px and wipe the entry.
    if (committedExplicitly.current) {
      committedExplicitly.current = false;
      setShowSuggestions(false);
      return;
    }
    closeAfterBlur.trigger();
  }

  function handleChange(newText: string) {
    onTextChange(newText);
    setShowSuggestions(extractPartialRef(newText) !== null);
  }

  return (
    <div className={cn('relative', containerClassName)}>
      <input
        id={id}
        ref={(el) => {
          inputRef.current = el;
          setInputEl(el);
        }}
        className={className}
        value={text}
        placeholder={placeholder}
        aria-label={ariaLabel}
        aria-describedby={describedBy}
        aria-invalid={invalid}
        onChange={(e) => handleChange(e.target.value)}
        onFocus={handleFocus}
        onBlur={handleBlur}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            if (suggestions.length > 0 && partialRef !== null) {
              // Accepting a suggestion consumes the Enter; a plain commit
              // leaves it to the surrounding form (e.g. a Token editor that
              // creates on Enter).
              e.preventDefault();
              handleSelect(suggestions[0].path);
            } else {
              // Commit once here; cancel + flag the pending blur-commit so the
              // `blur()` below doesn't re-commit the resolved px (which would
              // silently wipe the just-stored advanced-value source entry).
              closeAfterBlur.cancel();
              committedExplicitly.current = true;
              onCommit(text);
              setShowSuggestions(false);
              inputRef.current?.blur();
            }
          }
          if (e.key === 'Escape') {
            // An Escape that closes the suggestions is theirs alone: it must
            // not also dismiss the popover or dialog hosting this field.
            if (dropdownOpen) e.stopPropagation();
            if (onCancel) {
              if (dropdownOpen) {
                setShowSuggestions(false);
                return;
              }
              closeAfterBlur.cancel();
              committedExplicitly.current = true;
              onCancel();
              return;
            }
            setShowSuggestions(false);
            inputRef.current?.blur();
          }
        }}
      />

      {/* Resolved value hint */}
      {resolvedHint !== null && !showSuggestions && (
        <OverflowFadeText
          className={`absolute -bottom-4 left-0 text-caption max-w-full ${resolvedHint.error ? 'text-danger/70' : 'text-[var(--foreground-muted)]'}`}
        >
          = {resolvedHint.text}
        </OverflowFadeText>
      )}

      {/* Autocomplete suggestions */}
      {dropdownOpen && (
        <OverlayPortal nodeId={nodeId}>
          <div
            ref={setFloating}
            style={{ ...floatingStyles, width: inputEl?.offsetWidth }}
            className='z-50 bg-[var(--glass-bg)] border border-[var(--glass-border)] rounded shadow-lg max-h-40 overflow-y-auto'
            {...getFloatingProps()}
          >
            {suggestions.map(({ path, setName }) => (
              <button
                key={path}
                type='button'
                className='w-full text-left px-2 py-1 text-caption hover:bg-[var(--surface-hover)] flex items-center gap-2'
                onPointerDown={(e) => {
                  e.preventDefault();
                  handleSelect(path);
                }}
              >
                <OverflowFadeText className='font-mono flex-1'>
                  {path}
                </OverflowFadeText>
                <span className='text-[var(--foreground-muted)] shrink-0'>
                  {setName}
                </span>
              </button>
            ))}
          </div>
        </OverlayPortal>
      )}
    </div>
  );
}
import { OverflowFadeText } from '@/shared/styles/OverflowFadeText';
