import type { CSSProperties, ReactNode } from 'react';
import { Glass } from '@repo/ui-kit/containers/Glass';
import { cn } from '@repo/ui-kit/utils/cn';
import { usePanelContext } from '../context/PanelContext';

/**
 * How the panel occupies space.
 *
 * - `floating` (default) — a fixed rounded card positioned by the provider's
 *   width / top / side offsets, over a full-bleed canvas.
 * - `docked` — fills its flex parent and runs flush to the viewport edge: no
 *   rounding, no shadow, no own positioning.
 *
 * A module INSIDE a `Panel.Stack` is not a variant here — it's a
 * `FloatingContainer` (`@repo/ui-kit`), the surface shared with the view menu.
 */
export type PanelVariant = 'floating' | 'docked';

// `pointer-events-auto`: `Editor.Content` disables pointer events so clicks reach
// the full-window canvas beneath the shell; panels take input, so they opt in.
const VARIANT_CLASS: Record<PanelVariant, string> = {
  floating:
    'fixed z-40 flex flex-col overflow-hidden rounded-2xl pointer-events-auto',
  docked:
    'relative z-40 flex h-full shrink-0 flex-col overflow-hidden pointer-events-auto',
};

/** Opaque chrome surface — the editor shell never frosts these, so the glass
 *  filters are explicitly off and the fill comes from the editor tokens. */
const OPAQUE_SURFACE: CSSProperties = {
  border: 'none',
  backdropFilter: 'none',
  WebkitBackdropFilter: 'none',
};

/** …and the same surface lifted off the shell. A docked panel is flush with the
 *  shell and stays flat; anything floating over the canvas casts a shadow. */
const ELEVATED_SURFACE: CSSProperties = {
  ...OPAQUE_SURFACE,
  boxShadow: 'var(--editor-surface-shadow)',
};

interface PanelRootProps {
  children: ReactNode;
  /** Render only the visual surface when a parent already owns the landmark. */
  as?: 'aside' | 'div';
  variant?: PanelVariant;
  /** Extra classes for the panel element — the template's escape hatch. */
  className?: string;
  /** Extra inline styles, merged last so a template can override the variant. */
  style?: CSSProperties;
}

export function PanelRoot({
  children,
  as: Element = 'aside',
  variant = 'floating',
  className,
  style,
}: PanelRootProps) {
  const { state } = usePanelContext();

  if (state.collapsed) return null;

  const isLeft = state.side === 'left';

  const geometry: CSSProperties =
    variant === 'docked'
      ? { width: state.width }
      : {
          width: state.width,
          top: state.topOffset,
          bottom: state.offset,
          [isLeft ? 'left' : 'right']: state.offset,
        };

  // `ownGlass` picks the surface treatment, and it picks it ONCE: a glass panel
  // gets its fill + blur from `<Glass>`, an opaque one from the editor tokens.
  // Never both — overriding Glass's own filters here is what made the wrapper
  // dead weight before.
  const surface = state.ownGlass
    ? undefined
    : variant === 'docked'
      ? OPAQUE_SURFACE
      : ELEVATED_SURFACE;
  const surfaceClass = state.ownGlass
    ? undefined
    : variant === 'docked'
      ? 'bg-editor-shell'
      : 'bg-editor-surface';

  const surfaceElement = (
    <Element
      className={cn(VARIANT_CLASS[variant], surfaceClass, className)}
      style={{ ...geometry, ...surface, ...style }}
    >
      {children}
    </Element>
  );

  return state.ownGlass ? <Glass>{surfaceElement}</Glass> : surfaceElement;
}
