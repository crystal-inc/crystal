import type { Metadata } from 'next';
import { AccessInviteForm } from '../../../components/access-invite-form';
import { LandingFormScreen } from '../../../components/landing-form-screen';
import { getCopy } from '../../../content/i18n';
import { pageLocale, type LocaleParams } from '../../../i18n/params';

export async function generateMetadata({
  params,
}: LocaleParams): Promise<Metadata> {
  const locale = await pageLocale(params);
  return {
    title: getCopy(locale).invite.metadataTitle,
    robots: { index: false, follow: false },
    referrer: 'no-referrer',
  };
}

export default async function InvitePage({ params }: LocaleParams) {
  const locale = await pageLocale(params);
  return (
    <LandingFormScreen label={getCopy(locale).invite.label} locale={locale}>
      <AccessInviteForm />
    </LandingFormScreen>
  );
}
