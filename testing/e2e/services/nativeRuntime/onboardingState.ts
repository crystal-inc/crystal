/** Public questionnaire identity and the settled, reachable Skip affordance. */
export interface OnboardingState {
  readonly kind: 'onboarding-state';
  readonly dashboard: boolean;
  readonly question: string | null;
  readonly skipReady: boolean;
}

export function parseOnboardingState(value: unknown): OnboardingState {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new Error('Invalid onboarding observation: expected object');
  if (
    !('kind' in value) ||
    value.kind !== 'onboarding-state' ||
    !('dashboard' in value) ||
    typeof value.dashboard !== 'boolean' ||
    !('question' in value) ||
    (value.question !== null &&
      (typeof value.question !== 'string' || !value.question.trim())) ||
    !('skipReady' in value) ||
    typeof value.skipReady !== 'boolean' ||
    Object.keys(value).length !== 4 ||
    (value.dashboard && value.question !== null) ||
    (value.skipReady && (value.dashboard || value.question === null))
  )
    throw new Error(
      'Invalid onboarding observation: inconsistent public state',
    );
  return {
    kind: 'onboarding-state',
    dashboard: value.dashboard,
    question: value.question,
    skipReady: value.skipReady,
  };
}

/** Self-contained for both WebDriver page execution and the scoped native bridge. */
export async function observeOnboardingState(): Promise<OnboardingState> {
  const dashboard = document.querySelector(
    '[aria-label="Dashboard navigation"]',
  );
  if (dashboard && dashboard.getClientRects().length > 0)
    return {
      kind: 'onboarding-state',
      dashboard: true,
      question: null,
      skipReady: false,
    };
  const question =
    document
      .querySelector(
        '[aria-label="Onboarding progress"] button[aria-current="step"]',
      )
      ?.getAttribute('aria-label') ?? null;
  const form = document.querySelector('form[aria-label="Account onboarding"]');
  const panels = form?.querySelectorAll('fieldset:not([inert])');
  const button =
    form &&
    Array.from(form.querySelectorAll('button')).find(
      (element) => element.textContent?.trim() === 'Skip',
    );
  if (
    !question ||
    !panels ||
    panels.length !== 1 ||
    !button ||
    panels[0]?.querySelector('h1')?.textContent?.trim() !==
      question.replace(/^Question \d+: /, '')
  )
    return {
      kind: 'onboarding-state',
      dashboard: false,
      question,
      skipReady: false,
    };
  // A progress marker can advance while AnimatePresence still retires its old panel.
  for (
    let ancestor = button.parentElement;
    ancestor && ancestor !== form;
    ancestor = ancestor.parentElement
  ) {
    const transform = getComputedStyle(ancestor).transform;
    if (transform !== 'none' && !new DOMMatrixReadOnly(transform).isIdentity)
      return {
        kind: 'onboarding-state',
        dashboard: false,
        question,
        skipReady: false,
      };
  }
  const initial = button.getBoundingClientRect();
  if (initial.y < 0 || initial.bottom > innerHeight)
    button.scrollIntoView({ block: 'center', inline: 'nearest' });
  const before = button.getBoundingClientRect();
  await new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  );
  const after = button.getBoundingClientRect();
  const hit = document.elementFromPoint(
    after.x + after.width / 2,
    after.y + after.height / 2,
  );
  const current = document
    .querySelector(
      '[aria-label="Onboarding progress"] button[aria-current="step"]',
    )
    ?.getAttribute('aria-label');
  return {
    kind: 'onboarding-state',
    dashboard: false,
    question,
    skipReady:
      button.isConnected &&
      current === question &&
      before.x === after.x &&
      before.y === after.y &&
      before.width === after.width &&
      before.height === after.height &&
      button.matches(':enabled') &&
      after.width > 0 &&
      after.height > 0 &&
      after.y >= 0 &&
      after.bottom <= innerHeight &&
      (hit === button || (hit !== null && button.contains(hit))),
  };
}
