import type { DesktopSignup } from './desktop-waitlist';
import { postToLandingApi } from '../http/post-to-landing-api';

/**
 * Has Crystal's server email someone that their signup went through. The signup
 * stands without the email, so a failure is only logged, never with the address.
 */
export async function confirmSignup(
  request: Request,
  { email, os, locale }: DesktopSignup,
): Promise<void> {
  try {
    const response = await postToLandingApi(
      '/waitlist/confirmation',
      {
        email,
        locale,
        ...(os === 'windows' || os === 'linux' ? { system: os } : {}),
      },
      request,
    );
    if (response && !response.ok)
      console.error({
        event: 'waitlist.confirmation-failed',
        status: response.status,
      });
  } catch (error) {
    console.error({
      event: 'waitlist.confirmation-failed',
      error: error instanceof Error ? error.name : 'unknown',
    });
  }
}
