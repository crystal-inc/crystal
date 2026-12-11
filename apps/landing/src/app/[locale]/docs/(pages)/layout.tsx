import type { ReactNode } from 'react';
import { DocsPager } from '../../../../components/docs/docs-pager';
import { DocsSearch } from '../../../../components/docs/docs-search';
import { DocsSidebar } from '../../../../components/docs/docs-sidebar';
import { DocsToc } from '../../../../components/docs/docs-toc';

/**
 * One docs page in three columns: search and every page on the left, the
 * MDX (DocHeader, then the body) with the pager under it, and the page's own
 * sections on the right.
 */
export default function DocLayout({
  children,
}: Readonly<{
  children: ReactNode;
}>) {
  return (
    <div className='docs-layout'>
      <div className='docs-rail'>
        <DocsSearch />
        <DocsSidebar />
      </div>
      <article className='doc'>
        {children}
        <DocsPager />
      </article>
      <DocsToc />
    </div>
  );
}
