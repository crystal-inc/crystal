import { z } from 'zod';
import { DEFAULT_LOCALE } from '../../i18n/locales';
import { randomUuid } from '../../lib/random-uuid';
import { signupSystem } from '../../lib/visitor-client';
import { parseVisitDetails } from '../../lib/visit-details';
import { finishAnalyticsWork } from '../analytics/analytics-runtime';
import { captureLandingEvent } from '../analytics/capture-landing-event';
import { confirmSignup } from './confirm-signup';
import { saveDesktopSignup, type WaitlistArch } from './desktop-waitlist';
import { finishAfterAnswer, waitlistBindings } from './waitlist-runtime';

const emailSchema = z.string().trim().toLowerCase().max(254).email();

export type JoinWaitlistResult =
  'joined' | 'invalid_email' | 'rate_limited' | 'unavailable';

async function save(
  request: Request,
  email: unknown,
  signup: Omit<Parameters<typeof saveDesktopSignup>[1], 'email'>,
): Promise<'created' | 'existing' | Exclude<JoinWaitlistResult, 'joined'>> {
  const parsed = emailSchema.safeParse(email);
  if (!parsed.success) return 'invalid_email';
  try {
    const bindings = waitlistBindings();
    if (!bindings) throw new Error('The waitlist is not bound.');
    const { success } = await bindings.limiter.limit({
      key: request.headers.get('cf-connecting-ip') ?? 'unknown',
    });
    if (!success) return 'rate_limited';
    const saved = { ...signup, email: parsed.data };
    const outcome = await saveDesktopSignup(bindings.database, saved);
    if (outcome === 'created') finishAfterAnswer(confirmSignup(request, saved));
    return outcome;
  } catch (error) {
    // The error's kind alone: a database's message can quote what it was given.
    console.error({
      event: 'waitlist.save-failed',
      error: error instanceof Error ? error.name : 'unknown',
    });
    return 'unavailable';
  }
}

/**
 * Adds the visitor to the waitlist with the system they joined from, emails
 * someone new a confirmation, and counts a new signup or a failure, never with
 * the email. A repeated signup
 * reads the same to the visitor, so the form never tells who is on the list.
 */
export async function joinWaitlist(
  request: Request,
  body: Record<string, unknown>,
): Promise<JoinWaitlistResult> {
  const visit = parseVisitDetails(body) ?? {
    pageId: randomUuid(),
    attribution: {},
  };
  const os = signupSystem(request.headers);
  const arch: WaitlistArch | undefined =
    body.arch === 'x64' || body.arch === 'arm64' ? body.arch : undefined;
  const outcome = await save(request, body.email, {
    os,
    arch,
    locale: visit.locale ?? DEFAULT_LOCALE,
  });

  if (outcome !== 'existing' && body.optOut !== true) {
    finishAnalyticsWork(
      captureLandingEvent(request, {
        ...visit,
        ...(outcome === 'created'
          ? { event: 'waitlist_joined', properties: arch ? { arch } : {} }
          : { event: 'waitlist_failed', properties: { reason: outcome } }),
      }),
    );
  }
  return outcome === 'created' || outcome === 'existing' ? 'joined' : outcome;
}
