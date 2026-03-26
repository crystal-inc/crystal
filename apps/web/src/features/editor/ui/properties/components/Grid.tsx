import { PropertyGrid } from '@repo/ui-kit/layout/PropertyGrid';
import type { ReactNode } from 'react';

interface PropertiesGridProps {
  columns?: 2 | 3;
  children: ReactNode;
}

export function PropertiesGrid({ columns, children }: PropertiesGridProps) {
  return <PropertyGrid columns={columns}>{children}</PropertyGrid>;
}
