import { useState, useRef, useMemo } from 'react';
import { FloatingPortal, useOverlay } from '@repo/ui-kit/overlays';
import { useParticipatingTokenSets } from '@/features/editor/core/tokens';
import { SelectPoint3d } from '@repo/ui-kit/icons';
import type { TokenType } from '@repo/engine/tokens';
import { MAX_AUTOCOMPLETE_SUGGESTIONS } from './ValueSourceInput';
import { filterTokens } from '@/features/editor/core/values/autocomplete/filterTokens';

interface ReferenceInputProps {
  /** Current reference path, or null if in raw mode */
  referencePath: string | null;
  /**
   * The Token type a reference here must have, for autocomplete filtering.
   * `undefined` when the slot has no Token type at all — a composite KEYWORD
   * part — so nothing is ever suggested and no reference can be made.
   */
  expectedType: TokenType | undefined;
  /** Called when user selects a reference */
  onSetReference: (path: string) => void;
  /** Called when user clears the reference (back to raw) */
  onClearReference: () => void;
  /** Raw value input to render when not in reference mode */
  children: React.ReactNode;
}

export function ReferenceInput({
  referencePath,
  expectedType,
  onSetReference,
  onClearReference,
  children,
}: ReferenceInputProps) {
  const [editing, setEditing] = useState(false);
  const [query, setQuery] = useState(referencePath ?? '');
  const inputRef = useRef<HTMLInputElement>(null);
  const [inputEl, setInputEl] = useState<HTMLInputElement | null>(null);
  const sets = useParticipatingTokenSets();

  // Compute suggestions
  const suggestions = useMemo(() => {
    if (!editing) return [];
    return filterTokens(sets, {
      query,
      compatibleTypes: expectedType === undefined ? [] : [expectedType],
      limit: MAX_AUTOCOMPLETE_SUGGESTIONS,
    });
  }, [editing, query, sets, expectedType]);

  const dropdownOpen = editing && suggestions.length > 0;

  // Positioning-only overlay for the suggestion dropdown (anchored to the path
  // input). Dismiss is left to the input's own blur/key handling so selection
  // and commit stay untouched.
  const { setFloating, floatingStyles, getFloatingProps } = useOverlay({
    open: dropdownOpen,
    onOpenChange: (o) => {
      if (!o) setEditing(false);
    },
    anchor: inputEl,
    placement: 'bottom-start',
    role: 'listbox',
    dismiss: { outsidePress: false, escapeKey: false },
  });

  if (referencePath && !editing) {
    // Show reference badge with clear button
    return (
      <div className="flex items-center gap-1 flex-1">
        <button
          type="button"
          className="flex-1 text-left px-1.5 py-0.5 text-caption font-mono bg-[var(--color-accent)]/10 text-[var(--color-accent)] rounded truncate"
          onClick={() => {
            setEditing(true);
            setQuery(referencePath);
            requestAnimationFrame(() => inputRef.current?.focus());
          }}
        >
          {'{' + referencePath + '}'}
        </button>
        <button
          type="button"
          className="text-[var(--foreground-muted)] hover:text-[var(--foreground)]"
          onClick={onClearReference}
        >
          ×
        </button>
      </div>
    );
  }

  if (editing) {
    // Show path input with autocomplete
    return (
      <div className="relative flex-1">
        <input
          ref={(el) => {
            inputRef.current = el;
            setInputEl(el);
          }}
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              setEditing(false);
              setQuery('');
            } else if (e.key === 'Enter' && suggestions.length > 0) {
              onSetReference(suggestions[0]!.path);
              setEditing(false);
            }
          }}
          onBlur={() => setEditing(false)}
          placeholder="token.path"
          className="w-full px-1.5 py-0.5 text-caption font-mono bg-[var(--panel-input-bg)] text-[var(--foreground)] rounded border border-[var(--color-accent)] outline-none"
        />
        {dropdownOpen && (
          <FloatingPortal>
            <div
              ref={setFloating}
              style={{ ...floatingStyles, width: inputEl?.offsetWidth }}
              className="z-50 bg-[var(--glass-bg)] border border-[var(--glass-border)] rounded shadow-lg max-h-32 overflow-y-auto"
              {...getFloatingProps()}
            >
              {suggestions.map(({ path, setName }) => (
                <button
                  key={path}
                  type="button"
                  className="w-full text-left px-2 py-1 text-caption hover:bg-[var(--surface-hover)] flex justify-between"
                  onPointerDown={(e) => {
                    e.preventDefault();
                    onSetReference(path);
                    setEditing(false);
                  }}
                >
                  <span className="font-mono">{path}</span>
                  <span className="text-[var(--foreground-muted)]">{setName}</span>
                </button>
              ))}
            </div>
          </FloatingPortal>
        )}
      </div>
    );
  }

  // Raw mode — show children + toggle button
  return (
    <div className="flex items-center gap-1 flex-1">
      {children}
      <button
        type="button"
        className="shrink-0 text-[var(--foreground-muted)] hover:text-[var(--foreground)] opacity-50 hover:opacity-100"
        title="Use token reference"
        onClick={() => {
          setEditing(true);
          setQuery('');
          requestAnimationFrame(() => inputRef.current?.focus());
        }}
      >
        <SelectPoint3d size={12} strokeWidth={1.5} />
      </button>
    </div>
  );
}
