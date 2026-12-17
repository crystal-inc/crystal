import type { ReactNode } from 'react';
import { EditorListSearch } from '@/shared/app-shell/sidebar/EditorListSearch';

export function TokenSearchRow({
  query,
  onQueryChange,
  action,
}: {
  readonly query: string;
  readonly onQueryChange: (query: string) => void;
  readonly action: ReactNode;
}) {
  return (
    <div className='flex flex-col gap-1'>
      <div className='flex'>
        <EditorListSearch
          label='Search tokens'
          query={query}
          onQueryChange={onQueryChange}
        />
      </div>
      {action}
    </div>
  );
}
