import { useNodeHasUnresolvedBinding } from '@/features/editor/core/variables';

/**
 * Compact `{dot.path}` pill shown anywhere a node property is bound to a
 * variable. Goes red when the binding can't be resolved under the current
 * cascade — owning set is Off, the set is Library (bindings don't feed from
 * `source`), the variable was renamed, or it was deleted outright. The path
 * itself stays visible so the user can still identify & fix the binding.
 */
interface VariableBindingPillProps {
  path: string;
  /** Tailwind overrides for spacing / max-width — the base look is fixed. */
  className?: string;
  /** When true, also render a small red dot next to the pill (for contexts
   *  where the pill alone is too subtle). */
  showDot?: boolean;
}

export function VariableBindingPill({ path, className, showDot = true }: VariableBindingPillProps) {
  const unresolved = useNodeHasUnresolvedBinding(path);
  return (
    <span
      className="flex items-center gap-1 min-w-0 overflow-hidden"
      title={unresolved ? `{${path}} — unresolved` : `{${path}}`}
    >
      {showDot && unresolved && (
        <span className="w-1.5 h-1.5 rounded-full bg-red-400 shrink-0" aria-hidden />
      )}
      <span
        className={`px-1.5 py-0.5 rounded-md text-caption font-mono transition-colors truncate ${
          unresolved
            ? 'bg-red-500/15 text-red-400 border border-red-400/40 hover:text-red-300'
            : 'bg-[var(--surface-hover)] text-[var(--foreground-muted)] hover:text-[var(--foreground)]'
        } ${className ?? ''}`}
      >
        {`{${path}}`}
      </span>
    </span>
  );
}
