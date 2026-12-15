'use client';

import { usePathname } from 'next/navigation';
import { useCallback, useState, type JSX } from 'react';
import { useCopy } from '../../i18n/locale-context';

type Heading = { id: string; text: string; level: 2 | 3 };

/** The page's own h2 and h3, as the heading-anchors plugin left them. */
function readHeadings(article: Element): Heading[] {
  return Array.from(
    article.querySelectorAll<HTMLHeadingElement>('h2[id], h3[id]'),
  ).map((heading) => ({
    id: heading.id,
    // The heading's text without its trailing "#" anchor.
    text: (heading.firstChild?.textContent ?? heading.textContent ?? '').trim(),
    level: heading.tagName === 'H2' ? 2 : 3,
  }));
}

/**
 * "On this page": the open page's sections, the one being read marked as it
 * scrolls past the header. Read from the rendered article once it is in the
 * document, so the MDX needs no list of its own.
 */
function TocList(): JSX.Element | null {
  const landingCopy = useCopy();
  const [headings, setHeadings] = useState<Heading[]>([]);
  const [active, setActive] = useState<string | null>(null);

  const connect = useCallback((nav: HTMLElement | null) => {
    if (!nav) return;
    const article = nav.closest('.docs-layout')?.querySelector('.doc');
    if (!article) return;
    const found = readHeadings(article);
    setHeadings(found);
    if (found.length === 0) return;

    // The section being read is the last heading above a line a little
    // under the header.
    const elements = found
      .map((heading) => document.getElementById(heading.id))
      .filter((element): element is HTMLElement => element !== null);
    const update = () => {
      const line =
        parseFloat(
          getComputedStyle(document.documentElement).getPropertyValue(
            '--header-height',
          ),
        ) + 32;
      let current = elements[0]?.id ?? null;
      for (const element of elements)
        if (element.getBoundingClientRect().top <= line) current = element.id;
      setActive(current);
    };
    update();
    window.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    return () => {
      window.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, []);

  return (
    <nav
      aria-label={landingCopy.docs.tocLabel}
      className='docs-toc'
      hidden={headings.length === 0}
      ref={connect}
    >
      <p className='docs-toc-title'>{landingCopy.docs.tocLabel}</p>
      <ul>
        {headings.map((heading) => (
          <li data-level={heading.level} key={heading.id}>
            <a
              aria-current={active === heading.id ? 'location' : undefined}
              href={`#${heading.id}`}
            >
              {heading.text}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** One list per page: a new page reads its own headings afresh. */
export function DocsToc(): JSX.Element {
  return <TocList key={usePathname()} />;
}
