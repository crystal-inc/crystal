import { useState, useRef, useMemo } from 'react';
import { useDebouncedCallback } from '@repo/shared/react';
import { useVariableSets, useVariableVersion } from '../hooks';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import type { VariableType } from '@repo/engine/variables';
import { filterVariables } from '../domain/filter';
import { resolveRawTextToDisplay } from '../domain/resolve';

export const MAX_AUTOCOMPLETE_SUGGESTIONS = 5;

interface VariableAutocompleteProps {
  /** Current text value of the input */
  text: string;
  /** Called on every keystroke */
  onTextChange: (text: string) => void;
  /** Called when user commits (Enter/blur) */
  onCommit: (text: string) => void;
  /** Filter suggestions to these types. Undefined = show all. */
  compatibleTypes?: VariableType[];
  /** Variable type for parsing and resolving. Used for the preview hint. */
  variableType?: VariableType;
  /** Path of the variable being edited — excluded from suggestions to prevent self-reference. */
  excludePath?: string;
  className?: string;
  placeholder?: string;
}

/**
 * Extract the partial path after the last open `{` or `$`. Both reference
 * syntaxes are supported in the input. Returns null when no open trigger.
 */
function extractPartialRef(
  text: string,
): { prefix: '{' | '$'; partial: string } | null {
  const lastBrace = text.lastIndexOf('{');
  const lastDollar = text.lastIndexOf('$');
  // The later trigger wins; whitespace/comma/closing-brace after a trigger
  // means the user has moved on, so we ignore it.
  if (lastBrace > lastDollar) {
    const after = text.slice(lastBrace + 1);
    if (after.includes('}')) return null;
    return { prefix: '{', partial: after };
  }
  if (lastDollar > -1) {
    const after = text.slice(lastDollar + 1);
    // `$path` is a "word" — break at whitespace, comma, or closing brace.
    if (/[\s,}]/.test(after)) return null;
    return { prefix: '$', partial: after };
  }
  return null;
}

/**
 * Text input with inline variable autocomplete and resolved value preview.
 *
 * Typing `{` opens a suggestion dropdown. Supports:
 * - Pure references: `{spacing.base}` → kind: 'reference'
 * - Expressions: `{spacing.base} + 2` → kind: 'expression'
 * - Multiple refs: `{a} * {b}` → kind: 'expression'
 * - Raw values: `16` → kind: 'raw'
 *
 * When the value contains references or expressions, a hint shows the resolved result.
 */
export function VariableAutocomplete({
  text,
  onTextChange,
  onCommit,
  compatibleTypes,
  variableType = 'string',
  excludePath,
  className,
  placeholder,
}: VariableAutocompleteProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const sets = useVariableSets();
  const wsVersion = useVariableVersion();
  const doc = useWorkspaceDoc();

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
    return filterVariables(sets, {
      query: partialRef.partial,
      compatibleTypes,
      excludePath,
      limit: MAX_AUTOCOMPLETE_SUGGESTIONS,
    });
  }, [partialRef, sets, compatibleTypes, excludePath]);

  // Resolve the current text to show a preview hint
  const resolvedHint = useMemo(() => {
    const context = doc.variableStore.getFlatContext();
    return resolveRawTextToDisplay(text, variableType, context);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, variableType, wsVersion, doc]);

  function handleSelect(path: string) {
    if (partialRef === null) return;
    // Cut the partial ref the user was typing, replace with the completed
    // reference. Preserve the original prefix (`{` or `$`) so users that
    // started typing in one syntax don't get switched to the other.
    const triggerChar = partialRef.prefix;
    const lastOpen = text.lastIndexOf(triggerChar);
    const before = text.slice(0, lastOpen);
    const completed = triggerChar === '{' ? `${before}{${path}}` : `${before}$${path}`;
    onTextChange(completed);
    onCommit(completed);
    setShowSuggestions(false);
    inputRef.current?.focus();
  }

  function handleFocus() {
    closeAfterBlur.cancel();
    setShowSuggestions(extractPartialRef(text) !== null);
  }

  function handleBlur() {
    closeAfterBlur.trigger();
  }

  function handleChange(newText: string) {
    onTextChange(newText);
    setShowSuggestions(extractPartialRef(newText) !== null);
  }

  return (
    <div className="relative">
      <input
        ref={inputRef}
        className={className}
        value={text}
        placeholder={placeholder}
        onChange={(e) => handleChange(e.target.value)}
        onFocus={handleFocus}
        onBlur={handleBlur}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            if (suggestions.length > 0 && partialRef !== null) {
              handleSelect(suggestions[0].path);
            } else {
              onCommit(text);
              setShowSuggestions(false);
              inputRef.current?.blur();
            }
          }
          if (e.key === 'Escape') {
            setShowSuggestions(false);
            inputRef.current?.blur();
          }
        }}
      />

      {/* Resolved value hint */}
      {resolvedHint !== null && !showSuggestions && (
        <div className={`absolute -bottom-4 left-0 text-[9px] truncate max-w-full ${resolvedHint.error ? 'text-red-400/70' : 'text-[var(--foreground-muted)]'}`}>
          = {resolvedHint.text}
        </div>
      )}

      {/* Autocomplete suggestions */}
      {suggestions.length > 0 && (
        <div className="absolute top-full left-0 right-0 mt-0.5 z-50 bg-[var(--glass-bg)] border border-[var(--glass-border)] rounded shadow-lg max-h-40 overflow-y-auto">
          {suggestions.map(({ path, setName }) => (
            <button
              key={path}
              type="button"
              className="w-full text-left px-2 py-1 text-[10px] hover:bg-[var(--surface-hover)] flex items-center gap-2"
              onPointerDown={(e) => {
                e.preventDefault();
                handleSelect(path);
              }}
            >
              <span className="font-mono flex-1 truncate">{path}</span>
              <span className="text-[var(--foreground-muted)] shrink-0">{setName}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
