import { useState } from 'react';
import { Plus } from '@repo/ui-kit/icons';
import { useDraftEditor } from '@repo/ui-kit/hooks';
import { cn } from '@repo/ui-kit/utils/cn';
import { usePageActions, usePages } from '@/features/editor/core/hooks';
import { RenameDuplicateDeleteMenu } from '@/shared/components/RenameDuplicateDeleteMenu';

export function TopBarPages() {
  const { pages, activePageId } = usePages();
  const { addPage, removePage, renamePage, duplicatePage, setActivePage } =
    usePageActions();
  const [editingPageId, setEditingPageId] = useState<string | null>(null);

  return (
    <div
      role='tablist'
      aria-label='Pages'
      className='pointer-events-auto flex h-full min-w-0 items-center gap-2 overflow-x-auto overflow-y-hidden'
    >
      {pages.map((page) => {
        const active = page.id === activePageId;
        const editing = page.id === editingPageId;

        return (
          <RenameDuplicateDeleteMenu
            key={page.id}
            onRename={() => setEditingPageId(page.id)}
            onDuplicate={() => void duplicatePage(page.id)}
            onDelete={() => removePage(page.id)}
            disableDelete={pages.length <= 1}
          >
            {editing ? (
              <PageTabNameInput
                name={page.name}
                onRename={(next) => {
                  if (next && next !== page.name) renamePage(page.id, next);
                }}
                onFinish={() => setEditingPageId(null)}
              />
            ) : (
              <button
                type='button'
                role='tab'
                aria-selected={active}
                title={page.name}
                onClick={() => setActivePage(page.id)}
                onDoubleClick={() => setEditingPageId(page.id)}
                className={cn(
                  'flex h-[30px] max-w-[168px] shrink-0 items-center justify-center rounded-xl px-3 text-label font-medium leading-[1.25] transition-[color,background-color,transform] active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30',
                  active
                    ? 'min-w-[72px] bg-editor-surface text-foreground'
                    : 'min-w-[52px] text-foreground-secondary hover:bg-editor-control-hover hover:text-foreground',
                )}
                style={
                  active
                    ? {
                        boxShadow: 'var(--editor-surface-shadow)',
                      }
                    : undefined
                }
              >
                <span className='truncate'>{page.name}</span>
              </button>
            )}
          </RenameDuplicateDeleteMenu>
        );
      })}

      <button
        type='button'
        aria-label='Add page'
        title='Add page'
        onClick={() => {
          void addPage()
            .then(setEditingPageId)
            .catch((error) => console.error('Add page failed:', error));
        }}
        className='flex size-[30px] shrink-0 items-center justify-center rounded-xl text-foreground-secondary transition-[color,background-color,transform] hover:bg-editor-control-hover hover:text-foreground active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30'
      >
        <Plus aria-hidden='true' size={14} />
      </button>
    </div>
  );
}

function PageTabNameInput({
  name,
  onRename,
  onFinish,
}: {
  name: string;
  onRename: (next: string) => void;
  onFinish: () => void;
}) {
  const { bindings } = useDraftEditor<string>({
    external: name,
    onCommit: (next) => onRename(next.trim()),
  });

  return (
    <div className='h-[30px] min-w-[120px] max-w-[168px] shrink-0'>
      <input
        autoFocus
        type='text'
        aria-label='Page name'
        {...bindings}
        onFocus={(event) => event.currentTarget.select()}
        onBlur={() => {
          bindings.onBlur();
          onFinish();
        }}
        className='h-full w-full appearance-none rounded-xl border-0 bg-editor-surface px-3 text-label font-medium leading-[1.25] text-foreground outline-none'
        style={{
          boxShadow: 'var(--editor-surface-shadow)',
        }}
      />
    </div>
  );
}
