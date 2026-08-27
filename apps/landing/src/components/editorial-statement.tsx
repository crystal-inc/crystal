import type { JSX } from 'react';
import { landingCopy } from '../content/landing-copy';
import styles from './landing-page.module.css';

export function EditorialStatement(): JSX.Element {
  return (
    <section
      className={styles.editorialStatement}
      data-section="editorial-statement"
      id="editorial-statement"
    >
      <h2>{landingCopy.statement}</h2>{' '}
      <p data-text-contrast="aa">{landingCopy.statementSupport}</p>
    </section>
  );
}
