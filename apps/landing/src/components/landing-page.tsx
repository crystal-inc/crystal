import type { JSX } from 'react';
import Image from 'next/image';
import { landingCopy } from '../content/landing-copy';
import { ClosingField } from './closing-field';
import { EditorialStatement } from './editorial-statement';
import { FeatureChapter } from './feature-chapter';
import { Hero } from './hero';
import styles from './landing-page.module.css';
import { Navigation } from './navigation';

export function LandingPage(): JSX.Element {
  return (
    <div className={styles.page}>
      <a className={styles.skipLink} href="#main-content">
        {landingCopy.skipLink}
      </a>
      <Navigation />
      <main id="main-content">
        <Hero />
        <section
          className={styles.productProof}
          data-section="product-proof"
          id="product-proof"
        >
          <div className={styles.productRail} aria-hidden="true" />
          <h2 className={styles.visuallyHidden}>{landingCopy.productHeading}</h2>
          <figure className={styles.productFrame}>
            <Image
              alt={landingCopy.productAlt}
              height="720"
              priority
              sizes="(max-width: 480px) calc(100vw - 32px), (max-width: 800px) calc(100vw - 40px), 1280px"
              src="/crystal-agent.png"
              width="1280"
            />
          </figure>
        </section>
        <EditorialStatement />
        <section
          className={styles.featureChapters}
          data-section="feature-chapters"
          id="feature-chapters"
        >
          <div className={styles.featureHeading}>
            <p>{landingCopy.featureEyebrow}</p>
            <h2>{landingCopy.featureHeading}</h2>
          </div>
          <div className={styles.featureGrid}>
            <FeatureChapter index={0} />
            <FeatureChapter index={1} />
            <FeatureChapter index={2} />
          </div>
        </section>
        <ClosingField />
      </main>
    </div>
  );
}
