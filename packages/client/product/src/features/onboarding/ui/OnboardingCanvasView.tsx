import { useWindowEvent } from '@repo/shared/react';
import { CrystalMark } from '@/shared/components/CrystalMark';
import {
  useOnboardingSession,
  type OnboardingSessionValue,
} from '../core/OnboardingSession';
import { isQuestionStep } from '../core/onboardingFlow';
import {
  onboardingAnswerOf,
  onboardingQuestions,
  type OnboardingQuestionStep,
} from '../onboarding.definition';
import { OnboardingOption } from './OnboardingOption';
import {
  OnboardingPrimaryButton,
  OnboardingQuietAction,
} from './OnboardingActions';
import { ConnectAiProviders } from './ConnectAiStep';
import {
  useCanvasPanZoom,
  type PanZoomLimits,
} from '@/shared/pan-zoom/useCanvasPanZoom';
import type { PanZoom } from '@/shared/pan-zoom/boundedPanZoom';
import { CONTROL_ROW_INSET } from '@/shared/app-shell';
import {
  ZOOM_CAPSULE_BOTTOM,
  ZoomCapsule,
} from '@/features/editor/templates/primary/InspectorControls';

/**
 * The onboarding's canvas: the running step, which the reader can pan and zoom like any canvas —
 * within limits, so it can never be lost — and nothing else. There is no document under it.
 */
const LIMITS: PanZoomLimits = { minScale: 0.5, maxScale: 8, travel: 0.4 };

/**
 * The canvas's pixel grid, as render-core draws it: one line per CSS pixel of the content, fading
 * in from 4× and full from 5×, at 15% of the canvas dot colour.
 */
const PIXEL_GRID_FADE_START = 4;
const PIXEL_GRID_FULL = 5;
const PIXEL_GRID_MAX_ALPHA = 0.15;

function PixelGrid({ view }: { readonly view: PanZoom }) {
  const presence = Math.min(
    1,
    Math.max(
      0,
      (view.scale - PIXEL_GRID_FADE_START) /
        (PIXEL_GRID_FULL - PIXEL_GRID_FADE_START),
    ),
  );
  if (presence === 0) return null;
  const step = view.scale;
  // Lines sit on the content's whole pixels: the content is centred, then moved by the offset.
  const x = `calc(50% + ${view.offset.x + step / 2}px)`;
  const y = `calc(50% + ${view.offset.y + step / 2}px)`;
  return (
    <div
      aria-hidden='true'
      className='pointer-events-none absolute inset-0 z-10'
      style={{
        opacity: presence * PIXEL_GRID_MAX_ALPHA,
        backgroundImage:
          'linear-gradient(to right, var(--canvas-dot) 1px, transparent 1px), linear-gradient(to bottom, var(--canvas-dot) 1px, transparent 1px)',
        backgroundSize: `${step}px ${step}px`,
        backgroundPosition: `${x} ${y}`,
      }}
    />
  );
}

/** The answer the marquee overlaps most, or `null` when it touches none. */
function mostCoveredChoice(
  rect: DOMRectReadOnly,
  surface: HTMLElement,
): string | null {
  let best: { value: string; area: number } | null = null;
  for (const element of surface.querySelectorAll<HTMLElement>(
    '[data-onboarding-choice]',
  )) {
    const box = element.getBoundingClientRect();
    const width =
      Math.min(rect.right, box.right) - Math.max(rect.left, box.left);
    const height =
      Math.min(rect.bottom, box.bottom) - Math.max(rect.top, box.top);
    const value = element.dataset.onboardingChoice;
    if (width <= 0 || height <= 0 || !value) continue;
    if (!best || width * height > best.area)
      best = { value, area: width * height };
  }
  return best?.value ?? null;
}

function isChosen(session: OnboardingSessionValue, value: string): boolean {
  return (
    isQuestionStep(session.current) &&
    onboardingAnswerOf(session.current, session.answers) === value
  );
}

