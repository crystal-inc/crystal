import type { ReactNode } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';

/**
 * The white inner card every editor panel's content sits on: inset (`m-1`)
 * inside the panel's glass so the frosted edge reads as a thin border around it.
 *
 * The left rail + main panel render WITHOUT their own glass — a single shared
 * `LeftGlassTray` sits behind both — while the right panel keeps its own glass;
 * either way the content lands on this same white card. Pass the flex layout
 * (e.g. `flex flex-col flex-1 min-h-0`) via `className`.
 */
export function PanelCard({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div
      className={cn('m-1 overflow-hidden rounded-xl', className)}
      style={{ background: 'var(--white)' }}
    >
      {children}
    </div>
  );
}
