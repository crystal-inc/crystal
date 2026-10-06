import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  EMPTY_ONBOARDING_ANSWERS,
  type OnboardingState,
  type CompleteOnboarding,
} from '@repo/api-contracts';
import { OnboardingScreen } from '@/features/onboarding/OnboardingScreen';

type Pending = Extract<OnboardingState, { status: 'pending' }>;
const pending = (overrides: Partial<Pending> = {}): Pending => ({
  status: 'pending',
  version: 1,
  revision: 0,
  currentStep: 'role',
  answers: { ...EMPTY_ONBOARDING_ANSWERS },
  ...overrides,
});
const completed = (command: CompleteOnboarding): OnboardingState => ({
  status: 'completed',
  version: 1,
  revision: 1,
  completedAt: '2026-10-02T10:00:00.000Z',
  answers: command.answers,
});
afterEach(cleanup);

describe('local account questionnaire', () => {
  it.each([
    'role',
    'discovery_source',
    'work_context',
    'tools',
    'goals',
  ] as const)(
    'requires an answer on %s but allows explicit Skip',
    async (currentStep) => {
      const user = userEvent.setup();
      const complete = vi.fn(async (command: CompleteOnboarding) =>
        completed(command),
      );
      render(
        <OnboardingScreen
          initialState={pending({ currentStep })}
          onComplete={complete}
        />,
      );
      const submit = screen.getByRole('button', {
        name: currentStep === 'goals' ? 'Start creating' : 'Continue',
      });
      expect(submit.matches(':disabled')).toBe(true);
      expect(screen.queryByRole('alert')).toBeNull();
      expect(
        screen
          .getByRole('form', { name: 'Account onboarding' })
          .hasAttribute('novalidate'),
      ).toBe(true);
      await user.click(submit);
      expect(complete).not.toHaveBeenCalled();
      await user.click(screen.getByRole('button', { name: 'Skip' }));
      if (currentStep === 'goals') {
        expect(complete).toHaveBeenCalledExactlyOnceWith({
          version: 1,
          answers: EMPTY_ONBOARDING_ANSWERS,
        });
      } else {
        await waitFor(() =>
          expect(screen.getByRole('button', { name: 'Back' })).toBeTruthy(),
        );
        expect(complete).not.toHaveBeenCalled();
      }
    },
  );

  it.each([
    {
      currentStep: 'role' as const,
      answers: {
        ...EMPTY_ONBOARDING_ANSWERS,
        role: 'other' as const,
        roleOther: 'a'.repeat(501),
      },
    },
    {
      currentStep: 'company' as const,
      answers: {
        ...EMPTY_ONBOARDING_ANSWERS,
        workContext: 'company_owner' as const,
        companyName: 'a'.repeat(256),
        companySizeBucket: '2_10' as const,
      },
    },
  ])(
    'blocks answers beyond the API text limit on $currentStep without validation errors',
    ({ currentStep, answers }) => {
      render(
        <OnboardingScreen
          initialState={pending({ currentStep, answers })}
          onComplete={vi.fn()}
        />,
      );
      expect(
        screen.getByRole('button', { name: 'Continue' }).matches(':disabled'),
      ).toBe(true);
      expect(screen.queryByRole('alert')).toBeNull();
    },
  );

  it('requires both company details and rejects whitespace, while Skip clears them', async () => {
    const user = userEvent.setup();
    const complete = vi.fn();
    render(
      <OnboardingScreen
        initialState={pending({
          currentStep: 'company',
          answers: {
            ...EMPTY_ONBOARDING_ANSWERS,
            workContext: 'company_owner',
          },
        })}
        onComplete={complete}
      />,
    );
    const name = screen.getByRole('textbox', { name: 'Company name' });
    const proceed = screen.getByRole('button', { name: 'Continue' });
    const nextQuestion = screen.getByRole('button', { name: /Question 5:/ });
    expect(proceed.matches(':disabled')).toBe(true);
    expect(nextQuestion.matches(':disabled')).toBe(true);
    await user.type(name, 'Acme');
    expect(proceed.matches(':disabled')).toBe(true);
    await user.click(screen.getByRole('radio', { name: '2–10' }));
    expect(proceed.matches(':disabled')).toBe(false);
    expect(nextQuestion.matches(':disabled')).toBe(false);
    await user.clear(name);
    await user.type(name, '   ');
    expect(proceed.matches(':disabled')).toBe(true);
    await user.click(nextQuestion);
    expect(
      screen.getByRole('heading', { name: 'Tell us about your company' }),
    ).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Skip' }));
    await screen.findByRole('heading', {
      name: 'What have you designed with?',
    });
    await user.click(screen.getByRole('button', { name: 'Back' }));
    await screen.findByRole('heading', { name: 'Tell us about your company' });
    expect(
      screen
        .getByRole('textbox', { name: 'Company name' })
        .getAttribute('value'),
    ).toBe('');
    expect(
      screen.getByRole('radio', { name: '2–10' }).matches(':checked'),
    ).toBe(false);
    expect(complete).not.toHaveBeenCalled();
  });

  it.each(['discovery_source', 'tools'] as const)(
    'requires the Other description on %s',
    async (currentStep) => {
      const user = userEvent.setup();
      render(
        <OnboardingScreen
          initialState={pending({ currentStep })}
          onComplete={vi.fn()}
        />,
      );
      await user.click(
        screen.getByRole(currentStep === 'tools' ? 'checkbox' : 'radio', {
          name: currentStep === 'tools' ? 'Other tools' : 'Other',
        }),
      );
      const input = await screen.findByRole('textbox');
      const proceed = screen.getByRole('button', { name: 'Continue' });
      expect(proceed.matches(':disabled')).toBe(true);
      await user.type(input, '   ');
      expect(proceed.matches(':disabled')).toBe(true);
      await user.type(input, 'a newsletter');
      expect(proceed.matches(':disabled')).toBe(false);
      await user.clear(input);
      expect(proceed.matches(':disabled')).toBe(true);
      await user.click(
        screen.getByRole(currentStep === 'tools' ? 'checkbox' : 'radio', {
          name: currentStep === 'tools' ? 'Other tools' : 'Google',
        }),
      );
      if (currentStep === 'tools')
        await user.click(screen.getByRole('checkbox', { name: 'Figma' }));
      await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull());
      expect(proceed.matches(':disabled')).toBe(false);
    },
  );

  it('keeps intermediate navigation local and submits all answers once at the end', async () => {
    const user = userEvent.setup();
    const complete = vi.fn(async (command: CompleteOnboarding) =>
      completed(command),
    );
    render(<OnboardingScreen initialState={pending()} onComplete={complete} />);
    await user.click(screen.getByRole('radio', { name: 'Other' }));
    await user.type(
      await screen.findByRole('textbox', { name: 'Your role' }),
      'UX researcher',
    );
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByRole('heading', {
      name: 'Where did you first hear about Crystal?',
    });
    expect(complete).not.toHaveBeenCalled();
    await user.click(screen.getByRole('radio', { name: 'Friends' }));
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByRole('heading', { name: 'How will you use Crystal?' });
    await user.click(
      screen.getByRole('radio', { name: 'For personal projects' }),
    );
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByRole('heading', {
      name: 'What have you designed with?',
    });
    await user.click(screen.getByRole('checkbox', { name: 'Figma' }));
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByRole('heading', { name: 'What will you create?' });
    expect(complete).not.toHaveBeenCalled();
    await user.click(
      screen.getByRole('checkbox', { name: 'App & website interfaces' }),
    );
    await user.click(screen.getByRole('button', { name: 'Start creating' }));
    expect(complete).toHaveBeenCalledExactlyOnceWith({
      version: 1,
      answers: {
        ...EMPTY_ONBOARDING_ANSWERS,
        role: 'other',
        roleOther: 'UX researcher',
        discoverySource: 'friends_colleagues',
        workContext: 'personal',
        tools: ['figma'],
        goals: ['interfaces'],
      },
    });
  });

  it('enables only earlier questions and one forward step and preserves answers when returning', async () => {
    const user = userEvent.setup();
    const complete = vi.fn();
    render(
      <OnboardingScreen
        initialState={pending({
          currentStep: 'tools',
          answers: {
            ...EMPTY_ONBOARDING_ANSWERS,
            role: 'founder',
            discoverySource: 'chatgpt',
            workContext: 'freelancer',
          },
        })}
        onComplete={complete}
      />,
    );
    expect(
      screen.queryByRole('button', { name: /Tell us about your company/ }),
    ).toBeNull();
    expect(
      screen
        .getByRole('button', { name: /What have you designed with/ })
        .hasAttribute('disabled'),
    ).toBe(true);
    await user.click(screen.getByRole('checkbox', { name: 'Figma' }));
    await user.click(
      screen.getByRole('button', { name: /What’s your main role/ }),
    );
    await screen.findByRole('heading', { name: 'What’s your main role?' });
    expect(
      screen
        .getByRole('button', { name: /Where did you first hear/ })
        .hasAttribute('disabled'),
    ).toBe(false);
    expect(
      screen
        .getByRole('button', { name: /What will you create/ })
        .hasAttribute('disabled'),
    ).toBe(true);
    await user.click(
      screen.getByRole('button', { name: /What will you create/ }),
    );
    expect(
      screen.getByRole('heading', { name: 'What’s your main role?' }),
    ).toBeTruthy();
    for (const title of [
      'Where did you first hear about Crystal?',
      'How will you use Crystal?',
      'What have you designed with?',
    ]) {
      await user.click(
        screen.getByRole('button', {
          name: new RegExp(title.replace(/[?]/g, '\\?')),
        }),
      );
      await screen.findByRole('heading', { name: title });
    }
    expect(
      screen.getByRole('checkbox', { name: 'Figma' }).matches(':checked'),
    ).toBe(true);
    expect(complete).not.toHaveBeenCalled();
  });

  it('Skip clears a selection locally and never shows Saving on Continue', async () => {
    const user = userEvent.setup();
    const complete = vi.fn();
    render(<OnboardingScreen initialState={pending()} onComplete={complete} />);
    await user.click(screen.getByRole('radio', { name: /Design engineer/ }));
    await user.click(screen.getByRole('button', { name: 'Skip' }));
    expect(screen.queryByRole('button', { name: 'Saving…' })).toBeNull();
    await screen.findByRole('heading', {
      name: 'Where did you first hear about Crystal?',
    });
    await user.click(screen.getByRole('button', { name: 'Back' }));
    await screen.findByRole('heading', { name: 'What’s your main role?' });
    expect(
      screen
        .getByRole('radio', { name: /Design engineer/ })
        .matches(':checked'),
    ).toBe(false);
    expect(complete).not.toHaveBeenCalled();
  });

  it('reveals Other and removes it on another selection', async () => {
    const user = userEvent.setup();
    render(
      <OnboardingScreen
        initialState={pending({ currentStep: 'discovery_source' })}
        onComplete={vi.fn()}
      />,
    );
    await user.click(screen.getByRole('radio', { name: 'Other' }));
    const otherInput = await screen.findByRole('textbox', {
      name: 'Where did you hear about us?',
    });
    expect(document.activeElement).toBe(otherInput);
    await user.click(screen.getByRole('radio', { name: 'Google' }));
    await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull());
  });

  it('includes the company step only for company contexts and skips company details together', async () => {
    const user = userEvent.setup();
    render(
      <OnboardingScreen
        initialState={pending({ currentStep: 'work_context' })}
        onComplete={vi.fn()}
      />,
    );
    await user.click(
      screen.getByRole('radio', { name: 'At the company I work for' }),
    );
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByRole('heading', { name: 'Tell us about your company' });
    await user.type(
      screen.getByRole('textbox', { name: 'Company name' }),
      'Acme',
    );
    await user.click(screen.getByRole('radio', { name: '1,001+' }));
    await user.click(screen.getByRole('button', { name: 'Skip' }));
    await screen.findByRole('heading', {
      name: 'What have you designed with?',
    });
    await user.click(screen.getByRole('button', { name: 'Back' }));
    await screen.findByRole('heading', { name: 'Tell us about your company' });
    expect(
      screen
        .getByRole('textbox', { name: 'Company name' })
        .getAttribute('value'),
    ).toBe('');
    expect(
      screen.getByRole('radio', { name: '1,001+' }).matches(':checked'),
    ).toBe(false);
  });

  it('preserves the local draft on final failure and retries only on another click', async () => {
    const user = userEvent.setup();
    const complete = vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockImplementationOnce(async (command: CompleteOnboarding) =>
        completed(command),
      );
    const store = {
      load: (state: Pending) => state,
      save: vi.fn(),
      clear: vi.fn(),
    };
    render(
      <OnboardingScreen
        initialState={pending({ currentStep: 'goals' })}
        onComplete={complete}
        draftStore={store}
      />,
    );
    await user.click(
      screen.getByRole('checkbox', { name: 'Learning & experiments' }),
    );
    await user.click(screen.getByRole('button', { name: 'Start creating' }));
    await screen.findByRole('alert');
    expect(store.clear).not.toHaveBeenCalled();
    expect(
      screen
        .getByRole('checkbox', { name: 'Learning & experiments' })
        .matches(':checked'),
    ).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Start creating' }));
    expect(complete).toHaveBeenCalledTimes(2);
    expect(store.clear).toHaveBeenCalledTimes(1);
  });

  it('keeps the last Skip label stable and locks controls during final submission', async () => {
    const user = userEvent.setup();
    const complete = vi.fn(() => new Promise<OnboardingState>(() => {}));
    render(
      <OnboardingScreen
        initialState={pending({ currentStep: 'goals' })}
        onComplete={complete}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Skip' }));
    expect(complete).toHaveBeenCalledExactlyOnceWith({
      version: 1,
      answers: EMPTY_ONBOARDING_ANSWERS,
    });
    expect(screen.queryByRole('button', { name: 'Saving…' })).toBeNull();
    expect(
      screen
        .getByRole('button', { name: 'Start creating' })
        .hasAttribute('disabled'),
    ).toBe(true);
    expect(
      screen
        .getByRole('checkbox', { name: 'Learning & experiments' })
        .matches(':disabled'),
    ).toBe(true);
  });
});
