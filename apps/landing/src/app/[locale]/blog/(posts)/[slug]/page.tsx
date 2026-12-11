import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { PostHeader } from '../../../../../components/blog/post-header';
import { postMetadata } from '../../../../../components/blog/post-metadata';
import { MDX_COMPONENTS } from '../../../../../components/docs/mdx-components';
import { postBody } from '../../../../../content/bodies';
import { BLOG_POSTS, findBlogPost } from '../../../../../content/blog/posts';
import { LOCALES } from '../../../../../i18n/locales';
import { pageLocale } from '../../../../../i18n/params';

type PostParams = { params: Promise<{ locale: string; slug: string }> };

export function generateStaticParams() {
  return LOCALES.flatMap((locale) =>
    BLOG_POSTS.map((post) => ({ locale, slug: post.slug })),
  );
}

export const dynamicParams = false;

export async function generateMetadata({
  params,
}: PostParams): Promise<Metadata> {
  const locale = await pageLocale(params);
  const { slug } = await params;
  return postMetadata(locale, slug);
}

/** A post: its header from posts.ts, then its body in the page's language. */
export default async function Post({ params }: PostParams) {
  const locale = await pageLocale(params);
  const { slug } = await params;
  // A draft is a 404 in production (findBlogPost).
  if (!findBlogPost(slug)) notFound();
  const Body = await postBody(locale, slug);
  return (
    <>
      <PostHeader locale={locale} slug={slug} />
      <Body components={MDX_COMPONENTS} />
    </>
  );
}
