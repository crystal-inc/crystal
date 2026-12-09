import { useState, type ReactNode } from 'react';
import { ChevronRight, Folder, Globe, Plus, Search } from '@repo/ui-kit/icons';
import { ContextMenu } from '@repo/ui-kit/overlays';
import { cn } from '@repo/ui-kit/utils/cn';
import { REPLAY_PRIVATE } from '@/features/observability/replayMasking';
import type { ComponentFolderNode } from '@/features/editor/core/components/documentComponents';
import { ComponentItem, type ComponentItemActions } from './ComponentItem';
import { DROP_TARGET_ATTRIBUTE } from './useComponentDrag';
import { RenameField } from './RenameField';
import {
  CAPTION_ACTION_CLASS,
  CAPTION_CLASS,
  DROP_OVER_CLASS,
  INDENT_PX,
  ROW_CLASS,
  ROW_COUNT_CLASS,
  ROW_ICON_CLASS,
  ROW_INSET_PX,
} from './rowStyles';

export interface ComponentFolderActions {
  /** Make a folder inside `parent` ('' = the file's root); returns its path. */
  onCreateFolder(parent: string): string;
  onRenameFolder(path: string, name: string): void;
  /** Remove a folder, its contents moving up into its parent. */
  onDeleteFolder(path: string): void;
}

export interface ComponentsBrowserProps
  extends ComponentItemActions, ComponentFolderActions {
  /** The file's components as a folder tree, already narrowed by `query`. */
  readonly tree: ComponentFolderNode;
  /** What the file's group is called — the file's name. */
  readonly rootName: string;
  /** The project the file is in, which names its shared row; null outside one. */
  readonly projectName: string | null;
  /** Components in the file, before the search narrows them. */
  readonly total: number;
  /** Component sets selected on the canvas. */
  readonly activeComponentIds: ReadonlySet<string>;
  readonly query: string;
  onQueryChange(query: string): void;
}

/** What is being renamed in place: a folder by path, a component by id. */
type Renaming =
  | { readonly kind: 'folder'; readonly path: string }
  | { readonly kind: 'component'; readonly id: string }
  | null;

interface TreeContext extends ComponentItemActions, ComponentFolderActions {
  readonly activeComponentIds: ReadonlySet<string>;
  readonly renaming: Renaming;
  setRenaming(renaming: Renaming): void;
  isOpen(path: string): boolean;
  toggle(path: string): void;
  /** New folder inside `parent`: open the parent, then name the folder. */
  newFolder(parent: string): void;
}

/**
 * The Components panel: the file as the first group — its folders and
 * components as rows under its name, rows in the page strip's states — then a
 * Shared group whose two rows are always there, so a component can be dragged
 * into them. Structure only — the template supplies the tree and the actions.
 */
