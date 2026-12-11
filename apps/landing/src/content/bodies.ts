/// <reference types="vite/client" />
import type { MDXContent } from 'mdx/types';
import type { Locale } from '../i18n/locales';

type Body = { default: MDXContent };

/**
 * The docs' and the blog's bodies, one MDX file per language:
 * `docs/<locale>/<section>/<slug>.mdx` and `blog/<locale>/<slug>.mdx`. Each
 * is loaded when its page is rendered.
 */
type Bodies = Readonly<Record<string, () => Promise<Body>>>;

const DOC_BODIES = import.meta.glob('./docs/*/*/*.mdx') as Bodies;
const POST_BODIES = import.meta.glob('./blog/*/*.mdx') as Bodies;

async function load(bodies: Bodies, path: string): Promise<MDXContent> {
  const body = bodies[path];
  if (!body) throw new Error(`No body at content/${path.slice(2)}.`);
  return (await body()).default;
}

export function docBody(
  locale: Locale,
  section: string,
  slug: string,
): Promise<MDXContent> {
  return load(DOC_BODIES, `./docs/${locale}/${section}/${slug}.mdx`);
}

export function postBody(locale: Locale, slug: string): Promise<MDXContent> {
  return load(POST_BODIES, `./blog/${locale}/${slug}.mdx`);
}
