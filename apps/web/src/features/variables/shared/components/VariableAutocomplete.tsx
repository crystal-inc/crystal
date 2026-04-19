import { useState, useRef, useMemo, useEffect } from 'react';
import { useVariableSets } from '../hooks';
import { useWorkspaceStore } from '@/features/editor/core/stores/workspace';
import {
  parseTypedValue,
  resolveValue,
  type VariableType,
  type ResolvedValue,
} from '@repo/engine/variables';
import { rgbaToHex, isRGBA } from '@repo/paint';
import { MAX_AUTOCOMPLETE_SUGGESTIONS } from '../constants';

interface Suggestion {
  path: string;
  setName: string;
}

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

/** Extract the partial path after the last unclosed `{`. Returns null if no open brace. */
function extractPartialRef(text: string): string | null {
  const lastOpen = text.lastIndexOf('{');
  if (lastOpen === -1) return null;
  const afterOpen = text.slice(lastOpen + 1);
  if (afterOpen.includes('}')) return null;
  return afterOpen;
}

/** Returns true if the text contains a `{reference}` or expression syntax. */
function hasRefOrExpression(text: string): boolean {
  return /\{[^}]+\}/.test(text);
}

/** Format a resolved value for display in the hint. */
function formatResolved(value: ResolvedValue): string {
  if (typeof value === 'number') return String(Math.round(value * 1000) / 1000);
  if (typeof value === 'boolean') return String(value);
  if (typeof value === 'string') return value;
  if (isRGBA(value)) return rgbaToHex(value);
  return String(value);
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
  const blurTimeoutRef = useRef<ReturnType<typeof setTimeout>>();
  const sets = useVariableSets();

  useEffect(() => () => {
    if (blurTimeoutRef.current) clearTimeout(blurTimeoutRef.current);
  }, []);

  const partialRef = showSuggestions ? extractPartialRef(text) : null;

  const suggestions = useMemo(() => {
    if (partialRef === null) return [];
    const lower = partialRef.toLowerCase();
    const results: Suggestion[] = [];

    for (const [, set] of sets) {
      for (const [path, variable] of Object.entries(set.variables)) {
        if (path === excludePath) continue;
        if (compatibleTypes && !compatibleTypes.includes(variable.type)) continue;
        if (lower && !path.toLowerCase().includes(lower)) continue;
        results.push({ path, setName: set.name });
      }
    }
    return results.slice(0, MAX_AUTOCOMPLETE_SUGGESTIONS);
  }, [partialRef, sets, compatibleTypes, excludePath]);

  // Resolve the current text to show a preview hint
  const resolvedHint = useMemo((): { text: string; error: boolean } | null => {
    if (!hasRefOrExpression(text)) return null;

    const parsed = parseTypedValue(text, variableType);
    if (parsed.kind === 'raw') return null;

    const context = useWorkspaceStore.getState().workspace?.variableStore.getFlatContext();
    if (!context) return null;

    const result = resolveValue(parsed, context);
    if (result === undefined) return { text: 'unresolved', error: true };

    return { text: formatResolved(result), error: false };
  }, [text, variableType]);

  function handleSelect(path: string) {
    const lastOpen = text.lastIndexOf('{');
    const before = text.slice(0, lastOpen);
    const completed = `${before}{${path}}`;
    onTextChange(completed);
    onCommit(completed);
    setShowSuggestions(false);
    inputRef.current?.focus();
  }

  function handleFocus() {
    if (blurTimeoutRef.current) clearTimeout(blurTimeoutRef.current);
    setShowSuggestions(extractPartialRef(text) !== null);
  }

  function handleBlur() {
    blurTimeoutRef.current = setTimeout(() => {
      setShowSuggestions(false);
      onCommit(text);
    }, 150);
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
