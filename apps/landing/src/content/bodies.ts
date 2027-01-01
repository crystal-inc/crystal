/// <reference types="vite/client" />
import type { MDXContent } from 'mdx/types';
import type { Locale } from '../i18n/locales';

type Body = {
  default: MDXContent;
  /** The same body as Markdown (lib/mdx/remark-markdown-export.mjs). */
  markdown: string;
};

/**
 * The docs' and the blog's bodies, one MDX file per language:
 * `docs/<locale>/<section>/<slug>.mdx` and `blog/<locale>/<slug>.mdx`. Each
 * is loaded when its page is rendered.
 */
type Bodies = Readonly<Record<string, () => Promise<Body>>>;

const DOC_BODIES = import.meta.glob('./docs/*/*/*.mdx') as Bodies;
const POST_BODIES = import.meta.glob('./blog/*/*.mdx') as Bodies;

function load(bodies: Bodies, path: string): Promise<Body> {
  const body = bodies[path];
  if (!body) throw new Error(`No body at content/${path.slice(2)}.`);
  return body();
}

const loadDoc = (locale: Locale, section: string, slug: string) =>
  load(DOC_BODIES, `./docs/${locale}/${section}/${slug}.mdx`);

const loadPost = (locale: Locale, slug: string) =>
  load(POST_BODIES, `./blog/${locale}/${slug}.mdx`);

export async function docBody(
  locale: Locale,
  section: string,
  slug: string,
): Promise<MDXContent> {
  return (await loadDoc(locale, section, slug)).default;
}

export async function docMarkdown(
  locale: Locale,
  section: string,
  slug: string,
): Promise<string> {
  return (await loadDoc(locale, section, slug)).markdown;
}

export async function postBody(
  locale: Locale,
  slug: string,
): Promise<MDXContent> {
  return (await loadPost(locale, slug)).default;
}

export async function postMarkdown(
  locale: Locale,
  slug: string,
): Promise<string> {
  return (await loadPost(locale, slug)).markdown;
}
