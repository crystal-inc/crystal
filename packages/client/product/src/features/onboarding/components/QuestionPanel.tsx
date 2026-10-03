import { useId, useRef } from 'react';
import { useIsPresent } from 'framer-motion';
import { useMountEffect } from '@repo/shared/react';
import {
  OnboardingCompanySizeSchema,
  type OnboardingAnswers,
  type OnboardingStep,
} from '@repo/api-contracts';
import { AuthTextField } from '@/features/auth/components/AuthScreenFrame';
import { onboardingQuestions } from '../onboarding.definition';
import { InlineOtherField } from './InlineOtherField';
import { OnboardingIcon } from './OnboardingIcon';

export function QuestionPanel({
  question,
  draft,
  onChange,
  disabled,
}: {
  readonly question: OnboardingStep;
  readonly draft: OnboardingAnswers;
  readonly onChange: (draft: OnboardingAnswers) => void;
  readonly disabled: boolean;
}) {
  const definition = onboardingQuestions[question];
  const heading = useRef<HTMLHeadingElement>(null);
  const groupId = useId();
  const isPresent = useIsPresent();
  useMountEffect(() => {
    heading.current?.focus({ preventScroll: true });
  });
  const inactive = disabled || !isPresent;
  const values =
    definition.kind === 'company' ? [] : draft[definition.valueField];
  const selected = (value: string) =>
    Array.isArray(values)
      ? values.some((item) => item === value)
      : values === value;

  return (
    <fieldset
      disabled={inactive}
      inert={!isPresent}
      className='min-w-0 border-0 p-0'
    >
      <header className='mb-6 text-center'>
        <h1
          ref={heading}
          tabIndex={-1}
          id={groupId}
          className='font-display text-[24px] leading-tight font-medium tracking-tight outline-none'
        >
          {definition.title}
        </h1>
        <p className='mt-2.5 text-[13px] leading-relaxed text-app-menu'>
          {definition.description}
        </p>
      </header>
      {definition.kind === 'company' ? (
        <div className='flex flex-col gap-5'>
          <AuthTextField
            label={definition.nameLabel}
            placeholder={definition.namePlaceholder}
            required={false}
            maxLength={255}
            autoComplete='organization'
            value={draft.companyName ?? ''}
            disabled={inactive}
            onChange={(companyName) => onChange({ ...draft, companyName })}
          />
          <div role='radiogroup' aria-label={definition.sizeLabel}>
            <p className='mb-2.5 text-[13px] text-app-menu'>
              {definition.sizeLabel}
            </p>
            <div className='grid grid-cols-2 gap-2 sm:grid-cols-3'>
              {definition.sizes.map((size) => (
                <label key={size.value} className='relative cursor-pointer'>
                  <input
                    className='peer sr-only'
                    type='radio'
                    name={groupId}
                    value={size.value}
                    checked={draft.companySizeBucket === size.value}
                    onChange={() =>
                      onChange({
                        ...draft,
                        companySizeBucket: OnboardingCompanySizeSchema.parse(
                          size.value,
                        ),
                      })
                    }
                  />
                  <span
                    className={`flex h-10 items-center justify-center rounded-lg border border-border bg-app-control px-2 text-[13px] transition-colors peer-checked:border-app-ink peer-checked:bg-surface-hover peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-app-ink peer-disabled:cursor-wait ${draft.companySizeBucket === size.value ? 'text-app-option-selected-label' : 'text-app-option-label'}`}
                  >
                    {size.label}
                  </span>
                </label>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <>
          <div
            role={definition.kind === 'single' ? 'radiogroup' : 'group'}
            aria-labelledby={groupId}
            className={
              definition.layout === 'cards'
                ? 'grid grid-cols-1 gap-2 sm:grid-cols-2'
                : 'flex flex-col gap-2'
            }
          >
            {definition.options.map((option) => (
              <label
                key={option.value}
                className={`relative cursor-pointer ${definition.layout === 'cards' && definition.options.length % 2 === 1 && option.value === 'other' ? 'sm:col-span-2' : ''}`}
              >
                <input
                  type={definition.kind === 'single' ? 'radio' : 'checkbox'}
                  name={groupId}
                  value={option.value}
                  className='peer sr-only'
                  checked={selected(option.value)}
                  onChange={() => {
                    const value =
                      definition.kind === 'single'
                        ? option.value
                        : selected(option.value)
                          ? Array.isArray(values)
                            ? values.filter((item) => item !== option.value)
                            : []
                          : [
                              ...(Array.isArray(values) ? values : []),
                              option.value,
                            ];
                    const hasOther = Array.isArray(value)
                      ? value.includes('other')
                      : value === 'other';
                    onChange({
                      ...draft,
                      [definition.valueField]: value,
                      [definition.otherField]: hasOther
                        ? draft[definition.otherField]
                        : null,
                    });
                  }}
                />
                <span
                  className={`flex items-center gap-2.5 rounded-lg border border-border bg-app-control px-3.5 transition-colors hover:bg-surface-hover peer-checked:border-app-ink peer-checked:bg-surface-hover peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-app-ink peer-disabled:cursor-wait ${option.detail ? 'min-h-16' : definition.layout === 'cards' && option.value !== 'other' ? 'min-h-[52px]' : 'min-h-12'}`}
                >
                  {option.icon ? (
                    <OnboardingIcon
                      name={option.icon}
                      selected={selected(option.value)}
                    />
                  ) : null}
                  <span
                    className={`min-w-0 flex-1 py-2 text-xs leading-snug font-medium transition-colors ${selected(option.value) ? 'text-app-option-selected-label' : 'text-app-option-label'}`}
                  >
                    {option.label}
                    {option.detail ? (
                      <span className='mt-0.5 block text-[11px] font-normal text-app-menu'>
                        {option.detail}
                      </span>
                    ) : null}
                  </span>
                  <span
                    aria-hidden='true'
                    className={`flex size-3.5 shrink-0 items-center justify-center border ${definition.kind === 'single' ? 'rounded-full' : 'rounded-[4px]'} ${selected(option.value) ? 'border-app-ink bg-app-ink text-app-shell' : 'border-app-label-muted/60'}`}
                  >
                    {selected(option.value) ? (
                      definition.kind === 'single' ? (
                        <span className='size-1.5 rounded-full bg-app-shell' />
                      ) : (
                        <svg
                          viewBox='0 0 16 16'
                          fill='none'
                          stroke='currentColor'
                          strokeWidth='1.8'
                          className='size-3'
                        >
                          <path d='m3.5 8 3 3 6-6' />
                        </svg>
                      )
                    ) : null}
                  </span>
                </span>
              </label>
            ))}
          </div>
          <InlineOtherField
            visible={selected('other')}
            label={definition.other.label}
            placeholder={definition.other.placeholder}
            value={draft[definition.otherField] ?? ''}
            disabled={inactive}
            onChange={(value) =>
              onChange({ ...draft, [definition.otherField]: value })
            }
          />
        </>
      )}
    </fieldset>
  );
}
