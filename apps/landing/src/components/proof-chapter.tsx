import Image from 'next/image';
import type { CSSProperties, JSX } from 'react';
import { landingCopy } from '../content/landing-copy';
import { proofVisuals } from '../content/landing-visuals';
import type { ProofVisual, VisualCrop } from '../content/landing-types';
import { CrystalMark } from './crystal-mark';
import styles from './proof-chapters.module.css';

type ProofChapterProps = Readonly<{ index: number }>;

const proofModes = ['process', 'professional', 'community'] as const;

function cropStyle(crop: VisualCrop): CSSProperties {
  return {
    objectPosition: crop.position,
    transform: `scale(${crop.scale})`,
  };
}

function proofVisual(
  index: number,
  title: string,
  visual: ProofVisual,
): JSX.Element {
  switch (index) {
    case 0: {
      if (visual.kind !== 'process') throw new RangeError('Invalid process proof visual');

      return (
        <div className={styles.visual} data-proof-sequence>
          {visual.states.map((state, stateIndex) => {
            const caption = landingCopy.framer.proof.sequenceCaptions[stateIndex];
            if (!caption) throw new RangeError(`Unknown proof state: ${stateIndex}`);

            return (
              <figure data-proof-state key={`${state.src}-${stateIndex}`}>
                <div>
                  <Image
                    alt={caption}
                    fill
                    sizes="(max-width: 620px) 128vw, 36vw"
                    src={state.src}
                    style={cropStyle(state)}
                  />
                </div>
                <figcaption>{caption}</figcaption>
              </figure>
            );
          })}
        </div>
      );
    }
    case 1: {
      if (visual.kind !== 'professional') {
        throw new RangeError('Invalid professional proof visual');
      }

      return (
        <div className={styles.visual} data-proof-product-copy>
          <Image
            alt={title}
            fill
            sizes="(max-width: 800px) 130vw, 760px"
            src={visual.crop.src}
            style={cropStyle(visual.crop)}
          />
          <div aria-hidden="true" className={styles.gridOverlay} />
        </div>
      );
    }
    case 2: {
      if (visual.kind !== 'community') {
        throw new RangeError('Invalid community proof visual');
      }

      return (
        <div className={`${styles.visual} ${styles.communityMosaic}`} data-proof-mosaic>
          <div aria-hidden="true" className={styles.markStudy}>
            <CrystalMark />
            <CrystalMark solid />
          </div>
          <div aria-hidden="true" className={styles.gridArtwork} data-proof-grid />
          <div
            aria-hidden="true"
            className={styles.contourArtwork}
            data-proof-contour
          />
          {visual.fragments.map((fragment) => (
            <figure data-product-fragment key={fragment.src}>
              <Image
                alt={title}
                fill
                sizes="(max-width: 620px) 110vw, 560px"
                src={fragment.src}
                style={cropStyle(fragment)}
              />
            </figure>
          ))}
        </div>
      );
    }
    default:
      throw new RangeError(`Unknown proof chapter: ${index}`);
  }
}

export function ProofChapter({ index }: ProofChapterProps): JSX.Element {
  const copy = landingCopy.framer.proof.chapters[index];
  const visual = proofVisuals[index];

  if (!copy || !visual) {
    throw new RangeError(`Unknown proof chapter: ${index}`);
  }

  const mode = proofModes[index];
  if (!mode) throw new RangeError(`Unknown proof mode: ${index}`);

  return (
    <article
      className={styles.chapter}
      data-proof-chapter
      data-proof-mode={mode}
    >
      <header>
        <h2>{copy.title}</h2>
        <p>{copy.support}</p>
      </header>
      {proofVisual(index, copy.title, visual)}
    </article>
  );
}
