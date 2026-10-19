import { type JSX } from 'react';
import { cn } from '../utils/cn';

interface PropertyGridProps {
  children: React.ReactNode;
  columns?: 2 | 3;
  className?: string;
}

/**
 * Grid layout for property inputs. Default 2 columns with 2px gap.
 */
export function PropertyGrid({
  children,
  columns = 2,
  className,
}: PropertyGridProps): JSX.Element {
  return (
    <div className={cn(`grid grid-cols-${columns} gap-0.5`, className)}>
      {children}
    </div>
  );
}

interface PropertyStackProps {
  children: React.ReactNode;
  gap?: '0' | '0.5' | '1' | '1.5' | '2' | '3';
  className?: string;
}

/** Vertical stack for related property rows. Defaults to a 6px gap. */
export function PropertyStack({
  children,
  gap = '1.5',
  className,
}: PropertyStackProps): JSX.Element {
  return (
    <div className={cn(`flex flex-col gap-${gap}`, className)}>{children}</div>
  );
}
