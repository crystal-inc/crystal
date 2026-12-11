import { notFound } from 'next/navigation';
import type { JSX } from 'react';
import {
  blogPosts,
  findBlogPost,
  formatPostDate,
} from '../../content/blog/posts';
import { getCopy } from '../../content/i18n';
import { LocaleLink } from '../../i18n/locale-link';
import { LOCALE_INFO, type Locale } from '../../i18n/locales';
import { SITE_URL, siteUrl } from '../../lib/seo';
import { PostCover } from './post-cover';

/**
 * The top of a post's MDX page: the way back, the date, the title, the
 * cover and its structured data, all read from the post's entry in posts.ts. An unknown
 * slug, or a draft in production, is a 404.
 */
export function PostHeader({
  locale,
  slug,
}: {
  locale: Locale;
  slug: string;
}): JSX.Element {
  const landingCopy = getCopy(locale);
  const post = findBlogPost(slug, blogPosts(landingCopy));
  if (!post) notFound();

  const article = {
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    headline: post.title,
    description: post.description,
    datePublished: post.publishedAt,
    author: { '@type': 'Organization', name: post.author },
    publisher: {
      '@type': 'Organization',
      name: 'Crystal',
      url: `${SITE_URL}/`,
    },
    mainEntityOfPage: siteUrl(`/blog/${post.slug}`, locale),
    inLanguage: LOCALE_INFO[locale].tag,
  };

  return (
    <header className='post-header'>
      <script
        type='application/ld+json'
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(article).replace(/</g, '\\u003c'),
        }}
      />
      <LocaleLink className='post-back' href='/blog'>
        ← {landingCopy.blog.allPosts}
      </LocaleLink>
      <p className='post-meta'>
        <time dateTime={post.publishedAt}>
          {formatPostDate(post.publishedAt, locale)}
        </time>
        <span aria-hidden='true'> · </span>
        {post.author}
        {post.draft ? (
          <span className='blog-draft'>{landingCopy.blog.draft}</span>
        ) : null}
      </p>
      <h1>{post.title}</h1>
      <p className='post-lead'>{post.description}</p>
      <PostCover className='post-header-cover' />
    </header>
  );
}
