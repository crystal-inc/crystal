import type { Metadata } from 'next';
import { AccessInviteForm } from '../../components/access-invite-form';
import { LandingFormScreen } from '../../components/landing-form-screen';

export const metadata: Metadata = {
  title: 'Crystal invitation',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export default function InvitePage() {
  return (
    <LandingFormScreen label='Your invitation'>
      <AccessInviteForm />
    </LandingFormScreen>
  );
}
