import { createContext, use, useId } from 'react';
import { useMountEffect } from '@repo/shared/react';

type ReportDraftError = (fieldId: string, error: string | null) => void;

/** Uncommitted field drafts participate in the owning form’s save/flush guard. */
export const DraftValidationContext = createContext<ReportDraftError | null>(
  null,
);

export function useDraftFieldValidation():
  | ((error: string | null) => void)
  | undefined {
  const report = use(DraftValidationContext);
  const fieldId = useId();
  useMountEffect(() => () => report?.(fieldId, null));
  return report === null ? undefined : (error) => report(fieldId, error);
}
