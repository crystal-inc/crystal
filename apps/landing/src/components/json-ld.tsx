import type { JSX } from 'react';

/**
 * A schema.org graph in the page's HTML, as search engines and AI answer
 * engines read it. `<` is escaped so no string in the data can close the
 * script.
 */
export function JsonLd({ data }: { data: object }): JSX.Element {
  return (
    <script
      type='application/ld+json'
      dangerouslySetInnerHTML={{
        __html: JSON.stringify(data).replace(/</g, '\\u003c'),
      }}
    />
  );
}
