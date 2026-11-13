import { UmamiAnalytics } from '../../components/umami-analytics';
import { WaitlistScreen } from '../../components/waitlist-screen';
import { pageMetadata } from '../../lib/seo';

export const metadata = pageMetadata(
  '/waitlist',
  'Join the waitlist — Crystal',
  'Join the waitlist for Crystal, a design canvas with AI built in. Leave your email and we will contact you when your invitation is ready.',
);

export default function WaitlistPage() {
  return (
    <>
      <WaitlistScreen />
      <UmamiAnalytics />
    </>
  );
}
