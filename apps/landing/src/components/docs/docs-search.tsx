'use client';

import { useRouter } from 'next/navigation';
import {
  useCallback,
  useId,
  useMemo,
  useRef,
  useState,
  type JSX,
  type KeyboardEvent,
} from 'react';
import {
  docSections,
  listDocPages,
  type DocEntry,
} from '../../content/docs/pages';
import { useCopy, useLocale } from '../../i18n/locale-context';
import { localizePath } from '../../i18n/locales';

/** Pages whose title, section or description holds every word typed. */
function searchDocs(query: string, pages: readonly DocEntry[]): DocEntry[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...pages];
  return pages.filter((entry) => {
    const haystack =
      `${entry.page.title} ${entry.page.menuLabel ?? ''} ${entry.section.title} ${entry.page.description}`.toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
}

/**
 * Search the docs from the sidebar's button or ⌘K / Ctrl K anywhere in the
 * docs: a modal list filtered as you type, arrows to move, Enter to open.
 */
export function DocsSearch(): JSX.Element {
  const landingCopy = useCopy();
  const locale = useLocale();
  const copy = landingCopy.docs;
  const pages = useMemo(
    () => listDocPages(docSections(landingCopy)),
    [landingCopy],
  );
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement | null>(null);
  const listId = useId();
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const results = useMemo(() => searchDocs(query, pages), [query, pages]);

  const open = useCallback(() => {
    setQuery('');
    setIndex(0);
    dialog.current?.showModal();
  }, []);

  const connect = useCallback(
    (element: HTMLDialogElement | null) => {
      dialog.current = element;
      if (!element) return;
      const onKeyDown = (event: globalThis.KeyboardEvent) => {
        if (event.key.toLowerCase() !== 'k') return;
        if (!(event.metaKey || event.ctrlKey)) return;
        event.preventDefault();
        if (element.open) element.close();
        else open();
      };
      document.addEventListener('keydown', onKeyDown);
      return () => document.removeEventListener('keydown', onKeyDown);
    },
    [open],
  );

  const go = (entry: DocEntry | undefined) => {
    if (!entry) return;
    dialog.current?.close();
    router.push(localizePath(locale, entry.href));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setIndex((value) => Math.min(value + 1, results.length - 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setIndex((value) => Math.max(value - 1, 0));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      go(results[index]);
    }
  };

  return (
    <>
      <button className='docs-search-button' onClick={open} type='button'>
        <svg aria-hidden='true' fill='none' viewBox='0 0 16 16'>
          <circle
            cx='7'
            cy='7'
            r='4.5'
            stroke='currentColor'
            strokeWidth='1.4'
          />
          <path
            d='m10.5 10.5 3 3'
            stroke='currentColor'
            strokeLinecap='round'
            strokeWidth='1.4'
          />
        </svg>
        <span>{copy.searchLabel}</span>
        <kbd>⌘K</kbd>
      </button>
      <dialog
        aria-label={copy.searchLabel}
        className='docs-search'
        onClick={(event) => {
          // A click on the backdrop (the dialog itself, not its panel) closes it.
          if (event.target === event.currentTarget) event.currentTarget.close();
        }}
        ref={connect}
      >
        <div className='docs-search-panel'>
          <input
            aria-activedescendant={
              results[index] ? `${listId}-${index}` : undefined
            }
            aria-controls={listId}
            aria-label={copy.searchLabel}
            autoFocus
            className='docs-search-input'
            onChange={(event) => {
              setQuery(event.target.value);
              setIndex(0);
            }}
            onKeyDown={onKeyDown}
            placeholder={copy.searchPlaceholder}
            role='combobox'
            aria-expanded='true'
            value={query}
          />
          <ul className='docs-search-results' id={listId} role='listbox'>
            {results.map((entry, position) => (
              <li
                aria-selected={position === index}
                id={`${listId}-${position}`}
                key={entry.href}
                onClick={() => go(entry)}
                onPointerMove={() => setIndex(position)}
                role='option'
              >
                <span className='docs-search-section'>
                  {entry.section.title}
                </span>
                <span className='docs-search-title'>{entry.page.title}</span>
                <span className='docs-search-description'>
                  {entry.page.description}
                </span>
              </li>
            ))}
            {results.length === 0 ? (
              <li className='docs-search-empty' role='presentation'>
                {copy.searchEmpty}
              </li>
            ) : null}
          </ul>
        </div>
      </dialog>
    </>
  );
}
