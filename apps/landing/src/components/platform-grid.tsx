import Image from 'next/image';
import type { JSX } from 'react';
import { landingCopy } from '../content/landing-copy';
import { platformVisuals } from '../content/landing-visuals';
import type { PlatformMotif } from '../content/landing-types';
import styles from './platform-grid.module.css';

const motifClassName: Readonly<Record<PlatformMotif, string>> = {
  type: styles.motifType,
  grid: styles.motifGrid,
  radial: styles.motifRadial,
  contour: styles.motifContour,
  timeline: styles.motifTimeline,
};

export function PlatformGrid(): JSX.Element {
  return (
    <section className={styles.section} data-section="platform" id="platform">
      <div className={styles.heading} data-motion-surface>
        <h2>{landingCopy.framer.platform.title}</h2>
      </div>
      <div className={styles.grid}>
        {landingCopy.framer.platform.tiles.map((label, index) => {
          const visual = platformVisuals[index];

          if (!visual) throw new RangeError(`Unknown platform tile: ${index}`);

          return (
            <article className={styles.tile} data-platform-tile key={label}>
              <h3>{label}</h3>
              {visual.kind === 'product' ? (
                <div className={styles.crop} data-product-crop>
                  <Image
                    alt={label}
                    fill
                    sizes="(max-width: 900px) 100vw, 58vw"
                    src={visual.crop.src}
                    style={{
                      objectPosition: visual.crop.position,
                      transform: `scale(${visual.crop.scale})`,
                    }}
                  />
                </div>
              ) : (
                <div
                  aria-hidden="true"
                  className={`${styles.abstract} ${motifClassName[visual.motif]}`}
                  data-abstract-graphic
                  data-abstract-motif={visual.motif}
                >
                  <span />
                  <span />
                  <span />
                  <span />
                </div>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}
