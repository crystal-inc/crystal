import Image from 'next/image';
import type { JSX } from 'react';
import { landingCopy } from '../content/landing-copy';
import styles from './landing-page.module.css';

export function ProductShowcase(): JSX.Element {
  return (
    <section
      className={styles.productShowcase}
      data-section="product-proof"
      id="product-proof"
    >
      <h2 className={styles.visuallyHidden}>{landingCopy.productHeading}</h2>
      <div className={styles.productPin} data-product-pin>
        <div className={styles.showcaseWallpaper} data-showcase-wallpaper>
          <svg
            aria-hidden="true"
            className={styles.wallpaperArtwork}
            preserveAspectRatio="xMidYMid slice"
            viewBox="0 0 1600 900"
          >
            <g className={styles.wallpaperContours}>
              <path d="M-122 728C122 554 266 762 492 638C738 503 835 344 1076 458C1318 572 1428 592 1710 382" />
              <path d="M-138 784C116 610 282 814 518 684C754 554 864 400 1098 510C1332 620 1450 638 1736 436" />
              <path d="M-154 840C108 666 298 866 544 730C780 600 892 456 1120 562C1354 670 1474 686 1762 490" />
            </g>
            <g className={styles.wallpaperGlyph} transform="translate(1110 92) scale(1.32)">
              <path d="M189.553 0.365C224.033-3.516 254.473 24.067 257.513 58.16C258.798 74.31 253.603 90.308 243.078 102.623C226.123 122.832 207.358 125.37 183.158 125.987C169.548 126.334 150.023 138.031 141.758 148.665C131.193 162.264 124.738 182.266 126.843 199.666C128.653 226.469 149.803 254.822 177.353 259.216C199.953 262.821 213.658 257.702 234.343 274.557C247.993 285.779 256.573 302.007 258.163 319.608C261.133 351.882 233.338 382.907 201.508 385.647C175.118 387.51 154.028 376.974 140.528 353.543C136.223 346.072 134.063 337.076 129.193 328.44C119.538 310.968 106.983 295.266 92.058 282.009C80.018 271.55 66.678 262.696 52.363 255.667C40.988 250.146 33.393 248.685 23.213 240.508C10.203 230.205 1.933 215.064 0.293 198.552C-0.692 188.682 0.838 180.625 4.423 171.43C15.763 142.344 36.268 139.831 60.418 126.455C76.123 117.755 95.143 103.383 106.888 90.042C114.058 81.893 125.703 66.969 130.078 57.392C135.923 44.614 137.203 33.666 147.053 22.215C158.408 9.016 172.413 2.073 189.553 0.365Z" />
              <path d="M318.663 130.937C353.163 127.32 384.058 152.372 387.648 186.876C391.233 221.379 366.158 252.252 331.648 255.811C297.183 259.366 266.358 234.324 262.773 199.861C259.188 165.398 284.203 134.549 318.663 130.937Z" />
            </g>
          </svg>
          <figure className={styles.editorFrame}>
            <Image
              alt={landingCopy.productAlt}
              height="900"
              priority
              sizes="(max-width: 480px) calc(100vw - 48px), (max-width: 800px) calc(100vw - 72px), 1120px"
              src="/crystal-editor.png"
              width="1440"
            />
          </figure>
        </div>
      </div>
    </section>
  );
}
