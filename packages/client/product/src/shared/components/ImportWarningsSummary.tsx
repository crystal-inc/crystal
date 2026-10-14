/**
 * Amber "imported with N warnings" summary — the shared lossy-import report UI.
 *
 * Both importers surface fidelity losses through this box: web-import (URL →
 * design) passes its `string[]` warnings straight through; the `.fig` importer
 * maps its richer `ImportWarning[]` to the `reason` line. The consuming surface
 * owns the surrounding layout + the "Open file" gate button — this renders
 * only the `role="status"` alert so both call sites stay pixel-consistent.
 */
interface ImportWarningsSummaryProps {
  /** One human-readable line per fidelity loss. */
  warnings: readonly string[];
  /** Optional extra classes for the outer alert (margins, width). */
  className?: string;
}

export function ImportWarningsSummary({
  warnings,
  className,
}: ImportWarningsSummaryProps) {
  return (
    <div
      role='status'
      className={`flex flex-col gap-1.5 p-3 rounded-lg bg-amber-500/10 border border-amber-500/20 text-section-label text-amber-500 ${className ?? ''}`}
    >
      <span className='font-medium'>
        Imported with {warnings.length} warning
        {warnings.length === 1 ? '' : 's'}
      </span>
      <ul className='list-disc list-inside space-y-0.5 text-amber-500/90 max-h-28 overflow-y-auto'>
        {warnings.map((warning, i) => (
          <li key={i}>{warning}</li>
        ))}
      </ul>
    </div>
  );
}
