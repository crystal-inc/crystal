import { CrystalMark } from '@/shared/components/CrystalMark';

/** A step's header: the Crystal mark, the question or task, and one line under it. */
export function OnboardingStepHeader({
  title,
  description,
}: {
  readonly title: string;
  readonly description: string;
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
