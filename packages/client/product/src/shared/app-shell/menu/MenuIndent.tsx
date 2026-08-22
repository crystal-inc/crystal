import type { ComponentProps } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';

/**
 * One level of nesting, in pixels — the `ml-2` below.
 *
 * Stated as a number as well as a class because a surface can only take the
 * step and not the component. `MenuIndent` indents a GROUP by wrapping it, so
 * it fits a list whose nesting is in its markup; a flat list that carries its
 * depth as a number per row — the layer tree, whose drag model hit-tests one
 * row element per layer — has no group to wrap and needs the step itself.
 *
 * Keep the two in step.
 */
export const MENU_INDENT_PX = 8;

export function MenuIndent({ className, ...props }: ComponentProps<'div'>) {
  return <div {...props} className={cn('ml-2', className)} />;
}
