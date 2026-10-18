import {
  useFocusTwinReportStore,
  type FocusTwinReport,
} from '@/features/focus-mode/core/stores/focusTwinReport';

/** Reactive read of the live twin's report; components consume this, not the store. */
export function useFocusTwinReport(): FocusTwinReport {
  const status = useFocusTwinReportStore((state) => state.status);
  const warnings = useFocusTwinReportStore((state) => state.warnings);
  const diagnostics = useFocusTwinReportStore((state) => state.diagnostics);
  const patchFailures = useFocusTwinReportStore((state) => state.patchFailures);
  const failure = useFocusTwinReportStore((state) => state.failure);
  return { status, warnings, diagnostics, patchFailures, failure };
}
