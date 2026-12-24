import { PropertyStack } from '@repo/ui-kit/layout/PropertyGrid';
import type { ReactNode } from 'react';

interface PropertiesStackProps {
  gap?: '0' | '0.5' | '1' | '1.5' | '2' | '3';
  className?: string;
  children: ReactNode;
}

/** Vertical stack for property rows: 8px apart, the fields' own column gap. */
export function PropertiesStack({
  gap = '2',
  className,
  children,
}: PropertiesStackProps) {
  return (
    <PropertyStack gap={gap} className={className}>
      {children}
    </PropertyStack>
  );
}
