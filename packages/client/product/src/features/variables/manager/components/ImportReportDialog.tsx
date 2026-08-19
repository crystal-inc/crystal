import { X, AlertTriangle, ArrowRight } from '@repo/ui-kit/icons';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import type { ImportReport } from '@repo/engine/variables';

interface ImportReportDialogProps {
  open: boolean;
  report: ImportReport | null;
  onClose: () => void;
}

/**
 * Surfaces tokens we couldn't import 1:1 — the ecosystem legacy
 * `composition` type (migrated when its keys match typography/border/boxShadow,
 * skipped otherwise) and DTCG types we don't carry (`transition`,
 * `gradient`, `duration`, `cubicBezier`). The variable manager opens this
 * after a successful import only when the report has any rows.
 */
export function ImportReportDialog({ open, report, onClose }: ImportReportDialogProps) {
  if (!report || (report.skipped.length === 0 && report.migrated.length === 0)) return null;

  return (
    <Dialog open={open} onClose={onClose} ariaLabel="Import report" className="w-[520px] max-h-[480px] flex flex-col">
      <div data-dialog-header className="flex items-center gap-2 px-4 py-3 border-b border-[var(--panel-separator)] cursor-grab active:cursor-grabbing">
        <AlertTriangle size={14} className="text-[var(--foreground-muted)] shrink-0" />
        <span className="text-title font-medium text-[var(--foreground)] flex-1">Import report</span>
        <button
          onClick={onClose}
          className="text-[var(--foreground-muted)] hover:text-[var(--foreground)]"
        >
          <X size={14} />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-3 space-y-4">
        {report.migrated.length > 0 && (
          <section>
            <h3 className="text-label font-semibold text-[var(--foreground-muted)] mb-2">
              Migrated ({report.migrated.length})
            </h3>
            <ul className="space-y-1">
              {report.migrated.map((entry) => (
                <li key={entry.path} className="flex items-center gap-2 text-section-label text-[var(--foreground)] font-mono">
                  <span className="truncate flex-1">{entry.path}</span>
                  <span className="text-[var(--foreground-muted)] shrink-0">{entry.fromType}</span>
                  <ArrowRight size={10} className="text-[var(--foreground-muted)] shrink-0" />
                  <span className="shrink-0">{entry.toType}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {report.skipped.length > 0 && (
          <section>
            <h3 className="text-label font-semibold text-[var(--foreground-muted)] mb-2">
              Skipped ({report.skipped.length})
            </h3>
            <ul className="space-y-2">
              {report.skipped.map((entry) => (
                <li key={entry.path} className="text-section-label">
                  <div className="flex items-center gap-2 font-mono text-[var(--foreground)]">
                    <span className="truncate flex-1">{entry.path}</span>
                    <span className="text-[var(--foreground-muted)] shrink-0">{entry.type}</span>
                  </div>
                  <p className="text-[var(--foreground-muted)] mt-0.5">{entry.reason}</p>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      <div className="flex justify-end px-4 py-2 border-t border-[var(--panel-separator)]">
        <button
          onClick={onClose}
          className="px-3 py-1 text-section-label rounded-md bg-[var(--color-surface-tertiary)] text-[var(--foreground)] hover:opacity-80"
        >
          Close
        </button>
      </div>
    </Dialog>
  );
}
