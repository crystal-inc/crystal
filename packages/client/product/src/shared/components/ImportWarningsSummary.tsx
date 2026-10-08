import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';

/**
 * "Imported with N warnings" summary — the shared lossy-import report UI.
 *
 * Both importers surface fidelity losses through this box: web-import (URL →
 * design) passes its `string[]` warnings straight through; the `.fig` importer
 * maps its richer `ImportWarning[]` to the `reason` line. The consuming surface
 * owns the surrounding layout + the "Open workspace" gate button — this renders
 * only the shared warning notice so all call sites stay consistent.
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
    <InlineNotice appearance='surface' severity='warning' className={className}>
      <span className='font-medium'>
        Imported with {warnings.length} warning
        {warnings.length === 1 ? '' : 's'}
      </span>
      <ul className='mt-1.5 list-disc list-inside space-y-0.5 max-h-28 overflow-y-auto'>
        {warnings.map((warning, i) => (
          <li key={i}>{warning}</li>
        ))}
      </ul>
    </InlineNotice>
  );
}
