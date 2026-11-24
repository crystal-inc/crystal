import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';

/**
 * What every importer says when its import reported fidelity warnings. The
 * warnings themselves are many and minor, so the user gets one calm line;
 * the surface shows it only when there were any.
 */
export const IMPORT_DIFFERENCES_NOTE =
  'A few details may look a little different from the original.';

export function ImportWarningsSummary({ className }: { className?: string }) {
  return (
    <InlineNotice appearance='surface' severity='info' className={className}>
      <span className='font-medium'>Imported.</span> {IMPORT_DIFFERENCES_NOTE}
    </InlineNotice>
  );
}
