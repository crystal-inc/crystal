import { type ReactNode, type CSSProperties } from 'react';
import { Glass } from './Glass';
import { cn } from '../utils/cn';

interface GlassCardProps {
  children: ReactNode;
  /** Classes for the OUTER glass surface (positioning, width, z-index, …). */
  className?: string;
  /** Classes for the INNER white card (content layout). */
  innerClassName?: string;
  /** Inline style for the outer glass surface (e.g. fixed `top` / `left`). */
  style?: CSSProperties;
  /** Forwarded to `Glass` — overrides the surface alpha (0–1). */
  opacity?: number;
}

/**
 * A frosted glass surface with a white card inset inside it ("view-in-view"):
 * the `m-1` gap lets the frosted edge read as a thin border around the content.
 * The same double-layer look the editor's rail + panels have — but self-contained
 * (its own glass), so it works for standalone floating chrome: a toolbar pill, a
 * floating chip, a HUD, etc.
 *
 * The outer radius is `rounded-2xl`, the inner `rounded-xl`; override either via
 * `className` / `innerClassName`. The inner surface uses `--white`, provided by
 * the consuming app like every ui-kit CSS variable.
 */
export function GlassCard({
  children,
  className,
  innerClassName,
  style,
  opacity,
}: GlassCardProps) {
  return (
    <Glass opacity={opacity}>
      <div className={cn('rounded-2xl', className)} style={style}>
        <div
          className={cn('m-1 overflow-hidden rounded-xl', innerClassName)}
          style={{ background: 'var(--white)' }}
        >
          {children}
        </div>
      </div>
    </Glass>
  );
}
