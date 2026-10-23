import { create } from 'zustand';
import type { HtmlExportWarning } from '@repo/engine/html-export';

export interface FocusDiagnostic {
  readonly entryId: string;
  readonly nodeId: string;
  readonly message: string;
}

export interface FocusTwinReport {
  readonly status: 'idle' | 'loading' | 'ready' | 'failed';
  readonly warnings: readonly HtmlExportWarning[];
  readonly diagnostics: readonly FocusDiagnostic[];
  readonly patchFailures: readonly string[];
  readonly failure: string | null;
}

export interface FocusTwinReportActions {
  /** A new Focus session (entry, retarget, device change): clear everything. */
  resetSession(): void;
  /** Every load; keeps diagnostics and patch failures. */
  setLoading(): void;
  setLoaded(warnings: readonly HtmlExportWarning[]): void;
  setWarnings(warnings: readonly HtmlExportWarning[]): void;
  addDiagnostic(diagnostic: FocusDiagnostic): void;
  clearDiagnosticsFor(entryIds: ReadonlySet<string>): void;
  notePatchFailure(message: string): void;
  /** Keeps warnings. */
  fail(message: string): void;
}

/** Bounded so a looping behavior cannot grow the report without end. */
export const MAX_FOCUS_DIAGNOSTICS = 100;

const INITIAL: FocusTwinReport = {
  status: 'idle',
  warnings: [],
  diagnostics: [],
  patchFailures: [],
  failure: null,
};

/** What the live Focus twin reported in the current session. */
export const useFocusTwinReportStore = create<
  FocusTwinReport & FocusTwinReportActions
>()((set, get) => ({
  ...INITIAL,
  resetSession: () => set(INITIAL),
  setLoading: () => set({ status: 'loading', failure: null }),
  setLoaded: (warnings) => set({ status: 'ready', warnings, failure: null }),
  setWarnings: (warnings) => set({ warnings }),
  addDiagnostic: (diagnostic) => {
    const { diagnostics } = get();
    if (
      diagnostics.some(
        (d) =>
          d.entryId === diagnostic.entryId &&
          d.nodeId === diagnostic.nodeId &&
          d.message === diagnostic.message,
      )
    )
      return;
    set({
      diagnostics: [...diagnostics, diagnostic].slice(-MAX_FOCUS_DIAGNOSTICS),
    });
  },
  clearDiagnosticsFor: (entryIds) => {
    const { diagnostics } = get();
    const next = diagnostics.filter((d) => !entryIds.has(d.entryId));
    if (next.length !== diagnostics.length) set({ diagnostics: next });
  },
  notePatchFailure: (message) =>
    set({ patchFailures: [...get().patchFailures, message] }),
  fail: (message) => set({ status: 'failed', failure: message }),
}));
