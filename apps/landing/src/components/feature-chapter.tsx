import type { JSX } from 'react';
import { landingCopy } from '../content/landing-copy';
import styles from './landing-page.module.css';
import { ProductDemo } from './product-demo';

type FeatureChapterProps = {
  index: 0 | 1 | 2;
  mirrored?: boolean;
};

const chapterFocus = ['selection', 'variants', 'agent'] as const;

export function FeatureChapter({
  index,
  mirrored = false,
}: FeatureChapterProps): JSX.Element {
  const className = mirrored
    ? `${styles.featureChapter} ${styles.featureChapterMirrored}`
    : styles.featureChapter;

  return (
    <article className={className} data-feature-index={index}>
      <div className={styles.featureChapterCopy}>
        <h3>{landingCopy.features[index]}</h3>{' '}
      </div>{' '}
      <div className={styles.featureChapterDemo}>
        <ProductDemo compact focus={chapterFocus[index]} />
      </div>
    </article>
  );
}
