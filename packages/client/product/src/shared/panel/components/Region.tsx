import type { ComponentPropsWithoutRef, Ref } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import { usePanelContext } from '../context/PanelContext';
import { panelAxis } from '../geometry';

interface PanelRegionProps extends Omit<
  ComponentPropsWithoutRef<'div'>,
  'children'
> {
  children: React.ReactNode;
  as?: 'aside' | 'div' | 'section';
  /**
   * The region's own element, for a caller that must MEASURE it.
   *
   * A region whose height the controller supplies never needs this — it
   * already knows the number. One rendered at an AUTOMATIC height does: the
   * size in context is then a default nobody chose, and a drag starting from
   * it would jump the region to that default before the pointer had moved.
   * Handing the element out lets the owner report what the region actually is.
   *
   * Named `elementRef` rather than `ref` for the reason `FloatingContainer`
   * is: `as` makes the rendered element polymorphic, and JSX would resolve a
   * plain `ref` against the default `div`.
   */
  elementRef?: Ref<HTMLElement>;
}

/**
 * A region sized on the panel's own axis and filling the other, carrying no
 * surface of its own — the bare geometry a resize handle needs, and nothing
 * else. `Panel.Docked` is this plus a docked panel's chrome.
 *
 * It is `relative`, which is what lets `Panel.ResizeHandle` pin itself to the
 * region's inner edge instead of to whatever ancestor happens to be positioned.
 *
 * It does NOT scroll. A region that needs to is given a scrolling child, so the
 * handle stays pinned to the edge rather than scrolling away with the content.
 */
export function PanelRegion({
  children,
  as: Element = 'div',
  className,
  style,
  elementRef,
  ...props
}: PanelRegionProps) {
  const {
    state: { collapsed, size, side },
  } = usePanelContext();

  if (collapsed) return null;

  const horizontal = panelAxis(side) === 'x';

  return (
    <Element
      {...props}
      // Every supported `as` target is an HTMLElement; JSX narrows the
      // polymorphic intrinsic to the default div's ref type.
      ref={elementRef as Ref<HTMLDivElement>}
      className={cn(
        'relative flex shrink-0 flex-col',
        horizontal ? 'h-full' : 'w-full',
        className,
      )}
      style={
        horizontal ? { width: size, ...style } : { height: size, ...style }
      }
    >
      {children}
    </Element>
  );
}
