import type { JSX } from 'react';
import { formatPostDate, type BlogPost } from '../../content/blog/posts';
import { getCopy } from '../../content/i18n';
import type { Copy } from '../../content/i18n/copy-type';
import { LocaleLink as Link } from '../../i18n/locale-link';
import type { Locale } from '../../i18n/locales';
import { PostCover } from './post-cover';

/**
 * The blog's front page: the intro, then every post as a card in threes,
 * each led by its cover, the post's title set on the brand's cobalt fog.
 */
export function BlogIndex({
  locale,
  posts,
}: {
  locale: Locale;
  posts: readonly BlogPost[];
}): JSX.Element {
  const copy = getCopy(locale).blog;

  return (
    <div className='blog-page'>
      <div className='blog-head'>
        <header className='section-intro'>
          <h1>{copy.heading}</h1> <p>{copy.lead}</p>
        </header>
        <a className='blog-rss' href='/blog/rss.xml'>
          <RssIcon />
          {copy.rss}
        </a>
      </div>
      {posts.length === 0 ? (
        <p className='blog-empty'>{copy.empty}</p>
      ) : (
        <div className='blog-grid'>
          {posts.map((post) => (
            <PostCard copy={copy} key={post.slug} locale={locale} post={post} />
          ))}
        </div>
      )}
    </div>
  );
}

function PostCard({
  copy,
  locale,
  post,
}: {
  copy: Copy['blog'];
  locale: Locale;
  post: BlogPost;
}): JSX.Element {
  return (
    <article className='blog-card'>
      <PostCover className='blog-card-cover' />
      <div className='blog-card-copy'>
        <h2>
          <Link href={`/blog/${post.slug}`}>{post.title}</Link>
        </h2>
        <p className='blog-card-description'>{post.description}</p>
        <p className='blog-card-meta'>
          <time dateTime={post.publishedAt}>
            {formatPostDate(post.publishedAt, locale)}
          </time>
          <span aria-hidden='true'>·</span>
          <span>{post.author}</span>
          {post.draft ? <span className='blog-draft'>{copy.draft}</span> : null}
        </p>
      </div>
    </article>
  );
}

function RssIcon(): JSX.Element {
  return (
    <svg aria-hidden='true' fill='currentColor' viewBox='0 0 16 16'>
      <circle cx='3.5' cy='12.5' r='1.5' />
      <path d='M2 7a7 7 0 0 1 7 7H7.2A5.2 5.2 0 0 0 2 8.8V7Z' />
      <path d='M2 2.5A11.5 11.5 0 0 1 13.5 14h-1.8A9.7 9.7 0 0 0 2 4.3V2.5Z' />
    </svg>
  );
}
