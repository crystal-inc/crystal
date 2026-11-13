import { LandingFormScreen } from '../../components/landing-form-screen';
import styles from '../../components/waitlist-screen.module.css';
import { pageMetadata } from '../../lib/seo';
import { currentStableRelease } from '../../server/downloads/current-stable-release';

export const metadata = pageMetadata(
  '/download',
  'Download Crystal for Mac',
  'Get the latest stable release of Crystal for a Mac with Apple Silicon or Intel.',
);
export const dynamic = 'force-dynamic';

export default async function DownloadPage() {
  const release = await currentStableRelease();
  return (
    <LandingFormScreen label='Crystal downloads'>
      <div className={styles.formContent}>
        <h1 className={styles.title}>Download Crystal for Mac.</h1>
        {release ? (
          <>
            <p className={styles.description}>
              Version {release.version}. Choose your Mac’s chip.
            </p>
            <div className={styles.form}>
              <a className={styles.submit} href={release.appleSilicon}>
                Download for Apple Silicon
              </a>
              <a className={styles.submit} href={release.intel}>
                Download for Intel
              </a>
            </div>
            <p className={styles.description}>
              To find your chip, choose Apple menu → About This Mac.
            </p>
          </>
        ) : (
          <>
            <p className={styles.description}>
              The Mac installers are temporarily unavailable.
            </p>
            <a className={styles.submit} href='/download'>
              Try again
            </a>
          </>
        )}
      </div>
    </LandingFormScreen>
  );
}