export function OnboardingCanvas() {
  const session = useOnboardingSession();
  const { surfaceProps, contentStyle, view, zoomTo, marquee } =
    useCanvasPanZoom(LIMITS, {
      // As on the canvas, the marquee selects what it touches; one answer is allowed, so the one
      // it covers most.
      onMarquee: (rect, surface) => {
        if (!session) return;
        const value = mostCoveredChoice(rect, surface);
        if (value !== null && !isChosen(session, value)) session.choose(value);
      },
    });
  if (!session) return null;
  const zoomPercent = `${Math.round(view.scale * 100)}%`;
  return (
    <div
      {...surfaceProps}
      className='onboarding-surface absolute inset-0 flex touch-none items-center justify-center overflow-hidden bg-bg select-none'
    >
      <PixelGrid view={view} />
      {marquee ? (
        // The canvas's marquee: the selection colour at ~10% under a 1px edge of it.
        <div
          aria-hidden='true'
          className='pointer-events-none absolute z-30 border border-[var(--selection)] bg-[color-mix(in_srgb,var(--selection)_10%,transparent)]'
          style={marquee}
        />
      ) : null}
      {/* Where the editor keeps its zoom; here it only says the zoom and resets it. */}
      <div
        className='absolute z-20'
        style={{
          right: CONTROL_ROW_INSET,
          bottom: `calc(${ZOOM_CAPSULE_BOTTOM}px + var(--safe-bottom))`,
        }}
      >
        <ZoomCapsule
          label={`Reset zoom, ${zoomPercent}`}
          onClick={() => zoomTo(1)}
        >
          {zoomPercent}
        </ZoomCapsule>
      </div>
      <section
        aria-label='Get started with Crystal'
        className='flex w-[360px] max-w-[calc(100%-32px)] flex-col items-center gap-8'
        style={contentStyle}
      >
        {isQuestionStep(session.current) ? (
          <QuestionStep session={session} step={session.current} />
        ) : (
          <ConnectStep session={session} />
        )}
        {session.error ? (
          <p
            role='alert'
            className='text-center text-[13px] leading-[18px] text-[var(--danger)]'
          >
            {session.error}
          </p>
        ) : null}
      </section>
    </div>
  );
}

function StepHeader({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <header className='flex w-full flex-col items-center gap-6'>
      <CrystalMark
        solid
        aria-hidden='true'
        className='size-12 text-[var(--onboarding-text)]'
      />
      <div className='flex w-full flex-col items-center gap-2 text-center'>
        <h1 className='text-[24px] leading-8 font-semibold tracking-[-0.025em] text-[var(--onboarding-text)]'>
          {title}
        </h1>
        <p className='text-[14px] leading-5 text-[var(--onboarding-text-tertiary)]'>
          {description}
        </p>
      </div>
    </header>
  );
}

/** Number keys pick an answer and Enter continues, unless the user is typing somewhere. */
function isTyping(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      target.tagName === 'INPUT' ||
      target.tagName === 'TEXTAREA' ||
      target.tagName === 'SELECT')
  );
}

function QuestionStep({
  session,
  step,
}: {
  readonly session: OnboardingSessionValue;
  readonly step: OnboardingQuestionStep;
}) {
  const question = onboardingQuestions[step];
  const selected = onboardingAnswerOf(step, session.answers);
  useWindowEvent(
    'keydown',
    (event) => {
      if (
        event.defaultPrevented ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        isTyping(event.target)
      )
        return;
      const option = question.options[Number(event.key) - 1];
      if (/^[1-9]$/.test(event.key) && option) {
        event.preventDefault();
        event.stopPropagation();
        session.choose(option.value);
      } else if (event.key === 'Enter' && selected !== null) {
        event.preventDefault();
        event.stopPropagation();
        session.next();
      }
    },
    true,
    true,
  );
  return (
    <>
      <StepHeader title={question.title} description={question.description} />
      <div
        role='radiogroup'
        aria-label={question.title}
        className='flex w-full flex-col gap-2'
      >
        {question.options.map((choice, index) => (
          <OnboardingOption
            key={choice.value}
            choice={choice}
            shortcut={index + 1}
            selected={selected === choice.value}
            disabled={session.saving}
            onSelect={() => session.choose(choice.value)}
          />
        ))}
      </div>
      <div className='flex w-full flex-col gap-6'>
        <OnboardingPrimaryButton
          disabled={selected === null || session.saving}
          onClick={session.next}
        >
          {session.saving ? 'Saving…' : 'Continue'}
        </OnboardingPrimaryButton>
        <OnboardingQuietAction
          prompt={question.skip.prompt}
          action={question.skip.action}
          disabled={session.saving}
          onClick={session.skipStep}
        />
      </div>
    </>
  );
}

function ConnectStep({
  session,
}: {
  readonly session: OnboardingSessionValue;
}) {
  return (
    <>
      <StepHeader
        title='Connect your AI'
        description='Use your Claude or ChatGPT plan. We open your browser to sign in.'
      />
      <ConnectAiProviders />
      <div className='flex w-full flex-col gap-6'>
        <OnboardingPrimaryButton
          disabled={session.saving}
          onClick={session.finish}
        >
          {session.saving ? 'Saving…' : 'Start designing'}
        </OnboardingPrimaryButton>
        <OnboardingQuietAction
          action='Set up later'
          disabled={session.saving}
          onClick={session.finish}
        />
      </div>
    </>
  );
}
