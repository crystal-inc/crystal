import { Section as UiSection } from '@repo/ui-kit/layout/Section';
import { useState, type ReactNode } from 'react';

interface PropertiesSectionProps {
  label: string;
  action?: ReactNode;
  defaultOpen?: boolean;
  open?: boolean;
  onOpenChange?: (next: boolean) => void;
  /** Locks an additive section closed while it has no editable content. */
  empty?: boolean;
  showDisclosure?: boolean;
  /** `'label'` renders a smaller sub-header (e.g. Constraints under Position). */
  labelSize?: 'section' | 'label';
  children: ReactNode;
}

/** Collapsible section wrapper for property groups. */
export function PropertiesSection({
  label,
  action,
  defaultOpen,
  open,
  onOpenChange,
  empty,
  showDisclosure,
  labelSize,
  children,
}: PropertiesSectionProps) {
  const managesEmptyState = empty !== undefined;
  const [previousEmpty, setPreviousEmpty] = useState(empty);
  const [contentOpen, setContentOpen] = useState(
    () => !empty && (defaultOpen ?? true),
  );

  // An add action changes `empty` from true to false. Open the newly created
  // content in that same render cycle; no effect-based prop/state syncing.
  if (empty !== previousEmpty) {
    setPreviousEmpty(empty);
    if (previousEmpty && !empty) setContentOpen(true);
  }

  const resolvedOpen = managesEmptyState ? !empty && contentOpen : open;
  const resolvedOnOpenChange = managesEmptyState
    ? (next: boolean) => {
        if (!empty) setContentOpen(next);
      }
    : onOpenChange;

  return (
    <UiSection
      label={label}
      action={action}
      defaultOpen={defaultOpen}
      open={resolvedOpen}
      onOpenChange={resolvedOnOpenChange}
      toggleDisabled={managesEmptyState && empty}
      showDisclosure={showDisclosure}
      labelSize={labelSize}
    >
      {children}
    </UiSection>
  );
}
