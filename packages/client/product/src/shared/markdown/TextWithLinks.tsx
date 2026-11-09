import { Fragment, useMemo } from 'react';
import { defaultUrlTransform } from 'react-markdown';
import { markdownDocument } from './markdownDocument';

type LinkNode = {
  readonly tagName?: string;
  readonly properties?: Record<string, unknown>;
  readonly position?: {
    readonly start: { readonly offset?: number };
    readonly end: { readonly offset?: number };
  };
  readonly children?: readonly LinkNode[];
};

function textLinks(text: string) {
  const links: { start: number; end: number; href: string }[] = [];
  const visit = (node: LinkNode) => {
    const href = node.properties?.href;
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;
    if (
      node.tagName === 'a' &&
      // Footnote controls belong to rendered Markdown, not plain message text.
      !node.properties?.dataFootnoteRef &&
      !node.properties?.dataFootnoteBackref &&
      typeof href === 'string' &&
      start !== undefined &&
      end !== undefined
    ) {
      const safe = defaultUrlTransform(href);
      if (safe) links.push({ start, end, href: safe });
      return;
    }
    node.children?.forEach(visit);
  };
  visit(markdownDocument(text));
  return links.sort((a, b) => a.start - b.start);
}

/** Keep plain message text intact, using the chat's Markdown grammar only to find links. */
export function TextWithLinks({
  text,
  external = false,
}: Readonly<{ text: string; external?: boolean }>) {
  const links = useMemo(() => textLinks(text), [text]);
  return (
    <>
      {links.map((link, index) => {
        const before = text.slice(links[index - 1]?.end ?? 0, link.start);
        return (
          <Fragment key={link.start}>
            {before}
            <a
              href={link.href}
              data-link-target={external ? 'external' : undefined}
              target='_blank'
              rel='noopener noreferrer'
              className='underline underline-offset-2 break-words focus-visible:outline-2 focus-visible:outline-foreground'
            >
              {text.slice(link.start, link.end)}
            </a>
          </Fragment>
        );
      })}
      {text.slice(links.at(-1)?.end ?? 0)}
    </>
  );
}
