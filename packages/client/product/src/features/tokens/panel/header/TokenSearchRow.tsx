import { EditorListSearch } from '@/shared/app-shell/sidebar/EditorListSearch';
import { AddTokenButton } from './AddTokenButton';

/** Finds a token, or adds the one that is missing. */
export function TokenSearchRow({
  query,
  onQueryChange,
  onCreate,
}: {
  readonly query: string;
  readonly onQueryChange: (query: string) => void;
  readonly onCreate: (anchor: DOMRect, trigger: HTMLButtonElement) => void;
}) {
  return (
    <div className='flex gap-2'>
      <EditorListSearch
        label='Search tokens'
        query={query}
        onQueryChange={onQueryChange}
      />
      <AddTokenButton onCreate={onCreate} />
    </div>
  );
}
