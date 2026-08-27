import type { JSX } from 'react';
import { landingCopy } from '../content/landing-copy';
import { ClosingField } from './closing-field';
import { EditorialStatement } from './editorial-statement';
import { FeatureChapter } from './feature-chapter';
import { Hero } from './hero';
import styles from './landing-page.module.css';
import { Navigation } from './navigation';
import { ProductDemo } from './product-demo';

export function LandingPage(): JSX.Element {
  return (
    <div className={styles.page}>
      <a className={styles.skipLink} href="#main-content">
        {landingCopy.skipLink}
      </a>{' '}
      <Navigation />{' '}
      <main id="main-content">
        <Hero />{' '}
        <section
          className={styles.productProof}
          data-section="product-proof"
          id="product-proof"
        >
          <h2>{landingCopy.demoLabel}</h2>
          <ProductDemo />
        </section>{' '}
        <EditorialStatement />{' '}
        <section
          className={styles.featureChapters}
          data-section="feature-chapters"
          id="feature-chapters"
        >
          <h2>{landingCopy.demoLabel}</h2>{' '}
          <FeatureChapter index={0} />{' '}
          <FeatureChapter index={1} mirrored />{' '}
          <FeatureChapter index={2} />
        </section>{' '}
        <ClosingField />
      </main>
    </div>
  );
}
