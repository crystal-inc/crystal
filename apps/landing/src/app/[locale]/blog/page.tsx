import type { Metadata } from 'next';
import { BlogIndex } from '../../../components/blog/blog-index';
import { blogPosts, listBlogPosts } from '../../../content/blog/posts';
import { getCopy } from '../../../content/i18n';
import { pageLocale, type LocaleParams } from '../../../i18n/params';
import { pageMetadata } from '../../../lib/seo';

export async function generateMetadata({
  params,
}: LocaleParams): Promise<Metadata> {
  const locale = await pageLocale(params);
  const copy = getCopy(locale).blog;
  return pageMetadata(
    '/blog',
    copy.metadataTitle,
    copy.metadataDescription,
    locale,
  );
}

export default async function BlogPage({ params }: LocaleParams) {
  const locale = await pageLocale(params);
  return (
    <BlogIndex
      locale={locale}
      posts={listBlogPosts(blogPosts(getCopy(locale)))}
    />
  );
}
