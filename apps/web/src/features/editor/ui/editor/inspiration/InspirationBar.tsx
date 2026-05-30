import { useInspiration } from '@/features/editor/core/hooks/useInspiration';
import { useKeyDown } from '@repo/shared/react';

/**
 * Floating canvas bar for the inspiration phase. Renders only while an
 * inspiration session is active. Shows a hint label + a primary "Gotowe"
 * button that commits the chosen variant (teardown) and closes the session.
 * `Esc` triggers the same close.
 */
export function InspirationBar() {
  const { active, close } = useInspiration();

  useKeyDown((e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      void close();
    }
  }, active);

  if (!active) return null;

  return (
    <div
      className="flex items-center gap-3 px-3 py-1.5 rounded-lg border border-[var(--glass-border)] shadow-[var(--glass-shadow)]"
      style={{
        background: 'var(--glass-bg)',
        backdropFilter: 'blur(8px) saturate(150%)',
        WebkitBackdropFilter: 'blur(8px) saturate(150%)',
      }}
    >
      <span className="text-xs text-[var(--foreground-muted)]">
        Faza inspiracji — wybierz wariant
      </span>
      <button
        type="button"
        onClick={() => void close()}
        className="px-3 py-1 rounded-md bg-primary text-primary-foreground text-xs font-medium hover:bg-primary/90 transition-colors cursor-pointer"
      >
        Gotowe
      </button>
    </div>
  );
}