export function ComponentsBrowser({
  tree,
  rootName,
  projectName,
  total,
  activeComponentIds,
  query,
  onQueryChange,
  ...actions
}: ComponentsBrowserProps) {
  // Folders the reader opened; they start closed. A search opens everything
  // it found.
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const [renaming, setRenaming] = useState<Renaming>(null);
  const searching = query.trim().length > 0;
  const context: TreeContext = {
    ...actions,
    activeComponentIds,
    renaming,
    setRenaming,
    isOpen: (path) => searching || opened.has(path),
    toggle: (path) =>
      setOpened((current) => {
        const next = new Set(current);
        if (!next.delete(path)) next.add(path);
        return next;
      }),
    newFolder: (parent) => {
      const path = actions.onCreateFolder(parent);
      if (parent) setOpened((current) => new Set(current).add(parent));
      setRenaming({ kind: 'folder', path });
    },
  };

  return (
    <div className='flex min-h-0 flex-1 flex-col'>
      <div className='shrink-0 px-3 pb-2 pt-2'>
        <label className='flex h-7 min-w-0 items-center gap-2 rounded-[6px] bg-[var(--panel-input-bg)] px-2'>
          <Search
            aria-hidden
            size={13}
            strokeWidth={1.5}
            className='shrink-0 text-[var(--page-tab-resource-icon)]'
          />
          <input
            type='search'
            aria-label='Search components'
            placeholder='Search components'
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            className='min-w-0 flex-1 bg-transparent text-[13px] font-[450] text-foreground outline-none placeholder:text-foreground-subtle'
          />
        </label>
      </div>
      <div className='flex min-h-0 flex-1 flex-col overflow-y-auto px-2 pb-4'>
        <Group
          label={rootName}
          count={tree.total}
          // The file's own name takes a component out of every folder.
          dropTarget={{
            [DROP_TARGET_ATTRIBUTE]: 'folder',
            'data-folder-path': '',
          }}
          menu={
            <ContextMenu.Item onSelect={() => context.newFolder('')}>
              New folder
            </ContextMenu.Item>
          }
          action={
            searching ? null : (
              <button
                type='button'
                aria-label='New folder'
                title='New folder'
                onClick={() => context.newFolder('')}
                className={CAPTION_ACTION_CLASS}
              >
                <Plus aria-hidden size={14} strokeWidth={1.5} />
              </button>
            )
          }
          privateLabel
        >
          {tree.folders.map((folder) => (
            <FolderBranch
              key={folder.path}
              folder={folder}
              depth={0}
              context={context}
            />
          ))}
          <ComponentRows entries={tree.entries} depth={0} context={context} />
          {total === 0 && tree.folders.length === 0 ? (
            <Note>
              No components yet. Select a layer and choose Create component.
            </Note>
          ) : searching && tree.total === 0 ? (
            <Note>Nothing is named like “{query.trim()}”.</Note>
          ) : null}
        </Group>
        <Group label='Shared'>
          <ul className='flex list-none flex-col gap-px p-0'>
            <SharedRow
              icon={<Globe aria-hidden size={14} strokeWidth={1.5} />}
              label='All files'
              scope='all-files'
              title='Drag a component here to share it with every file'
            />
            <SharedRow
              icon={<Folder aria-hidden size={14} strokeWidth={1.5} />}
              label={projectName ?? 'This project'}
              scope='project'
              title={
                projectName
                  ? `Drag a component here to share it with the files in ${projectName}`
                  : 'This file is not in a project'
              }
            />
          </ul>
        </Group>
      </div>
    </div>
  );
}

/** A named run of rows under a quiet caption, as the dashboard sidebar groups them. */
function Group({
  label,
  count,
  dropTarget,
  menu,
  action,
  privateLabel = false,
  children,
}: {
  readonly label: string;
  readonly count?: number;
  readonly dropTarget?: Record<string, string>;
  readonly menu?: ReactNode;
  /** A heading action, revealed on hover — e.g. New folder. */
  readonly action?: ReactNode;
  readonly privateLabel?: boolean;
  readonly children: ReactNode;
}) {
  const caption = (
    <h3 {...dropTarget} className={cn(CAPTION_CLASS, DROP_OVER_CLASS)}>
      <span
        className='min-w-0 truncate'
        {...(privateLabel ? REPLAY_PRIVATE : {})}
      >
        {label}
      </span>
      {count ? (
        <span className='tabular-nums font-normal opacity-80'>{count}</span>
      ) : null}
      <span className='flex-1' />
      {action}
    </h3>
  );
  return (
    <section
      aria-label={label}
      className='flex flex-col gap-px pt-3 first:pt-0'
    >
      {menu ? (
        <ContextMenu appearance='inverted'>
          <ContextMenu.Trigger>{caption}</ContextMenu.Trigger>
          <ContextMenu.Content>{menu}</ContextMenu.Content>
        </ContextMenu>
      ) : (
        caption
      )}
      {children}
    </section>
  );
}

