import { Section as UiSection } from '@repo/ui-kit/layout/Section';
import type { ReactNode } from 'react';

interface PropertiesSectionProps {
  label: string;
  action?: ReactNode;
  defaultOpen?: boolean;
  /** `'label'` renders a smaller sub-header (e.g. Constraints under Position). */
  labelSize?: 'section' | 'label';
  children: ReactNode;
}

/** Collapsible section wrapper for property groups. */
export function PropertiesSection({ label, action, defaultOpen, labelSize, children }: PropertiesSectionProps) {
  return (
    <UiSection label={label} action={action} defaultOpen={defaultOpen} labelSize={labelSize}>
      {children}
    </UiSection>
  );
}
