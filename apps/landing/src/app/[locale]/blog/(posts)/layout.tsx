import type { ReactNode } from 'react';
import { getCopy } from '../../../../content/i18n';
import { LocaleLink } from '../../../../i18n/locale-link';
import { pageLocale, type LocaleParams } from '../../../../i18n/params';

/**
 * One post: its header, then its body, in the reading column, closed by the
 * way back to the others.
 */
export default async function PostLayout({
  children,
  params,
}: Readonly<{ children: ReactNode }> & LocaleParams) {
  const copy = getCopy(await pageLocale(params)).blog;
  return (
    <article className='post'>
      {children}
      <footer className='post-end'>
        <LocaleLink className='post-back' href='/blog'>
          ← {copy.allPosts}
        </LocaleLink>
        <a className='post-back' href='/blog/rss.xml'>
          {copy.rss}
        </a>
      </footer>
    </article>
  );
}
