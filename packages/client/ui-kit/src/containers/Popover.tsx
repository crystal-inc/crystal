import { type CSSProperties, type JSX, type ReactNode } from 'react';
import { cn } from '../utils/cn';
import {
  FloatingFocusManager,
  OverlayPortal,
  useOverlay,
  type Placement,
  type SizeOptions,
} from '../overlays';
import { Glass } from './Glass';

/** The appearance-only slice of `CSSProperties` a caller may restyle. */
type PopoverSurfaceStyle = Pick<
  CSSProperties,
  | 'background'
  | 'backgroundColor'
  | 'backdropFilter'
  | 'border'
  | 'borderColor'
  | 'borderRadius'
  | 'boxShadow'
  | 'color'
  | 'padding'
>;

interface PopoverProps {
  'aria-label'?: string;
  children: ReactNode;
  /** Element or rect the popover positions itself against. */
  anchor: HTMLElement | DOMRect;
  /** Called on outside click or Escape. */
  onClose: () => void;
  className?: string;
  placement?: Placement;
  gap?: number;
  /** Appearance overrides for the popover surface (e.g. an inverted menu).
   *  Deliberately NOT `CSSProperties`: the overlay engine owns position, and a
   *  stray `top` / `transform` here would fight it. */
  surfaceStyle?: PopoverSurfaceStyle;
  /**
   * `'glass'` (default) frosts the popover surface itself. `'bare'` positions
   * ONLY — no glass, no padding, no rounding — for a child that brings its own
   * surface (e.g. a `FloatingContainer`).
   *
   * Use `'bare'` rather than neutralising the glass through `surfaceStyle`:
   * `Glass` also sets `-webkit-backdrop-filter`, which an override would have
   * to remember to clear, and forgetting it leaves a blur halo around the
   * child's corners on WebKit.
   */
  surface?: 'glass' | 'bare';
  /**
   * When true the popover is pointer-transparent and never grabs focus, so the
   * element behind it (typically the anchor input) keeps focus + interactivity.
   * Escape still dismisses; outside-press does NOT (so clicks on the anchor
   * input itself don't tear the popover down).
   */
  focusTransparent?: boolean;
  /** The overlay's stacking layer; defaults to 50. Raise it when the anchor sits in chrome that
   *  itself stacks above 50, so the popover is not drawn beneath its own anchor. */
  zIndex?: number;
  /**
   * `'surface'` (default): capped to the viewport, the surface itself scrolls.
   * `'none'`: the surface is never made a scroll container — for a short menu
   * that draws its own rounded, shadowed card. WebKit does not clip a
   * transformed scroll container's layer to its corner radius, so such a card
   * shows square corners of its shadow.
   */
  scroll?: 'surface' | 'none';
}

/** Keeps the viewport cap without making the surface a scroll container. */
const capHeightOnly: SizeOptions['apply'] = ({ availableHeight, elements }) => {
  elements.floating.style.maxHeight = `${Math.max(0, availableHeight)}px`;
};

/**
 * Floating popover anchored to an element or rect, positioned + dismissed
 * through the shared `useOverlay` (Floating UI) subsystem. Dismisses on outside
 * press + Escape. `focusTransparent` lets the popover sit on top of a focused
 * input without interrupting typing — it skips the focus trap, disables
 * outside-press dismissal, and renders pointer-transparent.
 */
export function Popover({
  children,
  anchor,
  onClose,
  className,
  placement = 'bottom-start',
  gap,
  surfaceStyle,
  surface = 'glass',
  focusTransparent,
  zIndex,
  scroll = 'surface',
  'aria-label': ariaLabel,
}: PopoverProps): JSX.Element {
  const { nodeId, setFloating, floatingStyles, context, getFloatingProps } =
    useOverlay({
      open: true,
      onOpenChange: (o) => {
        if (!o) onClose();
      },
      anchor,
      placement,
      gap,
      ...(scroll === 'none' ? { applySize: capHeightOnly } : {}),
      role: 'dialog',
      dismiss: focusTransparent
        ? { outsidePress: false }
        : { outsidePress: true },
    });

  // `surfaceStyle` goes FIRST so the overlay engine's positioning always wins —
  // its type already excludes layout properties, this is the belt to that brace.
  const style: CSSProperties = {
    ...surfaceStyle,
    ...floatingStyles,
    zIndex: zIndex ?? 50,
    ...(focusTransparent ? { pointerEvents: 'none' } : null),
  };

  const surfaceElement = (
    <div
      ref={setFloating}
      data-popover-content
      data-popover-surface={surface}
      tabIndex={focusTransparent ? -1 : 0}
      className={cn(
        'relative flex flex-col',
        surface === 'glass' && 'gap-0.5 rounded-3xl p-1.5',
        className,
      )}
      style={style}
      {...getFloatingProps()}
      aria-label={ariaLabel}
    >
      {children}
    </div>
  );

  const content =
    surface === 'glass' ? <Glass>{surfaceElement}</Glass> : surfaceElement;

  return (
    <OverlayPortal nodeId={nodeId}>
      {focusTransparent ? (
        content
      ) : (
        <FloatingFocusManager context={context} modal={false}>
          {content}
        </FloatingFocusManager>
      )}
    </OverlayPortal>
  );
}