function FolderBranch({
  folder,
  depth,
  context,
}: {
  readonly folder: ComponentFolderNode;
  readonly depth: number;
  readonly context: TreeContext;
}) {
  const open = context.isOpen(folder.path);
  const renaming =
    context.renaming?.kind === 'folder' &&
    context.renaming.path === folder.path;
  return (
    <section aria-label={folder.name} className='flex flex-col gap-px'>
      <ContextMenu appearance='inverted'>
        <ContextMenu.Trigger>
          <div
            role='button'
            tabIndex={0}
            aria-expanded={open}
            onClick={() => (renaming ? undefined : context.toggle(folder.path))}
            onDoubleClick={() =>
              context.setRenaming({ kind: 'folder', path: folder.path })
            }
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !renaming)
                context.toggle(folder.path);
            }}
            {...{
              [DROP_TARGET_ATTRIBUTE]: 'folder',
              'data-folder-path': folder.path,
            }}
            style={{ paddingLeft: ROW_INSET_PX + depth * INDENT_PX }}
            className={cn(ROW_CLASS, DROP_OVER_CLASS)}
          >
            <span className={ROW_ICON_CLASS}>
              <Folder aria-hidden size={14} strokeWidth={1.5} />
            </span>
            {renaming ? (
              <RenameField
                label='Folder name'
                value={folder.name}
                onCommit={(name) => {
                  context.setRenaming(null);
                  context.onRenameFolder(folder.path, name);
                }}
                onCancel={() => context.setRenaming(null)}
              />
            ) : (
              <>
                <span className='min-w-0 truncate' {...REPLAY_PRIVATE}>
                  {folder.name}
                </span>
                <ChevronRight
                  aria-hidden
                  size={10}
                  strokeWidth={2}
                  className={cn(
                    '-ml-0.5 shrink-0 text-foreground-subtle transition-transform duration-150 motion-reduce:transition-none',
                    open && 'rotate-90',
                  )}
                />
                <span className='flex-1' />
                <span className={ROW_COUNT_CLASS}>{folder.total}</span>
              </>
            )}
          </div>
        </ContextMenu.Trigger>
        <ContextMenu.Content>
          <ContextMenu.Item onSelect={() => context.newFolder(folder.path)}>
            New folder
          </ContextMenu.Item>
          <ContextMenu.Item
            onSelect={() =>
              context.setRenaming({ kind: 'folder', path: folder.path })
            }
          >
            Rename
          </ContextMenu.Item>
          <ContextMenu.Separator />
          <ContextMenu.Item
            destructive
            onSelect={() => context.onDeleteFolder(folder.path)}
          >
            Delete folder
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu>
      {open ? (
        <>
          {folder.folders.map((child) => (
            <FolderBranch
              key={child.path}
              folder={child}
              depth={depth + 1}
              context={context}
            />
          ))}
          <ComponentRows
            entries={folder.entries}
            depth={depth + 1}
            context={context}
          />
        </>
      ) : null}
    </section>
  );
}

function ComponentRows({
  entries,
  depth,
  context,
}: {
  readonly entries: ComponentFolderNode['entries'];
  readonly depth: number;
  readonly context: TreeContext;
}) {
  if (entries.length === 0) return null;
  return (
    <ul className='flex list-none flex-col gap-px p-0'>
      {entries.map((entry) => (
        <ComponentItem
          key={`${entry.pageId}:${entry.componentSetId}`}
          entry={entry}
          indent={ROW_INSET_PX + depth * INDENT_PX}
          active={context.activeComponentIds.has(entry.componentSetId)}
          renaming={
            context.renaming?.kind === 'component' &&
            context.renaming.id === entry.componentSetId
          }
          onRenamingChange={(renaming) =>
            context.setRenaming(
              renaming ? { kind: 'component', id: entry.componentSetId } : null,
            )
          }
          onReveal={context.onReveal}
          onInsert={context.onInsert}
          onDrop={context.onDrop}
          onRename={context.onRename}
        />
      ))}
    </ul>
  );
}

function SharedRow({
  icon,
  label,
  scope,
  title,
}: {
  readonly icon: ReactNode;
  readonly label: string;
  readonly scope: 'all-files' | 'project';
  readonly title: string;
}) {
  return (
    <li
      aria-label={label}
      title={title}
      {...{ [DROP_TARGET_ATTRIBUTE]: 'shared', 'data-share-scope': scope }}
      style={{ paddingLeft: ROW_INSET_PX }}
      className={cn(ROW_CLASS, 'cursor-default', DROP_OVER_CLASS)}
    >
      <span className={ROW_ICON_CLASS}>{icon}</span>
      <span className='min-w-0 flex-1 truncate' {...REPLAY_PRIVATE}>
        {label}
      </span>
    </li>
  );
}

function Note({ children }: { readonly children: ReactNode }) {
  return (
    <p className='px-2 py-1 text-[12px] leading-4 text-foreground-subtle'>
      {children}
    </p>
  );
}
