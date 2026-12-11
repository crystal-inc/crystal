import type { ReactNode } from 'react';
import { Footer } from '../../../components/footer';
import { Navigation } from '../../../components/navigation';
import { pageLocale, type LocaleParams } from '../../../i18n/params';

/** The docs keep the landing's header and footer around their own columns. */
export default async function DocsLayout({
  children,
  params,
}: Readonly<{ children: ReactNode }> & LocaleParams) {
  const locale = await pageLocale(params);
  return (
    <>
      <Navigation locale={locale} />
      <main className='docs-shell' id='main-content'>
        {children}
      </main>
      <Footer locale={locale} />
    </>
  );
}
