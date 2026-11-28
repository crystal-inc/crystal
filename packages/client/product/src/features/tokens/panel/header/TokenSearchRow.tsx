import type { ReactNode } from 'react';
import { TokenSearchInput } from './TokenSearchInput';

/** Search across Sections, with an optional action at the end. */
export function TokenSearchRow({
  query,
  onQueryChange,
  action,
}: {
  readonly query: string;
  readonly onQueryChange: (query: string) => void;
  readonly action?: ReactNode;
}) {
  return (
    <div className='flex items-center gap-1.5'>
      <TokenSearchInput query={query} onQueryChange={onQueryChange} />
      {action}
    </div>
  );
}
