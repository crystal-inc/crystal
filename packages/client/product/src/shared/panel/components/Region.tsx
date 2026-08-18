import type { ComponentPropsWithoutRef } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import { usePanelContext } from '../context/PanelContext';
import { panelAxis } from '../geometry';

interface PanelRegionProps
  extends Omit<ComponentPropsWithoutRef<'div'>, 'children'> {
  children: React.ReactNode;
  as?: 'aside' | 'div' | 'section';
  /**
   * How the size is spent.
   *
   * `'exact'` (default) takes it all, which is what a docked panel wants: its
   * edge is where the user put it, full or empty.
   *
   * `'content'` treats it as a CEILING — the region is as tall as what it
   * holds, never more. For a region divided from another by a rule, that is the
   * difference between the rule sitting under the content and floating in space
   * below it while the neighbour goes without.
   */
  fit?: 'exact' | 'content';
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
  fit = 'exact',
  className,
  style,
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
      className={cn(
        'relative flex shrink-0 flex-col',
        horizontal ? 'h-full' : 'w-full',
        className,
      )}
      style={
        horizontal
          ? { [fit === 'content' ? 'maxWidth' : 'width']: size, ...style }
          : { [fit === 'content' ? 'maxHeight' : 'height']: size, ...style }
      }
    >
      {children}
    </Element>
  );
}
