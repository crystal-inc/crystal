import { PropertyStack } from '@repo/ui-kit/layout/PropertyGrid';
import type { ReactNode } from 'react';

interface PropertiesStackProps {
  gap?: '0.5' | '1' | '1.5' | '2';
  className?: string;
  children: ReactNode;
}

export function PropertiesStack({ gap, className, children }: PropertiesStackProps) {
  return <PropertyStack gap={gap} className={className}>{children}</PropertyStack>;
}
