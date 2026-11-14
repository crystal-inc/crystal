import { LandingFormScreen } from './landing-form-screen';
import { WaitlistForm } from './waitlist-form';

export function WaitlistScreen() {
  return (
    <LandingFormScreen
      label='Early access'
      visual={
        <>
          Make room for
          <br />
          your next idea.
        </>
      }
    >
      <WaitlistForm />
    </LandingFormScreen>
  );
}
