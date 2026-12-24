import { PropertyGrid } from '@repo/ui-kit/layout/PropertyGrid';
import { cn } from '@repo/ui-kit/utils/cn';
import type { ReactNode } from 'react';

interface PropertiesGridProps {
  columns?: 2 | 3;
  /** Extra classes on the grid: a section overriding its own column gap. */
  className?: string;
  children: ReactNode;
}

/** 2- or 3-column grid for property inputs, 8px apart both ways. */
export function PropertiesGrid({
  columns,
  className,
  children,
}: PropertiesGridProps) {
  return (
    <PropertyGrid columns={columns} className={cn('gap-2', className)}>
      {children}
    </PropertyGrid>
  );
}
