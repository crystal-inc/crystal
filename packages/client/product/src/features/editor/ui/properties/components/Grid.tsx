import { PropertyGrid } from '@repo/ui-kit/layout/PropertyGrid';
import type { ReactNode } from 'react';

interface PropertiesGridProps {
  columns?: 2 | 3;
  children: ReactNode;
}

/** 2- or 3-column grid layout for property inputs. */
export function PropertiesGrid({ columns, children }: PropertiesGridProps) {
  return <PropertyGrid columns={columns}>{children}</PropertyGrid>;
}
