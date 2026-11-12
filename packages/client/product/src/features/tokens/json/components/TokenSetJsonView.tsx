import { useMemo } from 'react';
import { Copy } from '@repo/ui-kit/icons';
import { Tooltip } from '@repo/ui-kit/overlays';
import { useTokenSet } from '@/features/editor/core/tokens';
import { projectTokenSetToDtcgJson } from '../domain/setJsonProjection';

interface TokenSetJsonViewProps {
  /** The Set to render. `null` when no Set is selected. */
  setId: string | null;
}

/**
 * One Token Set as the DTCG document it describes — read-only, copyable.
 *
 * The projection is built in a `useMemo`, so a Set that cannot be expressed as
 * DTCG must not escape as a render-time throw: `projectTokenSetToDtcgJson`
 * returns the conflict as a value and this view reports it, naming both paths.
 * A partial tree is never rendered — a user copying one out would be copying an
 * incomplete export.
 */
export function TokenSetJsonView({ setId }: TokenSetJsonViewProps) {
  const set = useTokenSet(setId ?? '');
  const projection = useMemo(() => projectTokenSetToDtcgJson(set), [set]);

  if (!setId || !set) {
    return (
      <div className='flex flex-1 items-center justify-center p-6 text-label text-[var(--foreground-muted)]'>
        Select a Token Set to view its JSON
      </div>
    );
  }

  return (
    <div className='flex min-h-0 flex-1 flex-col overflow-hidden'>
      <div className='flex shrink-0 items-center justify-between border-b border-[var(--panel-separator)] px-3 py-1.5'>
        <span className='truncate text-label text-[var(--foreground-muted)]'>
          {set.name} — DTCG JSON
        </span>
        {projection.kind === 'json' ? (
          <Tooltip label='Copy to clipboard'>
            <button
              type='button'
              aria-label='Copy JSON to clipboard'
              className='shrink-0 rounded-md p-1 text-[var(--foreground-muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30'
              onClick={async () => {
                await navigator.clipboard.writeText(projection.text);
              }}
            >
              <Copy aria-hidden='true' size={12} />
            </button>
          </Tooltip>
        ) : null}
      </div>

      {projection.kind === 'conflict' ? (
        <div className='flex-1 overflow-auto p-3 text-caption leading-relaxed text-[var(--foreground-muted)]'>
          <p className='text-[var(--foreground)]'>
            This set cannot be shown as DTCG JSON.
          </p>
          <p className='mt-1'>
            <span className='font-mono'>{projection.conflictingPath}</span>{' '}
            conflicts with <span className='font-mono'>{projection.path}</span>.
            Rename one of them to see the JSON.
          </p>
        </div>
      ) : (
        <pre className='flex-1 select-all overflow-auto whitespace-pre p-3 font-mono text-caption leading-relaxed text-[var(--foreground)]'>
          {projection.kind === 'json' ? projection.text : ''}
        </pre>
      )}
    </div>
  );
}
