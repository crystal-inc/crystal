import { useRef } from 'react';
import { flushSync } from 'react-dom';
import { EditorListSearch } from '@/shared/app-shell/sidebar/EditorListSearch';
import {
  SIDEBAR_ROW_CLASS_NAME,
  SIDEBAR_SEARCH_ROW_CLASS_NAME,
} from '@/shared/app-shell/sidebar/rowStyles';
import { useSidebar } from '@/shared/app-shell/sidebar/SidebarContext';
import { SidebarRow } from '@/shared/app-shell/sidebar/SidebarRow';
import { Search } from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';

const LABEL = 'Search projects and chats';

/**
 * The search over files and chats: one more row at rest, a field once it is
 * pointed at or typed in. From the folded sidebar it opens the sidebar with the
 * caret in the field.
 */
export function SidebarSearch({
  query,
  onQueryChange,
}: {
  query: string;
  onQueryChange: (query: string) => void;
}) {
  const { open, setOpen } = useSidebar();
  const input = useRef<HTMLInputElement>(null);
  if (!open)
    return (
      <SidebarRow
        icon={Search}
        label='Search'
        aria-label={LABEL}
        onClick={() => {
          flushSync(() => setOpen?.(true));
          input.current?.focus();
        }}
      />
    );
  return (
    <EditorListSearch
      inputRef={input}
      label={LABEL}
      placeholder='Search'
      query={query}
      onQueryChange={onQueryChange}
      onDismiss={() => onQueryChange('')}
      className={cn(
        SIDEBAR_ROW_CLASS_NAME,
        SIDEBAR_SEARCH_ROW_CLASS_NAME,
        'flex-none cursor-text tracking-normal [&_input]:placeholder:text-[var(--editor-list-text)]',
        query
          ? 'bg-[var(--app-field-bg)]'
          : 'bg-transparent [box-shadow:none] focus-within:bg-[var(--app-field-bg)] focus-within:[box-shadow:var(--app-control-shadow)]',
      )}
    />
  );
}
