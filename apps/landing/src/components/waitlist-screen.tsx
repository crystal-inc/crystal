import { Fragment } from 'react';
import { getCopy } from '../content/i18n';
import type { Locale } from '../i18n/locales';
import { LandingFormScreen } from './landing-form-screen';
import { WaitlistForm } from './waitlist-form';

export function WaitlistScreen({ locale }: { locale: Locale }) {
  const copy = getCopy(locale).waitlist;
  return (
    <LandingFormScreen
      label={copy.label}
      locale={locale}
      visual={copy.visual.map((line, index) => (
        <Fragment key={line}>
          {index > 0 ? <br /> : null}
          {line}
        </Fragment>
      ))}
    >
      <WaitlistForm />
    </LandingFormScreen>
  );
}
