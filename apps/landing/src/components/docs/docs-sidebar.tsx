'use client';

import type { JSX } from 'react';
import { docHref, docSections } from '../../content/docs/pages';
import { useCopy, usePagePath } from '../../i18n/locale-context';
import { LocaleLink as Link } from '../../i18n/locale-link';

/** Every docs page by section, the open one marked as the current page. */
export function DocsSidebar(): JSX.Element {
  const pathname = usePagePath();
  const landingCopy = useCopy();

  return (
    <nav aria-label={landingCopy.docs.sidebarLabel} className='docs-sidebar'>
      {docSections(landingCopy).map((section) => (
        <div className='docs-sidebar-section' key={section.id}>
          <p className='docs-sidebar-title'>{section.title}</p>
          <ul>
            {section.pages.map((page) => {
              const href = docHref(section, page);
              return (
                <li key={page.slug}>
                  <Link
                    aria-current={pathname === href ? 'page' : undefined}
                    href={href}
                  >
                    {page.title}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}
