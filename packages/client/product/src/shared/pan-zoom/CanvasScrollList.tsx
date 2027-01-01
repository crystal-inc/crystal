import type { ComponentProps } from 'react';

/**
 * A list that scrolls inside a canvas's content (`useCanvasPanZoom`'s `contentProps`) and leaves
 * the text around it, and its own, sharp at any zoom: see `canvasSheet`. `className` places the
 * list and caps its height, `contentClassName` lays out its rows, and the rest goes to the element
 * that scrolls. What holds the list must have no paint of its own, for it is not scaled.
 */
export function CanvasScrollList({
  className,
  contentClassName,
  children,
  ...list
}: ComponentProps<'div'> & { readonly contentClassName?: string }) {
  return (
    <div data-canvas-list='' className={className}>
      <div {...list} data-canvas-list-scroll=''>
        <div data-canvas-list-size=''>
          <div data-canvas-list-content='' className={contentClassName}>
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}
