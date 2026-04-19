import { useState, useRef, useMemo } from 'react';
import { useVariableSets } from '../hooks';
import { Braces } from 'lucide-react';
import type { VariableType } from '@repo/engine/variables';
import { MAX_AUTOCOMPLETE_SUGGESTIONS } from '../constants';

interface ReferenceInputProps {
  /** Current reference path, or null if in raw mode */
  referencePath: string | null;
  /** Expected variable type for filtering autocomplete */
  expectedType: VariableType;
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
  const sets = useVariableSets();

  // Compute suggestions
  const suggestions = useMemo(() => {
    if (!editing) return [];
    const lowerQuery = query.toLowerCase();
    const results: { path: string; setName: string }[] = [];
    for (const [, set] of sets) {
      for (const [path, variable] of Object.entries(set.variables)) {
        if (variable.type !== expectedType) continue;
        if (lowerQuery && !path.toLowerCase().includes(lowerQuery)) continue;
        results.push({ path, setName: set.name });
      }
    }
    return results.slice(0, MAX_AUTOCOMPLETE_SUGGESTIONS);
  }, [editing, query, sets, expectedType]);

  if (referencePath && !editing) {
    // Show reference badge with clear button
    return (
      <div className="flex items-center gap-1 flex-1">
        <button
          type="button"
          className="flex-1 text-left px-1.5 py-0.5 text-[10px] font-mono bg-[var(--color-accent)]/10 text-[var(--color-accent)] rounded truncate"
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
          ref={inputRef}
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
          placeholder="variable.path"
          className="w-full px-1.5 py-0.5 text-[10px] font-mono bg-[var(--panel-input-bg)] text-[var(--foreground)] rounded border border-[var(--color-accent)] outline-none"
        />
        {suggestions.length > 0 && (
          <div className="absolute top-full left-0 right-0 mt-0.5 z-50 bg-[var(--glass-bg)] border border-[var(--glass-border)] rounded shadow-lg max-h-32 overflow-y-auto">
            {suggestions.map(({ path, setName }) => (
              <button
                key={path}
                type="button"
                className="w-full text-left px-2 py-1 text-[10px] hover:bg-[var(--surface-hover)] flex justify-between"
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
        title="Use variable reference"
        onClick={() => {
          setEditing(true);
          setQuery('');
          requestAnimationFrame(() => inputRef.current?.focus());
        }}
      >
        <Braces size={12} />
      </button>
    </div>
  );
}
