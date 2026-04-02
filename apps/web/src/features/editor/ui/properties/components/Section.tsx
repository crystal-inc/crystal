import { Section as UiSection } from '@repo/ui-kit/layout/Section';
import type { ReactNode } from 'react';

interface PropertiesSectionProps {
  label: string;
  action?: ReactNode;
  defaultOpen?: boolean;
  children: ReactNode;
}

/** Collapsible section wrapper for property groups. */
export function PropertiesSection({ label, action, defaultOpen, children }: PropertiesSectionProps) {
  return (
    <UiSection label={label} action={action} defaultOpen={defaultOpen}>
      {children}
    </UiSection>
  );
}
