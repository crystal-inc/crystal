import { useState } from 'react';
import { useDeferredAutoFocus, useDraftEditor } from '@repo/ui-kit/hooks';
import { useMountEffect } from '@repo/shared/react';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import { ContextMenu } from '@repo/ui-kit/overlays';
import { ChevronDown, File, Plus, X } from '@repo/ui-kit/icons';
import { PageGroupMenu } from './PageGroupMenu';
import { useDocumentPages } from '@/features/editor/core/hooks/useDocumentPages';
import { subscribeDocumentPages } from '@/features/editor/core/editor-tabs/documentPagesRequest';
import { FIELD_SURFACE_CLASS } from '@repo/ui-kit/inputs/fieldSurface';
export function DocumentPagesDialog() {
  const [anchor, setAnchor] = useState<{ x: number; y: number } | null>(null);
  useMountEffect(() =>
    subscribeDocumentPages(() =>
      setAnchor({
        x: Math.max(16, (window.innerWidth - 420) / 2),
        y: Math.max(16, (window.innerHeight - 540) / 2),
      }),
    ),
  );
  // Non-modal so the existing page and group context-menu portals stay reachable.
  return anchor ? (
    <Dialog
      open
      anchor={anchor}
      onClose={() => setAnchor(null)}
      ariaLabel='Pages'
      className='w-[min(420px,calc(100vw-32px))] p-3'
    >
      <DocumentPages onClose={() => setAnchor(null)} />
    </Dialog>
  ) : null;
}

function DocumentPages({ onClose }: { onClose(): void }) {
  const model = useDocumentPages();
  const [editingPage, setEditingPage] = useState<string | null>(null);
  const [editingGroup, setEditingGroup] = useState<string | null>(null);
  const row = (page: { id: string; name: string }) => (
    <ContextMenu key={page.id}>
      <ContextMenu.Trigger className='w-full'>
        <div className='flex h-8 items-center gap-2 rounded-lg px-2 hover:bg-app-control-hover'>
          <input
            type='checkbox'
            aria-label={`Select ${page.name}`}
            checked={model.selected.includes(page.id)}
            onChange={() => model.toggle(page.id)}
          />
          <File size={14} aria-hidden='true' />
          {editingPage === page.id ? (
            <PageNameInput
              name={page.name}
              label='Page name'
              onCommit={(name) => model.rename(page.id, name)}
              onFinish={() => setEditingPage(null)}
            />
          ) : (
            <button
              type='button'
              onClick={() => {
                model.open(page.id, page.name);
                onClose();
              }}
              className='h-full min-w-0 flex-1 truncate text-left text-label'
            >
              {page.name}
            </button>
          )}
        </div>
      </ContextMenu.Trigger>
      <ContextMenu.Content>
        <ContextMenu.Item
          onSelect={() => {
            setEditingPage(page.id);
          }}
        >
          Rename
        </ContextMenu.Item>
        <ContextMenu.Item onSelect={() => void model.duplicate(page.id)}>
          Duplicate
        </ContextMenu.Item>
        <ContextMenu.Separator />
        <ContextMenu.Item
          disabled={model.pages.length < 2}
          onSelect={() => model.remove(page.id)}
        >
          Delete page
        </ContextMenu.Item>
      </ContextMenu.Content>
    </ContextMenu>
  );
  return (
    <div className='flex max-h-[min(540px,75vh)] flex-col text-foreground'>
      <div
        data-dialog-header
        className='mb-2 flex h-8 shrink-0 items-center justify-between px-2'
      >
        <h2 className='text-label font-medium'>Pages</h2>
        <button
          type='button'
          aria-label='Close pages'
          onClick={onClose}
          className='rounded p-1 hover:bg-app-control-hover'
        >
          <X size={14} />
        </button>
      </div>
      <div className='min-h-0 overflow-y-auto'>
        {model.entries.map((entry) =>
          entry.kind === 'page' ? (
            row(entry.page)
          ) : (
            <div key={entry.group.id}>
              <PageGroupMenu
                collapsed={!!model.collapsed[entry.group.id]}
                onRename={() => {
                  setEditingGroup(entry.group.id);
                }}
                onSetColor={(color) =>
                  model.groups.setGroupColor(entry.group.id, color)
                }
                onToggleCollapse={() => model.toggleGroup(entry.group.id)}
                onUngroup={() => model.groups.ungroup(entry.group.id)}
                onClosePages={() =>
                  model.closeGroup(entry.pages.map((page) => page.id))
                }
                disableClose={false}
              >
                {editingGroup === entry.group.id ? (
                  <PageNameInput
                    name={entry.group.name}
                    label='Group name'
                    onCommit={(name) =>
                      model.groups.renameGroup(entry.group.id, name)
                    }
                    onFinish={() => setEditingGroup(null)}
                  />
                ) : (
                  <button
                    type='button'
                    onClick={() => model.toggleGroup(entry.group.id)}
                    className='flex h-8 items-center gap-2 px-2 text-label text-foreground-secondary'
                  >
                    <ChevronDown
                      size={12}
                      className={
                        model.collapsed[entry.group.id]
                          ? '-rotate-90'
                          : undefined
                      }
                    />
                    {entry.group.name}
                  </button>
                )}
              </PageGroupMenu>
              {!model.collapsed[entry.group.id] ? entry.pages.map(row) : null}
            </div>
          ),
        )}
      </div>
      <div className='mt-2 flex shrink-0 items-center justify-between border-t border-[var(--panel-separator)] pt-2'>
        <button
          type='button'
          onClick={() => void model.add()}
          className='flex h-8 items-center gap-2 rounded-lg px-2 text-label hover:bg-app-control-hover'
        >
          <Plus size={14} />
          New page
        </button>
        <button
          type='button'
          disabled={!model.selected.length}
          onClick={() => {
            void model
              .groupSelected()
              .then((id) => {
                setEditingGroup(id);
              })
              .catch((error) => console.error('Group pages failed:', error));
          }}
          className='h-8 rounded-lg px-2 text-label hover:bg-app-control-hover disabled:opacity-40'
        >
          Group selected
        </button>
      </div>
    </div>
  );
}

function PageNameInput({
  name,
  label,
  onCommit,
  onFinish,
}: {
  name: string;
  label: string;
  onCommit(name: string): void;
  onFinish(): void;
}) {
  const { bindings } = useDraftEditor({
    external: name,
    onCommit: (next) => {
      if (next.trim()) onCommit(next.trim());
    },
  });
  const focusRef = useDeferredAutoFocus<HTMLInputElement>();

  return (
    <input
      ref={focusRef}
      aria-label={label}
      {...bindings}
      onBlur={() => {
        bindings.onBlur();
        onFinish();
      }}
      className={`h-7 min-w-0 flex-1 rounded-md px-2 text-label outline-none ${FIELD_SURFACE_CLASS}`}
    />
  );
}
