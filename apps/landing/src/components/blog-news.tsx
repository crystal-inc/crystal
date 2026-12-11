import type { JSX } from 'react';
import { blogPosts, listBlogPosts } from '../content/blog/posts';
import { LocaleLink } from '../i18n/locale-link';
import { getCopy } from '../content/i18n';
import type { Locale } from '../i18n/locales';

/**
 * The newest post, as Linear announces its own: "New" in ink, the title
 * muted, an arrow. With nothing published, the blog itself.
 */
export function BlogNews({
  className,
  locale,
}: {
  className?: string;
  locale: Locale;
}): JSX.Element {
  const landingCopy = getCopy(locale);
  const [latest] = listBlogPosts(blogPosts(landingCopy));
  const copy = landingCopy.blog;

  return (
    <LocaleLink
      className={['blog-news', className].filter(Boolean).join(' ')}
      href={latest ? `/blog/${latest.slug}` : '/blog'}
    >
      {latest ? (
        <>
          <span className='blog-news-label'>{copy.navigationNew}</span>
          <span>{latest.title}</span>
        </>
      ) : (
        <span>{copy.navigationLabel}</span>
      )}
      <span aria-hidden='true'>→</span>
    </LocaleLink>
  );
}
