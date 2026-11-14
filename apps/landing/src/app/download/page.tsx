import { LandingFormScreen } from '../../components/landing-form-screen';
import { MacDownloadOptions } from '../../components/mac-download-options';
import styles from '../../components/waitlist-screen.module.css';
import { pageMetadata } from '../../lib/seo';
import { currentStableRelease } from '../../server/downloads/current-stable-release';

export const metadata = {
  ...pageMetadata(
    '/download',
    'Download Crystal',
    'Get the latest stable release of Crystal for a Mac with Apple Silicon or Intel.',
  ),
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
} as const;
export const dynamic = 'force-dynamic';

export default async function DownloadPage() {
  const release = await currentStableRelease();
  return (
    <LandingFormScreen label='Crystal downloads'>
      <div className={styles.formContent}>
        <h1 className={styles.title}>Help shape Crystal</h1>
        <p className={styles.description}>
          You’re among the first to try it. Tell us what would make Crystal
          better for the way you work
        </p>
        <MacDownloadOptions
          appleSilicon={release?.appleSilicon}
          intel={release?.intel}
        />
      </div>
    </LandingFormScreen>
  );
}
