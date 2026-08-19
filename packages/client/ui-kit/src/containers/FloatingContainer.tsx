import {
  type ComponentPropsWithoutRef,
  type CSSProperties,
  type Ref,
  type ReactNode,
} from 'react';
import { cn } from '../utils/cn';
import { RADIUS } from '../theme/radius';

/**
 * Surface tone. `light` is the default chrome card; `inverted` is the dark
 * high-contrast card used for transient menus that must read as "on top of"
 * the chrome rather than part of it.
 *
 * A tone is NOT a theme: `inverted` stays dark in light mode and light in dark
 * mode, because its job is contrast against the surrounding chrome.
 */
export type FloatingTone = 'light' | 'inverted';

const TONE_STYLE: Record<FloatingTone, CSSProperties> = {
  light: {
    background: 'var(--floating-bg)',
    color: 'var(--floating-fg)',
  },
  inverted: {
    background: 'var(--floating-inverted-bg)',
    color: 'var(--floating-inverted-fg)',
  },
};

interface FloatingContainerProps
  extends Omit<ComponentPropsWithoutRef<'div'>, 'children'> {
  children: ReactNode;
  elementRef?: Ref<HTMLElement>;
  tone?: FloatingTone;
  /** Element to render. Use a landmark (`aside`, `section`) when the container
   *  IS the region, so the surface doesn't cost a semantic wrapper. */
  as?: 'div' | 'aside' | 'section';
  /** Corner radius in px. Default 12. */
  radius?: number;
  /** `false` drops the drop shadow — for a container nested in one that
   *  already casts it, or anchored flush against another surface. */
  elevated?: boolean;
  className?: string;
  style?: CSSProperties;
  /** Landmark plumbing for when the container IS the region. */
  id?: string;
  'aria-label'?: string;
}

/**
 * An OPAQUE floating surface: the shared card behind editor chrome that sits
 * above the canvas — the inspector's Properties module, the view/zoom menu, and
 * anything else that needs the same silhouette.
 *
 * Deliberately not glass. Where `Glass` / `GlassCard` frost whatever is behind
 * them, this is a solid card, so content over a busy canvas stays legible. It
 * owns fill, radius, shadow and clipping only — the caller positions it (the
 * overlay subsystem, a flex stack, …) and supplies the padding.
 *
 * Colours come from `--floating-*`, provided by the consuming app like every
 * other ui-kit CSS variable.
 */
export function FloatingContainer({
  children,
  elementRef,
  tone = 'light',
  as: Element = 'div',
  radius = RADIUS.surface,
  elevated = true,
  className,
  style,
  id,
  'aria-label': ariaLabel,
  ...props
}: FloatingContainerProps) {
  return (
    <Element
      // JSX resolves the polymorphic intrinsic to the default div's narrower
      // ref type. Every supported `as` target is still an HTMLElement.
      ref={elementRef as Ref<HTMLDivElement>}
      {...props}
      id={id}
      aria-label={ariaLabel}
      data-floating-container
      data-tone={tone}
      className={cn('overflow-hidden', className)}
      style={{
        ...TONE_STYLE[tone],
        borderRadius: radius,
        boxShadow: elevated ? 'var(--floating-shadow)' : undefined,
        ...style,
      }}
    >
      {children}
    </Element>
  );
}
