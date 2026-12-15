'use client';

import type { ComponentProps, JSX, ReactNode } from 'react';
import FIGURES from '../../content/docs/figures.json';
import { docSections, findDocPage } from '../../content/docs/pages';
import { useCopy } from '../../i18n/locale-context';
import { LocaleLink } from '../../i18n/locale-link';

/**
 * What a docs page's or a post's MDX writes beyond Markdown, given to its
 * body by the page (mdx-components.ts): no MDX file imports them.
 */

/**
 * Keys as the editor's shortcuts print them: `<Kbd keys='⌘ ⌥ G' />` draws one
 * key per space-separated symbol.
 */
export function Kbd({ keys }: { keys: string }): JSX.Element {
  const parts = keys.split(' ').filter(Boolean);
  return (
    <kbd className='doc-kbd' aria-label={parts.join(' ')}>
      {parts.map((key, index) => (
        <kbd key={`${key}-${index}`}>{key}</kbd>
      ))}
    </kbd>
  );
}

/** A procedure: wrap an ordered Markdown list, and its items become numbered steps. */
export function Steps({ children }: { children: ReactNode }): JSX.Element {
  return <div className='doc-steps'>{children}</div>;
}

/** An aside the reader should not miss, in one of three kinds. */
export function Callout({
  kind = 'note',
  title,
  children,
}: {
  kind?: 'note' | 'tip' | 'warning';
  title?: string;
  children: ReactNode;
}): JSX.Element {
  const labels = useCopy().docs.callouts;
  return (
    <aside className='doc-callout' data-kind={kind}>
      <p className='doc-callout-title'>{title ?? labels[kind]}</p>
      <div className='doc-callout-body'>{children}</div>
    </aside>
  );
}

/**
 * A capture of the real editor, by its id in scripts/docs-figures/figures.mjs:
 * `public/docs/figures/<id>.webp` at 2×, laid out at the size the capture
 * recorded in figures.json, on the editor's canvas grey like a panel lifted
 * out of the app. An id with no capture is a build error.
 */
export function Figure({
  id,
  alt,
  caption,
  wide = false,
}: {
  id: keyof typeof FIGURES;
  alt: string;
  caption?: ReactNode;
  /** Less padding round it: for a capture as wide as the column. */
  wide?: boolean;
}): JSX.Element {
  const { width, height } = FIGURES[id];
  return (
    <figure className='doc-figure' data-wide={wide || undefined}>
      <div className='doc-figure-stage'>
        <img
          alt={alt}
          decoding='async'
          height={height}
          loading='lazy'
          src={`/docs/figures/${id}.webp`}
          style={{ width: `min(100%, ${width}px)` }}
          width={width}
        />
      </div>
      {caption ? <figcaption>{caption}</figcaption> : null}
    </figure>
  );
}

/**
 * Pages to read next, as cards: `<Related pages={['editor/components']} />`,
 * each `section/slug` a registered page (an unknown one is a build error).
 */
export function Related({ pages }: { pages: readonly string[] }): JSX.Element {
  const sections = docSections(useCopy());
  return (
    <ul className='doc-related'>
      {pages.map((path) => {
        const [section, slug] = path.split('/');
        const entry = findDocPage(section ?? '', slug ?? '', sections);
        if (!entry)
          throw new Error(
            `Related names "${path}", which is not one of ${sections.map((s) => s.id).join(', ')}'s pages.`,
          );
        return (
          <li key={path}>
            <LocaleLink className='doc-related-card' href={entry.href}>
              <span className='doc-related-section'>{entry.section.title}</span>
              <span className='doc-related-title'>{entry.page.title}</span>
              <span className='doc-related-description'>
                {entry.page.description}
              </span>
            </LocaleLink>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * A link in a body's Markdown: the site's own pages in the page's language,
 * an anchor on the page and other sites as they are.
 */
export function BodyLink({
  href = '',
  ...props
}: ComponentProps<'a'>): JSX.Element {
  if (href.startsWith('/')) return <LocaleLink href={href} {...props} />;
  return <a href={href} {...props} />;
}
