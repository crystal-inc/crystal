import type { JSX } from 'react';
import { landingCopy } from '../content/landing-copy';
import styles from './landing-page.module.css';

type FeatureChapterProps = {
  index: 0 | 1 | 2;
};

export function FeatureChapter({ index }: FeatureChapterProps): JSX.Element {
  return (
    <article className={styles.featureChapter} data-feature-chapter={index}>
      <p className={styles.featureIndex} aria-hidden="true">
        {landingCopy.featureLabels[index]}
      </p>
      <h3>{landingCopy.features[index]}</h3>
      <p>{landingCopy.featureSupports[index]}</p>
    </article>
  );
}
