import { useState, type ReactNode } from 'react';
import type { PageStripEntry } from '@repo/workspace';
import { Check, ChevronDown, Copy, Plus, Trash2 } from '@repo/ui-kit/icons';
import { FloatingContainer } from '@repo/ui-kit/containers/FloatingContainer';
import { Popover } from '@repo/ui-kit/containers/Popover';
import { cn } from '@repo/ui-kit/utils/cn';
import { TOP_BAR_ICON_BUTTON_BASE_CLASS_NAME } from '../topBarStyles';
import { PAGE_STRIP_FOCUS_RING_CLASS_NAME } from './styles';

interface PagesMenuProps {
  /** Every page of the document, grouped as the strip groups them. */
  entries: readonly PageStripEntry[];
  activePageId: string | null;
  workIndicator?: (pageId: string) => ReactNode;
  isOpen: (pageId: string) => boolean;
  onShow: (pageId: string) => void;
  onDuplicate: (pageId: string) => void;
  /** Absent when the page cannot be deleted — the last one standing. */
  onDelete?: (pageId: string) => void;
  onAddPage: () => void;
}

const ROW_ACTION_CLASS_NAME =
  'flex size-6 shrink-0 items-center justify-center rounded-md text-foreground-secondary opacity-0 transition-[opacity,color,background-color] hover:bg-[var(--page-tab-hover-bg)] hover:text-foreground group-hover/row:opacity-100 focus-visible:opacity-100';

/**
 * Every page of the document, at the end of the strip.
 *
 * The strip holds only the pages the reader has OPEN; this list holds all of
 * them, so a closed page is one choice away, and it is the one place a page is
 * deleted — closing a tab never destroys anything.
 */
export function PagesMenu({
  entries,
  activePageId,
  workIndicator,
  isOpen,
  onShow,
  onDuplicate,
  onDelete,
  onAddPage,
}: PagesMenuProps) {
  const [open, setOpen] = useState(false);
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);
  const [query, setQuery] = useState('');
  const needle = query.trim().toLocaleLowerCase();
  const sections = entries.flatMap((entry) => {
    const pages = entry.kind === 'page' ? [entry.page] : entry.pages;
    const matching = pages.filter((page) =>
      page.name.toLocaleLowerCase().includes(needle),
    );
    if (matching.length === 0) return [];
    return [
      {
        key: entry.kind === 'page' ? entry.page.id : entry.group.id,
        title: entry.kind === 'group' ? entry.group.name : null,
        pages: matching,
      },
    ];
  });
  const close = () => {
    setOpen(false);
    setQuery('');
  };

  return (
    <>
      <button
        ref={setTrigger}
        type='button'
        aria-label='All pages'
        title='All pages'
        aria-haspopup='dialog'
        aria-expanded={open}
        onClick={() => (open ? close() : setOpen(true))}
        className={cn(
          TOP_BAR_ICON_BUTTON_BASE_CLASS_NAME,
          PAGE_STRIP_FOCUS_RING_CLASS_NAME,
        )}
      >
        <ChevronDown aria-hidden='true' size={14} />
      </button>
      {open && trigger ? (
        <Popover
          anchor={trigger}
          onClose={close}
          placement='bottom-start'
          gap={6}
          surface='bare'
        >
          <FloatingContainer
            aria-label='All pages'
            className='flex max-h-[min(480px,70vh)] w-[260px] flex-col p-1.5'
          >
            <input
              autoFocus
              type='search'
              aria-label='Search pages'
              placeholder='Search pages'
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className='mb-1 h-8 w-full shrink-0 rounded-lg border border-transparent bg-[var(--panel-input-bg)] px-2.5 text-label text-foreground outline-none placeholder:text-foreground-secondary focus:border-foreground'
            />
            <div className='min-h-0 flex-1 overflow-y-auto'>
              {sections.map((section) => (
                <div
                  key={section.key}
                  role={section.title ? 'group' : undefined}
                  aria-label={section.title ?? undefined}
                >
                  {section.title ? (
                    <div className='px-2.5 pb-0.5 pt-2 text-section-label text-foreground-muted'>
                      {section.title}
                    </div>
                  ) : null}
                  {section.pages.map((page) => {
                    const active = page.id === activePageId;
                    const opened = isOpen(page.id);
                    return (
                      <div
                        key={page.id}
                        className='group/row flex h-8 items-center gap-0.5 rounded-lg pr-1 hover:bg-[var(--page-tab-hover-bg)]'
                      >
                        <button
                          type='button'
                          aria-current={active ? 'page' : undefined}
                          // A closed page says so; the mark beside an open one
                          // is only a picture.
                          aria-label={
                            opened ? page.name : `${page.name} (closed)`
                          }
                          onClick={() => {
                            onShow(page.id);
                            close();
                          }}
                          className={cn(
                            'flex h-full min-w-0 flex-1 items-center gap-2 px-2.5 text-left text-label',
                            opened
                              ? 'text-foreground'
                              : 'text-foreground-secondary',
                            PAGE_STRIP_FOCUS_RING_CLASS_NAME,
                          )}
                        >
                          <span className='flex size-3 shrink-0 items-center justify-center'>
                            {active ? (
                              <Check
                                aria-hidden='true'
                                size={12}
                                strokeWidth={2}
                              />
                            ) : opened ? (
                              // An open tab that is not the active one.
                              <span
                                aria-hidden='true'
                                className='size-1.5 rounded-full bg-foreground-secondary'
                              />
                            ) : null}
                          </span>
                          <span className='truncate'>{page.name}</span>
                          {workIndicator?.(page.id)}
                        </button>
                        <button
                          type='button'
                          aria-label={`Duplicate ${page.name}`}
                          title='Duplicate'
                          onClick={() => {
                            onDuplicate(page.id);
                            close();
                          }}
                          className={cn(
                            ROW_ACTION_CLASS_NAME,
                            PAGE_STRIP_FOCUS_RING_CLASS_NAME,
                          )}
                        >
                          <Copy aria-hidden='true' size={13} />
                        </button>
                        {onDelete ? (
                          <button
                            type='button'
                            aria-label={`Delete ${page.name}`}
                            title='Delete page'
                            onClick={() => onDelete(page.id)}
                            className={cn(
                              ROW_ACTION_CLASS_NAME,
                              'hover:text-[var(--danger)]',
                              PAGE_STRIP_FOCUS_RING_CLASS_NAME,
                            )}
                          >
                            <Trash2 aria-hidden='true' size={13} />
                          </button>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              ))}
              {sections.length === 0 ? (
                <p className='px-2.5 py-2 text-label text-foreground-secondary'>
                  No pages match.
                </p>
              ) : null}
            </div>
            <div className='mt-1 shrink-0 border-t border-[var(--panel-separator)] pt-1'>
              <button
                type='button'
                onClick={() => {
                  onAddPage();
                  close();
                }}
                className={cn(
                  'flex h-8 w-full items-center gap-2 rounded-lg px-2.5 text-left text-label text-foreground-secondary hover:bg-[var(--page-tab-hover-bg)] hover:text-foreground',
                  PAGE_STRIP_FOCUS_RING_CLASS_NAME,
                )}
              >
                <Plus aria-hidden='true' size={12} />
                New page
              </button>
            </div>
          </FloatingContainer>
        </Popover>
      ) : null}
    </>
  );
}
