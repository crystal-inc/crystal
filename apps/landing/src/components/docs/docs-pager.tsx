'use client';

import type { JSX } from 'react';
import {
  docNeighbours,
  docSections,
  type DocEntry,
} from '../../content/docs/pages';
import { useCopy, usePagePath } from '../../i18n/locale-context';
import { LocaleLink as Link } from '../../i18n/locale-link';

function PagerLink({
  entry,
  label,
  rel,
}: {
  entry: DocEntry;
  label: string;
  rel: 'prev' | 'next';
}): JSX.Element {
  return (
    <Link
      className='docs-pager-link'
      data-rel={rel}
      href={entry.href}
      rel={rel}
    >
      <span className='docs-pager-label'>{label}</span>
      <span className='docs-pager-title'>{entry.page.title}</span>
    </Link>
  );
}

/** The page before and after this one, in the sidebar's order. */
export function DocsPager(): JSX.Element | null {
  const landingCopy = useCopy();
  const { previous, next } = docNeighbours(
    usePagePath(),
    docSections(landingCopy),
  );
  const copy = landingCopy.docs;
  if (!previous && !next) return null;

  return (
    <nav aria-label={copy.pagerLabel} className='docs-pager'>
      {previous ? (
        <PagerLink entry={previous} label={copy.previous} rel='prev' />
      ) : (
        <span />
      )}
      {next ? <PagerLink entry={next} label={copy.next} rel='next' /> : null}
    </nav>
  );
}
