import { PropertyGrid } from '@repo/ui-kit/layout/PropertyGrid';
import type { ReactNode } from 'react';

interface PropertiesGridProps {
  columns?: 2 | 3;
  /** Extra classes on the grid — a section overriding its own column gap. */
  className?: string;
  children: ReactNode;
}

/** 2- or 3-column grid layout for property inputs. */
export function PropertiesGrid({
  columns,
  className,
  children,
}: PropertiesGridProps) {
  return (
    <PropertyGrid columns={columns} className={className}>
      {children}
    </PropertyGrid>
  );
}
